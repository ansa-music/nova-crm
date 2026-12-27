import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BarChart3,
  CalendarDays,
  Eye,
  EyeOff,
  HardHat,
  HelpCircle,
  History,
  Lock,
  Maximize2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Settings2,
  SquarePen,
  User,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile, useMediaQuery } from "@/hooks/useMediaQuery";
import { Skeleton } from "@/components/ui/skeleton";
import { AccessDenied } from "@/components/common/AccessDenied";
import { DataTable, forgetTabViews } from "@/components/table/DataTable";
import { TableChromeExit } from "@/components/table/TableChromeExit";
import { SubPageTabs } from "@/components/table/SubPageTabs";
import { SubPageStats } from "@/components/table/SubPageStats";
import { OsDeskStats } from "@/components/os/OsDeskStats";
import { DeskAccessDialog } from "@/components/pagesnav/DeskAccessDialog";
import { DeskStudioSheet } from "@/components/pagesnav/DeskStudioSheet";
import { HistoryPanel } from "@/components/history/HistoryPanel";
import { PageChatPanel } from "@/components/chat/PageChatPanel";
import { PersonalSpacePanel } from "@/components/personal/PersonalSpacePanel";
import { CarryOverBanner } from "@/components/table/CarryOverBanner";
import { CarryOverDialog } from "@/components/table/CarryOverDialog";
import { DeskOriginalView } from "@/components/ossheet/DeskOriginalView";
import { FinDeskSwitch } from "@/components/ossheet/FinDeskSwitch";
import { useAfterTyping, useDeskOriginalMode } from "@/hooks/useDeskOriginal";
import { useAmountsHidden } from "@/hooks/useAmountsHidden";
import { hasFullAccess } from "@/utils/permissions";
import { useCarryOver } from "@/hooks/useCarryOver";
import { dropCarryCandidates } from "@/services/rows/carryOver";
import { useStudioMode, useStudioSaved } from "@/config/studio";
import { toast } from "@/components/ui/sonner";
import { RequestDeskViewButton } from "@/components/pagesnav/RequestDeskViewButton";
import { restoreDesk, retireDesk } from "@/components/desks/deskRetireActions";
import { PastDeskLink, pastDeskOf } from "@/components/desks/PastDeskLink";
import { useWorkspace } from "@/hooks/useWorkspace";
import { usePageRows } from "@/hooks/usePageRows";
import { useSubPages, useSubPageRows } from "@/hooks/useSubPageData";
import { usePermissions } from "@/hooks/usePermissions";
import { useAuth } from "@/hooks/useAuth";
import { useViewRequests } from "@/hooks/useViewRequests";
import {
  ensureDiskColumn,
  ensurePriceColumn,
  fetchPageIfAccessible,
  setPageTechnicianDesk,
  togglePageVisibility,
  updateRowCellsBulk,
} from "@/services/pageService";
import {
  ensureOsDeskColumns,
  ensureOsDeskMonth,
  isOsDeskId,
  missingOsDeskColumns,
  OS_RETURNED_REISSUE_ERROR,
  OwnerOnlyReissueError,
  pushOsRowToTech,
  resolveOsDeskKeys,
  returnedRowOnTechDesk,
} from "@/services/osDeskService";
import { techUidByNick } from "@/services/rows/osOrderMirror";
import { claimCount, useMyExchangeOrders } from "@/hooks/useMyExchangeOrders";
import { OsExchangePicker } from "@/components/os/OsExchangePicker";
import {
  CellActionButton,
  type CellActionView,
} from "@/components/table/CellActionButton";
import { StatusBadge } from "@/components/table/StatusBadge";
import { OsTechLeftView, TechBadge } from "@/components/os/TechBadge";
import {
  OsDeskGuide,
  osDeskGuideDismissed,
  setOsDeskGuideDismissed,
} from "@/components/os/OsDeskGuide";
import {
  osRowIssued,
  osTechCellState,
  type OsTechAction,
  type OsTechCellState,
} from "@/utils/osTechCell";
import {
  resolveTechIdentity,
  techIdentityOfUid,
  techIdentitySignature,
  techShortName,
  type TechIdentity,
} from "@/utils/techIdentity";
import {
  DEFAULT_STATUS_OPTIONS,
  ensureApprovalStatus,
  ensureDoneStatus,
  findDoneStatusOption,
  findInProgressStatusOption,
  getColumnOptions,
  isApprovalOption,
  isApprovalStatusValue,
} from "@/utils/columnOptions";
import { firestoreErrorText } from "@/utils/dbError";
import { useSendOsRowToExchange } from "@/hooks/useSendOsRowToExchange";
import { displayNameOf, myDisplayName } from "@/utils/displayName";
import {
  canOpenDesk,
  isRestrictedDeskRole,
  worksAsTechnician,
} from "@/utils/peopleDesks";
import { useUiStore } from "@/store/uiStore";
import { cn } from "@/utils/cn";
import { recordRecentPage } from "@/hooks/useUserPageNav";
import { useCurrentPeriodKey, usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import { useDeskLoadPublisher } from "@/hooks/useDeskLoadPublisher";
import { useOsFieldKeysPublisher } from "@/hooks/useOsFieldKeysPublisher";
import { useTableDiagWatch } from "@/hooks/useTableDiagWatch";
import { useMyOrderRows } from "@/hooks/useMyOrderRows";
import { useTechDeskSync } from "@/hooks/useTechDeskSync";
import {
  OS_CLAIM_KICK_EVENT,
  OS_CLAIMED_EVENT,
} from "@/services/rows/osOrderClaim";
import {
  OS_DEAD_LINK_PROBLEM,
  useOsDeskDispatch,
} from "@/hooks/useOsDeskDispatch";
import { OsOrderPanel } from "@/components/os/OsOrderPanel";
import { OsDispatchChoiceDialog } from "@/components/os/OsDispatchChoiceDialog";
import { OsOrderRequestsPanel } from "@/components/os/OsOrderRequestsPanel";
import { OsRequestDecisionDialog } from "@/components/os/OsRequestDecisionDialog";
import { useOsPendingOrderRequests } from "@/hooks/useOsPendingOrderRequests";
import { findRequestMirror } from "@/services/orderRequestDecision";
import { TechPickerSheet } from "@/components/os/TechPickerSheet";
import { sbPatchRow } from "@/services/rows/supabaseRowStore";
import { useDeskModeSupported } from "@/services/rows/deskMode";
import { usesSupabaseRows } from "@/services/rows/rowsBackend";
import { isBlankRow } from "@/utils/blankRow";
import { osColumnsOf } from "@/utils/techLoad";
import { memberHasRole } from "@/types";
import { DESK_ROWS_TABLE, supabaseRows } from "@/lib/supabaseRows";
import {
  MAIN_TAB_PARAM,
  deskTabParam,
  readDeskFrom,
  readStoredDeskTab,
  storeDeskTab,
} from "@/utils/deskLinks";
import { TechOrderPanel } from "@/components/os/TechOrderPanel";
import { OrderStatusRequestDialog } from "@/components/os/OrderStatusRequestDialog";
import { useMyPendingOrderRequests } from "@/hooks/useMyPendingOrderRequests";
import { orderRequestId, type OrderRequest } from "@/services/orderRequestService";
import { findMonthTab, isMonthlyDesk } from "@/services/monthTabService";
import { isFinPeriod, lastOwnPeriod, periodLabel } from "@/utils/periods";
import { monthWordOf } from "@/utils/deskOriginal";
import type { PageRow, PaymentMethod, SubPage, WorkspacePage } from "@/types";
import type { DeskSummary, DeskTableActions } from "@/types/deskSummary";
import { AMOUNTS_HIDDEN, formatNumber } from "@/utils/format";
import { useUiBeta } from "@/config/uiBeta";
import { DeskBetaMetrics, FinkaLink, useFinkaShown } from "@/components/table/beta/DeskBetaMetrics";
import { DeskBetaGreeting } from "@/components/table/beta/DeskBetaGreeting";
import "@/components/table/beta/deskBeta.css";
import { PaymentChip } from "@/components/cashbox/PaymentChip";
import {
  OsDatesCell,
  OsDatesInline,
  OsUpsellDate,
  type OsDatesInfo,
} from "@/components/os/OsDatesCell";
import { osDateSlots, slotShown, type OsDateSlot } from "@/utils/osDates";
import { trancheClearPatch, trancheOf, tranchePatch } from "@/utils/osTranche";
import { OsTrancheCell, OsTrancheInline, type TrancheSetter } from "@/components/os/OsTrancheCell";
import { PaymentMethodsDialog } from "@/components/cashbox/PaymentMethodsDialog";
import { useOsTotalsKeeper } from "@/hooks/useOsTotalsKeeper";
import { osRowGross, osRowTotal, paymentMethodsOf, paymentPatch } from "@/utils/payment";
import {
  bigQueueView,
  bigOrderRowKey,
  noteBigQueuePick,
  isBigCheck,
  shortMoney,
  useBigOrderQueue,
} from "@/services/bigOrderQueueService";
import { normalizeNumericInput, parseLooseNumber } from "@/utils/numberInput";
import {
  updateSubPageColumns,
  updateSubPageRowCellsBulk,
} from "@/services/subPageService";

function visibleSubPages(subPages: SubPage[]) {
  return subPages
    .filter((s) => !s.isArchived)
    .sort((a, b) => a.order - b.order);
}

/** First tab on a desk visit. Hidden Основная is never the fallback. */
function initialSubPageId(
  page: WorkspacePage,
  subPages: SubPage[],
): string | null {
  const visible = visibleSubPages(subPages);
  const def = page.defaultSubPageId ?? null;
  if (def && visible.some((s) => s.id === def)) return def;
  if (page.hideMainTab) return visible[0]?.id ?? null;
  return null;
}

/** «Прошлые месяцы»: вкладка последнего месяца, который вели в Nova. */
function lastOwnSubPageId(
  page: WorkspacePage,
  subPages: SubPage[],
  key: string,
): string | null {
  if (!page.hideMainTab && page.mainTabMonthKey === key) return null;
  const tab = findMonthTab(subPages, key);
  return tab && !tab.isArchived ? tab.id : initialSubPageId(page, subPages);
}

/**
 * Вкладка из адреса (`?tab=`) или из памяти браузера → id вкладки.
 * `null` — «Основная», `undefined` — такой вкладки на столе нет (удалена,
 * в архиве, скрыта «Основная»): тогда решает обычное умолчание стола.
 */
function resolveTabRef(
  ref: string | null | undefined,
  page: WorkspacePage,
  subPages: SubPage[],
): string | null | undefined {
  if (ref === null || ref === MAIN_TAB_PARAM)
    return page.hideMainTab ? undefined : null;
  if (!ref) return undefined;
  return visibleSubPages(subPages).some((s) => s.id === ref) ? ref : undefined;
}

/**
 * Ссылка на строку без вкладки (`?row` без `?tab`): на какой вкладке лежит
 * строка. Один крошечный запрос по первичному ключу — только в режиме
 * Supabase; в Firestore строки разложены по подколлекциям вкладок, и обход
 * их всех ради одной ссылки не стоит квоты. `undefined` — не нашли.
 */
async function lookupRowTab(
  workspaceId: string,
  pageId: string,
  rowId: string,
): Promise<string | null | undefined> {
  if (!usesSupabaseRows(workspaceId)) return undefined;
  const { data, error } = await supabaseRows
    .from(DESK_ROWS_TABLE)
    .select("tab_id")
    .eq("workspace_id", workspaceId)
    .eq("page_id", pageId)
    .eq("id", rowId)
    .limit(1);
  if (error || !data || data.length === 0) return undefined;
  const tab = (data[0] as { tab_id?: string | null }).tab_id ?? "";
  return tab === "" ? null : tab;
}

/**
 * Сводка стола для шапки («Общий · Готово · В работе · Ждём») — маленький
 * стор на экземпляр страницы, а не state страницы: DataTable отдаёт сводку
 * после правки, и setState у страницы перерисовывал её ЦЕЛИКОМ вместе с
 * таблицей — второй полный проход стола на каждую правку денег или статуса.
 * Теперь перерисовывается только блок итогов в шапке.
 */
interface DeskSummaryStore {
  get: () => DeskSummary | null;
  set: (next: DeskSummary | null) => void;
  subscribe: (listener: () => void) => () => void;
}

function createDeskSummaryStore(): DeskSummaryStore {
  let value: DeskSummary | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (next === value) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Итоги по видимым строкам в шапке стола — подписаны на стор сами. */
function DeskSummaryInline({ store }: { store: DeskSummaryStore }) {
  const summary = useSyncExternalStore(store.subscribe, store.get, store.get);
  // Моно, без валюты: числа читаются столбиком. «В работе» и «Ждём» при нуле
  // молчат, без денежного столбца блока нет вовсе, без статуса — только
  // «Общий». На узком экране блок не влезает — прячем. «Скрыть суммы» — блока
  // нет: в нём одни деньги.
  if (!summary?.hasCurrency || AMOUNTS_HIDDEN) return null;
  return (
    <div className="hidden shrink-0 items-center gap-4 font-mono text-[12.5px] text-muted-foreground xl:flex">
      <span>
        Общий{" "}
        <b className="font-medium text-foreground">
          {formatNumber(summary.total)}
        </b>
      </span>
      {summary.hasStatus && (
        <span>
          Готово{" "}
          <b className="font-medium text-success">
            {formatNumber(summary.done)}
          </b>
        </span>
      )}
      {summary.hasStatus && summary.inProgress > 0 && (
        <span>
          В работе{" "}
          <b className="font-medium text-primary">
            {formatNumber(summary.inProgress)}
          </b>
        </span>
      )}
      {summary.hasStatus && summary.waiting > 0 && (
        <span>
          Ждём{" "}
          <b className="font-medium text-warning">
            {formatNumber(summary.waiting)}
          </b>
        </span>
      )}
    </div>
  );
}

export default function DynamicTablePage() {
  const { pageId } = useParams<{ pageId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusRowId = searchParams.get("row");
  const tabParam = searchParams.get("tab");
  const location = useLocation();
  const navigate = useNavigate();
  // Откуда пришли — «Технари», «Люди», уведомление кладут сюда `from`.
  const cameFrom = readDeskFrom(location.state);
  // Все `setSearchParams` стола передают state дальше: без него `from`
  // затирается, и после клика по месяцу «← Заказы» становится «Назад».
  // Через ref — чтобы эффекты не перезапускались на каждый новый объект state.
  const locationStateRef = useRef<unknown>(location.state);
  useEffect(() => {
    locationStateRef.current = location.state;
  }, [location.state]);
  const {
    activeWorkspace,
    activeWorkspaceId,
    allPages,
    pages: workspaceDesks,
    members,
  } = useWorkspace();
  const permissions = usePermissions();
  const { profile } = useAuth();
  const {
    requests,
    resolveRequest,
    requestView,
    latestForPage,
    reload: reloadViewRequests,
    isLoading: viewRequestsLoading,
  } = useViewRequests(activeWorkspaceId, profile?.uid ?? null);
  const clearDeskAlert = useUiStore((s) => s.clearDeskAlert);
  const setTableFullscreen = useUiStore((s) => s.setTableFullscreen);
  const setTableImmersive = useUiStore((s) => s.setTableImmersive);
  const tableFullscreen = useUiStore((s) => s.tableFullscreen);
  const tableImmersive = useUiStore((s) => s.tableImmersive);
  const chromeHidden = tableFullscreen || tableImmersive;
  // Переход на другой стол по ссылке (уведомление, дашборд, «Технари») не
  // должен открывать его «без меню»: полный экран — про тот стол, где его
  // включили. Сбрасываем при монтировании и смене адреса (`ErrorBoundary` в
  // AppLayout перемонтирует страницу по pathname, но полагаться на это не
  // стоит — эффект по pageId покрывает оба случая).
  useEffect(() => {
    setTableFullscreen(false);
    setTableImmersive(false);
  }, [pageId, setTableFullscreen, setTableImmersive]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deskStudioOpen, setDeskStudioOpen] = useState(false);
  const [personalSpaceOpen, setPersonalSpaceOpen] = useState(false);
  // Статистика — по кнопке в шапке, ОКНОМ поверх стола (просьба Nurba
  // 25.09.2026: панель над таблицей «занимает место — сделай по вызову
  // кнопки»). Не запоминается: открыл — посмотрел — закрыл. Стол технаря —
  // сводка по столбцам, стол ОС — KPI и % от апсейла (OsDeskStats); их
  // подписки живут, только пока окно открыто. На телефоне — лист снизу.
  const [statsOpen, setStatsOpen] = useState(false);
  const statsOnPhone = useIsMobile();
  // Хватает ли места большим «Своя | Финстол» в ряду карточек. На телефоне, и
  // лёжа тоже, ряд узкий и низкий: там переключатель остаётся в шапке.
  const roomForTiles = useMediaQuery("(min-width: 640px) and (min-height: 500px)");
  /** Место в ряду карточек под строку управления «Финстола». */
  const [finBarSlot, setFinBarSlot] = useState<HTMLElement | null>(null);
  // Воркспейс «NOVA Studio» (06.10.2026): флаг считается ОДИН раз здесь и
  // уходит в таблицу пропами — TableRow/TableCell его не читают (горячий путь,
  // memo по значению). Вид (дедлайн, «Статистика» без процентов) — с
  // черновиком Конструктора; форма заказа ПИШЕТ — только по сохранённому.
  const studioView = useStudioMode();
  const studioSaved = useStudioSaved();
  // Сводка и действия стола — их считает DataTable (у него отфильтрованные
  // строки и статусы), шапка только рисует. См. types/deskSummary.ts.
  const [summaryStore] = useState(createDeskSummaryStore);
  // «Новый вид (бета)»: только оформление шапки и итогов (классы desk-beta-*,
  // стили — deskBeta.css под html[data-ui-beta]). Логика стола та же.
  const beta = useUiBeta();
  const finkaShown = useFinkaShown();
  const [actions, setActions] = useState<DeskTableActions | null>(null);
  const [activeSubPageId, setActiveSubPageId] = useState<string | null>(null);
  // Пока грузится другой стол или вкладка, DataTable ещё не смонтирован и
  // ничего не отдал — без сброса в шапке висели бы итоги и «+ Заказ» прошлого
  // стола. Сброс только по смене адреса, а не на каждый ререндер: иначе
  // кнопка мигала бы при каждом пересчёте сводки.
  useEffect(() => {
    summaryStore.set(null);
    setActions(null);
  }, [pageId, activeSubPageId, summaryStore]);
  const [tabsReady, setTabsReady] = useState(false);
  const appliedDefaultForPageRef = useRef<string | null>(null);
  const userPickedTabRef = useRef(false);
  /**
   * `?tab`, который стол САМ только что записал, и ключ адреса на момент
   * записи. Навигация роутера идёт в transition, а `setActiveSubPageId` —
   * срочно: один рендер вкладка уже новая, а адрес ещё старый, и эффект
   * «смена ?tab» откатывал бы вкладку назад (мигание и лишняя переподписка
   * строк — в Firestore это лишнее чтение всей вкладки).
   */
  const urlTabRef = useRef<{ value: string; key: string } | null>(null);

  const storePage = allPages.find((p) => p.id === pageId);
  const [fetchedPage, setFetchedPage] = useState<WorkspacePage | null>(null);
  const page = storePage ?? fetchedPage;
  // Стол прошлой роли в «Неактуальных» — ссылкой в шапке своего стола.
  const pastDesk = useMemo(() => (page ? pastDeskOf(page, allPages, profile?.uid) : null), [page, allPages, profile?.uid]);
  const pageFetchKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setFetchedPage(null);
    pageFetchKeyRef.current = null;
  }, [pageId, activeWorkspaceId]);

  // Direct desk URL: if the list store missed this page (technician is
  // responsibleUserId but not in allowedUsers; live LIST still denied),
  // one-shot getDoc. Single-doc read is allowed by canAccessPage. Do not loop.
  useEffect(() => {
    if (!permissions.isResolved || !permissions.hasMembership) return;
    if (!pageId || !activeWorkspaceId || !permissions.uid) return;
    if (storePage) return;
    const key = `${activeWorkspaceId}:${pageId}:${permissions.uid}`;
    if (pageFetchKeyRef.current === key) return;
    pageFetchKeyRef.current = key;
    let cancelled = false;
    void fetchPageIfAccessible(
      activeWorkspaceId,
      pageId,
      permissions.uid,
      permissions.seesAllDesks ||
        (permissions.seesOsDesks && isOsDeskId(pageId)),
    )
      .then((docPage) => {
        if (!cancelled && docPage) setFetchedPage(docPage);
      })
      .catch(() => {
        /* subscribeToPages is the source of truth; a denied get is not retried */
      });
    return () => {
      cancelled = true;
    };
  }, [
    permissions.isResolved,
    permissions.hasMembership,
    permissions.uid,
    pageId,
    activeWorkspaceId,
    storePage,
  ]);

  const isOwnDesk = Boolean(
    page && permissions.uid && page.responsibleUserId === permissions.uid,
  );
  // Owner or Тимлид: every desk opens for them.
  const hasFullDeskAccess = permissions.hasFullDeskAccess;
  const personalOpen = page
    ? canOpenDesk({
        page,
        uid: permissions.uid,
        isOwner: hasFullDeskAccess,
        deskBlocked: permissions.deskBlocked,
        seesAllDesks: permissions.seesAllDesks,
        seesOsDesks: permissions.seesOsDesks,
      })
    : false;
  // Owner / responsible / allowedUsers — the same three cases canAccessPage
  // authorizes in firestore.rules, so the screen and the server agree.
  const hasAccess = permissions.isResolved && Boolean(page && personalOpen);
  // «Финстол» (24.12.2026): вместо таблицы стола — заказы ТОЛЬКО этого человека
  // из Google-таблицы ОС, без правки у всех. Чужие строки отсекает база; чужой
  // «Финстол» открывает одно руководство. Это ветка отрисовки, а не отдельная
  // страница: выдача, «Итого», занятость и звук живут в хуках стола ниже и
  // работают в обоих видах.
  const isLead = permissions.isResolved && hasFullAccess(permissions.role);
  const amountsHidden = useAmountsHidden();
  const monthKey = useCurrentPeriodKey();
  const periods = usePeriodSettings();
  /** Стол технаря или ОС: у него месяцы и «Финстол». */
  const monthDesk = Boolean(
    page && (page.osDesk || isMonthlyDesk(page, members)),
  );
  // Этот месяц ведут только по Google-таблице: открыт «Финстол», а «Своя» —
  // это «Прошлые месяцы». `null` — стол или люди ещё грузятся.
  const finOnly = useAfterTyping(
    hasAccess && members.length > 0
      ? monthDesk && isFinPeriod(monthKey, periods)
      : null,
  );
  /** Месяц, с которого открывается «Своя»: нынешний, а у «Прошлых месяцев» — последний свой. */
  const ownKey = finOnly ? lastOwnPeriod(monthKey, periods) : monthKey;
  const original = useDeskOriginalMode({
    uid: permissions.uid,
    ws: page?.workspaceId,
    page: pageId,
    // Другого вида у стола нет — кому он закрыт, скажет сам «Финстол».
    enabled:
      hasAccess &&
      monthDesk &&
      (finOnly || ((isOwnDesk || isLead) && (isLead || !amountsHidden))),
    canConnect: permissions.actsAsOwner,
    revoked: permissions.isResolved && !isLead && Boolean(activeWorkspace?.hideAmounts),
    only: finOnly,
  });
  /** Открыт «Финстол»: таблица стола, её кнопки, итоги и плашки спрятаны. */
  const originalOpen = original.open && !personalSpaceOpen;
  // Статистика и полный экран — про таблицу «Своей». Эффектом, а не в кнопке:
  // «Финстол» открывается и сам — входом на стол из меню.
  useEffect(() => {
    if (!originalOpen) return;
    setStatsOpen(false);
    setTableFullscreen(false);
    setTableImmersive(false);
  }, [originalOpen, setTableFullscreen, setTableImmersive]);
  // Зелёная метка «сюда приехал заказ» в меню гаснет, когда человек видит
  // «Свою»: новый заказ стоит там, под «Финстолом» его не видно. Именно здесь,
  // а не на клике по пункту меню: стол открывают и с обложки, и по ссылке из
  // уведомления, и метка повисла бы навсегда. Пока права и люди не
  // загрузились, «Финстол закрыт» ещё ничего не значит — F5 погасил бы метку,
  // которую человек не видел. Ведут по таблице — наоборот: выданный заказ
  // показан над «Финстолом», а в «Прошлых месяцах» его нет.
  const newOrdersSeen =
    hasAccess && members.length > 0 && original.open === finOnly;
  useEffect(() => {
    if (pageId && newOrdersSeen) clearDeskAlert(pageId);
  }, [pageId, newOrdersSeen, clearDeskAlert]);
  const { subPages, isLoading: subPagesLoading } = useSubPages(
    activeWorkspaceId,
    hasAccess && page ? page.id : null,
  );
  // First visit of a new month: the month autopilot (AppLayout) is about to
  // create/adopt this month's tab and make it default. Hold the initial tab
  // choice until the page doc says it's done, so the desk opens on the new
  // month instead of last month's tab — capped, so a failed write can't
  // leave the desk loading forever.
  const awaitingMonthTab = Boolean(
    page &&
    hasAccess &&
    // Месяц ведут по таблице — вкладки у него не будет.
    !finOnly &&
    page.autoMonthKey !== monthKey &&
    (hasFullDeskAccess || isOwnDesk) &&
    isMonthlyDesk(page, members),
  );
  const [monthWaitExpired, setMonthWaitExpired] = useState(false);
  useEffect(() => {
    setMonthWaitExpired(false);
    if (!awaitingMonthTab) return;
    const timer = window.setTimeout(() => setMonthWaitExpired(true), 5000);
    return () => window.clearTimeout(timer);
  }, [awaitingMonthTab, pageId]);
  const activeSubPage = subPages.find((s) => s.id === activeSubPageId) ?? null;
  const tabScopeReady =
    tabsReady && appliedDefaultForPageRef.current === pageId;
  // Ведут по таблице — строки прошлых месяцев читаем, только когда их открыли.
  // Нет строк — молчат и выдача, и «Итого», и передача ОС ниже.
  const ownIdle = finOnly && original.open;
  const listenMainRows = Boolean(
    hasAccess && page && tabScopeReady && !activeSubPageId && !ownIdle,
  );
  const listenSubRows = Boolean(
    hasAccess && page && tabScopeReady && activeSubPageId && !ownIdle,
  );
  const {
    rows: pageRows,
    isLoading: pageRowsLoading,
    serverSynced: pageRowsSynced,
    accessPending: pageRowsAccessPending,
    accessDenied: pageRowsAccessDenied,
    readError: pageRowsError,
    retry: retryPageRows,
  } = usePageRows(activeWorkspaceId, listenMainRows && page ? page.id : null);
  const {
    rows: subPageRows,
    isLoading: subPageRowsLoading,
    serverSynced: subPageRowsSynced,
    accessPending: subPageRowsAccessPending,
    accessDenied: subPageRowsAccessDenied,
    readError: subPageRowsError,
    retry: retrySubPageRows,
  } = useSubPageRows(
    activeWorkspaceId,
    listenSubRows && page ? page.id : null,
    listenSubRows ? activeSubPageId : null,
  );

  // Apply the default tab once per desk visit. `page` is a new object on
  // every snapshot, so a ref (not [page]) is the "already applied" guard —
  // otherwise later snapshots yank the user back. Wait for subPages: the
  // first page snapshot often has hideMainTab without defaultSubPageId yet
  // (seed writes the month tab after the page doc). Changing default on an
  // already-open desk, or a later snapshot, must not steal a manual click.
  useEffect(() => {
    appliedDefaultForPageRef.current = null;
    userPickedTabRef.current = false;
    setTabsReady(false);
    setActiveSubPageId(null);
  }, [pageId]);

  useEffect(() => {
    if (!page || !pageId || !hasAccess) return;
    if (userPickedTabRef.current) {
      appliedDefaultForPageRef.current = pageId;
      setTabsReady(true);
      return;
    }
    if (appliedDefaultForPageRef.current === pageId) return;
    if (subPagesLoading) return;
    const fromUrl = resolveTabRef(tabParam, page, subPages);
    // `?tab` без `?row` на месячном столе — это F5 или закладка, а не ссылка
    // на строку: 1 октября F5 на сентябрьской вкладке открыл бы сентябрь, и
    // новые заказы ушли бы в прошлый месяц. Такую вкладку решает автопилот.
    const urlTabMonth =
      fromUrl ? subPages.find((s) => s.id === fromUrl)?.monthKey : undefined;
    const urlTabStale =
      tabParam !== null &&
      !focusRowId &&
      fromUrl !== undefined &&
      !finOnly &&
      isMonthlyDesk(page, members) &&
      (awaitingMonthTab || (Boolean(urlTabMonth) && urlTabMonth !== monthKey));
    // Вкладка из адреса — это выбор человека (ссылка на строку прошлого
    // месяца): она не ждёт автопилот месяца и не перебивается им.
    if (tabParam !== null && fromUrl !== undefined && !urlTabStale) {
      userPickedTabRef.current = true;
      appliedDefaultForPageRef.current = pageId;
      setActiveSubPageId(fromUrl);
      setTabsReady(true);
      return;
    }
    if (awaitingMonthTab && !monthWaitExpired) return;
    appliedDefaultForPageRef.current = pageId;
    // Память последней вкладки (только этот месяц) — потом умолчание стола.
    const remembered = resolveTabRef(
      readStoredDeskTab(pageId, ownKey),
      page,
      subPages,
    );
    const chosen =
      remembered !== undefined
        ? remembered
        : finOnly
          ? lastOwnSubPageId(page, subPages, ownKey)
          : initialSubPageId(page, subPages);
    setActiveSubPageId(chosen);
    setTabsReady(true);
    // Устаревшую вкладку в адресе переписываем актуальной: иначе F5 и
    // «поделиться» снова вели бы на прошлый месяц. Запись помечаем своей —
    // эффект «смена ?tab» не должен вернуть старую вкладку, пока адрес не
    // догнал.
    if (urlTabStale) {
      const value = deskTabParam(chosen);
      urlTabRef.current = { value, key: location.key };
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("tab", value);
          return next;
        },
        { replace: true, state: locationStateRef.current },
      );
    }
  }, [
    pageId,
    page,
    subPages,
    subPagesLoading,
    hasAccess,
    awaitingMonthTab,
    monthWaitExpired,
    tabParam,
    focusRowId,
    members,
    monthKey,
    finOnly,
    ownKey,
    location.key,
    setSearchParams,
  ]);

  function handleSelectTab(subPageId: string | null) {
    userPickedTabRef.current = true;
    appliedDefaultForPageRef.current =
      pageId ?? appliedDefaultForPageRef.current;
    setActiveSubPageId(subPageId);
    setTabsReady(true);
    if (pageId) storeDeskTab(pageId, subPageId, ownKey);
    // Человек выбрал вкладку сам — недоделанный поиск строки по `?row` не
    // должен перекинуть его обратно, когда ответ базы придёт.
    rowLookupTargetRef.current = null;
    // Вкладка — в адрес (F5 и «поделиться» возвращают на неё), `?row`
    // остаётся: в истории браузера — без новой записи, чипы месяцев жмут
    // часто.
    const value = deskTabParam(subPageId);
    urlTabRef.current = { value, key: location.key };
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", value);
        return next;
      },
      { replace: true, state: location.state },
    );
  }

  // Адрес сменился уже на открытом столе (уведомление о строке в другой
  // вкладке, «Назад» браузера) — переключаемся на вкладку из адреса. После
  // своего клика адрес и вкладка совпадают, так что эффект молчит.
  useEffect(() => {
    const own = urlTabRef.current;
    if (own) {
      // Свою запись ждём: пока ключ адреса прежний, роутер её ещё не
      // применил. Ключ сменился, а `?tab` не наш — адрес поменял кто-то
      // другой («Назад» браузера), и он главнее.
      if (tabParam !== own.value && location.key === own.key) return;
      urlTabRef.current = null;
    }
    if (!tabsReady || !page || tabParam === null) return;
    if (appliedDefaultForPageRef.current !== pageId) return;
    const target = resolveTabRef(tabParam, page, subPages);
    if (target === undefined || target === activeSubPageId) return;
    // В память не пишем: вкладку по ссылке человек не выбирал, и завтра
    // «Мой стол» не должен открываться на прошлом месяце из-за уведомления.
    userPickedTabRef.current = true;
    setActiveSubPageId(target);
  }, [
    tabParam,
    location.key,
    tabsReady,
    page,
    pageId,
    subPages,
    activeSubPageId,
  ]);

  function goBack() {
    if (cameFrom) {
      // Вернуть и место в списке, откуда пришли (см. useMainScroll).
      navigate(cameFrom.to, { state: { restoreScroll: true } });
      return;
    }
    // `idx` в history.state ставит роутер: 0 — эта запись первая в вкладке,
    // и «назад» ушёл бы с сайта.
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate(page?.osDesk ? "/os-desks" : "/desks");
  }

  // "Продолжить с того места" — remembers the last table page you had open
  // so reopening/reloading the site can jump straight back to it (see the
  // once-only redirect in AppLayout.tsx) instead of always landing on the
  // Dashboard. Purely a browser-local convenience, not synced anywhere.
  useEffect(() => {
    if (!pageId) return;
    try {
      window.localStorage.setItem("nova-crm:last-page-id", pageId);
    } catch {
      /* localStorage can throw in private-browsing edge cases — not worth failing over */
    }
  }, [pageId]);

  const rows = activeSubPageId ? subPageRows : pageRows;
  const rowsLoading =
    !tabsReady || (activeSubPageId ? subPageRowsLoading : pageRowsLoading);
  // Строки в Supabase, а права на стол туда ещё не доехали — см. useSyncedTableRows.
  const rowsAccessPending = activeSubPageId
    ? subPageRowsAccessPending
    : pageRowsAccessPending;
  // Права на стол есть, а этого человека в них нет — доступ закрыли.
  const rowsAccessDenied = activeSubPageId
    ? subPageRowsAccessDenied
    : pageRowsAccessDenied;
  // Строки не прочитались (нет прав, нет связи, кончилась квота) — таблица
  // остаётся скелетом, и без этой полосы человек не знает, что случилось.
  const rowsReadError = activeSubPageId ? subPageRowsError : pageRowsError;
  const retryRows = activeSubPageId ? retrySubPageRows : retryPageRows;
  const rowsFromServer =
    tabsReady && (activeSubPageId ? subPageRowsSynced : pageRowsSynced);

  // В «недавние» — только стол, который открылся: строки пришли с сервера.
  // Недоступный стол (экран «Нужно разрешение», отказ политики Supabase —
  // там строки «с сервера» не бывают) в список не попадает. Под «Финстолом»
  // вместо строк — ответ базы, что он этому человеку открыт.
  const deskOpened = ownIdle
    ? original.state.status === "ready" && original.state.allowed
    : rowsFromServer;
  useEffect(() => {
    if (!pageId || !profile?.uid || !hasAccess || !deskOpened) return;
    recordRecentPage(profile.uid, pageId);
  }, [pageId, profile?.uid, hasAccess, deskOpened]);

  // `?row` без `?tab`: строки нет на открытой вкладке — спрашиваем базу, где
  // она, и дописываем вкладку в адрес (дальше сработает эффект смены `?tab`,
  // а фокус строки в DataTable — уже после загрузки её строк). Один раз на
  // ссылку: повторный поиск той же строки ничего не даст.
  //
  // Ответ отменяет только смена ЦЕЛИ (другая строка, другой стол, вкладка
  // уже в адресе), а не перезапуск эффекта: `rows` и `page` — новые объекты
  // на каждом снимке, и отмена по cleanup глушила ответ, а повтор запрещала
  // метка «уже искали» — строка молча не открывалась.
  const rowLookupRef = useRef<string | null>(null);
  const rowLookupTargetRef = useRef<string | null>(null);
  useEffect(() => {
    const target =
      focusRowId && pageId && tabParam === null
        ? `${pageId}:${focusRowId}`
        : null;
    rowLookupTargetRef.current = target;
    if (!target || !focusRowId || !pageId) return;
    if (!tabsReady || !page || !activeWorkspaceId || !hasAccess) return;
    // «Строки нет на вкладке» решаем только по снимку с сервера: кэш или
    // пустота Supabase до подтверждения прав — ещё не ответ, и метку
    // «уже искали» до него не ставим.
    if (rowsLoading || !rowsFromServer) return;
    if (rowLookupRef.current === target) return;
    rowLookupRef.current = target;
    if (rows.some((r) => r.id === focusRowId)) return;
    const notFound = () => {
      if (rowLookupTargetRef.current === target)
        toast.error("Строка не найдена на этом столе");
    };
    void lookupRowTab(activeWorkspaceId, pageId, focusRowId)
      .then((tab) => {
        if (rowLookupTargetRef.current !== target) return;
        if (tab === undefined) {
          notFound();
          return;
        }
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("tab", deskTabParam(tab));
            return next;
          },
          { replace: true, state: locationStateRef.current },
        );
      })
      .catch(notFound);
  }, [
    focusRowId,
    tabParam,
    tabsReady,
    page,
    pageId,
    activeWorkspaceId,
    hasAccess,
    rowsLoading,
    rowsFromServer,
    rows,
    setSearchParams,
  ]);

  // Карта столбцов месячной вкладки — её читает ОС, когда ведёт заказ в
  // чужом столе (см. WorkspacePage.osFieldKeys).
  useOsFieldKeysPublisher({
    page: hasAccess ? page : null,
    subPage: activeSubPage,
    canEdit: Boolean(page && permissions.canEditPageData(page)),
  });

  // Ник ОС — он уходит в столбец «Ответственный» стола технаря: по нему
  // считаются заказы ОС, его оценки и право оценивать.
  const myOsNickValue =
    members.find((m) => m.uid === permissions.uid)?.osNickValue ?? "";
  // Стол ОС: заказы этого ОС в столах технарей — один запрос на весь стол.
  const isMyOsDesk = Boolean(
    page?.osDesk && page.responsibleUserId === permissions.uid,
  );
  // Кто сейчас ведёт выдачу заказов этого стола ОС (жалоба Nurba 26.09.2026:
  // «у ОС ставлю заказ — не переходит к технарю, статус и смена технаря тоже»).
  // Проход выдачи работал ТОЛЬКО в браузере самого ОС: Owner правил чужой стол
  // ОС, а до технаря ничего не доезжало, пока этот ОС сам не откроет свой стол.
  // Теперь проход идёт и у настоящего Owner (база пускает его писать в любой
  // стол) — от имени ОС этого стола: метка `os_uid`, его ник, его заказы.
  // Тимлиду нельзя: в чужих столах он пишет только статус.
  const dispatchOsUid =
    page?.osDesk && page.responsibleUserId && (isMyOsDesk || permissions.upkeepOwner)
      ? page.responsibleUserId
      : null;
  const runsOsDispatch = Boolean(dispatchOsUid);
  const dispatchOsNickValue =
    members.find((m) => m.uid === dispatchOsUid)?.osNickValue ?? "";
  // Кто смотрит — для замка строк-заказов. Один объект на смену прав, а не
  // новый на каждый рендер: от него зависит `cellLockFor`, а от неё — memo
  // каждой строки таблицы.
  // Тимлид+ правит строки всех столов, как Owner (rows_edit_all_workspaces).
  const viewerIsOwner =
    permissions.actsAsOwner || permissions.editsAllDesks;
  const viewerIsTeamLead = permissions.hasRole("teamlead") && !viewerIsOwner;
  const viewer = useMemo(
    () => ({
      uid: permissions.uid,
      isOwner: viewerIsOwner,
      isTeamLead: viewerIsTeamLead,
    }),
    [permissions.uid, viewerIsOwner, viewerIsTeamLead],
  );
  // «Заказы заводит только ОС»: в столе ТЕХНАРЯ пропадают «Строка» и
  // «Быстрый заказ», а ячейки закрыты замком (Owner не ограничиваем).
  const ordersFromOsOnly = Boolean(
    activeWorkspace?.osManagedDesks &&
    page &&
    !page.osDesk &&
    // Owner разрешил технарю править этот стол самому.
    !page.techEditable &&
    !permissions.actsAsOwner &&
    !permissions.editsAllDesks,
  );
  // «Технари заполняют сами» (вкладка Owner «Правка столов»): всем разом
  // (`workspace.techFillsAll`) или этому столу (`page.techEditable`) —
  // строки-заказы ОС технарь тогда тоже правит; базу держит `rows_tech_fills`.
  // Пока база не знает этот режим (SQL 20261001 не вставлен), строки ОС в
  // Supabase заперты — интерфейс их не открывает, иначе правка упала бы.
  const deskModeSupported = useDeskModeSupported(activeWorkspaceId);
  const techFills = Boolean(
    page &&
    !page.osDesk &&
    (activeWorkspace?.techFillsAll || page.techEditable) &&
    deskModeSupported === true,
  );
  // Авто-передача ОС (просьба Nurba 05.10.2026, SQL 20261045): на столе
  // «Заполняет сам» заказ с ником ОС сам уходит ОС, без кнопки «Передать ОС».
  // Здесь стол отдаёт очереди свои строки, догоняет недоехавшее и знает, почему
  // строка «не у ОС». `active` — функция работает именно на этом столе; в
  // остальных режимах, без SQL и при выключателе Owner хук ничего не делает.
  const techSync = useTechDeskSync({
    workspaceId: activeWorkspaceId,
    page: hasAccess ? page : null,
    tabId: activeSubPageId ?? "",
    rows,
    enabled: Boolean(
      techFills && hasAccess && page && permissions.canEditPageData(page),
    ),
    rowsFromServer,
  });
  const myOrders = useMyOrderRows(
    activeWorkspaceId,
    dispatchOsUid ?? permissions.uid,
    runsOsDispatch,
  );
  // Заказы технарей с ником ОС сами едут на стол (useOsOrderClaims):
  // открыли свой стол — проверить сразу, забрали заказ — перечитать свои
  // заказы, иначе проход стола не увидит копию нового заказа.
  const refreshMyOrders = myOrders.refresh;
  useEffect(() => {
    if (!isMyOsDesk) return;
    window.dispatchEvent(new Event(OS_CLAIM_KICK_EVENT));
    const onClaimed = () => refreshMyOrders();
    window.addEventListener(OS_CLAIMED_EVENT, onClaimed);
    return () => window.removeEventListener(OS_CLAIMED_EVENT, onClaimed);
  }, [isMyOsDesk, refreshMyOrders]);
  // Свои заказы на «Заказах» со стола — с живыми откликами: выбрать технаря
  // можно прямо в ячейке «Технарь» (OsExchangePicker), не уходя на «Заказы».
  const bigView = bigQueueView(
    useBigOrderQueue(activeWorkspaceId, Boolean(page?.osDesk)),
  );
  const exchange = useMyExchangeOrders(
    activeWorkspaceId,
    dispatchOsUid ?? permissions.uid,
    runsOsDispatch,
  );
  // Просьбы технарей к этому ОС («поставьте „Готово“», «удалите») — та же
  // подписка, что счётчик на «Стол ОС» в меню. На строке — метка «Просит: …»
  // в ячейке статуса, решение — в окне (OsRequestDecisionDialog).
  // Owner и Тимлид на ЧУЖОМ столе ОС тоже видят просьбы к этому ОС и решают
  // их (жалоба Nurba 25.09.2026: «зашёл на стол ОС — ничего не вижу»):
  // правило orderRequests пускает руководство читать и решать.
  const leaderSeesOsRequests = Boolean(
    page?.osDesk &&
      !isMyOsDesk &&
      page.responsibleUserId &&
      permissions.canManageUsers,
  );
  const osRequestsUid = isMyOsDesk
    ? permissions.uid
    : leaderSeesOsRequests
      ? (page?.responsibleUserId ?? null)
      : null;
  const osRequests = useOsPendingOrderRequests(
    activeWorkspaceId,
    osRequestsUid,
    isMyOsDesk || leaderSeesOsRequests,
  );
  // Заказы этого ОС у технарей — для руководства отдельным чтением (свой
  // список `myOrders` у хозяина стола держит проход выдачи, его не трогаем).
  // У Owner, который сам ведёт выдачу этого стола, тот же список уже читает
  // `myOrders` — второй раз не читаем.
  const viewedOsOrders = useMyOrderRows(
    activeWorkspaceId,
    leaderSeesOsRequests && !runsOsDispatch ? (page?.responsibleUserId ?? null) : null,
    leaderSeesOsRequests && !runsOsDispatch,
  );
  const requestMirrors = runsOsDispatch ? myOrders.rows : viewedOsOrders.rows;
  const refreshRequestMirrors = runsOsDispatch
    ? myOrders.refresh
    : viewedOsOrders.refresh;
  const osRequestByRow = useMemo(() => {
    const map = new Map<string, OrderRequest>();
    if (!osRequestsUid) return map;
    for (const request of osRequests.requests) {
      // Строку ОС ищем через строку-заказ ОС у технаря; запрос пишет технарь.
      const mirror = findRequestMirror(
        request,
        requestMirrors,
        osRequestsUid,
      );
      const rowId = mirror?.srcRowId || request.srcRowId;
      if (rowId && !map.has(rowId)) map.set(rowId, request);
    }
    return map;
  }, [osRequests.requests, requestMirrors, osRequestsUid]);
  const [decideRequestId, setDecideRequestId] = useState<string | null>(null);
  const [pickOrderId, setPickOrderId] = useState<string | null>(null);
  const pickOrder = pickOrderId
    ? (exchange.byId.get(pickOrderId) ?? null)
    : null;
  // Уведомление «готов взять заказ» ведёт сюда с `?pick=<заказ>` — сразу
  // открываем выбор. Параметр снимаем: F5 не должен открывать окно снова.
  const pickParam = searchParams.get("pick");
  useEffect(() => {
    if (!pickParam || !exchange.loaded) return;
    if (exchange.byId.has(pickParam)) setPickOrderId(pickParam);
    else toast.info("Этот заказ уже отдан или снят с «Заказов»");
    const next = new URLSearchParams(searchParams);
    next.delete("pick");
    setSearchParams(next, { replace: true, state: locationStateRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickParam, exchange.loaded]);
  // Ключи ячеек открытой таблицы стола ОС: столбец мог завести сам ОС, и
  // фиксированные `status`/`technician` тогда смотрели бы мимо.
  const osTableColumns = activeSubPage ? activeSubPage.columns : page?.columns;
  const osKeys = useMemo(
    () => resolveOsDeskKeys(osTableColumns),
    [osTableColumns],
  );
  const osTechPickerKeys = useMemo(
    () => [osKeys.technician],
    [osKeys.technician],
  );
  // Касса ОС: способ оплаты у «Цены» и «Апсейла», «Итого» только для чтения.
  const isOsDeskPage = Boolean(page?.osDesk);
  // Добавки в ячейках стола ОС: способ оплаты у «Цены» и «Апсейла» (у
  // апсейла ещё и его дата) и столбец «Даты» — получен / выдан.
  const osAddonKeys = useMemo(
    () => [osKeys.price, osKeys.upsell, osKeys.dates, osKeys.tranche],
    [osKeys.price, osKeys.upsell, osKeys.dates, osKeys.tranche],
  );
  const osLockedKeys = useMemo(
    () =>
      isOsDeskPage
        ? {
            [osKeys.total]:
              "«Итого» считает стол сам: цена и апсейл за вычетом комиссии способа оплаты",
            [osKeys.dates]:
              "Даты ставятся кнопками в ячейке: пунктир — рекомендуемая дата, нажмите, чтобы поставить; поставленную — нажмите, чтобы поменять",
            [osKeys.tranche]:
              "Второй транш ставится кнопкой в ячейке: сумма и «принят». Пометка только для вас — технарю и в кассу уходит общая сумма",
          }
        : undefined,
    [isOsDeskPage, osKeys.total, osKeys.dates, osKeys.tranche],
  );
  const paymentMethods = useMemo(
    () => paymentMethodsOf(activeWorkspace),
    [activeWorkspace],
  );
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  /**
   * Даты заказа (только дата) для столбца «Даты», апсейла и карточки строки:
   * поставленные ОС (`osReceivedOn`/`osIssuedOn`/`{апсейл}__on`) и
   * рекомендуемые для кнопки — дата строки, выдача копии технарю
   * (`osIssuedAt`, у выданных раньше — когда завели копию), дата апсейла.
   * Пока заказ на «Заказах» — «ждёт откликов» / «едет».
   */
  function osSlotsOf(row: PageRow) {
    const mirror = myOrders.bySource.get(row.id);
    return osDateSlots(row, {
      upsellKey: osKeys.upsell,
      mirrorCreatedAt: mirror?.createdAt ?? null,
    });
  }
  function osDatesOf(row: PageRow): OsDatesInfo {
    const slots = osSlotsOf(row);
    const onExchange = row.orderId ? exchange.byRow.get(row.id) : undefined;
    return {
      received: slots.received,
      issued: slots.issued,
      exchange:
        onExchange &&
        (onExchange.status === "open" || onExchange.status === "assigned")
          ? { status: onExchange.status }
          : null,
    };
  }
  /** ОС ставит дату сам (кнопкой «рекомендуем» или выбором дня). */
  async function setOsRowDate(
    row: PageRow,
    slot: OsDateSlot,
    value: number | null,
  ) {
    if (!activeWorkspaceId || !page) return;
    const patch = { [slot.key]: value === null ? null : String(value) };
    try {
      if (activeSubPageId)
        await updateSubPageRowCellsBulk(
          activeWorkspaceId,
          page.id,
          activeSubPageId,
          row.id,
          patch,
        );
      else await updateRowCellsBulk(activeWorkspaceId, page.id, row.id, patch);
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось поставить дату"));
    }
  }
  /**
   * Второй транш — личная пометка ОС (utils/osTranche.ts): сумма и «принят».
   * Пишется в служебные ячейки строки стола ОС, технарю не уходит.
   */
  async function setOsRowTranche(row: PageRow, change: Parameters<TrancheSetter>[0]) {
    if (!activeWorkspaceId || !page) return;
    const patch = change === "clear" ? trancheClearPatch() : tranchePatch(change);
    if (Object.keys(patch).length === 0) return;
    try {
      if (activeSubPageId)
        await updateSubPageRowCellsBulk(
          activeWorkspaceId,
          page.id,
          activeSubPageId,
          row.id,
          patch,
        );
      else await updateRowCellsBulk(activeWorkspaceId, page.id, row.id, patch);
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось записать второй транш"));
    }
  }
  // Здесь, а не `canEditData` ниже: тот объявлен после ранних возвратов.
  const osDatesEditable = Boolean(page && permissions.canEditPageData(page));
  const setOsDate = osDatesEditable
    ? (row: PageRow) => (slot: OsDateSlot, value: number | null) =>
        void setOsRowDate(row, slot, value)
    : null;
  // Второй транш — пометка САМОГО ОС (решение Nurba): правит только хозяин
  // стола ОС; Owner, Тимлид и остальные видят её, но не меняют.
  const setOsTranche = osDatesEditable && isMyOsDesk
    ? (row: PageRow): TrancheSetter => (change) => void setOsRowTranche(row, change)
    : null;
  // Что ещё, кроме самой строки, меняет «Даты»: копии у технарей (дата
  // заведения — запасная «выдан») и заказы на «Заказах». Строки таблицы
  // перерисовываются только при смене этой подписи (TableRow сравнивает пропсы).
  const osDatesVersion = isOsDeskPage
    ? [
        ...[...exchange.byRow].map(([id, o]) => `${id}:${o.status}`),
        ...[...myOrders.bySource].map(([id, m]) => `${id}@${m.createdAt ?? 0}`),
      ]
        .sort()
        .join("|")
    : "";

  // Стол ОС выдаёт заказы сам: заполнил строку, выбрал технаря — заказ у
  // него. Тот же проход везёт статус в обе стороны (см. хук).
  /**
   * Строка стола ОС, которой выбирают технаря (полноэкранный список), и
   * зачем: `give` — выбор и есть выдача, `change` — сменить технаря (заказ
   * переедет).
   */
  const [techPick, setTechPick] = useState<{
    rowId: string;
    mode: "give" | "change";
  } | null>(null);
  const techPickRow = techPick
    ? (rows.find((r) => r.id === techPick.rowId) ?? null)
    : null;
  const [techPickBusy, setTechPickBusy] = useState(false);
  /** «Только наметить технаря — отдам позже»: выбор пишет один ник. */
  const [techPlanOnly, setTechPlanOnly] = useState(false);
  function openTechPicker(rowId: string, mode: "give" | "change") {
    setTechPlanOnly(false);
    setTechPick({ rowId, mode });
  }
  /** Заказ строки уже у технаря: есть копия или её адрес на строке. */
  const rowIssued = (row: PageRow) =>
    osRowIssued(row, myOrders.bySource.get(row.id) ?? null);
  /** «Всем технарям — на „Заказы“» из окна выбора технаря — то же, что «Общий» в «Как выдать?». */
  const sendOsRowToExchange = useSendOsRowToExchange();
  async function sendTechPickToExchange() {
    if (!page || !techPickRow) return;
    const row = techPickRow;
    const client = cellStr(row, osKeys.client) || "Заказ";
    setTechPickBusy(true);
    try {
      await sendOsRowToExchange({ row, pageId: page.id, tabId: activeSubPageId, keys: osKeys });
      setTechPick(null);
      toast.success(`${client} — на «Заказах»`, {
        description: "Технари получили уведомление. Отклики появятся в столбце «Технарь» — нажмите и выберите технаря.",
      });
    } catch (error) {
      toast.error(firestoreErrorText(error, error instanceof Error && error.message ? error.message : "Не удалось выставить заказ на «Заказы»"));
    } finally {
      setTechPickBusy(false);
    }
  }
  async function setRowTechnician(nick: string, name = "", uid = "") {
    if (!activeWorkspaceId || !page || !techPickRow) return;
    const row = techPickRow;
    const client = cellStr(row, osKeys.client) || "Заказ";
    const issued = rowIssued(row);
    const onApproval = isApprovalStatusValue(
      cellStr(row, osKeys.status),
      osStatusOptions,
    );
    // Выбрать технаря невыданному заказу на «Утверждении» — это и есть
    // выдача (решение Nurba 24.09.2026): ник и «В работе» ОДНОЙ записью, как
    // «Одному технарю» в «Как выдать?». Раньше писался только ник, и ОС
    // искал вторую кнопку «В работу». «Только наметить» — по-старому, ник.
    // Сам проход заказ на «Утверждении» по-прежнему не отдаёт. Строка без
    // клиента — ещё не заказ: ей только ник.
    const isOrder = cellStr(row, osKeys.client) !== "";
    const cells: Record<string, string> = { [osKeys.technician]: nick };
    if (nick && isOrder && onApproval && !issued && !techPlanOnly) {
      const inProgress = findInProgressStatusOption([...osStatusOptions])?.value;
      if (inProgress) cells[osKeys.status] = inProgress;
    }
    setTechPickBusy(true);
    try {
      await sbPatchRow(
        activeWorkspaceId,
        page.id,
        activeSubPageId,
        row.id,
        { cells },
      );
      setTechPick(null);
      // Крупный заказ («300к+»): технарю +1 к счётчику, и из очереди он
      // уходит в группу (просьбы Nurba 29.09.2026). «Только наметить» —
      // ещё не выдача.
      if (nick && isOrder && !(onApproval && !issued && techPlanOnly)) {
        noteBigQueuePick(activeWorkspaceId, uid, osRowGross(row, osKeys), bigOrderRowKey(page.id, row.id));
      }
      const who = name || "технарю";
      if (!nick) {
        if (issued)
          toast.success(`${client}: технарь снят`, {
            description: "Заказ уберётся из его стола через секунду.",
          });
      } else if (cells[osKeys.status]) {
        toast.success(`${client} → ${who}`, {
          description:
            "Статус — «В работе», заказ уедет в его стол через секунду.",
        });
      } else if (issued) {
        toast.success(`${client} → ${who}`, {
          description:
            "Заказ переедет: у прежнего технаря уберётся, у нового появится.",
        });
      } else if (!onApproval) {
        toast.success(`${client} → ${who}`, {
          description: "Заказ уедет в его стол через секунду.",
        });
      }
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось выбрать технаря"));
    } finally {
      setTechPickBusy(false);
    }
  }
  const osDispatch = useOsDeskDispatch({
    workspaceId: activeWorkspaceId,
    enabled: runsOsDispatch && hasAccess && !ownIdle,
    pageId: page?.id ?? "",
    subPageId: activeSubPageId,
    rows,
    columns: osTableColumns,
    orders: myOrders,
    osUid: dispatchOsUid ?? permissions.uid,
    osNickValue: isMyOsDesk ? myOsNickValue : dispatchOsNickValue,
    // Сам ОС или Owner от его имени: вернуть технарю его строку они могут
    // по-разному (см. хук, авто-передача ОС).
    actorUid: permissions.uid,
    rowsFromServer,
    exchange,
  });

  // «Итого» стола ОС догоняет цену, апсейл и способы оплаты — кто бы их ни
  // поменял. Пишет сессия того, кто вправе править стол (сам ОС или Owner).
  useOsTotalsKeeper({
    workspaceId: activeWorkspaceId,
    pageId: page?.id ?? "",
    subPageId: activeSubPageId,
    rows,
    columns: osTableColumns,
    keys: osKeys,
    enabled: Boolean(
      isOsDeskPage && hasAccess && page && permissions.canEditPageData(page),
    ),
    rowsFromServer,
  });

  // Ячейка «Технарь» стола ОС — ОДНО состояние на таблицу, «Карточки» и
  // карточку строки (utils/osTechCell.ts): кто технарь и одно следующее
  // действие. Жалоба Nurba 24.09.2026: «непонятно, кто технарь и что
  // нажимать» — было пять входов с разными словами.
  const [osActionBusy, setOsActionBusy] = useState<Set<string>>(
    () => new Set(),
  );
  const osStatusOptions = ensureApprovalStatus(
    ensureDoneStatus(activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS),
  );
  // Метка «статус не совпал» показывается не сразу после правки, а когда
  // проход уже должен был довезти статус (8 с). Раньше ради неё раз в 10 с
  // перерисовывалась вся страница вместе с таблицей; теперь таблица сама
  // пересчитывает ТОЛЬКО метки (`cellAction.tickMs`, см. DataTable).
  const OS_CELL_ACTION_TICK_MS = 10_000;
  const cellStr = (row: PageRow, key: string | null | undefined) => {
    const v = key ? row.cells[key] : null;
    return v === null || v === undefined ? "" : String(v).trim();
  };
  const techNickOptions = activeWorkspace?.techNickOptions;
  // Кто за ником — один расчёт на ник, пока не сменились люди и ники
  // (ячеек на столе сотни, людей — десятки).
  const techIdentityOf = useMemo(() => {
    const cache = new Map<string, TechIdentity | null>();
    return (nick: string): TechIdentity | null => {
      if (!cache.has(nick))
        cache.set(nick, resolveTechIdentity(nick, members, techNickOptions));
      return cache.get(nick) ?? null;
    };
  }, [members, techNickOptions]);
  /** Заказ от порога «Заказов от 300к+» — выдаётся только из очереди. */
  function isBigRow(row: PageRow): boolean {
    return Boolean(
      bigView &&
      bigView.queue.length > 0 &&
      isBigCheck(osRowGross(row, osKeys), bigView.threshold),
    );
  }
  /** Состояние ячейки «Технарь» строки своего стола ОС. */
  function osTechStateOf(row: PageRow): OsTechCellState | null {
    const state = osTechStateBase(row);
    if (
      !state ||
      !bigView ||
      !state.chip ||
      !["issue", "reissue", "pick"].includes(state.kind) ||
      !isBigRow(row)
    )
      return state;
    const tag = `${shortMoney(bigView.threshold)}+`;
    return {
      ...state,
      chip: { ...state.chip, label: `Выдать · ${tag}` },
      title: `Заказ от ${shortMoney(bigView.threshold)}: отдаётся только технарю из очереди ответственного`,
    };
  }
  function osTechStateBase(row: PageRow): OsTechCellState | null {
    const nick = cellStr(row, osKeys.technician);
    const order = exchange.byRow.get(row.id);
    return osTechCellState({
      row,
      keys: osKeys,
      statusOptions: osStatusOptions,
      mirror: myOrders.bySource.get(row.id) ?? null,
      mirrorsLoading: myOrders.loading,
      problem: osDispatch.problems[row.id] ?? null,
      exchange: order
        ? {
            id: order.id,
            status: order.status,
            claims: claimCount(order),
            assignedName: order.assignedName,
          }
        : null,
      exchangeLoaded: exchange.loaded,
      identity: nick ? techIdentityOf(nick) : null,
      assignedIdentity:
        order?.status === "assigned"
          ? techIdentityOfUid(
              order.assignedUid,
              order.assignedName,
              members,
              techNickOptions,
            )
          : null,
      issuedAt: slotShown(osSlotsOf(row).issued),
      finOnly,
      now: Date.now(),
    });
  }
  // «Выдать из очереди» с «Заказов» ведёт сюда с `?bigq=<строка>` — окно
  // выдачи открывается само. Параметр снимаем: F5 не должен открывать снова.
  const bigqParam = searchParams.get("bigq");
  useEffect(() => {
    if (!bigqParam || !runsOsDispatch || !rowsFromServer) return;
    const row = rows.find((r) => r.id === bigqParam);
    if (row) void runOsTechAction(row, "choice");
    else toast.info("Строка заказа не найдена в этой вкладке");
    const next = new URLSearchParams(searchParams);
    next.delete("bigq");
    setSearchParams(next, { replace: true, state: locationStateRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bigqParam, runsOsDispatch, rowsFromServer]);
  /** Чип действия в ячейке — из того же состояния. */
  /** Метка в ячейке статуса стола ОС: технарь просит сменить статус / удалить. */
  function osRequestCellView(row: PageRow): CellActionView | null {
    const request = osRequestByRow.get(row.id);
    if (!request) return null;
    // Только значок в конце ячейки (Nurba 25.09.2026: подпись «Просит: Ждём
    // оплату» закрывала весь статус); что просят — во всплывашке и в окне.
    return {
      kind: `req:${request.id}`,
      label: "",
      title: `${(() => {
        const tech = members.find((m) => m.uid === request.techUid);
        return tech ? displayNameOf(tech) : "Технарь";
      })()} просит ${request.kind === "delete" ? "удалить заказ" : `статус «${request.statusLabel ?? request.status}»`}. Нажмите, чтобы решить`,
      tone: "warning",
      icon: "hand",
    };
  }
  function osCellView(row: PageRow): CellActionView | null {
    const state = osTechStateOf(row);
    if (!state?.chip) return null;
    return {
      kind: state.kind,
      label: state.chip.label,
      title: state.title,
      tone: state.chip.tone,
      icon: state.chip.icon ?? undefined,
      passive: state.chip.passive,
      busy: osActionBusy.has(row.id),
    };
  }
  /**
   * Своя отрисовка ячеек стола ОС: в «Технаре» — кто (бейдж: аватар, ник,
   * имя) или что (не выдан, ждём отклики); у статуса «Утверждение» —
   * подсказка, что это значит (нигде не объяснялось).
   */
  function osCellDisplay(row: PageRow, colKey: string): React.ReactNode | undefined {
    if (colKey === osKeys.status) {
      const status = cellStr(row, osKeys.status);
      if (!status || !isApprovalStatusValue(status, osStatusOptions))
        return undefined;
      return (
        <span
          className="flex min-w-0"
          title="Утверждение — заказ ещё не выдан. Выдайте его в столбце «Технарь»"
        >
          <StatusBadge
            value={status}
            options={osStatusOptions}
            variant="plain"
            muteDone
          />
        </span>
      );
    }
    if (colKey !== osKeys.technician) return undefined;
    const state = runsOsDispatch ? osTechStateOf(row) : null;
    if (state) return <OsTechLeftView left={state.left} title={state.title} />;
    const nick = cellStr(row, osKeys.technician);
    return nick ? <TechBadge identity={techIdentityOf(nick)} /> : undefined;
  }
  // От чего ещё, кроме самой строки, зависит эта отрисовка: люди, фото и
  // ники, заказы на «Заказах» (отклики, кому отдан), копии у технарей.
  const osCellDisplayVersion = isOsDeskPage
    ? [
        bigView ? `${bigView.threshold}:${bigView.queue.length}` : "",
        techIdentitySignature(members, techNickOptions),
        osStatusOptions.map((o) => `${o.value}:${o.label}:${o.color}`).join("|"),
        runsOsDispatch
          ? [...exchange.byRow]
              .map(
                ([id, o]) =>
                  `${id}:${o.status}:${claimCount(o)}:${o.assignedUid ?? ""}:${o.assignedName ?? ""}`,
              )
              .sort()
              .join("|")
          : "",
        runsOsDispatch
          ? // Левая часть от статуса копии не зависит (его показывает чип),
            // поэтому `myOrders.loading` сюда не входит: перечитывание своих
            // заказов после каждой выдачи перерисовывало бы все строки.
            `${exchange.loaded ? 1 : 0}:${[...myOrders.bySource.keys()].sort().join(",")}`
          : "",
      ].join("#")
    : "";
  const osDisplayKeys = useMemo(
    () => [osKeys.technician, osKeys.status],
    [osKeys.technician, osKeys.status],
  );
  /** «Карточки» на телефоне: под карточкой — технарь и тот же чип. */
  function osCardFooter(row: PageRow) {
    const state = osTechStateOf(row);
    if (!state) return null;
    const view = osCellView(row);
    return (
      <>
        <span className="flex min-w-0 flex-1">
          <OsTechLeftView left={state.left} title={state.title} />
        </span>
        {view ? (
          <CellActionButton
            view={view}
            inline
            coarsePointer
            onRun={() => void runOsCellAction(row)}
          />
        ) : null}
      </>
    );
  }
  /** Выбор способа оплаты у цены или апсейла: id, снимок комиссии и новое «Итого» — одной записью. */
  async function pickPayment(
    row: PageRow,
    colKey: string,
    method: PaymentMethod | null,
  ) {
    if (!activeWorkspaceId || !page) return;
    const patch: Record<string, string | number | null> = paymentPatch(
      colKey,
      method,
    );
    if (osTableColumns?.some((c) => c.key === osKeys.total)) {
      const total = osRowTotal({ cells: { ...row.cells, ...patch } }, osKeys);
      patch[osKeys.total] = total === null ? null : String(total);
    }
    try {
      if (activeSubPageId)
        await updateSubPageRowCellsBulk(
          activeWorkspaceId,
          page.id,
          activeSubPageId,
          row.id,
          patch,
        );
      else await updateRowCellsBulk(activeWorkspaceId, page.id, row.id, patch);
    } catch (error) {
      toast.error(
        firestoreErrorText(error, "Не удалось сохранить способ оплаты"),
      );
    }
  }
  /**
   * Сумма цены или апсейла из «Кассы» карточки строки (просьба Nurba
   * 25.09.2026: «тут надо, чтобы можно было изменять суммы»). Число
   * канонизируется, как в ячейке («1 500,50» → «1500.5»), «Итого» пересчитано
   * той же записью; дату апсейла ставит useOsTotalsKeeper, как при правке в
   * таблице.
   */
  async function setOsAmount(row: PageRow, colKey: string, raw: string) {
    if (!activeWorkspaceId || !page) return;
    const value = raw.trim() === "" ? "" : normalizeNumericInput(raw);
    if (value !== "" && parseLooseNumber(value) === null) {
      toast.error("Нужна сумма числом");
      return;
    }
    if (String(row.cells[colKey] ?? "") === value) return;
    const patch: Record<string, string | number | null> = { [colKey]: value };
    if (osTableColumns?.some((c) => c.key === osKeys.total)) {
      const total = osRowTotal({ cells: { ...row.cells, ...patch } }, osKeys);
      patch[osKeys.total] = total === null ? null : String(total);
    }
    try {
      if (activeSubPageId)
        await updateSubPageRowCellsBulk(
          activeWorkspaceId,
          page.id,
          activeSubPageId,
          row.id,
          patch,
        );
      else await updateRowCellsBulk(activeWorkspaceId, page.id, row.id, patch);
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось сохранить сумму"));
    }
  }
  const isRealOwner =
    permissions.actsAsOwner;

  /** «Выдать…» из ячейки или карточки — вопрос открыт кнопкой, а не статусом. */
  const [choiceFromButton, setChoiceFromButton] = useState<string | null>(
    null,
  );
  function openOsChoice(rowId: string) {
    setChoiceFromButton(rowId);
    osDispatch.openChoice(rowId);
  }
  /** Выдать заново тому же технарю (копию у него удалили). */
  async function reissueOsRow(row: PageRow) {
    if (!activeWorkspaceId || !page) return;
    const client = cellStr(row, osKeys.client) || "Заказ";
    try {
      const { techName } = await pushOsRowToTech({
        workspaceId: activeWorkspaceId,
        osUid: permissions.uid,
        osNickValue: myOsNickValue,
        row,
        pageId: page.id,
        subPageId: activeSubPageId,
        keys: osKeys,
        mirror: myOrders.bySource.get(row.id) ?? null,
        pages: workspaceDesks,
        members,
        statusOptions: osStatusOptions,
      });
      myOrders.refresh();
      toast.success(`${client} → ${techName}`, {
        description: "Заказ снова в его столе.",
      });
    } catch (error) {
      toast.error(
        firestoreErrorText(
          error,
          error instanceof Error ? error.message : "Не удалось выдать заказ",
        ),
      );
    }
  }
  /**
   * Одно действие ячейки «Технарь» (чип, нажатие на ячейку, главная кнопка
   * карточки). Решает `kind` состояния, а не подпись метки: раньше ветки
   * сравнивали тексты «Не доехал» / «Статус не совпал» и ломались от правки
   * слов.
   */
  async function runOsTechAction(row: PageRow, action: OsTechAction) {
    if (!activeWorkspaceId || !page) return;
    const client = cellStr(row, osKeys.client) || "Заказ";
    const state = osTechStateOf(row);
    switch (action) {
      case "none":
        return;
      case "choice":
        // «Общий» (на «Заказы») — только у самого ОС: довозит такой заказ до
        // технаря его сессия (useOsExchangeHandoff), а заказ, выставленный
        // Owner, не довёз бы никто. Owner на чужом столе ОС выдаёт напрямую.
        if (!isMyOsDesk) {
          openTechPicker(row.id, "give");
          return;
        }
        openOsChoice(row.id);
        return;
      case "picker-give":
        openTechPicker(row.id, "give");
        return;
      case "picker-change":
        openTechPicker(row.id, "change");
        return;
      case "exchange-picker": {
        const id = state?.exchangeId ?? exchange.byRow.get(row.id)?.id;
        if (id && exchange.byId.has(id)) setPickOrderId(id);
        else navigate("/orders");
        return;
      }
      case "handoff-toast":
        toast.info(`${client}: заказ едет к технарю`, {
          description:
            "Ник технаря появится в строке сам, как только заказ доедет.",
        });
        return;
      case "loading-toast":
        toast.info(`${client}: секунду`, { description: state?.title });
        return;
      case "problem-toast": {
        const problem = osDispatch.problems[row.id] ?? state?.title ?? "";
        // Копию у технаря удалили (или заказ вернули ему на «Правке столов») —
        // тому же технарю заказ сам больше не уходит. После удаления выдать
        // заново можно здесь; после «Вернуть» строка заказа лежит у технаря,
        // и новая копия была бы дублем — тогда кнопки нет, только объяснение.
        const lost = problem === OS_DEAD_LINK_PROBLEM;
        let returned = false;
        // Стол технаря «только для Owner»: выдать заново может только Owner.
        const blocked = { reason: "" };
        if (lost) {
          const techUid = techUidByNick(members, cellStr(row, osKeys.technician));
          if (techUid) {
            returned = await returnedRowOnTechDesk({
              workspaceId: activeWorkspaceId,
              row,
              techUid,
              pages: workspaceDesks,
            }).catch((error) => {
              if (error instanceof OwnerOnlyReissueError) blocked.reason = error.message;
              return false;
            });
          }
        }
        toast.error(`${client}: заказ не доходит до технаря`, {
          description: blocked.reason || (returned ? OS_RETURNED_REISSUE_ERROR : problem),
          action:
            lost && !returned && !blocked.reason
              ? { label: "Выдать заново", onClick: () => void reissueOsRow(row) }
              : undefined,
        });
        return;
      }
      case "give":
      case "push-status":
        break;
    }
    setOsActionBusy((prev) => new Set(prev).add(row.id));
    try {
      if (action === "push-status") {
        const mirror = myOrders.bySource.get(row.id) ?? null;
        if (!mirror?.statusKey || !mirror.deskPageId)
          throw new Error("Копия заказа у технаря ещё не прочитана");
        await sbPatchRow(
          activeWorkspaceId,
          mirror.deskPageId,
          mirror.tabId || null,
          mirror.id,
          {
            cells: { [mirror.statusKey]: cellStr(row, osKeys.status) },
          },
        );
        myOrders.refresh();
        toast.success(`${client}: статус отправлен технарю`);
      } else {
        const inProgress = findInProgressStatusOption([
          ...osStatusOptions,
        ])?.value;
        if (!inProgress) throw new Error("В списке статусов нет «В работе»");
        await sbPatchRow(activeWorkspaceId, page.id, activeSubPageId, row.id, {
          cells: { [osKeys.status]: inProgress },
        });
        const who =
          state?.left.type === "badge"
            ? techShortName(state.left.identity)
            : "технарю";
        toast.success(`${client} → ${who}`, {
          description:
            "Статус — «В работе», заказ уедет в его стол через секунду.",
        });
      }
    } catch (error) {
      toast.error(
        firestoreErrorText(
          error,
          error instanceof Error ? error.message : "Не удалось отдать заказ",
        ),
      );
    } finally {
      setOsActionBusy((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    }
  }
  /** Чип в ячейке «Технарь». */
  async function runOsCellAction(row: PageRow) {
    const state = osTechStateOf(row);
    if (state) await runOsTechAction(row, state.chipAction);
  }
  /** Нажатие (или Enter) на саму ячейку «Технарь». */
  function openOsTechCell(row: PageRow) {
    const state = osTechStateOf(row);
    if (state) {
      void runOsTechAction(row, state.bodyAction);
      return;
    }
    // Строка ещё не заказ (нет клиента) — просто выбрать технаря.
    openTechPicker(row.id, cellStr(row, osKeys.technician) ? "change" : "give");
  }
  /** Заголовок группы «Утверждение» — «не выданы». */
  const osGroupHint = (label: string, column: { type: string } | null) =>
    column?.type === "status" && isApprovalOption({ value: "", label })
      ? "не выданы"
      : null;
  // Подсказка «как выдать заказ» под шапкой своего стола ОС.
  const [osGuideHidden, setOsGuideHidden] = useState(osDeskGuideDismissed);

  useDeskLoadPublisher({
    page: hasAccess ? page : null,
    subPage: activeSubPage,
    rows,
    rowsLoading,
    rowsFromServer,
    canEdit: Boolean(page && permissions.canEditPageData(page)),
    uid: permissions.uid,
    responsibleOptions: activeWorkspace?.responsibleOptions,
  });

  // Поиск, фильтры и прокрутка по вкладкам живут, пока открыт этот стол.
  useEffect(() => () => forgetTabViews(), [pageId]);

  // Перенос незавершённых заказов из прошлого периода — плашка над столом и
  // окно выбора (просьба Nurba 26.09.2026).
  const carry = useCarryOver({
    page: hasAccess ? page : null,
    subPages,
    activeSubPageId,
    monthKey,
    periods,
    members,
    workspace: activeWorkspace,
    uid: permissions.uid,
    canEdit: Boolean(page && permissions.canEditPageData(page)),
    toTabRows: subPageRows,
  });
  // Ушли со вкладки — в ней могли закрыть или дописать заказы: «осталось N»
  // на плашке следующего периода посчитается заново, а не из памяти.
  const deskWorkspaceId = page?.workspaceId;
  useEffect(() => {
    if (!deskWorkspaceId || !pageId || !activeSubPageId) return;
    return () => dropCarryCandidates(deskWorkspaceId, pageId, activeSubPageId);
  }, [deskWorkspaceId, pageId, activeSubPageId]);
  // Имена вкладок по id — подпись «перенесён из «16–30 сен»» у строк.
  const tabNames = useMemo(
    () => Object.fromEntries(subPages.map((s) => [s.id, s.name])) as Record<string, string>,
    [subPages]
  );

  // Вкладка месяца стола ОС (октябрь и дальше) — те же недостающие столбцы:
  // вкладку могли завести до «Итого», а столбцы у вкладки свои.
  const osTabColumnsRan = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (
      !page?.osDesk ||
      !activeSubPage ||
      !hasAccess ||
      !permissions.canManagePage(page)
    )
      return;
    if (osTabColumnsRan.current.has(activeSubPage.id)) return;
    const next = missingOsDeskColumns(activeSubPage.columns ?? []);
    osTabColumnsRan.current.add(activeSubPage.id);
    if (!next || !activeSubPage.columns?.length) return;
    void updateSubPageColumns(
      page.workspaceId,
      page.id,
      activeSubPage.id,
      next,
    ).catch((err) =>
      console.error("Не удалось дописать столбцы вкладке стола ОС:", err),
    );
  }, [page, activeSubPage, hasAccess, permissions]);

  // Retrofit: pages created before "Цена" / "Диск" became standard columns
  // don't have them. If an Owner/Admin opens such a page, silently add
  // once. Chained so both writes see the latest column list. Never wipes cells.
  const standardColumnMigrationRan = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!page || !hasAccess || !permissions.canManagePage(page)) return;
    if (standardColumnMigrationRan.current.has(page.id)) return;
    // Стол ОС: дописываем столбец «Статус» (у заведённых до того, как статус
    // переехал сюда, его нет) и называем вкладку месяцем — она же сама уходит
    // в следующий (см. osDeskService).
    if (page.osDesk) {
      standardColumnMigrationRan.current.add(page.id);
      void (async () => {
        try {
          // «Статус» и «Итого» (касса) — у столов, заведённых раньше них.
          await ensureOsDeskColumns(page.workspaceId, page.id, page.columns);
          await ensureOsDeskMonth(page, permissions.uid);
        } catch (err) {
          console.error("Не удалось подготовить стол ОС:", err);
        }
      })();
      return;
    }
    const needsPrice = !page.columns.some((c) => c.type === "currency");
    const needsDisk = !page.columns.some((c) => c.type === "url");
    if (!needsPrice && !needsDisk) return;
    standardColumnMigrationRan.current.add(page.id);
    void (async () => {
      try {
        let cols = page.columns;
        cols = await ensurePriceColumn(page.workspaceId, page.id, cols);
        await ensureDiskColumn(page.workspaceId, page.id, cols);
      } catch (err) {
        console.error("Не удалось добавить стандартные колонки:", err);
      }
    })();
  }, [page, hasAccess, permissions.canManagePage]);

  // Стол для таблицы: у месячной вкладки — со столбцами вкладки. Один объект
  // на смену стола/столбцов, а не новый на каждый рендер страницы.
  const activeSubColumns = activeSubPage?.columns;
  const tablePage = useMemo(
    () =>
      page && activeSubColumns ? { ...page, columns: activeSubColumns } : page,
    [page, activeSubColumns],
  );

  // Просьба к ОС сменить статус заказа, который он ведёт (просьба Nurba
  // 25.09.2026): кнопка «Готово?» в ячейке статуса у того, за чьим столом
  // заказ, — технаря и Owner за своим столом. «Готово» — первым.
  const askOsEnabled = Boolean(
    page &&
      !page.osDesk &&
      activeWorkspaceId &&
      permissions.uid &&
      page.responsibleUserId === permissions.uid,
  );
  const myOrderRequests = useMyPendingOrderRequests(
    activeWorkspaceId,
    permissions.uid,
    askOsEnabled,
  );
  const askStatusColumn = useMemo(
    () => tablePage?.columns?.find((c) => c.type === "status") ?? null,
    [tablePage],
  );
  const askStatusOptions = useMemo(
    () =>
      askStatusColumn
        ? getColumnOptions(askStatusColumn, activeWorkspace)
        : [],
    [askStatusColumn, activeWorkspace],
  );
  const [statusRequestRowId, setStatusRequestRowId] = useState<string | null>(
    null,
  );
  const askDoneValue = findDoneStatusOption(askStatusOptions)?.value ?? null;
  // Заказ, который ОС ещё не ведёт (пришёл с «Заказов» или вписан с ником ОС,
  // а подхват его не забрал), — просьба уходит ОС по нику в столбце ОС, и ОС
  // при «Поставить» сам забирает заказ на свой стол (claimRowForRequest).
  // Только в Supabase: забрать заказ ОС может лишь там.
  const askOsKeys = useMemo(() => {
    const cols = tablePage?.columns ?? [];
    const published = page?.osFieldKeys;
    const keys = new Set<string>();
    if (published?.os && published.tabId === (activeSubPageId ?? "")) keys.add(published.os);
    for (const c of osColumnsOf(cols)) keys.add(c.key);
    return [...keys];
  }, [tablePage, page?.osFieldKeys, activeSubPageId]);
  function askOsTargetOf(row: PageRow): string | null {
    if (!askOsEnabled) return null;
    if (row.osUid) {
      return row.osUid !== permissions.uid && row.srcPageId && row.srcRowId ? row.osUid : null;
    }
    // Столы ведут по таблице: заказ, который ОС не забрал, на его стол уже не взять.
    if (finOnly) return null;
    if (!activeWorkspaceId || !usesSupabaseRows(activeWorkspaceId) || isBlankRow(row)) return null;
    const options = activeWorkspace?.responsibleOptions ?? [];
    for (const key of askOsKeys) {
      const raw = String(row.cells[key] ?? "").trim();
      if (!raw) continue;
      const value = options.find((o) => o.value === raw || o.label.trim().toLowerCase() === raw.toLowerCase())?.value ?? raw;
      const os = members.find(
        (m) => m.status === "active" && m.uid && m.osNickValue === value && memberHasRole(m, "os"),
      );
      if (os?.uid && os.uid !== permissions.uid) return os.uid;
    }
    return null;
  }
  function canAskOs(row: PageRow): boolean {
    return askOsTargetOf(row) !== null;
  }
  function pendingRequestOf(row: PageRow) {
    if (!page) return null;
    return (
      myOrderRequests.get(orderRequestId(row.deskPageId || page.id, row.id)) ??
      null
    );
  }
  function askOsCellView(row: PageRow): CellActionView | null {
    // Авто-передача ОС: технарь ставит статус сам, и он сам уходит ОС —
    // просить ОС о статусе незачем.
    if (techFills && techSync.active) return null;
    if (!canAskOs(row) || !askStatusColumn) return null;
    const current = String(
      row.cells[row.statusKey || askStatusColumn.key] ?? "",
    );
    const pending = pendingRequestOf(row);
    // ОС уже поставил то, о чём просили, — метка своё отжила.
    if (pending && pending.kind === "status" && pending.status !== current) {
      return {
        kind: "req-pending",
        // Значок без подписи: подпись закрывала сам статус в ячейке.
        label: "",
        title: `Вы попросили ОС поставить «${pending.statusLabel ?? pending.status}». Нажмите, чтобы отозвать`,
        tone: "warning",
        icon: "hand",
      };
    }
    if (pending && pending.kind === "delete") {
      return {
        kind: "req-pending",
        label: "",
        title: "Вы попросили ОС удалить заказ",
        tone: "warning",
        icon: "hand",
      };
    }
    if (askDoneValue && current === askDoneValue) return null;
    return {
      kind: "req",
      label: "Готово?",
      title: "Заказ ведёт ОС. Попросить его поставить «Готово» или другой статус",
      tone: "neutral",
      icon: "hand",
      labelOnHover: true,
    };
  }

  // Авто-передача ОС: строка с ником ОС, которая до ОС не дошла (ник не
  // закреплён, у ОС ещё нет стола, заказ вернул Owner…), — метка «не у ОС» в
  // ячейке ОС. Причина — в подсказке, а по нажатию — тостом (на телефоне
  // подсказок нет). Столбец ОС известен только во вкладке, для которой стол
  // опубликовал карту столбцов, — там же, где строки и уходят ОС.
  const techSyncOsKey =
    techSync.active &&
    page?.osFieldKeys?.os &&
    (page.osFieldKeys.tabId || "") === (activeSubPageId ?? "")
      ? page.osFieldKeys.os
      : null;
  function notAtOsCellView(row: PageRow): CellActionView | null {
    const reason = techSync.reasonOf(row.id);
    if (!reason) return null;
    return {
      kind: "not-at-os",
      label: "не у ОС",
      title: reason,
      tone: "warning",
      icon: "alert",
    };
  }
  function tellNotAtOs(row: PageRow) {
    const reason = techSync.reasonOf(row.id);
    if (reason) toast.info("Заказ пока не у ОС", { description: reason });
  }

  // Диагностика `?diag=table` (utils/tableDiag.ts): что сменилось на рендере.
  useTableDiagWatch("desk", {
    pageId,
    page,
    tablePage,
    subPages,
    activeSubPageId,
    tabParam,
    locationKey: location.key,
    hasAccess,
    tabsReady,
    rowsLoading,
    rowsFromServer,
    rows,
    rowsAccessPending,
    rowsAccessDenied,
    rowsReadError,
    isResolved: permissions.isResolved,
    permissions,
    role: permissions.role,
    members,
    activeWorkspace,
    ordersFromOsOnly,
    techFills,
    canEditData: page ? permissions.canEditPageData(page) : null,
    myOrderRequests,
  });

  // 1. Still resolving user -> role -> workspace -> pages. Never render a
  //    verdict here: this is precisely the window where the old code could
  //    flash "Страница не найдена" / "Access denied" and needed an F5.
  if (!permissions.isResolved) {
    return (
      <div className="p-5">
        <div className="mb-4 flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-6 w-40" />
        </div>
        <div className="overflow-hidden rounded-[16px] border border-border/60">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 border-t border-border/50 px-4 py-3 first:border-t-0"
            >
              <Skeleton className="h-3 w-6" />
              <Skeleton className="h-3.5 flex-1" />
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 2. Resolved, but this account has no member record in the workspace.
  if (!permissions.hasMembership) {
    return (
      <AccessDenied
        title="Вы не участник этого workspace"
        reason="Попросите владельца добавить вас — после этого стол откроется без перезагрузки."
      />
    );
  }

  // 3. Resolved and a member, but this page id is not in the workspace list.
  //    Pages are listed for every member (covers); missing here means deleted
  //    or a load miss — not "hidden desk". Own desk is found by id above.
  if (!page) {
    return (
      <AccessDenied
        title="Стол недоступен"
        reason="Он удалён, либо у вас нет к нему доступа."
        hint="Обратитесь к Owner workspace или к ответственному за стол."
        backTo={cameFrom ?? { to: "/desks", label: "Столы" }}
      />
    );
  }

  // Wait for this user's view-requests before denying — an already-approved grant
  // should not flash the request screen.
  // Стол «только для Owner» просмотром не открывается — ждать запросы незачем.
  if (
    page &&
    !hasAccess &&
    !page.ownerOnly &&
    viewRequestsLoading &&
    permissions.roles.some(isRestrictedDeskRole) &&
    !isOwnDesk &&
    !hasFullDeskAccess
  ) {
    return (
      <div className="p-5">
        <div className="mb-4 flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-6 w-40" />
        </div>
        <div className="overflow-hidden rounded-[16px] border border-border/60">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 border-t border-border/50 px-4 py-3 first:border-t-0"
            >
              <Skeleton className="h-3 w-6" />
              <Skeleton className="h-3.5 flex-1" />
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Стол «только для Owner»: таблицу не откроет никто, кроме Owner — даже
  // ответственный. Запросить просмотр нельзя, поэтому кнопки нет.
  if (!hasAccess && page.ownerOnly) {
    return (
      <AccessDenied
        title="Стол закрыт Owner"
        reason={`«${page.name}» открыт только Owner. Он виден в рейтингах и при выдаче заказов.`}
        hint="Просмотр этого стола не запрашивается."
        backTo={cameFrom ?? { to: "/desks", label: "Столы" }}
      />
    );
  }

  if (!hasAccess && permissions.deskBlocked) {
    return (
      <AccessDenied
        title="Таблицы закрыты"
        reason="Тимлид ведёт людей и доступы, а не заказы: таблицы столов открываются, только если у него есть ещё роль «Технарь»."
        hint={`Доступы к «${page.name}» настраиваются в «Пользователях».`}
        backTo={cameFrom ?? { to: "/users", label: "Пользователи" }}
      />
    );
  }

  if (!hasAccess) {
    const toUid =
      page.responsibleUserId ||
      members.find((m) => m.role === "owner")?.uid ||
      "";
    const hidden = Boolean(page.hiddenByResponsible);
    return (
      <AccessDenied
        title={hidden ? "Стол скрыт" : "Нужно разрешение"}
        reason={
          hidden
            ? `«${page.name}» можно смотреть после разрешения ответственного.`
            : `Чтобы открыть «${page.name}», запросите просмотр у ответственного.`
        }
        hint="Данные листа не открываются."
        backTo={cameFrom ?? { to: "/desks", label: "Столы" }}
      >
        {toUid && toUid !== permissions.uid ? (
          <div className="mx-auto w-full max-w-xs">
            <RequestDeskViewButton
              page={page}
              mine={latestForPage(page.id)}
              onRequest={async () => {
                await requestView(page, myDisplayName(profile, members), toUid);
                await reloadViewRequests();
              }}
            />
          </div>
        ) : null}
      </AccessDenied>
    );
  }

  const canEditData = permissions.canEditPageData(page);
  // В «Прошлых месяцах» новых заказов не заводят — правят прежние.
  const deskActions = finOnly ? null : actions;
  const isResponsible = permissions.isResponsibleForPage(page);
  const handleDeskView = (view: "own" | "fin") => {
    original.setOpen(view === "fin");
    if (view !== "fin" || !focusRowId) return;
    // Ссылка на заказ своё отработала: останься она в адресе, каждый возврат в
    // «Свою» сбрасывал бы отбор и снова прыгал на тот же заказ.
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("row");
        next.delete("card");
        return next;
      },
      { replace: true, state: locationStateRef.current },
    );
  };
  // Новому столу показывать в «Прошлых месяцах» нечего.
  const hasPastMonths =
    finOnly && (subPages.length > 0 || Boolean(page.mainTabMonthKey));
  const openPastMonths = () => {
    original.setOpen(false);
    handleSelectTab(lastOwnSubPageId(page, subPages, ownKey));
  };
  const closePastMonths = () => {
    original.setOpen(true);
    // Вкладка в адресе — это ссылка на прошлый месяц: ею поделились бы вместо стола.
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const key of ["row", "card", "tab"]) next.delete(key);
        return next;
      },
      { replace: true, state: locationStateRef.current },
    );
  };
  /** Месяц, с которого столы ведут по таблице: «января». */
  const finSince = monthWordOf(Number(periods.finFrom.slice(5)));
  /** «Своя | Финстол» есть у этого стола. Нет его — шапка и ряд карточек прежние до последнего класса. */
  const switchShown = original.available && !personalSpaceOpen;
  // Большие кнопки — в ряду карточек рядом с «ФИНКА» (просьба 24.12.2026).
  const bigSwitch = switchShown && beta && roomForTiles;
  // Переключателя нет — в том же ряду остаётся «ФИНКА», на телефоне она в шапке.
  const finkaAlone = finOnly && originalOpen && beta && finkaShown;
  const finLane = bigSwitch || (finkaAlone && roomForTiles);
  const headSwitch = switchShown && !bigSwitch;
  // До 768 px от имени рядом с переключателем оставалось «С…», а целиком оно стоит
  // в верхней панели. В обоих видах: имя выше кнопок, и шапка прыгала бы при
  // переключении. С «!»: в deskBeta.css у подписи свой display.
  const titleClass = headSwitch && "max-md:!hidden";
  // Под «Финстолом» новое на «Своей» не видно — говорим числом на переключателе.
  const ownNews = !originalOpen
    ? 0
    : page.osDesk
      ? osRequests.requests.length
      : rows.filter((r) => r.highlight).length;
  const deskSwitch = switchShown ? (
    <FinDeskSwitch
      value={originalOpen ? "fin" : "own"}
      onChange={handleDeskView}
      label="Вид стола"
      look={bigSwitch ? "tiles" : "strong"}
      className={bigSwitch ? undefined : "shrink-0 max-sm:-order-3 max-sm:flex-1"}
      attrs={{ "data-fin-switch": "" }}
      options={[
        {
          value: "own",
          label: "Своя",
          note: canEditData ? "работаем здесь" : "стол в Nova",
          icon: SquarePen,
          title: "Стол в Nova — здесь работаем",
          badge: ownNews || undefined,
          badgeTitle: `${page.osDesk ? "Запросов технарей" : "Новых заказов"}: ${ownNews}`,
          attrs: { "data-fin-own": "" },
        },
        {
          value: "fin",
          label: "Финстол",
          note: "только просмотр",
          icon: Eye,
          title: "Из Google-таблицы — только смотрим",
          attrs: { "data-desk-original-toggle": "" },
        },
      ]}
    />
  ) : null;
  // Вкладка текущего месяца: null — «Основная» (стол ОС называет месяцем её),
  // undefined — не знаем, и тогда молчим.
  const currentTab =
    page.mainTabMonthKey === monthKey
      ? null
      : page.autoMonthKey === monthKey
        ? subPages.find((s) => s.id === page.autoMonthSubPageId && !s.isArchived)?.id
        : undefined;
  // Выдача и счётчики идут по ОТКРЫТОЙ вкладке, а месяцев под «Финстолом» не видно.
  const staleTabUnderFin =
    originalOpen &&
    !finOnly &&
    canEditData &&
    tabScopeReady &&
    currentTab !== undefined &&
    currentTab !== activeSubPageId;
  // Стол ОС: запросы технарей «удалить заказ» / «поставить статус».
  const osRequestsPanel =
    (isMyOsDesk || leaderSeesOsRequests) && osRequestsUid ? (
      <OsOrderRequestsPanel
        osUid={osRequestsUid}
        requests={osRequests.requests}
        statusKey={osKeys.status}
        mirrors={requestMirrors}
        sourceRows={rows}
        onChanged={refreshRequestMirrors}
      />
    ) : null;
  // Счётчик у «Доступ к столу» в меню ⋯: сколько запросов на просмотр ждут
  // именно меня по этому столу.
  const pendingDeskRequests = requests.filter(
    (r) =>
      r.pageId === page.id &&
      r.status === "pending" &&
      r.toUid === profile?.uid,
  );
  const responsibleMember =
    members.find((m) => m.uid === page.responsibleUserId) ?? null;
  // Стол ОС принадлежит своему ОС: Тимлид смотрит его, но ответственного не
  // меняет и доступ не раздаёт (правила тоже не дают переназначить).
  const canOpenAccess =
    permissions.canManagePage(page) ||
    (permissions.canAssignResponsible && !page.osDesk);
  // Стол «только для Owner» в неактуальные уводит и возвращает только Owner.
  const canRetireThisDesk =
    permissions.canRetireDesks &&
    (!page.osDesk || permissions.hasFullDeskAccess) &&
    (!page.ownerOnly || permissions.actsAsOwner);
  // Personal Space is visible only to whoever is actually responsible for
  // THIS page (or explicitly whitelisted) — being a Manager elsewhere in the
  // workspace does not grant it. Owner keeps oversight, matching how every
  // other "responsible person" page-scoped feature in this app works.
  const canUsePersonalSpace =
    permissions.role === "owner" ||
    isResponsible ||
    Boolean(page.personalZoneAllowedUsers?.includes(permissions.uid));

  const responsibleWorksAsTechnician = Boolean(
    page?.responsibleUserId &&
    worksAsTechnician(members.find((m) => m.uid === page.responsibleUserId)),
  );

  async function handleToggleTechnicianDesk(next: boolean) {
    if (!page) return;
    try {
      await setPageTechnicianDesk(page.workspaceId, page.id, next);
      toast.success(
        next
          ? "Это стол технаря: вкладка месяца и строка на «Технари»"
          : "Стол больше не считается столом технаря",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Не удалось изменить стол",
      );
    }
  }

  async function handleToggleVisibility() {
    if (!page) return;
    const willShow = Boolean(page.hiddenByResponsible);
    try {
      const allActiveMemberUids = members
        .filter((m) => m.status === "active")
        .map((m) => m.uid);
      await togglePageVisibility(
        page.workspaceId,
        page.id,
        willShow,
        allActiveMemberUids,
        page.responsibleUserId,
      );
      toast.success(
        willShow
          ? "Страница видна всем — доступ на просмотр (без редактирования)"
          : "Доступ убран у всех, кроме вас и Owner",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Не удалось изменить видимость",
      );
    }
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col overflow-hidden", beta && "desk-beta")}>
      {runsOsDispatch ? (
        <OsExchangePicker
          order={pickOrder}
          onClose={() => setPickOrderId(null)}
        />
      ) : null}
      {runsOsDispatch
        ? (() => {
            const row = techPickRow;
            const client = row ? cellStr(row, osKeys.client) || "заказа" : "";
            const nick = row ? cellStr(row, osKeys.technician) : "";
            // «Только наметить» — только у невыданного заказа на «Утверждении»:
            // остальным выбор технаря и так ничего не выдаёт сверх ника.
            const canPlan = Boolean(
              row &&
              cellStr(row, osKeys.client) &&
              !rowIssued(row) &&
              isApprovalStatusValue(cellStr(row, osKeys.status), osStatusOptions),
            );
            const planning = canPlan && techPlanOnly;
            const change = techPick?.mode === "change";
            const current = nick ? techShortName(techIdentityOf(nick), "") : "";
            return (
              <TechPickerSheet
                open={Boolean(row)}
                mode={change ? "change" : "give"}
                title={
                  planning
                    ? `Наметить технаря для «${client}»`
                    : change
                      ? `Сменить технаря для «${client}»`
                      : `Кому отдать «${client}»?`
                }
                description={
                  planning
                    ? "Заказ останется на «Утверждении» — отдадите позже кнопкой «Отдать» в столбце «Технарь»."
                    : change
                      ? `${current ? `Сейчас у ${current}. ` : ""}Заказ переедет: у него уберётся, у нового появится.`
                      : canPlan
                        ? "Заказ сразу уедет в стол выбранного технаря, статус станет «В работе»."
                        : "Заказ сразу уедет в стол выбранного технаря."
                }
                selectedNick={nick || null}
                checkTotal={row ? osRowGross(row, osKeys) : null}
                // На «Заказы» — только свой невыданный заказ без технаря: у
                // выданного сначала снимают технаря, а чужой стол ОС выставил бы
                // заказ под ником смотрящего.
                onExchange={
                  row && isMyOsDesk && cellStr(row, osKeys.client) && !nick && !rowIssued(row)
                    ? () => void sendTechPickToExchange()
                    : null
                }
                busy={techPickBusy}
                allowClear
                onPick={(tech) => void setRowTechnician(tech.nick, tech.name, tech.uid)}
                onClear={() => void setRowTechnician("")}
                onClose={() => setTechPick(null)}
                secondary={
                  canPlan
                    ? {
                        label: "Только наметить технаря — отдам позже",
                        active: techPlanOnly,
                        onClick: () => setTechPlanOnly((v) => !v),
                      }
                    : null
                }
              />
            );
          })()
        : null}
      {isOsDeskPage ? (
        <PaymentMethodsDialog
          open={paymentDialogOpen}
          onClose={() => setPaymentDialogOpen(false)}
        />
      ) : null}
      {isMyOsDesk && page && osDispatch.choiceRow ? (
        <OsDispatchChoiceDialog
          key={osDispatch.choiceRow.id}
          row={osDispatch.choiceRow}
          pageId={page.id}
          subPageId={activeSubPageId}
          keys={osKeys}
          reason={
            choiceFromButton === osDispatch.choiceRow.id ? "button" : "status"
          }
          onClose={() => {
            setChoiceFromButton(null);
            osDispatch.closeChoice();
          }}
        />
      ) : null}
      {tableImmersive && !tableFullscreen ? (
        <TableChromeExit label="Свернуть" />
      ) : null}
      {/* Шапка стола в одну строку (макет «C — плотный»): заголовок, сегмент
          месяцев, итоги моно, «+ Заказ» и меню ⋯. Чат, статистика, полный
          экран, доступ и настройка стола переехали в ⋯ — шапка перестала быть
          стеной кнопок. `.page-header` из index.css перебит утилитами здесь,
          сам класс не трогаем: им живут чат и Грок. */}
      <div
        className={cn(
          // Телефон: одна строка — месяцы, статистика и ⋯. Раньше месяцы
          // уходили второй строкой, а «+ Заказ» стоял наверху, куда не достать
          // большим пальцем; теперь он плавающей кнопкой над списком.
          "page-header flex-wrap gap-x-4 gap-y-2 border-transparent bg-transparent py-2.5 max-sm:flex-nowrap max-sm:gap-x-2 max-sm:py-1.5 sm:flex-nowrap",
          beta && "desk-beta-head",
          // С переключателем на телефоне две строки: «← · Своя | Финстол · ⋯»,
          // под ней месяцы и «Статистика» — в одну они не помещаются. Порядок —
          // `order`, а не вторая копия кнопок.
          headSwitch && "max-sm:flex-wrap max-sm:gap-y-1",
          // На своём столе в «Финстоле» второй строки нет.
          originalOpen && isOwnDesk && "max-sm:[&>[data-past-desk]]:hidden",
          chromeHidden && "hidden",
        )}
      >
        {/* «Назад» — туда, откуда пришли («Технари», «Люди», уведомление
            кладут `from` в state), иначе на шаг назад по истории, иначе в
            «Столы». На телефоне только стрелка: подпись съедала бы заголовок. */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={goBack}
          aria-label={cameFrom ? `Назад: ${cameFrom.label}` : "Назад"}
          title={cameFrom ? `Назад: ${cameFrom.label}` : "Назад"}
          className={cn(
            "-ml-1.5 h-9 min-w-11 shrink-0 gap-1 rounded-lg px-2 text-[12.5px] text-muted-foreground hover:text-foreground sm:h-8 sm:min-w-0 [@media(pointer:coarse)]:h-11",
            // На телефоне на СВОЁМ столе «Назад» не нужен (дом — нижняя панель),
            // если сюда не привели из другого раздела. На чужом столе остаётся.
            !cameFrom && isOwnDesk && "max-sm:hidden",
            headSwitch && "max-sm:-order-4",
          )}
        >
          <ArrowLeft className="h-4 w-4" />
          {/* До 768 px рядом с переключателем слово отняло бы место у имени стола. */}
          <span className={headSwitch ? "hidden md:inline" : "hidden sm:inline"}>
            {cameFrom?.label ?? "Назад"}
          </span>
        </Button>
        {beta ? (
          // Бета: «герой» — над названием стола подпись «Мой стол · Ноябрь».
          <div className={cn("desk-beta-title min-w-0 shrink max-sm:hidden", titleClass)}>
            <span className="desk-beta-eyebrow">
              {(isOwnDesk ? "Мой стол" : "Стол") + (page.osDesk ? " ОС" : "")}
              {!personalSpaceOpen ? (
                <>
                  {" · "}
                  {originalOpen ? "Финстол" : (activeSubPage?.name ?? page.mainTabName ?? "Основная")}
                </>
              ) : null}
            </span>
            <h1 className="truncate font-serif leading-none">{page.name}</h1>
          </div>
        ) : (
          <h1
            className={cn(
              "min-w-0 shrink truncate font-serif text-[22px] font-light leading-none tracking-[-0.01em] max-sm:hidden sm:text-[26px]",
              titleClass,
            )}
          >
            {page.name}
          </h1>
        )}
        {/* Стол «только для Owner» открывает один Owner — ему и метка. На
            телефоне только замок: заголовка там нет, строка узкая. */}
        {page.ownerOnly && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Chip
                active
                tone="primary"
                size="sm"
                className={cn(
                  "h-6 cursor-default gap-1 px-1.5 text-[11.5px] sm:h-6",
                  originalOpen && isOwnDesk && "max-sm:hidden",
                )}
              >
                <Lock className="h-3 w-3" />
                <span className="max-sm:sr-only">Только Owner</span>
              </Chip>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              Таблицу, вкладки, чат и личные зоны видит только Owner — даже
              ответственный её не откроет. Стол остаётся в «Столах», в
              рейтингах и при выдаче заказа.
            </TooltipContent>
          </Tooltip>
        )}
        {/* На телефоне — только замок: с подписью сегменту месяцев оставалось
            90 px из 177, и «Ноя» с «···» уезжали за прокрутку. */}
        {/* В «Финстоле» правки нет ни у кого — там об этом говорит строка состояния. */}
        {!canEditData && !originalOpen && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground max-sm:py-1.5">
                <Lock className="h-3 w-3" /> <span className="max-sm:sr-only">Только просмотр</span>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              Правку выдаёт{" "}
              {responsibleMember
                ? `ответственный — ${displayNameOf(responsibleMember)}`
                : "ответственный за стол"}{" "}
              или Owner
            </TooltipContent>
          </Tooltip>
        )}
        {pastDesk && <PastDeskLink desk={pastDesk} fromOsDesk={Boolean(page.osDesk)} />}
        {/* На телефоне сегмент месяцев стоит в той же строке и забирает всё
            свободное место (подписи там короткие — «Окт»); не поместился —
            прокручивается внутри себя. */}
        {!personalSpaceOpen && !originalOpen && (
          <div className="desk-header-tabs min-w-0 overflow-x-auto max-sm:flex-1 sm:shrink-0 sm:overflow-visible">
            <SubPageTabs
              workspaceId={page.workspaceId}
              page={page}
              subPages={subPages}
              activeSubPageId={activeSubPageId}
              onSelect={handleSelectTab}
              canManage={canEditData || permissions.canManagePage(page)}
              canSetDefault={permissions.canManagePage(page)}
              userId={profile?.uid ?? ""}
              monthKey={monthKey}
              currentKey={ownKey}
              periods={periods}
              isMonthly={isMonthlyDesk(page, members)}
            />
          </div>
        )}
        {/* На телефоне в «Финстоле» чужого стола на месте месяцев — имя: чей он. */}
        {originalOpen && !isOwnDesk ? <p className="min-w-0 truncate text-[15px] font-semibold sm:hidden">{page.name}</p> : null}
        {/* На своём имя стоит в верхней панели, а пустую шапку приняли бы за сбой. */}
        {originalOpen && isOwnDesk && finOnly ? <p className="min-w-0 truncate text-[15px] font-semibold sm:hidden">Финстол</p> : null}
        {/* Перенос на вторую строку: сами по себе месяцы ужались бы в первую. */}
        {headSwitch && !(originalOpen && isOwnDesk) ? (
          <div aria-hidden className="h-0 basis-full max-sm:-order-1 sm:hidden" />
        ) : null}
        <div className={cn("flex-1", !personalSpaceOpen && !(finOnly && originalOpen) && "max-sm:hidden")} />
        {/* Итоги по видимым строкам — свой маленький компонент на сторе:
            правка в таблице перерисовывает только его, а не всю страницу. */}
        {!beta && !originalOpen ? <DeskSummaryInline store={summaryStore} /> : null}
        {!personalSpaceOpen && !originalOpen ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={statsOpen}
            aria-label="Статистика"
            title={
              page.osDesk
                ? "Статистика ОС: KPI, апсейл и ваш процент"
                : studioView
                  ? "Статистика стола: «Готово» и общий доход"
                  : "Статистика стола: «Готово», общий доход, проценты"
            }
            onClick={() => setStatsOpen(!statsOpen)}
            className={cn(
              // Подсвечена всегда (акцент + мягкое кольцо), открытая — плотнее.
              "h-9 shrink-0 gap-1.5 rounded-lg border-primary/45 bg-primary/12 px-2.5 text-[12.5px] font-semibold text-primary shadow-[0_0_0_3px_hsl(var(--primary)/0.12)] hover:bg-primary/20 hover:text-primary max-xl:min-w-9 max-xl:justify-center max-xl:px-0 sm:h-8 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11",
              statsOpen && "border-primary bg-primary/25",
            )}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            {/* Подпись — с 1280 px (там же итоги в шапке): уже шапка не вмещала
                сегмент месяцев, «⋯» и заголовок стола. Значок подсвечен всегда. */}
            <span className="hidden xl:inline">Статистика</span>
          </Button>
        ) : null}
        {/* На телефоне эти кнопки заменяет плавающая «+ Заказ» над списком. */}
        {deskActions?.canQuickOrder ? (
          <Button
            size="sm"
            className="h-9 shrink-0 gap-1 rounded-lg bg-primary px-3 text-[12.5px] font-semibold text-primary-foreground max-sm:hidden sm:h-8"
            onClick={deskActions.quickOrder}
          >
            <Plus className="h-3.5 w-3.5" /> Заказ
          </Button>
        ) : deskActions?.canAddRow ? (
          <Button
            size="sm"
            className="h-9 shrink-0 gap-1 rounded-lg bg-primary px-3 text-[12.5px] font-semibold text-primary-foreground max-sm:hidden sm:h-8"
            onClick={deskActions.addRow}
          >
            <Plus className="h-3.5 w-3.5" /> Строка
          </Button>
        ) : null}
        {finkaAlone && !roomForTiles ? (
          <FinkaLink className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-primary/45 px-3 text-[12.5px] font-semibold text-primary [@media(pointer:coarse)]:h-11" />
        ) : null}
        {/* Последним перед «⋯»: «Статистика» и «+ Заказ» под «Финстолом»
            пропадают слева от него, и под пальцем он не ездит. */}
        {headSwitch ? deskSwitch : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Ещё"
              className={cn("relative shrink-0", headSwitch && "max-sm:-order-2")}
            >
              <MoreHorizontal className="h-4 w-4" />
              {personalSpaceOpen && (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
              )}
              {pendingDeskRequests.length > 0 && canOpenAccess && (
                <span className="absolute -right-0.5 -top-0.5 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
                  {pendingDeskRequests.length}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setChatOpen(true)}>
              <MessageSquare className="h-4 w-4" /> Чат страницы
            </DropdownMenuItem>
            {originalOpen && hasPastMonths ? (
              <DropdownMenuItem onClick={openPastMonths} data-past-months>
                <CalendarDays className="h-4 w-4" /> Прошлые месяцы
              </DropdownMenuItem>
            ) : null}
            {/* Статистика и «На весь экран» — про таблицу стола; в «Финстоле» её на экране нет. */}
            {!originalOpen ? (
              <>
                {/* В Signature пункт скрыт, пока в шапке видна кнопка «Статистика» — одна кнопка на действие. */}
                <DropdownMenuItem data-sig-hide={!personalSpaceOpen ? "" : undefined} onClick={() => setStatsOpen(true)}>
                  <BarChart3 className="h-4 w-4" /> Статистика
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    setTableFullscreen(true);
                    setTableImmersive(true);
                  }}
                >
                  <Maximize2 className="h-4 w-4" /> На весь экран
                </DropdownMenuItem>
              </>
            ) : null}
            {isMyOsDesk && !originalOpen && !personalSpaceOpen && !finOnly && (
              <DropdownMenuItem
                onClick={() => {
                  setOsDeskGuideDismissed(false);
                  setOsGuideHidden(false);
                }}
              >
                <HelpCircle className="h-4 w-4" /> Как выдавать заказы
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {/* У стола «только для Owner» видимость решает не ответственный. */}
            {/* Столы всегда открыты (просьба Nurba 12.10.2026): скрыть стол отсюда
                больше нельзя, пункт остаётся только чтобы ОТКРЫТЬ уже скрытый. */}
            {isResponsible && !page.ownerOnly && page.hiddenByResponsible && (
              <DropdownMenuItem onClick={handleToggleVisibility}>
                {page.hiddenByResponsible ? (
                  <>
                    <EyeOff className="h-4 w-4 text-destructive" /> Скрыто от
                    других — показать
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" /> Видно другим — скрыть
                  </>
                )}
              </DropdownMenuItem>
            )}
            {canUsePersonalSpace && (
              <DropdownMenuItem onClick={() => setPersonalSpaceOpen((v) => !v)}>
                <User className="h-4 w-4" /> Личное пространство
              </DropdownMenuItem>
            )}
            {permissions.canViewHistory && (
              <DropdownMenuItem onClick={() => setHistoryOpen(true)}>
                <History className="h-4 w-4" /> История
              </DropdownMenuItem>
            )}
            {permissions.canManagePage(page) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setDeskStudioOpen(true)}>
                  <Settings2 className="h-4 w-4" /> Настроить стол
                </DropdownMenuItem>
              </>
            )}
            {canOpenAccess && (
              <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                <Users className="h-4 w-4" /> Доступ к столу
                {pendingDeskRequests.length > 0 && (
                  <span className="ml-auto rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">
                    {pendingDeskRequests.length}
                  </span>
                )}
              </DropdownMenuItem>
            )}
            {/* Owner-only: Технарь desks get month tabs and a row on «Технари»
                on their own; any other desk (e.g. the Owner's) opts in here. */}
            {canRetireThisDesk && (
              <>
                <DropdownMenuSeparator />
                {page.inactive ? (
                  <DropdownMenuItem
                    onClick={() =>
                      void restoreDesk(page, members, permissions.uid)
                    }
                  >
                    <ArchiveRestore className="h-4 w-4" /> Вернуть в столы
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onClick={() =>
                      void retireDesk(page, members, permissions.uid)
                    }
                  >
                    <Archive className="h-4 w-4" /> В неактуальные
                  </DropdownMenuItem>
                )}
              </>
            )}
            {/* Стол Технаря и стол Owner считаются столом технаря сами
                (`worksAsTechnician`) — галочка там только путала бы: снять её
                нельзя, а стояла бы она пустой. */}
            {permissions.role === "owner" &&
              page.responsibleUserId &&
              !responsibleWorksAsTechnician && (
                <DropdownMenuCheckboxItem
                  checked={Boolean(page.technicianDesk)}
                  onCheckedChange={(checked) =>
                    void handleToggleTechnicianDesk(checked === true)
                  }
                >
                  <HardHat className="h-4 w-4" /> Стол технаря
                </DropdownMenuCheckboxItem>
              )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {finOnly && !originalOpen && !personalSpaceOpen && !chromeHidden ? (
        <div
          data-past-months-note
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 bg-primary/[0.05] px-4 py-2 text-sm"
        >
          <CalendarDays className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-[14rem] flex-1">
            <span className="font-medium">Это прошлые месяцы.</span>{" "}
            <span className="text-muted-foreground">
              С {finSince} заказы — в Финстоле.
            </span>
          </span>
          <Button
            size="sm"
            variant="outline"
            className="min-h-9 [@media(pointer:coarse)]:min-h-11"
            onClick={closePastMonths}
          >
            Вернуться в Финстол
          </Button>
        </div>
      ) : null}

      {/* Бета: итоги «Общий · Готово · В работе · Ждём» крупными карточками
          под шапкой (без беты они строкой моно в шапке — DeskSummaryInline),
          за ними «ФИНКА» и большие «Своя | Финстол». */}
      {/* Бета, только на СВОЁМ столе: «Добрый день, <ник> · 2 горят · 1 ждёт оплату». */}
      {/* Янтарная «N новых · снять» — одна, в тулбаре (в шапке была дублем). */}
      {/* В «Прошлых месяцах» не здороваемся: «горит» там — про старые заказы. */}
      {beta && !chromeHidden && !personalSpaceOpen && (originalOpen ? finLane : !finOnly) && isOwnDesk ? (
        <div className="desk-beta-lead">
          <DeskBetaGreeting
            store={summaryStore}
            nick={myDisplayName(profile, members)}
            note={originalOpen ? "это Финстол — заказы из Google-таблицы" : undefined}
            keep={bigSwitch}
          />
        </div>
      ) : null}
      {beta && !chromeHidden && !personalSpaceOpen && (!originalOpen || finLane) ? (
        <DeskBetaMetrics
          store={summaryStore}
          switcher={bigSwitch ? deskSwitch : null}
          side={originalOpen ? <div ref={setFinBarSlot} className="desk-beta-lane-side" /> : null}
        />
      ) : null}

      {isMyOsDesk && !osGuideHidden && !chromeHidden && !personalSpaceOpen && !originalOpen && !finOnly ? (
        <OsDeskGuide
          approvalColor={osStatusOptions.find(isApprovalOption)?.color}
          onDismiss={() => {
            setOsDeskGuideDismissed(true);
            setOsGuideHidden(true);
          }}
        />
      ) : null}

      {page.inactive && !chromeHidden && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/30 bg-warning/[0.07] px-4 py-2 text-sm">
          <Archive className="h-4 w-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">Стол в неактуальных.</span>{" "}
            <span className="text-muted-foreground">
              {page.osDesk
                ? "Его нет в «Столах ОС» — данные сохранены."
                : "Его нет в «Столах», на дашборде и в «Технарях» — данные сохранены."}
            </span>
          </span>
          {canRetireThisDesk && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5"
              onClick={() => void restoreDesk(page, members, permissions.uid)}
            >
              <ArchiveRestore className="h-3.5 w-3.5" /> Вернуть
            </Button>
          )}
        </div>
      )}

      {rowsAccessDenied && !rowsLoading && !originalOpen && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-destructive/30 bg-destructive/[0.07] px-4 py-2 text-sm">
          <Lock className="h-4 w-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">Строки этого стола вам закрыты.</span>{" "}
            <span className="text-muted-foreground">
              Доступ к строкам снят или ещё не выдан — попросите ответственного
              за стол или Owner открыть его.
            </span>
          </span>
        </div>
      )}

      {/* И под «Финстолом»: пока строк нет, выдача и счётчики стоят. */}
      {rowsReadError && !rowsAccessPending && !rowsAccessDenied && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-destructive/30 bg-destructive/[0.07] px-4 py-2 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              {originalOpen ? "Строки «Своей» не загрузились." : "Строки не загрузились."}
            </span>{" "}
            <span className="text-muted-foreground">
              {rowsReadError} Повторяем попытку сами.
            </span>
          </span>
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            onClick={retryRows}
          >
            Повторить сейчас
          </Button>
        </div>
      )}

      {rowsAccessPending && !rowsLoading && !originalOpen && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/30 bg-warning/[0.07] px-4 py-2 text-sm">
          <Lock className="h-4 w-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              Строки этого стола пока не видны.
            </span>{" "}
            <span className="text-muted-foreground">
              Доступ к столу ещё не дошёл до базы строк — он обновится сам,
              когда Owner или Тимлид откроет приложение. Данные не пропали: не
              вбивайте заказы заново.
            </span>
          </span>
        </div>
      )}

      {carry.eligible && !chromeHidden && !originalOpen && carry.fromTab && carry.toTab && (
        <CarryOverBanner
          workspaceId={page.workspaceId}
          page={page}
          fromTab={carry.fromTab}
          toTab={carry.toTab}
          fromLabel={carry.fromLabel}
          statusOptions={carry.statusOptions}
          kinds={carry.kinds}
          refreshKey={carry.refreshKey}
          onOpen={carry.open}
        />
      )}
      <CarryOverDialog
        open={carry.dialogOpen}
        onOpenChange={carry.setDialogOpen}
        candidates={carry.candidates}
        columns={carry.fromTab?.columns ?? page.columns ?? []}
        statusOptions={carry.statusOptions}
        fromLabel={carry.fromLabel}
        toLabel={carry.toLabel}
        busy={carry.busy}
        onConfirm={(rows) => void carry.confirm(rows)}
      />

      {personalSpaceOpen ? (
        <div className="flex-1 overflow-hidden">
          <PersonalSpacePanel
            workspaceId={page.workspaceId}
            pageId={page.id}
            uid={permissions.uid}
            onClose={() => setPersonalSpaceOpen(false)}
          />
        </div>
      ) : originalOpen ? (
        <>
          {staleTabUnderFin ? (
            <div
              data-fin-tab-notice
              className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/30 bg-warning/[0.07] px-4 py-2 text-sm"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">
                  В «Своей» открыта вкладка «{activeSubPage?.name ?? page.mainTabName ?? "Основная"}».
                </span>{" "}
                <span className="text-muted-foreground">
                  {page.osDesk
                    ? "Пока она открыта, заказы текущего месяца не выдаются и не считаются."
                    : "Пока она открыта, новые заказы этого месяца в ней не видны и не считаются."}
                </span>
              </span>
              <Button size="sm" variant="outline" className="min-h-9 [@media(pointer:coarse)]:min-h-11" onClick={() => handleSelectTab(currentTab)}>
                Открыть текущий месяц
              </Button>
            </div>
          ) : null}
          {finOnly ? osRequestsPanel : null}
          <DeskOriginalView
            key={page.id}
            page={page}
            uid={permissions.uid ?? ""}
            state={original.state}
            view={original.view}
            onView={original.setView}
            tab={original.tab}
            onTab={original.setTab}
            deskTabName={
              finOnly
                ? periodLabel(monthKey, periods)
                : (activeSubPage?.name ?? page.mainTabName ?? null)
            }
            only={finOnly}
            pastSince={hasPastMonths ? finSince : null}
            isOwnDesk={isOwnDesk}
            isLead={isLead}
            isOwner={permissions.actsAsOwner}
            ownerInDisguise={permissions.realRole === "owner" && !permissions.actsAsOwner}
            amountsHidden={Boolean(activeWorkspace?.hideAmounts)}
            members={members}
            barSlot={finLane ? finBarSlot : null}
          />
        </>
      ) : (
        <>
          {statsOpen ? (
            (() => {
              const body = page.osDesk ? (
                <OsDeskStats
                  page={page}
                  rows={rows}
                  keys={osKeys}
                  tabId={activeSubPageId}
                  tabLabel={activeSubPage?.name ?? page.mainTabName ?? "Основная"}
                  embedded
                />
              ) : (
                <SubPageStats
                  columns={activeSubPage ? activeSubPage.columns : page.columns}
                  rows={rows}
                  embedded
                  // Студия: проценты не считаем (просьба Nurba) — только суммы.
                  hidePercents={studioView}
                />
              );
              const title = page.osDesk ? "Статистика ОС" : "Статистика стола";
              const description = page.osDesk
                ? "KPI, апсейл месяца и ваш процент. Стол под окном не трогаем."
                : studioView
                  ? "«Готово» и общий доход по открытой вкладке."
                  : "«Готово», общий доход и проценты по открытой вкладке.";
              return statsOnPhone ? (
                <Sheet open onOpenChange={(o) => !o && setStatsOpen(false)}>
                  <SheetContent side="bottom" className="flex max-h-[88dvh] flex-col gap-0 p-0 pb-[env(safe-area-inset-bottom)]">
                    <SheetTitle className="px-4 pt-1">{title}</SheetTitle>
                    <SheetDescription className="px-4 pb-1 text-[12px]">{description}</SheetDescription>
                    <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
                  </SheetContent>
                </Sheet>
              ) : (
                <Dialog open onOpenChange={(o) => !o && setStatsOpen(false)}>
                  <DialogContent className="max-w-4xl gap-0 p-0">
                    <DialogTitle className="px-4 pt-4 sm:px-5">{title}</DialogTitle>
                    <DialogDescription className="px-4 pb-1 pt-1 text-[12px] sm:px-5">{description}</DialogDescription>
                    {body}
                  </DialogContent>
                </Dialog>
              );
            })()
          ) : null}

          {osRequestsPanel}

          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Телефон: «+ Заказ» под большим пальцем — над списком, выше полосы
                итогов. Скрыта на весь экран (там свой чип в тулбаре), в личном
                пространстве и пока открыта клавиатура (`.desk-fab` в index.css). */}
            {!rowsLoading && !chromeHidden && !personalSpaceOpen && (deskActions?.canQuickOrder || deskActions?.canAddRow) ? (
              <Button
                type="button"
                data-desk-fab
                className="desk-fab absolute bottom-12 right-4 z-20 h-12 gap-1.5 rounded-full bg-primary px-5 text-[15px] font-semibold text-primary-foreground shadow-[0_6px_20px_rgba(0,0,0,0.45)] sm:hidden"
                onClick={deskActions.canQuickOrder ? deskActions.quickOrder : deskActions.addRow}
              >
                <Plus className="h-5 w-5" /> {deskActions.canQuickOrder ? "Заказ" : "Строка"}
              </Button>
            ) : null}
            {rowsLoading ? (
              <div className="p-4">
                <div className="overflow-hidden rounded-[16px] border border-border/60">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-3 border-t border-border/50 px-4 py-3 first:border-t-0"
                    >
                      <Skeleton className="h-3 w-6" />
                      <Skeleton className="h-3.5 flex-1" />
                      <Skeleton className="h-5 w-20 rounded-full" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <DataTable
                workspaceId={page.workspaceId}
                page={tablePage ?? page}
                subPageId={activeSubPage?.id}
                manualRowOrder={
                  (activeSubPage ? activeSubPage.rowOrder : page.rowOrder) ===
                  "manual"
                }
                rows={rows}
                canEdit={canEditData}
                // Заказы заводит только ОС: у технаря в его столе нет
                // «Добавить строку» и «Быстрый заказ» (Owner не ограничиваем).
                ordersFromOsOnly={ordersFromOsOnly}
                techFills={techFills}
                tabNames={tabNames}
                cellPickerKeys={runsOsDispatch ? osTechPickerKeys : undefined}
                lockedKeys={osLockedKeys}
                cardMeta={
                  isOsDeskPage
                    ? (row) => (
                        <>
                          <OsDatesInline info={osDatesOf(row)} />
                          <OsTrancheInline info={trancheOf(row)} />
                        </>
                      )
                    : undefined
                }
                cellAddon={
                  isOsDeskPage
                    ? {
                        keys: osAddonKeys,
                        version: `${paymentMethods.map((m) => `${m.id}:${m.label}:${m.commissionPct}:${m.color ?? ""}:${m.inactive ? 1 : 0}`).join("|")}#${canEditData ? 1 : 0}#${osDatesVersion}`,
                        render: (row, colKey) => {
                          if (colKey === osKeys.dates)
                            return (
                              <OsDatesCell
                                info={osDatesOf(row)}
                                onSet={setOsDate?.(row)}
                              />
                            );
                          if (colKey === osKeys.tranche)
                            return (
                              <OsTrancheCell
                                info={trancheOf(row)}
                                onSet={setOsTranche?.(row)}
                              />
                            );
                          const chip = (
                            <PaymentChip
                              row={row}
                              colKey={colKey}
                              methods={paymentMethods}
                              canEdit={canEditData}
                              canConfigure={isRealOwner}
                              compact
                              onPick={(method) =>
                                void pickPayment(row, colKey, method)
                              }
                              onConfigure={() => setPaymentDialogOpen(true)}
                            />
                          );
                          if (colKey !== osKeys.upsell) return chip;
                          const upsellValue = row.cells[osKeys.upsell];
                          return (
                            <span className="flex min-w-0 items-center gap-0.5">
                              {chip}
                              <OsUpsellDate
                                slot={osSlotsOf(row).upsell}
                                hasUpsell={
                                  upsellValue !== null &&
                                  upsellValue !== undefined &&
                                  String(upsellValue).trim() !== ""
                                }
                                onSet={setOsDate?.(row)}
                              />
                            </span>
                          );
                        },
                      }
                    : undefined
                }
                cellAction={
                  runsOsDispatch
                    ? {
                        colKey: [osKeys.technician, osKeys.status],
                        get: (row, colKey) =>
                          colKey === osKeys.status
                            ? osRequestCellView(row)
                            : osCellView(row),
                        run: (row, colKey) => {
                          if (colKey === osKeys.status) {
                            const request = osRequestByRow.get(row.id);
                            if (request) setDecideRequestId(request.id);
                            return;
                          }
                          void runOsCellAction(row);
                        },
                        tickMs: OS_CELL_ACTION_TICK_MS,
                      }
                    : leaderSeesOsRequests
                      ? {
                          colKey: osKeys.status,
                          get: osRequestCellView,
                          run: (row) => {
                            const request = osRequestByRow.get(row.id);
                            if (request) setDecideRequestId(request.id);
                          },
                        }
                    : techSyncOsKey
                      ? {
                          // Авто-передача ОС: метка «не у ОС» в ячейке ОС
                          // («Готово?» в статусе здесь не нужна — статус
                          // технаря уходит ОС сам).
                          colKey: techSyncOsKey,
                          get: notAtOsCellView,
                          run: tellNotAtOs,
                        }
                    : askOsEnabled && askStatusColumn
                      ? {
                          colKey: askStatusColumn.key,
                          get: askOsCellView,
                          run: (row) => setStatusRequestRowId(row.id),
                        }
                      : undefined
                }
                onOpenCellPicker={
                  runsOsDispatch ? (row) => openOsTechCell(row) : undefined
                }
                cellDisplay={
                  isOsDeskPage
                    ? {
                        keys: osDisplayKeys,
                        version: osCellDisplayVersion,
                        render: osCellDisplay,
                      }
                    : undefined
                }
                cardFooter={runsOsDispatch ? osCardFooter : undefined}
                // «Технарь» в карточке строки — в панели «Выдача» (с занятостью
                // и выдачей), а не второй голой выпадашкой в «Полях».
                rowCardHiddenKeys={runsOsDispatch ? osTechPickerKeys : undefined}
                // «Готово» — только выданному заказу.
                canMarkRowDone={isOsDeskPage ? rowIssued : undefined}
                groupHint={isOsDeskPage ? osGroupHint : undefined}
                noNewRows={finOnly}
                emptyState={
                  finOnly
                    ? { title: "В этом месяце заказов не было" }
                    : isMyOsDesk
                      ? {
                          title: "Здесь ваши заказы",
                          description:
                            "Впишите имя клиента в первую строку — заказ встанет на «Утверждение». Потом «Выдать…» в столбце «Технарь».",
                        }
                      : undefined
                }
                renderRowPanel={(row) => {
                  // Стол ОС — панель выдачи; стол технаря — его поля по заказу,
                  // который ведёт ОС (обычные строки панели не получают).
                  if (runsOsDispatch) {
                    return (
                      <OsOrderPanel
                        row={row}
                        pageId={page.id}
                        subPageId={activeSubPageId}
                        osUid={dispatchOsUid ?? permissions.uid}
                        osNickValue={isMyOsDesk ? myOsNickValue : dispatchOsNickValue}
                        // Оценку технарю ставит только сам ОС заказа (rate_order).
                        canRate={isMyOsDesk}
                        mirror={myOrders.bySource.get(row.id) ?? null}
                        onChanged={myOrders.refresh}
                        state={osTechStateOf(row)}
                        onAction={(action) => void runOsTechAction(row, action)}
                        busy={osActionBusy.has(row.id)}
                        problem={osDispatch.problems[row.id] ?? null}
                        claims={claimCount(exchange.byRow.get(row.id))}
                        keys={osKeys}
                        dates={osDatesOf(row)}
                        upsellDate={osSlotsOf(row).upsell}
                        onSetDate={setOsDate?.(row)}
                        onSetTranche={setOsTranche?.(row)}
                        payment={{
                          methods: paymentMethods,
                          canConfigure: isRealOwner,
                          onPick: (colKey, method) =>
                            void pickPayment(row, colKey, method),
                          onConfigure: () => setPaymentDialogOpen(true),
                          onAmount: (colKey, raw) =>
                            setOsAmount(row, colKey, raw),
                        }}
                      />
                    );
                  }
                  // Панель технаря — и у перенесённых заказов, и у остальных
                  // строк, когда заказы ведёт ОС: просьба об «Успешке» нужна
                  // именно там, где статус закрыт.
                  if (!activeWorkspaceId || (!row.osUid && !ordersFromOsOnly))
                    return null;
                  return (
                    <TechOrderPanel
                      row={row}
                      workspaceId={activeWorkspaceId}
                      pageId={page.id}
                      subPageId={activeSubPageId}
                      me={permissions.uid}
                      canWrite={page.responsibleUserId === permissions.uid}
                      pendingRequest={pendingRequestOf(row)}
                      onAskStatus={
                        canAskOs(row)
                          ? () => setStatusRequestRowId(row.id)
                          : undefined
                      }
                      // Авто-передача ОС: правки и статус уходят ОС сами.
                      liveSync={techFills && techSync.active}
                    />
                  );
                }}
                // Кто смотрит — для замка строк-заказов: их ведёт ОС.
                viewer={viewer}
                canEditStructure={permissions.canManagePage(page)}
                userId={profile?.uid ?? ""}
                userName={myDisplayName(profile, members)}
                focusRowId={focusRowId}
                focusOpenCard={searchParams.get("card") === "1"}
                onSummaryChange={summaryStore.set}
                onActionsChange={setActions}
                studio={studioView}
                studioOrders={studioSaved}
              />
            )}
          </div>
        </>
      )}

      {decideRequestId && osRequestsUid ? (
        <OsRequestDecisionDialog
          request={
            osRequests.requests.find((r) => r.id === decideRequestId) ?? null
          }
          row={
            rows.find(
              (r) =>
                osRequestByRow.get(r.id)?.id === decideRequestId,
            ) ?? null
          }
          osUid={osRequestsUid}
          mirrors={requestMirrors}
          statusKey={osKeys.status}
          statusOptions={osStatusOptions}
          clientKey={osKeys.client}
          onClose={() => setDecideRequestId(null)}
          onChanged={refreshRequestMirrors}
        />
      ) : null}

      {statusRequestRowId && page && activeWorkspaceId ? (
        <OrderStatusRequestDialog
          row={rows.find((r) => r.id === statusRequestRowId) ?? null}
          workspaceId={activeWorkspaceId}
          deskPageId={page.id}
          deskTabId={activeSubPageId}
          deskName={page.name}
          columns={tablePage?.columns ?? page.columns}
          statusKey={
            rows.find((r) => r.id === statusRequestRowId)?.statusKey ||
            askStatusColumn?.key ||
            null
          }
          statusOptions={askStatusOptions}
          osUid={(() => {
            const row = rows.find((r) => r.id === statusRequestRowId);
            return row ? askOsTargetOf(row) : null;
          })()}
          pending={(() => {
            const row = rows.find((r) => r.id === statusRequestRowId);
            return row ? pendingRequestOf(row) : null;
          })()}
          onClose={() => setStatusRequestRowId(null)}
        />
      ) : null}

      {settingsOpen && (
        <DeskAccessDialog
          page={page}
          onOpenChange={() => setSettingsOpen(false)}
          canToggleVisibility={isResponsible}
          pendingRequests={pendingDeskRequests}
          onResolveRequest={(request, status) =>
            resolveRequest(
              request,
              page,
              status,
              myDisplayName(profile, members),
            )
          }
        />
      )}
      {permissions.canManagePage(page) && (
        <DeskStudioSheet
          page={page}
          open={deskStudioOpen}
          onOpenChange={setDeskStudioOpen}
          uid={profile?.uid}
        />
      )}
      {permissions.canViewHistory && (
        <HistoryPanel
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          workspaceId={page.workspaceId}
          pageId={page.id}
          columns={page.columns}
        />
      )}
      <PageChatPanel
        open={chatOpen}
        onOpenChange={setChatOpen}
        workspaceId={page.workspaceId}
        pageId={page.id}
        pageName={page.name}
      />
    </div>
  );
}
