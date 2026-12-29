import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { CalendarClock, Clock3, Copy, ExternalLink, Hand, Inbox, Link2, Pencil, Phone, Plus, Trash2, Undo2, UserCheck, Users, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IssueOrderDialog, type IssueOrderForm } from "@/components/orders/IssueOrderDialog";
import { OsDeskIssueDialog } from "@/components/orders/OsDeskIssueDialog";
import { FinIssueDialog, type FinOrderExtra } from "@/components/orders/FinIssueDialog";
import { finTaken, orderStatusLabel, sheetTag } from "@/components/orders/beta/orderBits";
import { useSendOsRowToExchange } from "@/hooks/useSendOsRowToExchange";
import { osNickLabel } from "@/services/memberService";
import { issueFinDealFromDesk } from "@/services/rows/finDeskIssue";
import { settleDeskRowOrder } from "@/services/rows/osExchange";
import { addOsDeskOrderRow, fetchOsDeskTabRows, openOsDeskCurrentTab } from "@/services/rows/osDeskIssue";
import { deskOrderExtraCells } from "@/utils/osDeskOrder";
import { paymentMethodsOf } from "@/utils/payment";
import { finOnlyOf } from "@/services/periodService";
import { DEFAULT_STATUS_OPTIONS, ensureApprovalStatus, ensureDoneStatus } from "@/utils/columnOptions";
import { AssignOrderDialog } from "@/components/orders/AssignOrderDialog";
import { RandomWheelDialog, type WheelCandidate } from "@/components/orders/RandomWheelDialog";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { bigOrderRowKey, noteBigQueuePick, useBigOrderQueue } from "@/services/bigOrderQueueService";
import { useUrlState } from "@/hooks/useUrlState";
import { deskFromLocation, deskHref, deskNavState, deskRowHref } from "@/utils/deskLinks";
import { useCurrentPeriodKey, useFinIssue, useFinOnly } from "@/hooks/useCurrentPeriodKey";
import { useOrderAssignment, type RandomRequest } from "@/hooks/useOrderAssignment";
import { RandomModeChooser } from "@/components/orders/RandomModeChooser";
import { OrdersBeta } from "@/components/orders/beta/OrdersBeta";
import type { OrdersBetaModel } from "@/components/orders/beta/types";
import { useUiBeta } from "@/config/uiBeta";
import {
  assignOrder,
  OrderAlreadyIssuedError,
  countOrdersWithStatus,
  createOrder,
  deleteOrder,
  editOrder,
  reissueOrder,
  removeOrderDeskRow,
  fetchOrder,
  fetchOrderHistoryPage,
  isHistoryOrderStatus,
  setOrderCancelled,
  setOrderClaim,
  setOrderClaimFor,
  setOrderClaimScope,
  subscribeOrders,
  type CreateOrderInput,
  type OrderHistoryCursor,
  takeOrderToDesk,
  unassignOrder,
  type HistoryOrderStatus,
  type OrderCandidate,
  RANDOM_MODE_LABELS,
  randomPoolOf,
  randomPoolProblemOf,
} from "@/services/orderService";
import { feedOpenOrdersFromPage, releaseOpenOrdersPageFeed } from "@/services/openOrdersPulse";
import { useOrdersBackend } from "@/services/orderStore";
import {
  cancelClaimRequest,
  decideClaimRequest,
  requestClaim,
  useClaimRequests,
  type ClaimRequest,
} from "@/services/orderClaimRequestService";
import { sendNotification } from "@/services/notificationService";
import { ensureTechDesk } from "@/services/managerPageQuota";
import { ClaimRequestButton, ClaimRequestsList } from "@/components/orders/beta/ClaimRequestBits";
import { copyText } from "@/services/promptService";
import { firestoreErrorText } from "@/utils/dbError";
import { packStudioOrderNote, parseOptionalNumber, parseStudioOrderNote } from "@/utils/quickOrder";
import { displayNameOf, myDisplayName, NO_NICK_LABEL } from "@/utils/displayName";
import { isLeadRole } from "@/types/role";
import { usePersonName } from "@/hooks/usePersonName";
import { formatCurrency, formatCurrencyAlways } from "@/utils/format";
import { almatyNoonMillis, formatOrderDate, timeAgo, ymdInTimeZone } from "@/utils/date";
import { hasFullAccess } from "@/utils/permissions";
import { confirmDialog } from "@/utils/appDialog";
import { parseHttpUrl } from "@/utils/httpUrl";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { OrdersNotifyBanner } from "@/components/common/BrowserNotifySetting";
import { cn } from "@/utils/cn";
import { termLower, useSiteConfig, useTerms } from "@/config/siteTerms";
import { STUDIO_CUSTOM_FIELDS, STUDIO_WORK_TYPE_FIELD_ID, useStudioMode } from "@/config/studio";
import {
  orderClaimScope,
  scheduleStateOf,
  WORK_ORDER_CLAIM_SCOPE_LABELS,
  WORK_ORDER_URGENCY_LABELS,
  type WorkOrder,
  type WorkOrderClaimScope,
  type WorkOrderStatus,
  type WorkOrderUrgency,
} from "@/types";

// Скачивается только у Owner — см. `ownerPick`.
const OwnerPickButton = lazy(() => import("@/components/orders/OwnerPickButton"));
const TABS: WorkOrderStatus[] = ["open", "assigned", "taken", "cancelled"];
const HISTORY_TABS: HistoryOrderStatus[] = ["taken", "cancelled"];

type HistoryCounts = Record<HistoryOrderStatus, number | null>;
const UNKNOWN_HISTORY_COUNTS: HistoryCounts = { taken: null, cancelled: null };

/** История: только «В столах» и «Отменённые», без повторов, новые сверху. Свежая версия заказа побеждает. */
function mergeHistory(prev: WorkOrder[], incoming: WorkOrder[]): WorkOrder[] {
  const byId = new Map(prev.map((o) => [o.id, o]));
  for (const order of incoming) {
    if (isHistoryOrderStatus(order.status)) byId.set(order.id, order);
    else byId.delete(order.id);
  }
  return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
}

/** Счётчик чипа, пока он неизвестен (null), не трогаем — иначе «не знаем» превратилось бы в число. */
function bumpHistoryCount(counts: HistoryCounts, status: HistoryOrderStatus, delta: number): HistoryCounts {
  const current = counts[status];
  if (current === null) return counts;
  return { ...counts, [status]: Math.max(0, current + delta) };
}

/**
 * Заказ, появившийся на бирже, считается НОВЫМ, если создан не раньше чем за
 * столько до первого снимка страницы (запас на расхождение часов устройств).
 * Более старый — это заказ, который вернули из отменённых.
 */
const NEW_ORDER_SLACK_MS = 5 * 60_000;

/** «YYYY-MM-DD» из поля даты → полдень этого дня по Алматы (или null). */
function deadlineMillis(raw: string): number | null {
  if (!raw) return null;
  const [y, m, d] = raw.split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  const ms = almatyNoonMillis(y, m - 1, d);
  return Number.isFinite(ms) ? ms : null;
}

/** «Нейтральный» ничем не помечаем — бейдж только там, где он что-то значит. */
const URGENCY_TONE: Record<Exclude<WorkOrderUrgency, "normal">, string> = {
  urgent: "border-amber-400/45 bg-amber-400/12 text-amber-200",
  fire: "border-destructive/50 bg-destructive/15 text-destructive",
};

const STATUS_TONE: Record<WorkOrderStatus, string> = {
  open: "border-primary/40 bg-primary/12 text-primary",
  assigned: "border-amber-400/40 bg-amber-400/12 text-amber-200",
  taken: "border-success/40 bg-success/12 text-success",
  cancelled: "border-border bg-muted/60 text-muted-foreground",
};

/**
 * NOVA Studio: пожелания заказа, где первая строка — «[Курсовая] Тема: …»
 * (`packStudioOrderNote`). Тип — чипом, тема — заметным текстом: по ним
 * менеджер решает, откликаться ли. Строка не в этом формате — как есть.
 */
function StudioOrderNote({ note }: { note: string }) {
  const { workType, topic, rest } = parseStudioOrderNote(note);
  if (!workType && !topic) return <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{note}</p>;
  return (
    <div className="mt-2 flex flex-col gap-1 text-sm">
      <p className="flex flex-wrap items-center gap-1.5">
        {workType && (
          <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{workType}</span>
        )}
        {topic && <span className="min-w-0 font-medium text-foreground">{topic}</span>}
      </p>
      {rest && <p className="whitespace-pre-line text-muted-foreground">{rest}</p>}
    </div>
  );
}

/**
 * «Заказы» — биржа между ОС и технарями. ОС/Тимлид/Owner выдаёт заказ,
 * технари откликаются, выдающий отдаёт заказ одному из них (или рандому),
 * назначенный забирает его в свой стол — строка заполняется сама.
 * Подписка на заказы живёт только пока открыта эта страница, и вживую —
 * только открытые и выданные. «В столах» и «Отменённые» — история: она
 * читается разово страницами по 60 при первом заходе на вкладку
 * («Показать ещё» — следующие), а числа на их чипах — серверным подсчётом.
 * Живая подписка на всю коллекцию перечитывала историю при каждом открытии
 * страницы и платила чтение за каждое изменение любого заказа (квота Spark).
 */
