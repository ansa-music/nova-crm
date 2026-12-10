import { useCallback, useMemo } from "react";
import { useCurrentMonthKey } from "@/hooks/useCurrentMonthKey";
import { useCurrentPeriodKey } from "@/hooks/useCurrentPeriodKey";
import { useDeskLoads, useTechSchedules } from "@/hooks/useDeskLoads";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { currentMonthSubPageId } from "@/services/monthTabService";
import {
  customRandomPool,
  pickWeighted,
  randomPoolOf,
  randomPoolProblemOf,
  type OrderCandidate,
  type RandomMode,
} from "@/services/orderService";
import { announceSpin, drawOnServer, useRandomSettings, type DrawPoolEntry } from "@/services/randomService";
import { DEFAULT_STATUS_OPTIONS } from "@/utils/columnOptions";
import { ymdInTimeZone } from "@/utils/date";
import { displayNameOf, myDisplayName } from "@/utils/displayName";
import { worksAsTechnician } from "@/utils/peopleDesks";
import { currentBusyCounts, currentBusyUids, currentOrderCounts, effectiveTechLoadKinds } from "@/utils/techLoad";
import {
  orderClaimScope,
  randomWeightOf,
  scheduleDayKey,
  scheduleStateOf,
  type TechSchedule,
  type WorkOrder,
  type WorkspaceMember,
} from "@/types";

export type AssignCandidate = OrderCandidate & { member: WorkspaceMember; deskName: string | null };

export type RandomDraw =
  | { ok: true; pool: OrderCandidate[]; winner: OrderCandidate; mode: RandomMode | "custom" }
  | { ok: false; reason: string };

/** Что крутить: пул по режиму (откликнувшиеся / свободные) или «Своя рулетка». */
export type RandomRequest = { mode: RandomMode } | { uids: readonly string[] };

/**
 * Кому можно отдать заказ: технари, их столы, отклики, занятость и график.
 *
 * Одно место на «Заказы» и на стол ОС («Отклики» в ячейке «Технарь») — два
 * списка кандидатов с разными правилами «занят/выходной» показали бы на
 * двух экранах разное и «Рандом» тянул бы из разных пулов.
 *
 * Подписки на график и загрузку столов живут, только пока `enabled`
 * (страница «Заказы» или открытое окно выбора): лишние постоянные слушатели
 * на Spark ни к чему.
 */
