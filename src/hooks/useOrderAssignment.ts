import { useCallback, useMemo } from "react";
import { useCurrentMonthKey } from "@/hooks/useCurrentMonthKey";
import { useCurrentPeriodKey, usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import { useDeskLoads, useTechSchedules } from "@/hooks/useDeskLoads";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/hooks/useWorkspace";
import { currentLoadTabId } from "@/services/monthTabService";
import {
  customRandomPool,
  pickWeighted,
  randomPoolOf,
  randomPoolProblemOf,
  type OrderCandidate,
  type RandomMode,
} from "@/services/orderService";
import { announceSpin, drawOnServer, type DrawPoolEntry } from "@/services/randomService";
import { DEFAULT_STATUS_OPTIONS } from "@/utils/columnOptions";
import { ymdInTimeZone } from "@/utils/date";
import { displayNameOf, myDisplayName } from "@/utils/displayName";
import { worksAsTechnician } from "@/utils/peopleDesks";
import { isFinPeriod } from "@/utils/periods";
import { countedUids, currentBusyCounts, currentBusyUids, currentOrderCounts, effectiveTechLoadKinds } from "@/utils/techLoad";
import {
  orderClaimScope,
  scheduleDayKey,
  scheduleStateOf,
  type TechSchedule,
  type WorkOrder,
  type WorkspaceMember,
} from "@/types";

export type AssignCandidate = OrderCandidate & {
  member: WorkspaceMember;
  deskName: string | null;
  /** Заказы ведут по таблице, а цифр этого человека нет: занят он или свободен — неизвестно. Выдаче не мешает. */
  loadUnknown: boolean;
};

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
  // График — по календарному месяцу, счётчики столов — по периоду.
  const scheduleMonthKey = useCurrentMonthKey();
  const monthKey = useCurrentPeriodKey();
  const {
    schedules,
    loaded: schedulesLoaded,
    failed: schedulesFailed,
    retry: retrySchedules,
  } = useTechSchedules(activeWorkspaceId, scheduleMonthKey, enabled);
  const { loads, failed: loadsFailed } = useDeskLoads(activeWorkspaceId, enabled);
  const finOnly = isFinPeriod(monthKey, usePeriodSettings());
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
        currentTabOf: (page) => currentLoadTabId(page, monthKey),
      }),
    [pages, loads, monthKey, statusOptions, kinds, finOnly]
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
        currentTabOf: (page) => currentLoadTabId(page, monthKey),
      }),
    [pages, loads, monthKey, statusOptions, kinds, finOnly]
  );

  /** Заказов за текущий период у каждого — для коэффициента «меньше заказов — выше шанс». */
  const orderCounts = useMemo(
    () =>
      currentOrderCounts({
        pages,
        loads: loads ?? [],
        monthKey,
        currentTabOf: (page) => currentLoadTabId(page, monthKey),
      }),
    [pages, loads, monthKey, finOnly]
  );

  /**
   * Столы ведут по Google-таблице, а цифр этого человека нет (таблица молчит,
   * имени в ней нет): он участвует, но «свободен» про него говорить нельзя.
   * Пока цифры читаются — пусто, иначе метка мигала бы у всех.
   */
  const noLoadUids = useMemo(() => {
    if (!finOnly || (loads === null && !loadsFailed)) return new Set<string>();
    const counted = countedUids({ pages, loads: loads ?? [], monthKey, currentTabOf: (page) => currentLoadTabId(page, monthKey) });
    return new Set(pages.flatMap((p) => (p.responsibleUserId && !p.isDashboard && !counted.has(p.responsibleUserId) ? [p.responsibleUserId] : [])));
  }, [finOnly, pages, loads, loadsFailed, monthKey]);

  /**
   * Пул для базы: заказов за период и «в работе» у каждого — по ним база
   * считает правила шансов (SQL 20261062). Тот же пул — в бросок и в
   * проценты Owner (`random_chances`). У кого «нет данных» — среднее по пулу:
   * ноль поднял бы ему шанс, будто он без заказов.
   */
  const drawPoolOf = useCallback(
    (people: readonly { uid: string; name: string }[]): DrawPoolEntry[] => {
      const known = people.filter((c) => !noLoadUids.has(c.uid));
      const average = (of: ReadonlyMap<string, number>) =>
        known.length > 0 ? Math.round(known.reduce((n, c) => n + (of.get(c.uid) ?? 0), 0) / known.length) : 0;
      return people.map((c) => ({
        uid: c.uid,
        name: c.name,
        count: noLoadUids.has(c.uid) ? average(orderCounts) : orderCounts.get(c.uid) ?? 0,
        busy: inWorkCounts.get(c.uid) ?? (noLoadUids.has(c.uid) ? average(inWorkCounts) : 0),
      }));
    },
    [orderCounts, inWorkCounts, noLoadUids]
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
    // Владелец по документу workspace — тоже (его запись участника могла
    // остаться с другой ролью; без этого Owner пропадал из шансов).
    () =>
      members.filter(
        (m) => m.status === "active" && Boolean(m.uid) && (worksAsTechnician(m) || m.uid === activeWorkspace?.ownerId)
      ),
    [members, activeWorkspace?.ownerId]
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
        loadUnknown: noLoadUids.has(m.uid) && !inWorkCounts.has(m.uid),
      })),
    [technicians, deskByUid, blockReasonFor, scheduleByUid, todayKey, noLoadUids, inWorkCounts]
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
    noLoadUids,
    todayKey,
    schedulesLoaded,
    schedulesFailed,
    retrySchedules,
    scheduleBlockReasonFor,
    blockReasonFor,
    candidatesFor,
    randomPoolFor,
    drawPoolOf,
    orderCounts,
    drawRandom,
  };
}