export default function OrdersPage() {
  const t = useTerms();
  const { profile } = useAuth();
  const permissions = usePermissions();
  // «Новый вид (бета)» — выключатель одного человека на одном устройстве.
  const beta = useUiBeta();
  const { activeWorkspace, activeWorkspaceId, members, pages, osDesks } = useWorkspace();
  // NOVA Studio (только вид): раздел называется как пункт меню («Рандом»),
  // исполнители — словом компании («менеджеры»), окно выдачи — без ОС и
  // мультфильмов. У остальных компаний слова ниже — прежние, байт в байт.
  const studio = useStudioMode();
  const site = useSiteConfig();
  const sectionTitle = studio ? (site.nav?.labels?.orders ?? t("order")) : "Заказы";
  const techMany = studio ? termLower("technician", "many", site) : "технари";
  const studioWorkTypes = useMemo(
    () =>
      studio
        ? (activeWorkspace?.customFields?.find((f) => f.id === STUDIO_WORK_TYPE_FIELD_ID)?.options ??
            STUDIO_CUSTOM_FIELDS.find((f) => f.id === STUDIO_WORK_TYPE_FIELD_ID)?.options ??
            []
          ).filter((o) => !o.inactive)
        : [],
    [studio, activeWorkspace?.customFields]
  );
  const monthKey = useCurrentPeriodKey();
  const [orders, setOrders] = useState<WorkOrder[] | null>(null);
  // Вкладка — в адресе (`?status=taken`): F5 и ссылка коллеге открывают ту же.
  const [tab, setTab] = useUrlState<WorkOrderStatus>("status", "open", { values: TABS });
  const [issueOpen, setIssueOpen] = useState(false);
  // Храним ID, а не снимок: диалог «Кому отдать» обязан видеть отклики,
  // пришедшие уже после открытия, иначе «Рандом» считает claims пустыми и
  // отдаёт заказ НЕ откликнувшемуся.
  const [assignForId, setAssignForId] = useState<string | null>(null);
  // Окно выдачи сразу в «Своей рулетке» (тост «Рандома» без откликов).
  const [assignCustom, setAssignCustom] = useState(false);
  /**
   * Барабан «Рандома». Победитель и пул фиксируются В МОМЕНТ броска и живут
   * здесь: заказ во время вращения уже уезжает в `assigned`, и пересчёт
   * кандидатов по живому снимку опустошил бы колесо на середине.
   */
  const [wheel, setWheel] = useState<{ order: WorkOrder; pool: WheelCandidate[]; winner: OrderCandidate; among: string | null } | null>(null);
  /** Барабаны, закрытые раньше ответа базы: окна уже нет — итог записи покажет тост. */
  const wheelsClosedEarly = useRef(new WeakSet<object>());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ordersError, setOrdersError] = useState(false);
  /** Список заказов подтверждён сервером (не снимок из кэша на диске). */
  const [ordersSynced, setOrdersSynced] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  /**
   * Заказы, ушедшие с биржи, пока страница открыта: "pending" — узнаём куда,
   * null — удалён. По ним панель заказа не держит кнопок вчерашнего состояния.
   */
  const [leftLive, setLeftLive] = useState<ReadonlyMap<string, WorkOrder | null | "pending">>(() => new Map());
  /** История («В столах» + «Отменённые»); null — ещё не читали. */
  const [history, setHistory] = useState<WorkOrder[] | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  /** Текст отказа первой страницы истории — с кодом, чтобы было видно, что сломалось. */
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyCounts, setHistoryCounts] = useState<HistoryCounts>(UNKNOWN_HISTORY_COUNTS);
  const [historyCountsTick, setHistoryCountsTick] = useState(0);
  /** Для колбэков подписки: она живёт долго и иначе видела бы историю своего первого рендера. */
  const historyRef = useRef<WorkOrder[] | null>(null);
  historyRef.current = history;
  const historyCursorRef = useRef<OrderHistoryCursor | null>(null);
  /** Поколение истории: после смены workspace старые ответы не должны лечь в новую историю. */
  const historyGenRef = useRef(0);
  // Где биржа: Supabase или Firestore; сменилось (SQL накатили) — переподписка
  // и история заново.
  const ordersBackend = useOrdersBackend(activeWorkspaceId);

  const uid = profile?.uid ?? "";
  const myName = myDisplayName(profile, members);
  // Кто выдал / кому отдан — по нику участника сейчас, а не строкой в заказе.
  const nameOf = usePersonName();
  const canIssue = permissions.isResolved && (hasFullAccess(permissions.role) || permissions.hasRole("os"));
  // Порог и очередь «300к+» — чтобы выдача (и «Рандом») считали крупные заказы.
  useBigOrderQueue(activeWorkspaceId, canIssue);
  // ОС выдаёт ТОЛЬКО со своего стола (просьба Nurba 24.09.2026): «Выдать
  // заказ» у него — выбор строки стола ОС, а заказ, которого на столе нет,
  // сначала ложится на стол («Новый заказ»). Руководство без роли ОС выдаёт
  // по-старому; Owner/Тимлид + ОС — со стола, а «Выдать без стола» — ссылкой.
  const deskIssuer = canIssue && permissions.hasRole("os");
  const [deskIssueOpen, setDeskIssueOpen] = useState(false);
  const [deskNewOpen, setDeskNewOpen] = useState(false);
  const finOnly = useFinOnly();
  // Заказ выбирают из Google-таблицы — и до месяца, с которого столы ведут только по ней.
  const finIssue = useFinIssue() && !studio && canIssue;
  // Своя «Своя» у ОС ещё есть. Форму «Новый заказ», открытую до полуночи, не закрываем: вписанное пропало бы.
  const deskWindows = deskIssuer && (!finOnly || !finIssue || deskNewOpen);
  const [finIssueOpen, setFinIssueOpen] = useState(false);
  /** Сделка, на которой в Финстоле нажали «На „Заказы“». */
  const [finKey, setFinKey] = useState<string | null>(null);
  /** Заказ, который сейчас правят («Изменить»); правка и перевыдача — только у заказов в Supabase. */
  const [editId, setEditId] = useState<string | null>(null);
  const sbOrders = ordersBackend === "supabase";
  const openIssue = useCallback(() => {
    if (finIssue) {
      setFinKey(null);
      setFinIssueOpen(true);
    } else if (deskIssuer) setDeskIssueOpen(true);
    else setIssueOpen(true);
  }, [finIssue, deskIssuer]);
  // Палитра Ctrl+K и нижняя панель шлют «Новый заказ» на /orders#new: открываем
  // диалог выдачи и стираем хэш, чтобы F5 не открывал его снова.
  const location = useLocation();
  const navigate = useNavigate();
  /** «Назад» со стола — на этот же адрес: та же вкладка заказов, а не всегда «В столах». */
  const backHere = deskNavState({ ...deskFromLocation(location), label: sectionTitle });
  useEffect(() => {
    if (location.hash !== "#new" || !canIssue) return;
    openIssue();
    navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  }, [location.hash, location.pathname, location.search, canIssue, navigate, openIssue]);
  // Со сделки в Финстоле: её ключ — в состоянии перехода (в адресе были бы имя
  // и номер клиента). Стираем сразу, чтобы F5 и «Назад» не открывали окно снова.
  useEffect(() => {
    const { finIssue: key, ...rest } = (location.state ?? {}) as { finIssue?: unknown };
    if (typeof key !== "string" || !finIssue) return;
    setFinKey(key);
    setFinIssueOpen(true);
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: Object.keys(rest).length > 0 ? rest : null });
  }, [location.state, location.pathname, location.search, finIssue, navigate]);
  const fullAccess = permissions.isResolved && hasFullAccess(permissions.role);
  const myMembership = useMemo(() => members.find((m) => m.uid === uid) ?? null, [members, uid]);
  const myDesk = useMemo(() => pages.find((p) => p.responsibleUserId === uid) ?? null, [pages, uid]);
  // Откликаются технари и Owner со своим столом (его стол — стол технаря):
  // Owner без стола заказы только выдаёт, и кнопка на каждой карточке была бы мусором.
  const canClaim =
    permissions.isResolved && (permissions.hasRole("manager") || (permissions.actsAsOwner && Boolean(myDesk)));
  // Свой стол «только для Owner»: строку в него пишет только Owner.
  const myDeskClosed = Boolean(myDesk?.ownerOnly) && !permissions.actsAsOwner;

  const osOptions = activeWorkspace?.responsibleOptions ?? [];
  /** Свой ник ОС: подставляется по умолчанию, но список открыт — можно выставить на любого. */
  const myOs = useMemo(
    () => (myMembership?.osNickValue ? (osOptions.find((o) => o.value === myMembership.osNickValue) ?? { value: myMembership.osNickValue, label: myMembership.osNick ?? myMembership.osNickValue, color: "0 0% 50%" }) : null),
    [myMembership?.osNickValue, myMembership?.osNick, osOptions]
  );

  // График и загрузка столов — для запретов на отклик: «сегодня выходной» /
  // «отпросился» (всегда) и «уже есть заказ в работе» (если заказ открыт
  // только свободным), а у выдающего — для пометок и приоритета «Рандома».
  // Обе подписки живут только пока открыта эта страница (см. лимиты
  // слушателей в CLAUDE.md).
  // График и загрузка столов — для запретов на отклик и для «Кому отдать»:
  // одно место на «Заказы» и стол ОС (useOrderAssignment).
  const {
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
    candidatesFor,
    randomPoolFor,
    drawRandom,
  } = useOrderAssignment(permissions.isResolved);

  // «Запросить отклик» (SQL 20261061): только биржа в Supabase и только тем,
  // кто просит (технарь) или решает (руководство). Нет таблицы — `available`
  // false, кнопки не рисуются, канал не открыт.
  const claimRequestsState = useClaimRequests(activeWorkspaceId ?? null, sbOrders && (canClaim || fullAccess));
  const claimRequestsOn = claimRequestsState.available === true;
  const [claimRequestBusyId, setClaimRequestBusyId] = useState<string | null>(null);

  /**
   * Почему технарь не может откликнуться на ЭТОТ заказ. Заказ «в работе»
   * закрывает отклик, только пока заказ открыт «Свободным» (по умолчанию);
   * «Все» — кнопка Owner/Тимлида у заказа — пускает и занятых.
   */
  function claimBlockReasonFor(technicianUid: string, order: WorkOrder): string | null {
    // Выходной и «отпросился» отклик больше НЕ закрывают (просьба Nurba
    // 12.10.2026): человек сам решает, готов ли взять заказ в свой выходной.
    // В окне выдачи выходной по-прежнему виден пометкой (`blockReasonFor`).
    return orderClaimScope(order) === "free" && inWorkUids.has(technicianUid) ? "уже есть заказ в работе" : null;
  }

  /**
   * Кому сказать, что заказ открыли всем: занятым технарям, которые сегодня
   * на смене и ещё не откликнулись, — до этого у них стояло «Отклик закрыт».
   */
  function busyTechniciansToNotify(order: WorkOrder): string[] {
    return technicians
      .filter(
        (m) =>
          m.uid !== uid &&
          inWorkUids.has(m.uid) &&
          !order.claims[m.uid] &&
          scheduleStateOf(scheduleByUid.get(m.uid), todayKey) === "work"
      )
      .map((m) => m.uid);
  }

  async function handleClaimScope(order: WorkOrder, scope: WorkOrderClaimScope) {
    if (!activeWorkspaceId || orderClaimScope(order) === scope) return;
    await setOrderClaimScope({
      workspaceId: activeWorkspaceId,
      order,
      scope,
      actor: { uid, name: myName },
      notifyUids: scope === "all" ? busyTechniciansToNotify(order) : [],
    });
    toast.success(scope === "all" ? `«${order.client}»: откликаются все ${techMany}` : `«${order.client}»: откликаются только свободные`);
  }

  // Другой workspace — своя история: старую выбрасываем, ответы в пути отбрасываем.
  useEffect(() => {
    historyGenRef.current += 1;
    historyCursorRef.current = null;
    setHistory(null);
    setHistoryHasMore(false);
    setHistoryLoading(false);
    setHistoryError(null);
    setHistoryCounts(UNKNOWN_HISTORY_COUNTS);
    setLeftLive(new Map());
  }, [activeWorkspaceId, ordersBackend]);

  useEffect(() => {
    setOrders(null);
    setOrdersError(false);
    setOrdersSynced(false);
    if (!activeWorkspaceId || !ordersBackend) return;
    const workspaceId = activeWorkspaceId;
    /** Последний снимок, подтверждённый сервером: по разнице с ним видно, кто ушёл с биржи и кто пришёл. */
    let baseline: Map<string, WorkOrder> | null = null;
    let baselineAt = 0;

    /**
     * Заказ ушёл с биржи — забрали в стол, отменили или удалили. Куда именно,
     * подписка не говорит (она видит только живые), поэтому один разовый
     * `getDoc`: одно чтение вместо перечитывания всей истории.
     */
    function onLeftLive(order: WorkOrder) {
      const gen = historyGenRef.current;
      setLeftLive((prev) => new Map(prev).set(order.id, "pending"));
      fetchOrder(workspaceId, order.id).then(
        (fresh) => {
          if (gen !== historyGenRef.current) return;
          // Вернулся на биржу, пока ждали ответ, — живой снимок свежее.
          setLeftLive((prev) => (prev.has(order.id) ? new Map(prev).set(order.id, fresh) : prev));
          if (!fresh || !isHistoryOrderStatus(fresh.status)) return;
          const status = fresh.status;
          setHistoryCounts((counts) => bumpHistoryCount(counts, status, 1));
          setHistory((prev) => (prev === null ? prev : mergeHistory(prev, [fresh])));
        },
        (error) => console.error("fetchOrder failed:", error)
      );
    }

    /** Заказ появился на бирже: новый — историю не трогает, вернули из отменённых — убираем оттуда. */
    function onEnteredLive(order: WorkOrder) {
      setLeftLive((prev) => {
        if (!prev.has(order.id)) return prev;
        const next = new Map(prev);
        next.delete(order.id);
        return next;
      });
      const was = historyRef.current?.find((o) => o.id === order.id);
      if (was) {
        setHistory((prev) => (prev === null ? prev : prev.filter((o) => o.id !== order.id)));
        if (isHistoryOrderStatus(was.status)) {
          const status = was.status;
          setHistoryCounts((counts) => bumpHistoryCount(counts, status, -1));
        }
        return;
      }
      // Старый заказ вернули на биржу, а в прочитанной истории его нет —
      // откуда он пришёл, не знаем: пересчитываем чипы (два агрегата).
      if (order.createdAt < baselineAt - NEW_ORDER_SLACK_MS) setHistoryCountsTick((tick) => tick + 1);
    }

    const unsubscribe = subscribeOrders(
      workspaceId,
      (rows, fromCache) => {
        setOrdersError(false);
        setOrders(rows);
        setOrdersSynced(!fromCache);
        // Первый снимок может прийти из кэша и не знать о части заказов —
        // «ушёл с биржи» по нему было бы ложным. Считаем только по снимкам,
        // подтверждённым сервером.
        if (fromCache) return;
        // Зелёный пункт «Заказы» кормим отсюда: свой слушатель ему, пока
        // страница открыта, не нужен.
        feedOpenOrdersFromPage(workspaceId, rows.filter((o) => o.status === "open").length);
        const next = new Map(rows.map((o) => [o.id, o]));
        const prev = baseline;
        baseline = next;
        if (!prev) {
          baselineAt = Date.now();
          return;
        }
        for (const [id, order] of prev) if (!next.has(id)) onLeftLive(order);
        for (const [id, order] of next) if (!prev.has(id)) onEnteredLive(order);
      },
      (error) => {
        // Отказ в чтении НЕЛЬЗЯ отдавать как «заказов нет» (см. «Критические
        // уроки» в CLAUDE.md): пустой экран с кнопкой «Выдать заказ»
        // неотличим от пустой биржи, и ОС выдаёт дубль. onSnapshot после
        // ошибки сам не переподключается — нужен явный повтор.
        console.error("subscribeOrders failed:", error);
        releaseOpenOrdersPageFeed(workspaceId);
        setOrdersError(true);
      },
      ordersBackend
    );
    return () => {
      unsubscribe();
      releaseOpenOrdersPageFeed(workspaceId);
    };
  }, [activeWorkspaceId, reloadKey, ordersBackend]);

  // Числа на чипах истории — агрегатом на сервере (одно чтение на тысячу
  // заказов), а не чтением самих заказов. Дальше их двигают переходы на бирже.
  useEffect(() => {
    if (!activeWorkspaceId || !ordersBackend) return;
    const workspaceId = activeWorkspaceId;
    let cancelled = false;
    for (const status of HISTORY_TABS) {
      countOrdersWithStatus(workspaceId, status).then(
        (count) => {
          if (!cancelled) setHistoryCounts((counts) => ({ ...counts, [status]: count }));
        },
        (error) => console.error(`countOrdersWithStatus(${status}) failed:`, error)
      );
    }
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, historyCountsTick, ordersBackend]);

  const historyTab = isHistoryOrderStatus(tab);

  async function loadHistory(more: boolean) {
    if (!activeWorkspaceId) return;
    const workspaceId = activeWorkspaceId;
    const gen = historyGenRef.current;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const page = await fetchOrderHistoryPage(workspaceId, more ? historyCursorRef.current : null);
      if (gen !== historyGenRef.current) return;
      historyCursorRef.current = page.cursor;
      setHistoryHasMore(page.hasMore);
      setHistory((prev) => mergeHistory(more ? (prev ?? []) : [], page.orders));
    } catch (error) {
      if (gen !== historyGenRef.current) return;
      console.error("fetchOrderHistoryPage failed:", error);
      const text = firestoreErrorText(error, "Не удалось загрузить заказы");
      // Уже показанный список не прячем из-за неудачного «Показать ещё».
      if (more) toast.error(text);
      else setHistoryError(text);
    } finally {
      if (gen === historyGenRef.current) setHistoryLoading(false);
    }
  }

  // История читается, только когда на её вкладку зашли, и один раз.
  useEffect(() => {
    if (historyTab && history === null && !historyLoading && historyError === null) void loadHistory(false);
    // loadHistory пересоздаётся каждый рендер — в зависимостях он зациклил бы чтение.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyTab, history, historyLoading, historyError, activeWorkspaceId]);

  const counts = useMemo(() => {
    const c: Record<WorkOrderStatus, number | null> = { open: 0, assigned: 0, ...historyCounts };
    for (const o of orders ?? []) if (o.status === "open" || o.status === "assigned") c[o.status] = (c[o.status] ?? 0) + 1;
    return c;
  }, [orders, historyCounts]);
  const visible = useMemo(
    () => (historyTab ? (history ?? []) : (orders ?? [])).filter((o) => o.status === tab),
    [orders, history, historyTab, tab]
  );
  /** Живой заказ для диалога — он переживает отклики, выдачу и отмену. */
  const assignFor = useMemo(() => (assignForId ? ((orders ?? []).find((o) => o.id === assignForId) ?? null) : null), [orders, assignForId]);

  /**
   * Куда ведёт «открыть стол» у взятого заказа: сразу на вкладку и строку, а у
   * выданного без строки (столы в Google-таблице) — на стол технаря. Только
   * тому, кто стол реально откроет: ОС и чужой технарь упирались в «нет
   * доступа» — выглядело поломкой.
   */
  function takenDeskHref(order: WorkOrder): string | null {
    if (order.status !== "taken") return null;
    const page = pages.find((p) => (finTaken(order) ? p.responsibleUserId === order.assignedUid : p.id === order.takenPageId) && permissions.canAccessPage(p));
    if (!page) return null;
    // Без вкладки в адресе: с ней стол открыл бы «Свою», а заказ — в Финстоле.
    if (finTaken(order)) return deskHref(page.id);
    return order.takenRowId ? deskRowHref(page.id, order.takenSubPageId, order.takenRowId) : deskHref(page.id, order.takenSubPageId);
  }

  /**
   * Выходной и «отпросился» снимает ТОЛЬКО руководство: график — документ
   * Тимлида, и кнопки «вышел на смену» у человека больше нет — поэтому у
   * такого запрета есть ссылка «попросить отметку». «Заказ в работе»
   * снимает кнопка «Все» у заказа.
   */
  // График отклик больше не закрывает — ссылка «попросить отметку» у заказа не нужна.
  const myScheduleBlock: string | null = null;

  /** true — сделано; false — отказ базы или человек передумал (`fn` вернула false). */
  async function withBusy(id: string, fn: () => Promise<void | false>, fail: string): Promise<boolean> {
    setBusyId(id);
    try {
      return (await fn()) !== false;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : fail);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  /** Заказ из полей формы; `extra` — чего в форме нет (сделка таблицы, выбранный ОС). */
  async function createFromForm(form: IssueOrderForm, extra: Partial<CreateOrderInput> = {}): Promise<WorkOrder> {
    if (!activeWorkspaceId || !profile) throw new Error("Вы вышли из аккаунта — войдите снова");
    const os = osOptions.find((o) => o.value === form.osValue) ?? (form.osValue === myOs?.value ? myOs : null);
    return createOrder({
      workspaceId: activeWorkspaceId,
      client: form.client,
      phone: form.phone,
      link: form.link,
      // Полдень по Алматы, как все календарные даты в проекте: строка
      // «2026-10-01T00:00:00» читается как ЛОКАЛЬНОЕ время устройства, и у
      // ОС в другом часовом поясе и бейдж, и ячейка в столе показывали день назад.
      deadline: deadlineMillis(form.deadline),
      urgency: form.urgency,
      price: parseOptionalNumber(form.price),
      persons: parseOptionalNumber(form.persons),
      minutes: parseOptionalNumber(form.minutes),
      // Студия: у заказа нет полей «Тип работы» и «Тема» (их набор держит
      // база) — они едут первой строкой пожеланий и при заезде в стол
      // раскладываются по своим столбцам (`takeOrderToDesk`). Поля пусты
      // (не студия) — пожелания как были.
      note: form.workType || form.topic ? packStudioOrderNote(form.workType, form.topic, form.note) : form.note,
      osValue: os?.value ?? "",
      osLabel: os?.label ?? "",
      createdBy: profile.uid,
      createdByName: myName,
      technicianUids: technicians.map((m) => m.uid).filter((id) => id !== profile.uid),
      ...extra,
    });
  }

  async function handleIssue(form: IssueOrderForm) {
    if (!activeWorkspaceId || !profile) return;
    try {
      await createFromForm(form);
      setTab("open");
      toast.success("Заказ выдан", { description: studio ? `${t("technician")} получили уведомление.` : "Технари получили уведомление." });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось выдать заказ");
      throw error;
    }
  }

  const sendOsRowToExchange = useSendOsRowToExchange();
  /**
   * Заказы, открытые или отданные сейчас: строка стола с таким `orderId` уже
   * на «Заказах». Пока список читается (или не прочитался) — null: такие
   * строки не предлагаем, иначе заказ выставился бы второй раз.
   */
  const liveOrderIds = useMemo(
    () =>
      orders === null || ordersError || !ordersSynced
        ? null
        : new Set(orders.filter((o) => o.status === "open" || o.status === "assigned").map((o) => o.id)),
    [orders, ordersError, ordersSynced]
  );

  /** Строки столов ОС, чей заказ сейчас на «Заказах», — и без метки `orderId` на строке. */
  const liveRowIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of orders ?? []) if (o.osSource) ids.add(o.osSource.rowId);
    return ids;
  }, [orders]);
  /** «Новый заказ» лёг на стол, а на «Заказы» не ушёл — окно выдачи перечитывает стол. */
  const [deskReloadKey, setDeskReloadKey] = useState(0);

  /** «Новый заказ» у ОС: строкой на свой стол ОС, оттуда — на «Заказы». */
  async function handleDeskNewOrder(form: IssueOrderForm) {
    if (!activeWorkspaceId || !profile) return;
    // Месяц сменился при открытой форме: строк на столе больше нет — сразу на «Заказы».
    if (finOnlyOf(activeWorkspaceId)) {
      const sum = (parseOptionalNumber(form.price) ?? 0) + (parseOptionalNumber(form.upsell ?? "") ?? 0);
      await handleIssue({ ...form, price: sum > 0 ? String(sum) : "" });
      return;
    }
    let placed: Parameters<typeof settleDeskRowOrder>[0] | null = null;
    const statusOptions = ensureApprovalStatus(ensureDoneStatus(activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS));
    const onExchange = () => {
      setTab("open");
      setDeskIssueOpen(false);
      toast.success(`${form.client.trim() || "Заказ"} — на «Заказах»`, {
        description: "Заказ лёг и на ваш стол ОС. Технари получили уведомление.",
      });
    };
    try {
      const tab = await openOsDeskCurrentTab({
        workspaceId: activeWorkspaceId,
        uid: profile.uid,
        name: osNickLabel(myMembership ?? undefined, osOptions) ?? myName,
        osDesks,
        createIfMissing: true,
      });
      if (!tab) throw new Error("Стол ОС не открылся");
      const rows = await fetchOsDeskTabRows(tab);
      const row = await addOsDeskOrderRow({
        tab,
        rows,
        order: {
          client: form.client,
          phone: form.phone,
          price: form.price,
          link: form.link,
          note: form.note,
          persons: parseOptionalNumber(form.persons),
          minutes: parseOptionalNumber(form.minutes),
          deadline: deadlineMillis(form.deadline),
        },
        statusOptions,
        // Апсейл и способы оплаты — как в форме стола ОС: на «Заказы» уйдёт
        // «Итого» за вычетом комиссии (`sendOsRowToExchange` считает по строке).
        extraCells: deskOrderExtraCells(form, tab.keys, paymentMethodsOf(activeWorkspace), tab.columns),
      });
      placed = { workspaceId: activeWorkspaceId, pageId: tab.page.id, tabId: tab.tabId, row, keys: tab.keys, statusOptions };
      await sendOsRowToExchange({ row, pageId: tab.page.id, tabId: tab.tabId, keys: tab.keys, urgency: form.urgency });
    } catch (error) {
      if (!placed) {
        toast.error(firestoreErrorText(error, error instanceof Error ? error.message : "Не удалось завести заказ"));
        throw error;
      }
      // Строка уже на столе: форму закрываем (ошибку дальше не бросаем), иначе
      // второе «Выдать» положило бы вторую строку с той же суммой. Заказ мог
      // лечь и на «Заказы» — оборвался только ответ: тогда всё получилось.
      const landed = await settleDeskRowOrder(placed);
      if (!landed) {
        toast.error("Заказ лёг на ваш стол ОС, но на «Заказы» не ушёл — выдайте его со стола", {
          description: firestoreErrorText(error, error instanceof Error ? error.message : ""),
        });
        setDeskReloadKey((n) => n + 1);
        return;
      }
    }
    onExchange();
  }

  /** Сделка из финки (или вписанная там вручную) — на «Заказы». */
  async function createFromFin(form: IssueOrderForm, { forQueue, ownNew, os, sheetSource, id }: FinOrderExtra): Promise<WorkOrder> {
    if (!ownNew || !sheetSource || !activeWorkspaceId || !profile || finOnlyOf(activeWorkspaceId)) {
      return createFromForm(form, {
        id,
        sheetSource,
        ...(os ? { osValue: os.value, osLabel: os.label } : {}),
        ...(forQueue ? { technicianUids: [] } : {}),
      });
    }
    return issueFinDealFromDesk({
      workspaceId: activeWorkspaceId,
      uid: profile.uid,
      name: osNickLabel(myMembership ?? undefined, osOptions) ?? myName,
      osDesks,
      statusOptions: ensureApprovalStatus(ensureDoneStatus(activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS)),
      live: { orderIds: liveOrderIds, rowIds: liveRowIds },
      id,
      source: sheetSource,
      order: {
        client: form.client,
        phone: form.phone,
        price: form.price,
        link: form.link,
        note: form.note,
        persons: parseOptionalNumber(form.persons),
        minutes: parseOptionalNumber(form.minutes),
        deadline: deadlineMillis(form.deadline),
      },
      send: (row) => sendOsRowToExchange({ ...row, urgency: form.urgency, sheetSource, id, silent: forQueue }),
    });
  }

  async function handleAssign(order: WorkOrder, candidate: Pick<OrderCandidate, "uid" | "name">, opts: { silent?: boolean } = {}) {
    if (!activeWorkspaceId || !profile) return;
    let delivery: Awaited<ReturnType<typeof assignOrder>> = null;
    try {
      delivery = await assignOrder({ workspaceId: activeWorkspaceId, order, technician: { uid: candidate.uid, name: candidate.name }, actorUid: profile.uid, actorName: myName });
    } catch (error) {
      // Кто-то выдал раньше (или заказ отменили): «Заказ уже выдан: <имя>».
      // Тост — и ошибка дальше, в окно выдачи / барабан.
      if (error instanceof OrderAlreadyIssuedError) toast.error(error.message);
      throw error;
    }
    // Крупный заказ («300к+»): +1 к счётчику получившего — и при «Рандоме» тоже.
    noteBigQueuePick(
      activeWorkspaceId,
      candidate.uid,
      order.price ?? null,
      order.osSource ? bigOrderRowKey(order.osSource.pageId, order.osSource.rowId) : `order:${order.id}`,
    );
    // У барабана результат написан прямо на экране — тост поверх него лишний.
    if (opts.silent) return;
    if (delivery?.fin) {
      toast.success(`Заказ выдан: ${candidate.name}`, {
        description: `Впишите ${order.sheetSource ? "технаря" : "заказ и технаря"} в Google-таблицу — сама она не узнает.`,
      });
    } else {
      toast.success(
        delivery?.state === "delivered" || delivery?.state === "already" ? `${candidate.name}: заказ уже в столе` : `Заказ выдан: ${candidate.name}`,
        order.sheetSource ? { description: "Впишите технаря в Google-таблицу — сама она не узнает." } : undefined
      );
    }
  }

  /** `fromDialog` — ошибка уходит в окно выдачи, иначе (карточка) — тостом. */
  async function handleRandom(order: WorkOrder, request: RandomRequest, fromDialog = false) {
    let draw: Awaited<ReturnType<typeof drawRandom>>;
    try {
      draw = await drawRandom(order, request);
    } catch (error) {
      const text = error instanceof Error ? error.message : "Не удалось крутить барабан";
      if (fromDialog) throw new Error(text);
      toast.error(text);
      return;
    }
    if (!draw.ok) {
      if (fromDialog) throw new Error(draw.reason);
      // С карточки: откликов нет — сразу предложить «Свою рулетку».
      toast.error(draw.reason, {
        action: {
          label: "Своя рулетка",
          onClick: () => {
            setAssignCustom(true);
            setAssignForId(order.id);
          },
        },
      });
      return;
    }
    // Дальше показывает барабан — он же и запишет выдачу, параллельно вращению.
    setWheel({
      order,
      pool: draw.pool,
      winner: draw.winner,
      among: draw.mode === "custom" ? "своя рулетка" : RANDOM_MODE_LABELS[draw.mode].among,
    });
  }

  async function handleTake(order: WorkOrder): Promise<boolean> {
    if (!activeWorkspaceId || !profile || !myDesk || myDeskClosed) return false;
    return withBusy(
      order.id,
      async () => {
        const row = await takeOrderToDesk({ workspaceId: activeWorkspaceId, order, page: myDesk, workspace: activeWorkspace, members, monthKey, me: { uid: profile.uid, name: myName } });
        toast.success(row ? "Заказ в столе" : "Заказ ваш", { description: row ? `Строка добавлена в «${myDesk.name}».` : "Он наверху в вашем Финстоле." });
      },
      "Не удалось забрать заказ"
    );
  }

  // ── Действия карточки заказа. Вынесены из разметки без изменений логики:
  // их зовут и прежний вид, и новый (бета, `components/orders/beta`). ──

  /** Свой отклик: поставить / отозвать. */
  function handleToggleClaim(order: WorkOrder, claimed: boolean) {
    void withBusy(
      order.id,
      async () => {
        if (!activeWorkspaceId) return;
        await setOrderClaim(activeWorkspaceId, order, { uid, name: myName }, !claimed);
      },
      "Не удалось откликнуться"
    );
  }

  /** Руководство снимает чужой отклик (с подтверждением). `name` — уже подпись человека. */
  async function handleUnclaimFor(order: WorkOrder, who: { uid: string; name: string }) {
    if (!activeWorkspaceId) return;
    const name = who.name;
    if (
      !(await confirmDialog({
        title: `Снять отклик ${name}?`,
        description: `Отклик на заказ «${order.client}» уберётся, ${studio ? "менеджер" : "технарь"} получит уведомление и сможет откликнуться снова.`,
        confirmLabel: "Снять отклик",
      }))
    )
      return;
    void withBusy(
      order.id,
      () => setOrderClaimFor(activeWorkspaceId, order, { uid: who.uid, name }, { uid, name: myName }, false),
      "Не удалось снять отклик"
    );
  }

  /** Руководство ставит отклик за технаря. */
  function handleClaimFor(order: WorkOrder, who: { uid: string; name: string }) {
    if (!activeWorkspaceId) return;
    void withBusy(
      order.id,
      () => setOrderClaimFor(activeWorkspaceId, order, { uid: who.uid, name: who.name }, { uid, name: myName }, true),
      "Не удалось поставить отклик"
    );
  }

  // ── «Запросить отклик» ──

  /** Мой ожидающий запрос на этот заказ. */
  function myClaimRequestFor(order: WorkOrder): ClaimRequest | null {
    return claimRequestsState.requests.find((r) => r.orderId === order.id && r.techUid === uid && r.status === "pending") ?? null;
  }

  /**
   * Ожидающие запросы ОТКРЫТОГО заказа для руководства. У выданного/закрытого
   * они неактуальны и не показываются; у кого отклик уже есть — тоже.
   */
  function claimRequestsForOrder(order: WorkOrder): ClaimRequest[] {
    if (order.status !== "open") return [];
    return claimRequestsState.requests.filter((r) => r.orderId === order.id && r.status === "pending" && !order.claims[r.techUid]);
  }

  async function withClaimRequestBusy(key: string, fn: () => Promise<void>, fail: string) {
    setClaimRequestBusyId(key);
    try {
      await fn();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : fail);
    } finally {
      setClaimRequestBusyId(null);
      claimRequestsState.refresh();
    }
  }

  /** Технарь с заказом в работе просит руководство откликнуть его. */
  function handleRequestClaim(order: WorkOrder) {
    if (!activeWorkspaceId) return;
    const workspaceId = activeWorkspaceId;
    void withClaimRequestBusy(
      `order:${order.id}`,
      async () => {
        await requestClaim(workspaceId, order.id, myName);
        toast.success("Запрос отправлен руководству");
        // Без уведомления руководству (просьба Nurba 10.12.2026): запрос виден на «Заказах».
      },
      "Не удалось отправить запрос"
    );
  }

  function handleCancelClaimRequest(request: ClaimRequest) {
    if (!activeWorkspaceId) return;
    const workspaceId = activeWorkspaceId;
    void withClaimRequestBusy(request.id, () => cancelClaimRequest(workspaceId, request.id), "Не удалось отменить запрос");
  }

  /** Руководство: принять (= «Отклик за технаря») или отклонить. */
  function handleDecideClaimRequest(request: ClaimRequest, approve: boolean) {
    if (!activeWorkspaceId) return;
    const workspaceId = activeWorkspaceId;
    void withClaimRequestBusy(
      request.id,
      async () => {
        await decideClaimRequest(workspaceId, request.id, approve);
        const name = nameOf(request.techUid, request.techName);
        toast.success(approve ? `${name}: отклик поставлен` : `${name}: запрос отклонён`);
      },
      approve ? "Не удалось принять запрос" : "Не удалось отклонить запрос"
    );
  }

  function claimRequestBusy(request: ClaimRequest) {
    return claimRequestBusyId === request.id || claimRequestBusyId === `order:${request.orderId}`;
  }

  function handleClaimScopeClick(order: WorkOrder, scope: WorkOrderClaimScope) {
    void withBusy(order.id, () => handleClaimScope(order, scope), "Не удалось переключить");
  }

  /** Пулы «Рандома» для выбора режима на карточке — считаются в момент раскрытия. */
  function randomStatsOf(order: WorkOrder) {
    const candidates = candidatesFor(order);
    const scope = orderClaimScope(order);
    const stat = (mode: "claimed" | "free") => ({
      count: randomPoolOf(candidates, mode, scope).length,
      reason: randomPoolProblemOf(candidates, mode, scope),
    });
    return { claimed: stat("claimed"), free: stat("free") };
  }

  function handleRandomPick(order: WorkOrder, mode: "claimed" | "free") {
    void withBusy(order.id, () => handleRandom(order, { mode }), "Не удалось выдать");
  }

  function handleUnassign(order: WorkOrder) {
    void withBusy(order.id, () => (activeWorkspaceId ? unassignOrder(activeWorkspaceId, order, { uid, name: myName }) : Promise.resolve()), "Не удалось отозвать");
  }

  async function handleCancel(order: WorkOrder): Promise<boolean> {
    if (!activeWorkspaceId) return false;
    // У выданного заказа технарь мог уже начать заезд:
    // строка в его столе останется, убрать её мы не
    // можем — в чужой стол пишет только он сам.
    if (
      order.status === "assigned" &&
      !(await confirmDialog({
        title: `Отменить заказ «${order.client}»?`,
        description: `Заказ уже выдан${order.assignedName ? ` (${nameOf(order.assignedUid, order.assignedName)})` : ""}. ${
          finOnly
            ? "Если технарь уже вписан в Google-таблицу — сотрите его там сами."
            : `Если он успел приехать в стол, строку оттуда уберёт только сам ${studio ? "менеджер" : "технарь"}.`
        }`,
      }))
    )
      return false;
    return withBusy(
      order.id,
      async () => {
        await setOrderCancelled(activeWorkspaceId, order, true);
        toast.success("Заказ отменён", {
          // Прежнего исполнителя база при возврате не помнит — говорим сразу.
          description: order.status === "assigned" ? "Если вернуть, он станет «Открыт» — выдать нужно будет заново." : undefined,
          action: { label: "Вернуть", onClick: () => handleRestore(order) },
          duration: 8000,
        });
      },
      "Не удалось отменить"
    );
  }

  function handleRestore(order: WorkOrder) {
    void withBusy(order.id, () => (activeWorkspaceId ? setOrderCancelled(activeWorkspaceId, order, false) : Promise.resolve()), "Не удалось вернуть");
  }

  async function handleReissue(order: WorkOrder) {
    if (!activeWorkspaceId || !profile) return;
    const tech = order.assignedName ? ` (${nameOf(order.assignedUid, order.assignedName)})` : "";
    if (
      !(await confirmDialog({
        title: `Перевыдать заказ «${order.client}»?`,
        description: finTaken(order)
          ? `Заказ вернётся в открытые, технари откликнутся заново. Если технарь${tech} уже вписан в Google-таблицу — сотрите его там сами.`
          : `Заказ вернётся в открытые, технари откликнутся заново. Строка в столе${tech} удалится вместе со всем, что в неё внесли.`,
        confirmLabel: "Перевыдать",
      }))
    )
      return;
    void withBusy(
      order.id,
      async () => {
        await reissueOrder({
          workspaceId: activeWorkspaceId,
          order,
          actor: { uid: profile.uid, name: myName },
          technicianUids: technicians.map((m) => m.uid),
        });
        setHistory((prev) => (prev === null ? prev : prev.filter((o) => o.id !== order.id)));
        setHistoryCounts((c) => bumpHistoryCount(c, "taken", -1));
        setTab("open");
        toast.success("Заказ снова открыт", { description: "Технари получили уведомление." });
      },
      "Не удалось перевыдать"
    );
  }

  async function handleDelete(order: WorkOrder): Promise<boolean> {
    if (!activeWorkspaceId) return false;
    const inDesk = Boolean(order.takenPageId);
    if (
      !(await confirmDialog({
        title: `Удалить заказ «${order.client}»?`,
        description: finTaken(order)
          ? `Заказ уже у технаря${order.assignedName ? ` (${nameOf(order.assignedUid, order.assignedName)})` : ""} — сообщите ему сами. Если он вписан в Google-таблицу, сотрите его там.`
          : inDesk
            ? (studio ? "Строка в столе менеджера удалится вместе с ним." : "Строка в столе технаря удалится вместе с ним.")
            : undefined,
        destructive: true,
      }))
    )
      return false;
    return withBusy(
      order.id,
      async () => {
        // Сначала строка у технаря, потом заказ: право убрать её
        // правило берёт из самого заказа, и без него строка
        // осталась бы в столе навсегда.
        if (inDesk) {
          try {
            await removeOrderDeskRow(
              activeWorkspaceId,
              order,
              permissions.hasFullDeskAccess || order.createdBy === profile?.uid
            );
          } catch (error) {
            const anyway = await confirmDialog({
              title: studio ? "Строку у менеджера убрать не удалось" : "Строку у технаря убрать не удалось",
              description: `${firestoreErrorText(error, error instanceof Error && error.message ? error.message : "Ошибка базы")}. Удалить заказ всё равно? Строку тогда уберёт Owner.`,
              destructive: true,
            });
            if (!anyway) return false;
          }
        }
        await deleteOrder(activeWorkspaceId, order);
        // История не живая — убираем удалённый сами, и из счётчика чипа тоже.
        setHistory((prev) => (prev === null ? prev : prev.filter((o) => o.id !== order.id)));
        if (isHistoryOrderStatus(order.status)) {
          const status = order.status;
          setHistoryCounts((c) => bumpHistoryCount(c, status, -1));
        }
      },
      "Не удалось удалить"
    );
  }

  // Кнопка «Шансы» (SQL 20261062): Owner, Тимлид, Тимлид+ — только правила.
  // Людей и чисел с этого экрана не передаём никому (подкрутка Owner — в настройках).
  const chanceRole: "owner" | "lead" | null = !permissions.isResolved
    ? null
    : permissions.actsAsOwner
      ? "owner"
      : isLeadRole(permissions.role)
        ? "lead"
        : null;
  /** Кружок Owner на открытом заказе; остальным ни кнопки, ни её кода. */
  function ownerPick(order: WorkOrder): ReactNode {
    if (!activeWorkspaceId || !permissions.isResolved || !permissions.actsAsOwner) return null;
    if (!sbOrders || order.source === "fs" || order.status !== "open") return null;
    return (
      <Suspense fallback={null}>
        <OwnerPickButton workspaceId={activeWorkspaceId} order={order} candidatesOf={() => candidatesFor(order)} onClaim={(who) => handleClaimFor(order, who)} />
      </Suspense>
    );
  }

  /** Данные, права и действия для нового вида — те же, что у прежнего. */
  function betaModel(): OrdersBetaModel {
    return {
      sectionTitle,
      studio,
      techMany,
      uid,
      members,
      nameOf,
      canIssue,
      canClaim,
      fullAccess,
      sbOrders,
      finOnly,
      hasMyDesk: Boolean(myDesk),
      myDeskClosed,
      tab,
      setTab,
      counts,
      visible,
      liveOrders: orders ?? [],
      liveReady: orders !== null || ordersError,
      leftLive,
      fetchOrder: (id) => (activeWorkspaceId ? fetchOrder(activeWorkspaceId, id) : Promise.resolve(null)),
      history,
      loading: historyTab ? history === null && historyError === null : orders === null && !ordersError,
      error: historyTab
        ? history === null
          ? historyError
          : null
        : ordersError
          ? "Список не прочитался — это не значит, что заказов нет. Проверьте доступ и повторите."
          : null,
      retry: () => (historyTab ? setHistoryError(null) : setReloadKey((v) => v + 1)),
      historyTab,
      historyHasMore,
      historyLoading,
      loadMoreHistory: () => void loadHistory(true),
      busyId,
      schedulesFailed,
      retrySchedules,
      canManage: (order) => fullAccess || (canIssue && order.createdBy === uid),
      myClaimBlock: (order) => (canClaim ? claimBlockReasonFor(uid, order) : null),
      notClaimedCandidates: (order) => candidatesFor(order).filter((c) => c.claimedAt == null && c.uid !== uid),
      takenDeskHref,
      openIssue,
      openAssign: (order) => setAssignForId(order.id),
      toggleClaim: handleToggleClaim,
      unclaimFor: (order, who) => void handleUnclaimFor(order, who),
      claimFor: handleClaimFor,
      setScope: handleClaimScopeClick,
      randomStatsOf,
      randomPick: handleRandomPick,
      unassign: handleUnassign,
      cancel: handleCancel,
      restore: handleRestore,
      edit: (order) => setEditId(order.id),
      reissue: (order) => void handleReissue(order),
      remove: handleDelete,
      take: handleTake,
      claimRequestsOn,
      myClaimRequest: myClaimRequestFor,
      requestClaim: handleRequestClaim,
      cancelClaimRequest: handleCancelClaimRequest,
      claimRequestsFor: claimRequestsForOrder,
      decideClaimRequest: handleDecideClaimRequest,
      claimRequestBusy,
      inWorkOf: (who) => inWorkCounts.get(who) ?? 0,
      chanceRole,
      ownerPick,
    };
  }

  if (!permissions.isResolved) return null;

  // Окна выдачи, правки и барабан — общие для прежнего и нового вида.
  const dialogs = (
    <>
      <IssueOrderDialog
        open={issueOpen}
        onOpenChange={setIssueOpen}
        myOs={myOs}
        osOptions={osOptions}
        onSubmit={handleIssue}
        studio={studio}
        workTypeOptions={studioWorkTypes}
      />
      {(() => {
        const editing = editId ? (visible.find((o) => o.id === editId) ?? (beta ? (orders ?? []).find((o) => o.id === editId) : undefined) ?? null) : null;
        return (
          <IssueOrderDialog
            open={Boolean(editing)}
            onOpenChange={(open) => !open && setEditId(null)}
            myOs={myOs}
            osOptions={osOptions}
            edit={
              editing
                ? {
                    osLabel: editing.osLabel,
                    initial: {
                      client: editing.client,
                      phone: editing.phone,
                      link: editing.link,
                      deadline: editing.deadline ? ymdInTimeZone(editing.deadline) : "",
                      urgency: editing.urgency,
                      price: editing.price != null ? String(editing.price) : "",
                      persons: editing.persons != null ? String(editing.persons) : "",
                      minutes: editing.minutes != null ? String(editing.minutes) : "",
                      note: editing.note,
                      osValue: editing.osValue,
                      workType: "",
                      topic: "",
                    },
                  }
                : null
            }
            onSubmit={async (form) => {
              if (!activeWorkspaceId || !editing) return;
              try {
                await editOrder(activeWorkspaceId, editing, {
                  client: form.client,
                  phone: form.phone,
                  link: form.link,
                  deadline: deadlineMillis(form.deadline),
                  urgency: form.urgency,
                  price: parseOptionalNumber(form.price),
                  persons: parseOptionalNumber(form.persons),
                  minutes: parseOptionalNumber(form.minutes),
                  note: form.note,
                });
                toast.success("Заказ изменён");
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Не удалось изменить заказ");
                throw error;
              }
            }}
          />
        );
      })()}
      {finIssue ? (
        <FinIssueDialog
          open={finIssueOpen}
          onOpenChange={setFinIssueOpen}
          finKey={finKey}
          // Список ещё читается — ждём: иначе предложили бы уже выставленное.
          orders={ordersError ? (orders ?? []) : ordersSynced ? orders : null}
          myOs={myOs}
          osOptions={osOptions}
          techs={technicians}
          hasDesk={(techUid) => deskByUid.has(techUid)}
          onCreate={createFromFin}
          ownDesk={
            deskWindows
              ? {
                  onPick: () => {
                    setFinIssueOpen(false);
                    setDeskIssueOpen(true);
                  },
                  onNew: () => {
                    setFinIssueOpen(false);
                    setDeskNewOpen(true);
                  },
                }
              : null
          }
          onAssign={async (order, tech) => {
            if (activeWorkspaceId && !deskByUid.has(tech.uid)) await ensureTechDesk(activeWorkspaceId, tech.uid);
            await handleAssign(order, tech);
          }}
          onIssued={() => setTab("open")}
        />
      ) : null}
      {deskWindows ? (
        <>
          <OsDeskIssueDialog
            open={deskIssueOpen}
            onOpenChange={setDeskIssueOpen}
            liveOrderIds={liveOrderIds}
            liveRowIds={liveRowIds}
            reloadKey={deskReloadKey}
            onNewOrder={() => setDeskNewOpen(true)}
            // Любой ОС выдаёт заказ и за другого ОС (просьба Nurba 12.10.2026) —
            // раньше «мимо стола» было только у руководства. В окне выдачи
            // список ОС открыт: свой ник первым, выбрать можно любого.
            onWithoutDesk={() => {
              setDeskIssueOpen(false);
              setIssueOpen(true);
            }}
            onIssued={() => setTab("open")}
          />
          <IssueOrderDialog
            open={deskNewOpen}
            onOpenChange={setDeskNewOpen}
            myOs={myOs}
            osOptions={osOptions}
            onSubmit={handleDeskNewOrder}
            fromDesk
            methods={paymentMethodsOf(activeWorkspace)}
          />
        </>
      ) : null}
      <AssignOrderDialog
        order={assignFor}
        onOpenChange={(open) => {
          if (!open) {
            setAssignForId(null);
            setAssignCustom(false);
          }
        }}
        candidates={assignFor ? candidatesFor(assignFor) : []}
        randomPoolFor={randomPoolFor}
        startCustom={assignCustom}
        onAssign={async (c) => {
          if (!assignFor) return;
          await handleAssign(assignFor, c);
        }}
        onRandom={async (request) => {
          if (!assignFor) return;
          await handleRandom(assignFor, request, true);
        }}
      />
      <RandomWheelDialog
        pool={wheel?.pool ?? []}
        winnerUid={wheel?.winner.uid ?? null}
        orderClient={wheel?.order.client ?? ""}
        modeLabel={wheel?.among ?? null}
        fromSheet={Boolean(wheel?.order.sheetSource)}
        onAssign={async () => {
          if (!wheel) return;
          try {
            await handleAssign(wheel.order, wheel.winner, { silent: true });
          } catch (error) {
            // «Уже выдан» тостом говорит сам handleAssign.
            if (wheelsClosedEarly.current.has(wheel) && !(error instanceof OrderAlreadyIssuedError)) {
              toast.error(`Заказ «${wheel.order.client}» не выдан`, { description: firestoreErrorText(error, "База не ответила") });
            }
            throw error;
          }
          if (wheelsClosedEarly.current.has(wheel)) toast.success(`Заказ «${wheel.order.client}» выдан: ${wheel.winner.name}`);
        }}
        onClose={(pending) => {
          if (pending && wheel) wheelsClosedEarly.current.add(wheel);
          setWheel(null);
        }}
      />
    </>
  );

  // «Новый вид (бета)»: та же логика и те же действия, другая подача.
  if (beta) {
    return (
      <>
        <OrdersBeta model={betaModel()} />
        {dialogs}
      </>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-4xl p-5 sm:p-8">
      <PageHeader
        eyebrow={t("studio", "one")}
        title={studio ? sectionTitle : t("order")}
        description={
          canClaim
            ? "Откликнитесь на открытый заказ; выданный вам — заберите в стол."
            : canIssue
              ? `Выдайте заказ — ${techMany} откликнутся, вы выберете, кому отдать.`
              : studio
                ? "Что сейчас в работе у команды."
                : "Что сейчас в работе между ОС и технарями."
        }
        actions={
          canIssue ? (
            <Button className="min-h-11 gap-1.5 sm:min-h-0" onClick={openIssue}>
              <Plus className="h-4 w-4" /> Выдать заказ
            </Button>
          ) : undefined
        }
        filters={TABS.map((status) => (
          <button key={status} type="button" onClick={() => setTab(status)} className={pageChipClass(tab === status)}>
            {status === "open" ? "Открытые" : status === "assigned" ? "Выданные" : status === "taken" ? "В столах" : "Отменённые"}
            {counts[status] !== null && <span className="tabular-nums text-[10px] opacity-80">{counts[status]}</span>}
          </button>
        ))}
      />

      {canClaim && <OrdersNotifyBanner className="mb-4" />}

      {schedulesFailed && (
        <div className="mb-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
            <span className="min-w-0 flex-1">График не прочитан — выходные сейчас не учитываются в «Фортуне» и в пометках при выдаче.</span>
            <button
              type="button"
              onClick={retrySchedules}
              className="min-h-11 shrink-0 font-medium underline underline-offset-2 sm:min-h-0"
            >
              Повторить
            </button>
          </div>
        </div>
      )}

      {historyTab && history === null && historyError !== null ? (
        <EmptyState
          eyebrow={sectionTitle}
          title="Не удалось загрузить заказы"
          description={`Список не прочитался — это не значит, что заказов нет. ${historyError}`}
          action={
            <Button variant="outline" onClick={() => setHistoryError(null)}>
              Повторить
            </Button>
          }
        />
      ) : !historyTab && ordersError ? (
        <EmptyState
          eyebrow={sectionTitle}
          title="Не удалось загрузить заказы"
          description="Список не прочитался — это не значит, что заказов нет. Проверьте доступ и повторите."
          action={
            <Button variant="outline" onClick={() => setReloadKey((v) => v + 1)}>
              Повторить
            </Button>
          }
        />
      ) : (historyTab ? history === null : orders === null) ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Загружаем заказы…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          eyebrow={sectionTitle}
          title={
            tab === "open"
              ? "Открытых заказов нет"
              : tab === "assigned"
                ? "Выданных заказов нет"
                : historyHasMore
                  ? tab === "taken"
                    ? "Среди последних заказов в столы ничего не забрали"
                    : "Среди последних заказов отменённых нет"
                  : tab === "taken"
                    ? "В столы пока ничего не забрали"
                    : "Отменённых нет"
          }
          description={tab === "open" && canIssue ? `Нажмите «Выдать заказ» — ${techMany} получат уведомление.` : undefined}
          action={
            tab === "open" && canIssue ? (
              // В Signature скрыта: «Выдать заказ» уже стоит в шапке страницы.
              <Button data-sig-hide="" className="gap-1.5" onClick={() => (finIssue ? openIssue() : setIssueOpen(true))}>
                <Plus className="h-4 w-4" /> Выдать заказ
              </Button>
            ) : historyTab && historyHasMore ? (
              <Button variant="outline" className="min-h-11 sm:min-h-0" disabled={historyLoading} onClick={() => void loadHistory(true)}>
                {historyLoading ? "Загружаем…" : "Показать ещё"}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((order) => {
            const mine = order.createdBy === uid;
            const canManage = fullAccess || (canIssue && mine);
            const isAssignee = order.assignedUid === uid;
            const claimed = Boolean(order.claims[uid]);
            const claimants = Object.values(order.claims).sort((a, b) => a.at - b.at);
            const busy = busyId === order.id;
            const claimScope = orderClaimScope(order);
            const myBlockReason = canClaim ? claimBlockReasonFor(uid, order) : null;
            const isScheduleBlock = Boolean(myScheduleBlock);
            const takenDesk = takenDeskHref(order);
            return (
              <article key={order.id} className={cn("rounded-2xl border bg-card/70 p-4", isAssignee && order.status === "assigned" ? "border-primary/50 shadow-[0_0_0_1px_hsl(var(--primary)/0.2)]" : "border-border/70")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[15px] font-semibold">{order.client}</span>
                      <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em]", STATUS_TONE[order.status])}>
                        {orderStatusLabel(order)}
                      </span>
                      {order.sheetSource && (
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{sheetTag(order.sheetSource)}</span>
                      )}
                      {ownerPick(order)}
                      {order.urgency && order.urgency !== "normal" && (
                        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em]", URGENCY_TONE[order.urgency])}>
                          {WORK_ORDER_URGENCY_LABELS[order.urgency]}
                        </span>
                      )}
                      {isAssignee && order.status === "assigned" && (
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">выдан вам</span>
                      )}
                      {/* В студии все заказы открыты всем — метка ничего не отличает. */}
                      {order.status === "open" && claimScope === "all" && !studio && (
                        <span
                          className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-[10px] font-medium text-sky-200"
                          title={`Откликнуться могут все ${techMany}, даже с заказом в работе`}
                        >
                          откликаются все
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {/* Выдал сам ОС заказа — ник один раз, а не «ОС Меруерт · Меруерт». */}
                      {(() => {
                        const author = nameOf(order.createdBy, order.createdByName);
                        const os = order.osLabel?.trim() ?? "";
                        // Автор без закреплённого ника при известном ОС — «Без ника» в строке только шум.
                        const same =
                          os !== "" &&
                          (author === NO_NICK_LABEL || author.trim().toLocaleLowerCase("ru") === os.toLocaleLowerCase("ru"));
                        return `${os ? `ОС ${os} · ` : ""}${same ? "" : `${author} · `}${timeAgo(order.createdAt)}`;
                      })()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {/* «Скрыть суммы»: пока заказ раздаётся (открыт / выдан), сумму видят все —
                        по ней технарь решает, откликаться ли; в истории она скрыта. */}
                    {order.price != null && (
                      <span className="tabular font-medium text-foreground">
                        {order.status === "open" || order.status === "assigned" ? formatCurrencyAlways(order.price) : formatCurrency(order.price)}
                      </span>
                    )}
                    {order.deadline != null && (
                      <span className="inline-flex items-center gap-1 tabular font-medium text-foreground">
                        <CalendarClock className="h-3.5 w-3.5 text-primary" /> до {formatOrderDate(order.deadline)}
                      </span>
                    )}
                    {order.minutes != null && (
                      <span className="inline-flex items-center gap-1 tabular"><Clock3 className="h-3.5 w-3.5" /> {order.minutes} мин</span>
                    )}
                    {order.persons != null && (
                      <span className="inline-flex items-center gap-1 tabular"><Users className="h-3.5 w-3.5" /> {order.persons} перс</span>
                    )}
                    {/* Номер — одним нажатием в буфер (просьба Nurba 12.10.2026: «чтобы
                        технарь сразу мог скопировать»). Значок трубки остаётся
                        ссылкой tel: — позвонить с телефона. */}
                    {order.phone && (
                      <span className="inline-flex items-center gap-1 tabular">
                        <a href={`tel:${order.phone.replace(/[^\d+]/g, "")}`} aria-label={`Позвонить ${order.phone}`} title="Позвонить" className="hover:text-foreground">
                          <Phone className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          title="Скопировать номер"
                          aria-label={`Скопировать номер ${order.phone}`}
                          className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-foreground transition-colors hover:bg-primary/15 hover:text-primary"
                          onClick={async () => {
                            if (await copyText(order.phone)) toast.success("Номер скопирован", { description: order.phone, duration: 2500 });
                            else toast.error("Не удалось скопировать — выделите номер вручную");
                          }}
                        >
                          {order.phone} <Copy className="h-3 w-3 opacity-70" />
                        </button>
                      </span>
                    )}
                    {/* Только настоящий http(s)-адрес: «instagram.com/x» без схемы
                        браузер считает относительным и уводит внутрь CRM. */}
                    {parseHttpUrl(order.link) ? (
                      <a
                        href={parseHttpUrl(order.link)!.toString()}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Link2 className="h-3.5 w-3.5" /> клиент
                      </a>
                    ) : order.link ? (
                      <span className="inline-flex items-center gap-1" title={order.link}>
                        <Link2 className="h-3.5 w-3.5" /> ссылка без https
                      </span>
                    ) : null}
                  </div>
                </div>

                {order.note &&
                  (studio ? <StudioOrderNote note={order.note} /> : <p className="mt-2 text-sm text-muted-foreground">{order.note}</p>)}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {order.status === "open" && (
                    claimants.length > 0 ? (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Hand className="h-3.5 w-3.5 text-primary" />
                        <span className="flex -space-x-1.5">
                          {claimants.slice(0, 5).map((c) => {
                            const m = members.find((x) => x.uid === c.uid);
                            return <MemberAvatar key={c.uid} id={c.uid} name={m?.name ?? c.name} nickname={m?.nickname} photoURL={m?.photoURL} className="h-6 w-6 ring-2 ring-background" />;
                          })}
                        </span>
                        {/* Руководство (Owner, Тимлид, Тимлид+) снимает чужой отклик
                            крестиком у имени (просьба Nurba 02.11.2026), а ставит —
                            кнопкой «Отклик за технаря» ниже. Свой отклик — своей
                            кнопкой «Откликнуться / Отозвать отклик». */}
                        {fullAccess ? (
                          <span className="flex flex-wrap items-center gap-1">
                            {claimants.map((c) => {
                              const name = nameOf(c.uid, c.name);
                              if (c.uid === uid) return <span key={c.uid} className="px-1">{name}</span>;
                              return (
                                <span key={c.uid} className="inline-flex items-center gap-0.5 rounded-full border border-border py-0.5 pl-2 pr-0.5">
                                  {name}
                                  <button
                                    type="button"
                                    title={`Снять отклик: ${name}`}
                                    aria-label={`Снять отклик: ${name}`}
                                    disabled={busy}
                                    className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive disabled:opacity-50 [@media(pointer:coarse)]:h-7 [@media(pointer:coarse)]:w-7"
                                    onClick={() => void handleUnclaimFor(order, { uid: c.uid, name })}
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </span>
                              );
                            })}
                          </span>
                        ) : (
                          <span>{claimants.map((c) => nameOf(c.uid, c.name)).join(", ")}</span>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Откликов пока нет</span>
                    )
                  )}
                  {order.status === "open" && fullAccess && (() => {
                    // Кого можно отметить: работающие за столом (как «Кому отдать»), ещё без отклика.
                    const notClaimed = candidatesFor(order).filter((c) => c.claimedAt == null && c.uid !== uid);
                    if (notClaimed.length === 0) return null;
                    return (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-muted-foreground" disabled={busy}>
                            <Plus className="h-3.5 w-3.5" /> Отклик за {studio ? "менеджера" : "технаря"}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-72">
                          {notClaimed.map((c) => (
                            <DropdownMenuItem
                              key={c.uid}
                              disabled={!c.hasDesk}
                              onSelect={() => handleClaimFor(order, { uid: c.uid, name: c.name })}
                            >
                              <MemberAvatar id={c.uid} name={c.member.name} nickname={c.member.nickname} photoURL={c.member.photoURL} className="h-6 w-6 shrink-0" />
                              <span className="min-w-0 flex-1 truncate">{c.name}</span>
                              {(!c.hasDesk || c.blockedReason) && (
                                <span className="shrink-0 text-[10px] text-muted-foreground">{!c.hasDesk ? "нет стола" : c.blockedReason}</span>
                              )}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    );
                  })()}
                  {order.status === "open" && fullAccess && claimRequestsOn && (
                    <ClaimRequestsList
                      className="w-full"
                      requests={claimRequestsForOrder(order)}
                      members={members}
                      nameOf={nameOf}
                      inWorkOf={(who) => inWorkCounts.get(who) ?? 0}
                      busy={(r) => busy || claimRequestBusy(r)}
                      onDecide={handleDecideClaimRequest}
                    />
                  )}
                  {order.status === "assigned" && order.assignedName && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <UserCheck className="h-3.5 w-3.5 text-amber-300" /> {nameOf(order.assignedUid, order.assignedName)}
                      {order.assignedAt ? ` · ${timeAgo(order.assignedAt)}` : ""}
                    </span>
                  )}
                  {order.status === "taken" && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Inbox className="h-3.5 w-3.5 text-success" /> {finTaken(order) ? "Выдан: " : ""}
                      {nameOf(order.assignedUid, order.assignedName)}
                      {takenDesk && (
                        <Link to={takenDesk} state={backHere} className="inline-flex items-center gap-1 text-primary hover:underline">
                          {finTaken(order) ? "стол технаря" : "открыть стол"} <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                    </span>
                  )}

                  <div className="ml-auto flex flex-wrap gap-1.5">
                    {/* Отклик закрыт, если сегодня выходной / отпросился или —
                        пока заказ открыт «Свободным» — уже есть заказ в работе.
                        Отозвать свой старый отклик при этом МОЖНО — иначе он
                        навсегда повиснет на заказе у человека, которого сегодня
                        нет. */}
                    {order.status === "open" && canClaim && myBlockReason && !claimed && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning/[0.08] px-2.5 py-1 text-[11px] text-warning">
                        Отклик закрыт: {myBlockReason}
                        {/* Отметку ставит руководство, но попросить её можно —
                            запрос живёт в «Графике», туда и ведём. */}
                        {isScheduleBlock && (
                          <Link to="/schedule" className="font-medium underline underline-offset-2 hover:no-underline">
                            попросить отметку
                          </Link>
                        )}
                      </span>
                    )}
                    {order.status === "open" && canClaim && myBlockReason && !claimed && claimRequestsOn && (() => {
                      const mine = myClaimRequestFor(order);
                      return (
                        <ClaimRequestButton
                          className="min-h-8 sm:min-h-8"
                          request={mine}
                          busy={busy || claimRequestBusyId === `order:${order.id}` || (mine ? claimRequestBusy(mine) : false)}
                          onRequest={() => handleRequestClaim(order)}
                          onCancel={handleCancelClaimRequest}
                        />
                      );
                    })()}
                    {order.status === "open" && canClaim && (!myBlockReason || claimed) && (
                      <Button
                        size="sm"
                        variant={claimed ? "outline" : "default"}
                        className="h-8 gap-1.5"
                        disabled={busy}
                        onClick={() => handleToggleClaim(order, claimed)}
                      >
                        <Hand className="h-3.5 w-3.5" /> {claimed ? "Отозвать отклик" : "Откликнуться"}
                      </Button>
                    )}
                    {/* Обычно заказ уезжает в стол сам (useOrderAutoPickup), и эта
                        кнопка просто не успевает попасться на глаза. Она нужна
                        для случая, когда автозапись не прошла: нет своего стола
                        или запись упала — тогда видно, что делать. */}
                    {/* Заказ со стола ОС технарь сам не забирает: строку-заказ
                        с замком заводит ОС (useOsExchangeHandoff). */}
                    {order.status === "assigned" && order.osSource && !finOnly && (
                      <span className="text-xs text-muted-foreground">
                        {isAssignee ? "Приедет в ваш стол от ОС" : "Уедет к технарю от ОС"}
                        {order.createdByName ? ` (${nameOf(order.createdBy, order.createdByName)})` : ""}, как только тот будет в сети
                      </span>
                    )}
                    {/* Столы в Google-таблице — класть заказ некуда, выдача сама отмечает его взятым. */}
                    {order.status === "assigned" && isAssignee && !order.osSource && !finOnly && (
                      <Button
                        size="sm"
                        className="h-8 gap-1.5"
                        disabled={busy || !myDesk || myDeskClosed}
                        title={!myDesk ? "У вас нет своего стола — заказ некуда положить" : myDeskClosed ? "Стол закрыт Owner — заказ положит Owner" : undefined}
                        onClick={() => void handleTake(order)}
                      >
                        <Inbox className="h-3.5 w-3.5" /> {myDesk ? "Забрать в стол" : "Нет своего стола"}
                      </Button>
                    )}
                    {/* «Свободные / Все» — кто может откликнуться. Постоянно у
                        каждого открытого заказа — у Owner, Тимлида и всех ОС
                        (и у чужого заказа тоже): быстро открыть заказ и
                        занятым, когда свободных нет. В студии отклик открыт
                        всем (claimScope "all") — переключателя нет. */}
                    {canIssue && order.status === "open" && !studio && (
                      <div
                        role="radiogroup"
                        aria-label="Кто может откликнуться"
                        title={`Кто может откликнуться: только свободные (без заказа в работе) или все ${techMany}`}
                        className="inline-flex h-8 items-center rounded-lg border border-border bg-background/40 p-0.5"
                      >
                        {(["free", "all"] as const).map((scope) => (
                          <button
                            key={scope}
                            type="button"
                            role="radio"
                            aria-checked={claimScope === scope}
                            disabled={busy}
                            onClick={() => handleClaimScopeClick(order, scope)}
                            className={cn(
                              "h-full rounded-md px-2.5 text-[12px] font-medium transition-colors disabled:opacity-60",
                              claimScope === scope
                                ? scope === "all"
                                  ? "bg-sky-400/15 text-sky-200"
                                  : "bg-primary/15 text-primary"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {WORK_ORDER_CLAIM_SCOPE_LABELS[scope]}
                          </button>
                        ))}
                      </div>
                    )}
                    {canManage && order.status === "open" && (
                      <>
                        <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy} onClick={() => setAssignForId(order.id)}>
                          <UserCheck className="h-3.5 w-3.5" /> Выдать…
                        </Button>
                        <RandomModeChooser
                          disabled={busy}
                          busy={busyId === order.id}
                          studio={studio}
                          statsOf={() => randomStatsOf(order)}
                          onPick={(mode) => handleRandomPick(order, mode)}
                        />
                      </>
                    )}
                    {canManage && order.status === "assigned" && (
                      <>
                        <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy} onClick={() => setAssignForId(order.id)}>
                          <UserCheck className="h-3.5 w-3.5" /> Переназначить
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 gap-1.5"
                          disabled={busy}
                          onClick={() => handleUnassign(order)}
                        >
                          <Undo2 className="h-3.5 w-3.5" /> Перевыдать
                        </Button>
                      </>
                    )}
                    {canManage && (order.status === "open" || order.status === "assigned") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 gap-1.5 text-muted-foreground"
                        disabled={busy}
                        onClick={() => void handleCancel(order)}
                      >
                        <XCircle className="h-3.5 w-3.5" /> Отменить
                      </Button>
                    )}
                    {canManage && order.status === "cancelled" && (
                      <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy} onClick={() => handleRestore(order)}>
                        <Undo2 className="h-3.5 w-3.5" /> Вернуть в открытые
                      </Button>
                    )}
                    {/* Правка опубликованного заказа (SQL 20261046, `order_edit`):
                        пока он не в столе. Права и состояние проверяет база. */}
                    {canManage && sbOrders && order.source !== "fs" && !studio && (order.status === "open" || order.status === "assigned") && (
                      <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" disabled={busy} onClick={() => setEditId(order.id)}>
                        <Pencil className="h-3.5 w-3.5" /> Изменить
                      </Button>
                    )}
                    {/* «Перевыдать» из стола (SQL 20261046, `order_reissue`): строка у
                        технаря убирается, заказ снова открыт, технари откликаются
                        заново. Заказ, который ведёт ОС (выдан со стола ОС или
                        подхвачен ОС), перевыдают на столе ОС — туда и ведёт ссылка;
                        подхваченному база сама откажет с объяснением. */}
                    {canManage && sbOrders && order.source !== "fs" && !studio && order.status === "taken" && (!order.osSource || finTaken(order)) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5"
                        disabled={busy}
                        onClick={() => void handleReissue(order)}
                      >
                        <Undo2 className="h-3.5 w-3.5" /> Перевыдать
                      </Button>
                    )}
                    {canManage && order.status === "taken" && order.osSource && !finTaken(order) && (
                      <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                        <Link
                          to={deskRowHref(order.osSource.pageId, order.osSource.tabId, order.osSource.rowId)}
                          state={backHere}
                          title="Заказ выдан со стола ОС: там снимите технаря и нажмите «Всем технарям — на „Заказы“»"
                        >
                          <Undo2 className="h-3.5 w-3.5" /> Перевыдать на столе ОС
                        </Link>
                      </Button>
                    )}
                    {canManage && (order.status === "cancelled" || order.status === "taken") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 gap-1.5 text-muted-foreground hover:text-destructive"
                        disabled={busy}
                        onClick={() => void handleDelete(order)}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Удалить
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {historyTab && historyHasMore && (
            <Button
              variant="outline"
              className="min-h-11 self-center sm:min-h-0"
              disabled={historyLoading}
              onClick={() => void loadHistory(true)}
            >
              {historyLoading ? "Загружаем…" : "Показать ещё"}
            </Button>
          )}
        </div>
      )}

      {dialogs}
    </div>
  );
}