export function useOrderAssignment(enabled: boolean) {
  const { activeWorkspace, activeWorkspaceId, members, pages } = useWorkspace();
  const { profile } = useAuth();
  const { actsAsOwner } = usePermissions();
  // График — по календарному месяцу, счётчики столов — по периоду.
  const scheduleMonthKey = useCurrentMonthKey();
  const monthKey = useCurrentPeriodKey();
  const {
    schedules,
    loaded: schedulesLoaded,
    failed: schedulesFailed,
    retry: retrySchedules,
  } = useTechSchedules(activeWorkspaceId, scheduleMonthKey, enabled);
  const { loads } = useDeskLoads(activeWorkspaceId, enabled);
  const todayKey = scheduleDayKey(ymdInTimeZone(Date.now()));
  const kinds = useMemo(() => effectiveTechLoadKinds(activeWorkspace), [activeWorkspace]);
  const statusOptions = activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS;

  const scheduleByUid = useMemo(() => {
    const map = new Map<string, TechSchedule>();
    for (const sc of schedules) map.set(sc.uid, sc);
    return map;
  }, [schedules]);

  /**
   * У кого прямо сейчас есть заказ «в работе». Считаем по тем же
   * агрегатам deskLoad и тем же правилам статусов, что и «Технари», —
   * иначе «занят» на двух экранах означал бы разное.
   */
  const inWorkUids = useMemo(
    () =>
      currentBusyUids({
        pages,
        loads: loads ?? [],
        monthKey,
        statusOptions,
        kinds,
        currentTabOf: (page) => currentMonthSubPageId(page, monthKey),
      }),
    [pages, loads, monthKey, statusOptions, kinds]
  );

  /** Сколько «в работе» у каждого — подпись у запросов отклика. */
  const inWorkCounts = useMemo(
    () =>
      currentBusyCounts({
        pages,
        loads: loads ?? [],
        monthKey,
        statusOptions,
        kinds,
        currentTabOf: (page) => currentMonthSubPageId(page, monthKey),
      }),
    [pages, loads, monthKey, statusOptions, kinds]
  );

  /** Заказов за текущий период у каждого — для коэффициента «меньше заказов — выше шанс». */
  const orderCounts = useMemo(
    () =>
      currentOrderCounts({
        pages,
        loads: loads ?? [],
        monthKey,
        currentTabOf: (page) => currentMonthSubPageId(page, monthKey),
      }),
    [pages, loads, monthKey]
  );
  /**
   * Шансы читает ТОЛЬКО Owner (Supabase `random_settings`): остальным они
   * неизвестны, и окно у них процентов не рисует. Бросок делает база.
   */
  const { data: randomSettings } = useRandomSettings(activeWorkspaceId, enabled && actsAsOwner, activeWorkspace?.randomSettings);

  /**
   * Вес технаря в конкретном пуле (проценты у Owner): личный множитель,
   * множитель группы чека и «меньше заказов — выше шанс» относительно
   * остальных в ЭТОМ пуле. Та же формула — в SQL `random_draw`.
   */
  const weightFor = useCallback(
    (poolUids: readonly string[], checkTotal?: number | null) => (uid: string) =>
      randomWeightOf(uid, randomSettings, orderCounts, poolUids, checkTotal),
    [randomSettings, orderCounts]
  );

  /**
   * Пул для базы: заказов за период и «в работе» у каждого — по ним база
   * считает правила шансов (SQL 20261062). Тот же пул — в бросок и в
   * проценты Owner (`random_chances`).
   */
  const drawPoolOf = useCallback(
    (people: readonly { uid: string; name: string }[]): DrawPoolEntry[] =>
      people.map((c) => ({ uid: c.uid, name: c.name, count: orderCounts.get(c.uid) ?? 0, busy: inWorkCounts.get(c.uid) ?? 0 })),
    [orderCounts, inWorkCounts]
  );

  /** Выходной и «отпросился» закрывают отклик на ЛЮБОЙ заказ. */
  const scheduleBlockReasonFor = useCallback(
    (technicianUid: string): string | null => {
      const state = scheduleStateOf(scheduleByUid.get(technicianUid), todayKey);
      if (state === "off") return "сегодня выходной";
      if (state === "excused") return "отпросился";
      return null;
    },
    [scheduleByUid, todayKey]
  );

  /** Для выдачи: график плюс «уже есть заказ в работе» — предупреждение и приоритет «Рандома», не запрет. */
  const blockReasonFor = useCallback(
    (technicianUid: string): string | null =>
      scheduleBlockReasonFor(technicianUid) ?? (inWorkUids.has(technicianUid) ? "уже есть заказ в работе" : null),
    [scheduleBlockReasonFor, inWorkUids]
  );

  const technicians = useMemo(
    // Owner работает за столом как технарь (`worksAsTechnician`) — он тоже в
    // «Кому отдать», в «Рандоме» (если откликнулся) и в шансах.
    () => members.filter((m) => m.status === "active" && Boolean(m.uid) && worksAsTechnician(m)),
    [members]
  );
  const deskByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const page of pages) if (page.responsibleUserId) map.set(page.responsibleUserId, page.name);
    return map;
  }, [pages]);

  const candidatesFor = useCallback(
    (order: WorkOrder): AssignCandidate[] =>
      technicians.map((m) => ({
        uid: m.uid,
        name: displayNameOf(m),
        hasDesk: deskByUid.has(m.uid),
        claimedAt: order.claims?.[m.uid]?.at ?? null,
        blockedReason: blockReasonFor(m.uid),
        absentToday: scheduleStateOf(scheduleByUid.get(m.uid), todayKey) !== "work",
        member: m,
        deskName: deskByUid.get(m.uid) ?? null,
      })),
    [technicians, deskByUid, blockReasonFor, scheduleByUid, todayKey]
  );

  /**
   * Кто крутится в барабане «Рандома» — откликнувшиеся или свободные (режим
   * выбирает выдающий). Шансы ×0 здесь НЕ отсекаются: их знает только база, и
   * такой человек в колесе просто не выигрывает — по колесу о настройке не
   * догадаться.
   */
  const randomPoolFor = useCallback(
    (order: WorkOrder, mode: RandomMode = "claimed", candidates: OrderCandidate[] = candidatesFor(order)): OrderCandidate[] =>
      randomPoolOf(candidates, mode, orderClaimScope(order)),
    [candidatesFor]
  );

  /**
   * Бросок «Рандома»: по живым откликам или, с `uids`, «Своя рулетка» среди
   * выбранных. До первого снимка графика «кто сегодня отсутствует» неизвестен,
   * и случайный выбор мог бы достаться выходному; при отказе чтения — не
   * держим, иначе «Рандом» умер бы совсем. Победителя выбирает БАЗА по
   * скрытым шансам Owner (`random_draw`) и зовёт всех на сайте смотреть
   * барабан; нет функции в базе — поровну в браузере, как раньше.
   * С SQL 20261058 бросок по заказу из базы сразу и выдаёт его (одной
   * транзакцией); выдача с клиента после колеса — безвредный повтор (она же
   * шлёт уведомление). Заказ уже выдан — OrderAlreadyIssuedError.
   */
  const drawRandom = useCallback(
    async (order: WorkOrder, request: RandomRequest = { mode: "claimed" }): Promise<RandomDraw> => {
      if (!schedulesLoaded && !schedulesFailed) return { ok: false, reason: "График ещё загружается — попробуйте через секунду" };
      const candidates = candidatesFor(order);
      let pool: OrderCandidate[];
      let mode: RandomMode | "custom";
      if ("uids" in request) {
        mode = "custom";
        pool = customRandomPool(candidates, request.uids);
        if (pool.length === 0) return { ok: false, reason: "Отметьте хотя бы двоих со столом, кто сегодня на смене" };
      } else {
        mode = request.mode;
        pool = randomPoolFor(order, request.mode, candidates);
        if (pool.length === 0) {
          return {
            ok: false,
            reason: randomPoolProblemOf(candidates, request.mode, orderClaimScope(order)) ?? "Некому выдать",
          };
        }
      }
      if (activeWorkspaceId) {
        const server = await drawOnServer({
          ws: activeWorkspaceId,
          orderId: order.id,
          title: order.client || "Заказ",
          pool: drawPoolOf(pool),
          checkTotal: order.price ?? null,
          byName: myDisplayName(profile, members),
          // «Переназначить»: заказ на экране выдан этому человеку — база
          // сверит это под замком (random_redraw). Иначе бросок только у
          // открытого заказа, и база сразу же выдаёт его победителю.
          reassignFrom: order.status === "assigned" ? (order.assignedUid ?? null) : null,
        });
        if (server) {
          const winner = pool.find((c) => c.uid === server.winnerUid);
          if (!winner) return { ok: false, reason: "База выбрала того, кого нет в барабане — попробуйте ещё раз" };
          announceSpin(activeWorkspaceId);
          return { ok: true, pool, winner, mode };
        }
      }
      const winner = pickWeighted(pool);
      if (!winner) return { ok: false, reason: "Некому выдать" };
      return { ok: true, pool, winner, mode };
    },
    [schedulesLoaded, schedulesFailed, candidatesFor, randomPoolFor, activeWorkspaceId, drawPoolOf, profile, members]
  );

  return {
    technicians,
    deskByUid,
    scheduleByUid,
    inWorkUids,
    inWorkCounts,
    todayKey,
    schedulesLoaded,
    schedulesFailed,
    retrySchedules,
    scheduleBlockReasonFor,
    blockReasonFor,
    candidatesFor,
    randomPoolFor,
    weightFor,
    drawPoolOf,
    orderCounts,
    randomSettings,
    drawRandom,
  };
}
