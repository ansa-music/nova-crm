import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  BellRing,
  Bookmark,
  CalendarDays,
  GripVertical,
  Check,
  ChevronDown,
  ClipboardList,
  UserRound,
  Wallet,
  Columns3,
  Copy,
  Download,
  Eye,
  Flame,
  Kanban,
  LayoutList,
  Keyboard,
  Layers,
  ListOrdered,
  MoreHorizontal,
  Palette,
  Plus,
  Redo2,
  Undo2,
  Rows3,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/utils/cn";
import {
  HOT_STATUS_FILTER,
  NOT_DONE_STATUS_FILTER,
  WAITING_STATUS_FILTER,
  isQuickStatusFilter,
} from "@/utils/columnOptions";
import { PAGE_SIZES, pageSizeLabel } from "@/components/table/TablePagination";
import { useUiStore } from "@/store/uiStore";
import { redo, undo, useUndoState } from "@/utils/undoStore";
import type { PageColumn, StatusOption, TableViewMode } from "@/types";
import type { SortState } from "@/types/table";
import { DEFAULT_ROW_ORDER_MODE, ROW_ORDER_MODE_LABELS, type RowOrderMode } from "@/utils/rowEntryOrder";
import type { SavedTableView } from "@/utils/savedTableViews";
import { DATE_PRESET_LABELS, DATE_PRESET_ORDER, type DatePreset } from "@/utils/dateRanges";
import { useUiBeta } from "@/config/uiBeta";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { PopoverArrow } from "@radix-ui/react-popover";
import { useAuthStore } from "@/store/authStore";
import { pluralRu } from "@/utils/format";

interface TableToolbarProps {
  columns: PageColumn[];
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** Bumped by DataTable when Ctrl+F asks the search box to focus. */
  focusSearchToken?: number;
  groupByKey: string | null;
  onGroupByChange: (key: string | null) => void;
  onCollapseAllGroups?: () => void;
  onExpandAllGroups?: () => void;
  /** Порядок строк без сортировки по столбцу (по времени внесения или вручную). */
  orderMode?: RowOrderMode;
  onOrderModeChange?: (mode: RowOrderMode) => void;
  /** На вкладке есть ручной порядок (перетаскивали / вставляли строки). */
  canManualOrder?: boolean;
  /** Сортировка по столбцу (перебивает порядок). */
  sortState?: SortState;
  onSortColumn?: (colKey: string, direction: "asc" | "desc" | null) => void;
  density: "compact" | "default" | "comfortable";
  onDensityChange: (density: "compact" | "default" | "comfortable") => void;
  onAddRow: () => void;
  /** Заказы заводит только ОС — кнопку «Строка» технарю не показываем. */
  canAddRows?: boolean;
  /** Быстрый заказ; передаётся, когда он вообще доступен (пункт в «⋯»). */
  onQuickOrder?: () => void;
  /**
   * Рисовать кнопку «Заказ» в строке тулбара. В обычном режиме её рисует
   * шапка стола; на весь экран / иммерсивно шапки нет — кнопка нужна здесь.
   */
  quickOrderButton?: boolean;
  onExportCsv: () => void;
  onCopyTable?: () => void;
  canEdit: boolean;
  canEditStructure: boolean;
  onAddColumn: () => void;
  onOpenSchema?: () => void;
  onManageStatuses?: () => void;
  canManageStatuses?: boolean;
  onShowColumn?: (colKey: string) => void;
  onShowAllColumns?: () => void;
  onAutoSizeAll?: () => void;
  hasStatusColumn: boolean;
  statusOptions?: StatusOption[];
  statusFilter?: string | null;
  onStatusFilterChange?: (value: string | null) => void;
  /** Row counts per status value (for chip badges). */
  statusCounts?: Record<string, number>;
  viewMode: TableViewMode;
  onViewModeChange: (mode: TableViewMode) => void;
  /** Сколько строк приехало заказами и ещё подсвечено. */
  highlightCount?: number;
  onClearHighlights?: () => void;
  savedViews?: SavedTableView[];
  onSaveView?: () => void;
  onApplyView?: (view: SavedTableView) => void;
  onDeleteView?: (view: SavedTableView) => void;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  visibleCount?: number;
  totalCount?: number;
  dateFilter?: { colKey: string; preset: DatePreset } | null;
  onDateFilterChange?: (next: { colKey: string; preset: DatePreset } | null) => void;
  /** Show the «Мои» chip (a responsible column exists and the person matches an option). */
  canFilterMine?: boolean;
  mineOnly?: boolean;
  onMineOnlyChange?: (next: boolean) => void;
}

const DENSITY_LABELS: Record<TableToolbarProps["density"], string> = {
  compact: "Компактно",
  default: "Обычно",
  comfortable: "Свободно",
};

const VIEW_MODE_LABELS: Record<TableViewMode, string> = {
  table: "Таблица",
  cards: "Карточки",
  kanban: "Канбан",
};

/**
 * Чип тулбара по макету «C — плотный»: плоская рамка цвета границы, без
 * заливки, один акцент на активном. Никаких цветных рамок по статусу —
 * цвет статуса живёт в самой таблице.
 */
const CHIP_CLASS =
  "table-chip inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-[12.5px] leading-none transition-colors sm:h-8";
const CHIP_IDLE = "border-border bg-transparent text-foreground/80 hover:text-foreground";
const CHIP_ACTIVE = "border-primary/30 bg-primary/12 text-primary";
// Активная кнопка сегмента видов: тот же тон, что у активного чипа, без рамки
// (рамку даёт сам сегмент). hover тоже акцентный — ghost иначе гасил бы её в серый.
const SEGMENT_ACTIVE = "bg-primary text-primary-foreground shadow-sm hover:bg-primary hover:text-primary-foreground";

const VIEW_MODE_ICONS: Record<TableViewMode, typeof Table2> = {
  table: Table2,
  cards: LayoutList,
  kanban: Kanban,
};

/**
 * Подсказка «Можно смотреть таблицей, карточками или канбаном» — один раз на
 * человека (ключ с uid, localStorage). Закрыл крестиком, кликнул мимо или
 * сам переключил вид — больше не показываем.
 */
const VIEW_HINT_KEY = "nova:view-switch-hint-seen:";
function viewHintSeen(uid: string): boolean {
  try {
    return window.localStorage.getItem(VIEW_HINT_KEY + uid) === "1";
  } catch {
    // Приватный режим / запрет хранилища — не надоедаем подсказкой.
    return true;
  }
}
function markViewHintSeen(uid: string) {
  try {
    window.localStorage.setItem(VIEW_HINT_KEY + uid, "1");
  } catch {
    // ничего: подсказка просто покажется ещё раз
  }
}

export function TableToolbar({
  columns,
  searchQuery,
  onSearchChange,
  focusSearchToken,
  groupByKey,
  onGroupByChange,
  onCollapseAllGroups,
  onExpandAllGroups,
  orderMode,
  onOrderModeChange,
  canManualOrder = false,
  sortState,
  onSortColumn,
  density,
  onDensityChange,
  onAddRow,
  canAddRows = true,
  onQuickOrder,
  quickOrderButton = false,
  onExportCsv,
  onCopyTable,
  canEdit,
  canEditStructure,
  onAddColumn,
  onOpenSchema,
  onManageStatuses,
  canManageStatuses,
  onShowColumn,
  onShowAllColumns,
  onAutoSizeAll,
  hasStatusColumn,
  statusOptions,
  statusFilter,
  onStatusFilterChange,
  statusCounts,
  viewMode,
  onViewModeChange,
  highlightCount = 0,
  onClearHighlights,
  savedViews,
  onSaveView,
  onApplyView,
  onDeleteView,
  hasActiveFilters,
  onResetFilters,
  pageSize,
  onPageSizeChange,
  visibleCount,
  totalCount,
  dateFilter,
  onDateFilterChange,
  canFilterMine,
  mineOnly,
  onMineOnlyChange,
}: TableToolbarProps) {
  const uiBeta = useUiBeta();
  const allStatusOptions = statusOptions ?? [];
  const [searchOpen, setSearchOpen] = useState(Boolean(searchQuery));
  const searchRef = useRef<HTMLInputElement>(null);
  const setShortcutsHelpOpen = useUiStore((s) => s.setShortcutsHelpOpen);
  const undoState = useUndoState();
  const hiddenColumns = columns.filter((c) => c.hidden);
  const hiddenColumnCount = hiddenColumns.length;
  const dateColumns = columns.filter((c) => c.type === "date" && !c.hidden);
  const activeDateColumn = dateFilter ? columns.find((c) => c.key === dateFilter.colKey) : undefined;
  const groupableColumns = columns.filter((c) => !c.hidden);
  const groupColumn = groupByKey ? columns.find((c) => c.key === groupByKey) : undefined;
  const showStatusChips = hasStatusColumn && allStatusOptions.length > 0 && Boolean(onStatusFilterChange);
  const sortColumn = sortState?.colKey && sortState.direction ? columns.find((c) => c.key === sortState.colKey) : undefined;
  // Подпись чипа порядка: столбец со стрелкой, иначе «Новые снизу / сверху / Вручную».
  const orderLabel = sortColumn
    ? `${sortColumn.label} ${sortState?.direction === "asc" ? "↑" : "↓"}`
    : orderMode
      ? ROW_ORDER_MODE_LABELS[orderMode]
      : "";
  const sortDirectionHint = (col: PageColumn, dir: "asc" | "desc") => {
    if (col.type === "date") return dir === "asc" ? "старые сверху" : "новые сверху";
    if (col.type === "number" || col.type === "currency") return dir === "asc" ? "меньше сверху" : "больше сверху";
    return dir === "asc" ? "А → Я" : "Я → А";
  };

  const searchExpanded = searchOpen || Boolean(searchQuery);

  useEffect(() => {
    if (!focusSearchToken) return;
    setSearchOpen(true);
    const t = window.setTimeout(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    }, 20);
    return () => window.clearTimeout(t);
  }, [focusSearchToken]);

  // Подсказка про виды — один раз на человека, с задержкой, чтобы не
  // выскакивать поверх загрузки стола.
  const hintUid = useAuthStore((s) => s.profile?.uid ?? s.firebaseUser?.uid ?? "");
  const [viewHintOpen, setViewHintOpen] = useState(false);
  useEffect(() => {
    // На телефоне переключатель за краем ленты кнопок: подсказка показывала бы
    // в пустоту и закрывала первую карточку. Покажем с компьютера.
    if (!hintUid || viewHintSeen(hintUid) || window.matchMedia("(max-width: 639px)").matches) return;
    const t = window.setTimeout(() => setViewHintOpen(true), 1500);
    return () => window.clearTimeout(t);
  }, [hintUid]);
  const dismissViewHint = useCallback(() => {
    setViewHintOpen(false);
    if (hintUid) markViewHintSeen(hintUid);
  }, [hintUid]);
  const pickView = (mode: TableViewMode) => {
    if (viewHintOpen || (hintUid && !viewHintSeen(hintUid))) dismissViewHint();
    onViewModeChange(mode);
  };
  const viewModes = (["table", "cards", "kanban"] as TableViewMode[]).filter(
    (mode) => mode !== "kanban" || hasStatusColumn
  );

  // «N новых · снять» — янтарная кнопка (цвет подсветки новых заказов).
  // Рисуется дважды: на телефоне сразу после поиска (иначе уезжала за край
  // строки), на десктопе — справа, перед «Строкой». Видна только одна.
  const newWord = pluralRu(highlightCount, ["новый", "новых", "новых"]);
  const renderNewChip = (placement: string) =>
    highlightCount > 0 && onClearHighlights ? (
      <button
        type="button"
        onClick={onClearHighlights}
        className={cn(
          "table-new-chip h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-warning bg-warning px-3.5 text-[13px] font-semibold leading-none text-warning-foreground shadow-sm transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:h-8 sm:px-3",
          placement
        )}
        title="Снять подсветку со всех строк. По одной — «⋯» у строки или Alt+клик по номеру"
        aria-label={`${highlightCount} ${newWord} — снять подсветку со всех`}
      >
        <BellRing className="table-new-chip-ico h-4 w-4 shrink-0" aria-hidden />
        <span>
          {highlightCount} {newWord}
        </span>
        <span aria-hidden className="opacity-70">
          ·
        </span>
        <span>снять</span>
      </button>
    ) : null;

  const countLabel =
    typeof visibleCount === "number" && typeof totalCount === "number"
      ? visibleCount === totalCount
        ? `${totalCount}`
        : `${visibleCount}/${totalCount}`
      : null;

  return (
    <div
      // Полосы прокрутки нет: в строке 40 px она срезала кнопки снизу. Не
      // влезло — строка листается колесом, а «Строка» и «⋯» всегда на виду.
      className="table-toolbar z-10 flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-border bg-background px-2 ![scrollbar-width:none] sm:h-11 sm:gap-2 sm:px-4 [&::-webkit-scrollbar]:!hidden"
      onWheel={(e) => {
        // Меню тулбара живут в портале, но их колесо React приносит и сюда.
        if (!e.currentTarget.contains(e.target as Node)) return;
        if (e.deltaY && !e.deltaX && !e.shiftKey) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      <div
        className={cn(
          "relative min-w-0",
          searchExpanded ? "flex-1 sm:w-[260px] sm:min-w-[9rem] sm:flex-initial" : "w-10 shrink-0 sm:w-[260px] sm:min-w-[9rem] sm:shrink"
        )}
      >
        {!searchExpanded && (
          <Button
            variant="outline"
            size="icon"
            className="h-10 w-10 shrink-0 sm:hidden"
            onClick={() => setSearchOpen(true)}
            title="Поиск"
          >
            <Search className="h-4 w-4" />
          </Button>
        )}
        <div className={cn(!searchExpanded && "hidden sm:block")}>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск  Ctrl+F"
            className="table-search-input h-9 rounded-md border-border bg-transparent pl-8 pr-8 text-[12.5px] sm:h-8"
            autoFocus={searchOpen && !searchQuery}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => {
              if (!searchQuery) setSearchOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (searchQuery) onSearchChange("");
                else (e.currentTarget as HTMLInputElement).blur();
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                onSearchChange("");
                searchRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Очистить поиск"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {renderNewChip("inline-flex sm:hidden")}

      {/* «Все N» и «Не готово N» — единственные чипы статусов на виду; чипы по
          отдельным статусам уехали в «⋯ → Статус», иначе на столе с шестью
          статусами они занимали половину строки. */}
      {showStatusChips && onStatusFilterChange && (
        <>
          <button
            type="button"
            onClick={() => onStatusFilterChange(null)}
            className={cn(CHIP_CLASS, CHIP_IDLE)}
            title="Показать все заказы"
          >
            Все
            {typeof totalCount === "number" ? <span className="opacity-60">{totalCount}</span> : null}
          </button>
          <button
            type="button"
            onClick={() =>
              onStatusFilterChange(statusFilter === NOT_DONE_STATUS_FILTER ? null : NOT_DONE_STATUS_FILTER)
            }
            className={cn(CHIP_CLASS, statusFilter === NOT_DONE_STATUS_FILTER ? CHIP_ACTIVE : CHIP_IDLE)}
            title="Только заказы, которые ещё не готовы"
          >
            Не готово
            {statusCounts && typeof statusCounts[NOT_DONE_STATUS_FILTER] === "number" ? (
              <span className="opacity-60">{statusCounts[NOT_DONE_STATUS_FILTER]}</span>
            ) : null}
          </button>
          {/* Новый вид: «Горит» и «Ждём оплату» — тот же statusFilter, что «Не готово»
              (взаимоисключающие, сброс — «Все» или «Сбросить»). С нулём не рисуем,
              кроме активного — иначе его нечем было бы снять. */}
          {uiBeta && ((statusCounts?.[HOT_STATUS_FILTER] ?? 0) > 0 || statusFilter === HOT_STATUS_FILTER) && (
            <button
              type="button"
              onClick={() => onStatusFilterChange(statusFilter === HOT_STATUS_FILTER ? null : HOT_STATUS_FILTER)}
              className={cn(
                CHIP_CLASS,
                statusFilter === HOT_STATUS_FILTER ? CHIP_ACTIVE : "table-chip-hot border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10"
              )}
              aria-pressed={statusFilter === HOT_STATUS_FILTER}
              title="Дедлайн сегодня, завтра или уже прошёл, а заказ не сдан"
            >
              <Flame className="h-3.5 w-3.5" aria-hidden />
              Горит
              <span className="opacity-80">{statusCounts?.[HOT_STATUS_FILTER] ?? 0}</span>
            </button>
          )}
          {uiBeta && ((statusCounts?.[WAITING_STATUS_FILTER] ?? 0) > 0 || statusFilter === WAITING_STATUS_FILTER) && (
            <button
              type="button"
              onClick={() => onStatusFilterChange(statusFilter === WAITING_STATUS_FILTER ? null : WAITING_STATUS_FILTER)}
              className={cn(CHIP_CLASS, statusFilter === WAITING_STATUS_FILTER ? CHIP_ACTIVE : CHIP_IDLE)}
              aria-pressed={statusFilter === WAITING_STATUS_FILTER}
              title="Заказы со статусом ожидания оплаты"
            >
              <Wallet className="h-3.5 w-3.5 opacity-70" aria-hidden />
              Ждём оплату
              <span className="opacity-60">{statusCounts?.[WAITING_STATUS_FILTER] ?? 0}</span>
            </button>
          )}
        </>
      )}

      {dateColumns.length > 0 && onDateFilterChange && viewMode === "table" && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(CHIP_CLASS, dateFilter ? CHIP_ACTIVE : CHIP_IDLE)}
              title="Быстрый фильтр по дате"
            >
              {dateFilter ? DATE_PRESET_LABELS[dateFilter.preset] : "Период"}
              {dateFilter && dateColumns.length > 1 && activeDateColumn ? (
                <span className="opacity-70">· {activeDateColumn.label}</span>
              ) : null}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {dateColumns.length > 1 && (
              <>
                <DropdownMenuLabel>Столбец</DropdownMenuLabel>
                {dateColumns.map((c) => (
                  <DropdownMenuItem
                    key={c.id}
                    onClick={() => onDateFilterChange({ colKey: c.key, preset: dateFilter?.preset ?? "thisMonth" })}
                  >
                    <CalendarDays className="h-3.5 w-3.5" /> {c.label}
                    {(dateFilter?.colKey ?? dateColumns[0].key) === c.key && " ✓"}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuLabel>Период</DropdownMenuLabel>
            {DATE_PRESET_ORDER.map((preset) => (
              <DropdownMenuItem
                key={preset}
                onClick={() => onDateFilterChange({ colKey: dateFilter?.colKey ?? dateColumns[0].key, preset })}
              >
                {DATE_PRESET_LABELS[preset]}
                {dateFilter?.preset === preset && " ✓"}
              </DropdownMenuItem>
            ))}
            {dateFilter && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onDateFilterChange(null)}>
                  <X className="h-3.5 w-3.5" /> Все даты
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Группировка — видимый чип: по умолчанию стол сгруппирован по статусу,
          и человек должен видеть, чем именно, и уметь переключить в один клик. */}
      {viewMode === "table" && groupableColumns.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(CHIP_CLASS, CHIP_IDLE)} title="Группировать строки по столбцу">
              <span className="hidden sm:inline">Группировать: </span>
              <Layers className="h-3.5 w-3.5 sm:hidden" />
              <span className="max-w-[140px] truncate">{groupColumn?.label ?? "нет"}</span>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem onClick={() => onGroupByChange(null)}>
              Без группировки{!groupByKey && " ✓"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {groupableColumns.map((c) => (
              <DropdownMenuItem key={c.id} onClick={() => onGroupByChange(c.key)}>
                {c.label}
                {groupByKey === c.key && " ✓"}
              </DropdownMenuItem>
            ))}
            {groupByKey && onCollapseAllGroups && onExpandAllGroups && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onCollapseAllGroups}>Свернуть все группы</DropdownMenuItem>
                <DropdownMenuItem onClick={onExpandAllGroups}>Развернуть все группы</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Порядок строк — видимый чип (просьба Nurba 26.09.2026): по умолчанию
          «Вручную» (с 13.10.2026); можно «новые снизу», «новые сверху», ручной
          порядок и сортировку по любому столбцу. */}
      {orderMode && onOrderModeChange && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(CHIP_CLASS, sortColumn || orderMode !== DEFAULT_ROW_ORDER_MODE ? CHIP_ACTIVE : CHIP_IDLE)}
              title="Порядок строк"
            >
              <span className="hidden sm:inline">Порядок: </span>
              <ArrowDownUp className="h-3.5 w-3.5 sm:hidden" />
              <span className="max-w-[140px] truncate">{orderLabel}</span>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuLabel>По времени внесения в таблицу</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => onOrderModeChange("entry-asc")}>
              <ArrowDownNarrowWide className="h-3.5 w-3.5" />
              <span className="flex-1">Новые снизу</span>
              {!sortColumn && orderMode === "entry-asc" && <Check className="h-3.5 w-3.5" />}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onOrderModeChange("entry-desc")}>
              <ArrowUpNarrowWide className="h-3.5 w-3.5" />
              <span className="flex-1">Новые сверху</span>
              {!sortColumn && orderMode === "entry-desc" && <Check className="h-3.5 w-3.5" />}
            </DropdownMenuItem>
            {canManualOrder && (
              <DropdownMenuItem onClick={() => onOrderModeChange("manual")}>
                <GripVertical className="h-3.5 w-3.5" />
                <span className="flex-1">Как расставили вручную</span>
                {!sortColumn && orderMode === "manual" && <Check className="h-3.5 w-3.5" />}
              </DropdownMenuItem>
            )}
            <p className="px-2 pb-1.5 pt-0.5 text-[11px] leading-snug text-muted-foreground">
              Время, когда строку заполнили, а не дата в столбце.
            </p>
            {onSortColumn && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <ListOrdered className="h-3.5 w-3.5" />
                    <span className="flex-1">По столбцу</span>
                    {sortColumn ? <span className="max-w-[90px] truncate text-xs text-muted-foreground">{sortColumn.label}</span> : null}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-[60vh] w-60 overflow-y-auto">
                    {columns
                      .filter((c) => !c.hidden)
                      .map((c) => {
                        const active = sortColumn?.key === c.key ? sortState?.direction : null;
                        return (
                          <div key={c.id} className="flex items-center gap-1 px-1 py-0.5">
                            <span className={cn("min-w-0 flex-1 truncate px-1 text-[13px]", active && "font-medium text-primary")}>
                              {c.label}
                            </span>
                            {(["asc", "desc"] as const).map((dir) => (
                              <DropdownMenuItem
                                key={dir}
                                className={cn("h-7 shrink-0 justify-center px-2 text-xs", active === dir && "bg-primary/12 text-primary")}
                                title={sortDirectionHint(c, dir)}
                                onClick={() => onSortColumn(c.key, dir)}
                              >
                                {dir === "asc" ? "↑" : "↓"}
                              </DropdownMenuItem>
                            ))}
                          </div>
                        );
                      })}
                    {sortColumn && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => onSortColumn(sortColumn.key, null)}>
                          <X className="h-3.5 w-3.5" /> Без сортировки по столбцу
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* На телефоне чип «Мои» остаётся на виду, на десктопе он в «⋯». */}
      {canFilterMine && onMineOnlyChange && (
        <button
          type="button"
          onClick={() => onMineOnlyChange(!mineOnly)}
          className={cn(CHIP_CLASS, mineOnly ? CHIP_ACTIVE : CHIP_IDLE, "sm:hidden")}
          title="Показать только строки, где ответственный — вы"
        >
          <UserRound className="h-3 w-3" />
          Мои
        </button>
      )}

      {hasActiveFilters && onResetFilters && (
        <Button
          variant="ghost"
          size="sm"
          className="h-9 shrink-0 gap-1 px-2 text-muted-foreground hover:text-foreground sm:h-8"
          onClick={onResetFilters}
          title="Сбросить поиск, фильтры, группировку и сортировку"
        >
          <X className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Сбросить</span>
        </Button>
      )}

      <div className="hidden flex-1 sm:block" />

      {/* Подсветку новых заказов снимает только сам технарь — до этого
          кнопка висит и показывает, сколько строк подсвечено (приехали с
          «Заказов» или технарь зажёг сам). Гасит ВСЕ разом; по одной строке —
          «⋯», правый клик или Alt+клик по номеру. Янтарная, с иконкой и мягким
          свечением (deskBeta.css) — прежнюю ссылку-текст не замечали. */}
      <div className="contents sm:sticky sm:-right-4 sm:z-20 sm:-mr-4 sm:flex sm:shrink-0 sm:items-center sm:gap-2 sm:self-stretch sm:bg-background sm:pl-2 sm:pr-4 sm:shadow-[-10px_0_10px_-6px_hsl(var(--background))]">
        {/* Переключатель видов — на виду у всех ролей и на любом экране (просьба
            владельца: «чтобы бросался в глаза»). Активный вид залит акцентом;
            на телефоне у неактивных только иконки, у активного — и подпись.
            Канбану нужен столбец-статус, таблице и карточкам — нет. */}
        <Popover
          open={viewHintOpen}
          onOpenChange={(open) => {
            if (!open) dismissViewHint();
          }}
        >
          <PopoverAnchor asChild>
            <div
              role="group"
              aria-label="Вид стола"
              className="table-view-seg flex shrink-0 items-center gap-0.5 rounded-lg border border-primary/35 bg-primary/[0.08] p-0.5"
            >
              {viewModes.map((mode) => {
                const active = viewMode === mode;
                const Icon = VIEW_MODE_ICONS[mode];
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() => pickView(mode)}
                    title={VIEW_MODE_LABELS[mode]}
                    className={cn(
                      "table-view-seg-btn inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8",
                      active ? SEGMENT_ACTIVE : "text-foreground/85 hover:bg-primary/15 hover:text-foreground"
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden />
                    <span className={active ? "inline" : "sr-only 2xl:not-sr-only 2xl:inline"}>{VIEW_MODE_LABELS[mode]}</span>
                  </button>
                );
              })}
            </div>
          </PopoverAnchor>
          <PopoverContent
            side="bottom"
            align="start"
            // Лента кнопок листается вбок — подсказка не должна уезжать за экран.
            sticky="always"
            className="table-view-hint flex w-auto max-w-[min(18rem,calc(100vw-1rem))] items-start gap-2 p-3 pr-2 text-[13px] leading-snug"
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <PopoverArrow className="fill-popover" width={12} height={6} />
            <span className="min-w-0 flex-1 pt-0.5">
              {hasStatusColumn
                ? "Можно смотреть таблицей, карточками или канбаном"
                : "Можно смотреть таблицей или карточками"}
            </span>
            <button
              type="button"
              onClick={dismissViewHint}
              className="-my-2 -mr-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:my-[-4px] sm:h-7 sm:w-7"
              aria-label="Закрыть подсказку"
            >
              <X className="h-4 w-4" />
            </button>
          </PopoverContent>
        </Popover>

        {renderNewChip("hidden sm:inline-flex")}

        {canEdit && onQuickOrder && quickOrderButton && (
          <button
            type="button"
            onClick={onQuickOrder}
            className={cn(CHIP_CLASS, CHIP_IDLE)}
            title="Быстрый заказ в открытую вкладку"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            <span className="hidden xs:inline">Заказ</span>
          </button>
        )}

        {canEdit && canAddRows && (
          <Button
            variant="ghost"
            size="sm"
            className="sticky right-0 z-20 ml-1 h-10 shrink-0 gap-1.5 bg-background text-muted-foreground shadow-[-8px_0_8px_-4px_hsl(var(--background))] hover:text-foreground sm:static sm:ml-0 sm:h-8 sm:bg-transparent sm:shadow-none"
            onClick={onAddRow}
            title="Добавить строку: сначала заполняется первая пустая, иначе новая в конце (Ctrl+Enter — под выделенной)"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden xs:inline lg:hidden 2xl:inline">Строка</span>
          </Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="relative h-10 w-10 shrink-0 border-border sm:h-8 sm:w-8" title="Ещё">
              <MoreHorizontal className="h-4 w-4" />
              {hiddenColumnCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground">
                  {hiddenColumnCount}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {/* Сегмент видов на десктопе живёт здесь (на телефоне — в строке). */}
            <DropdownMenuLabel className="hidden sm:block">Вид</DropdownMenuLabel>
            {(["table", "cards", "kanban"] as TableViewMode[])
              .filter((mode) => mode !== "kanban" || hasStatusColumn)
              .map((mode) => (
                <DropdownMenuItem key={mode} onClick={() => pickView(mode)} className="hidden sm:flex">
                  {mode === "table" ? (
                    <Table2 className="h-3.5 w-3.5" />
                  ) : mode === "cards" ? (
                    <LayoutList className="h-3.5 w-3.5" />
                  ) : (
                    <Kanban className="h-3.5 w-3.5" />
                  )}
                  {VIEW_MODE_LABELS[mode]}
                  {viewMode === mode && <Check className="ml-auto h-3.5 w-3.5 opacity-70" />}
                </DropdownMenuItem>
              ))}
            <DropdownMenuSeparator className="hidden sm:block" />

            {showStatusChips && onStatusFilterChange && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Palette className="h-3.5 w-3.5" />
                  Статус
                  {statusFilter && !isQuickStatusFilter(statusFilter)
                    ? ": " + (allStatusOptions.find((o) => o.value === statusFilter)?.label ?? statusFilter)
                    : ""}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-56">
                  <DropdownMenuItem onClick={() => onStatusFilterChange(null)}>
                    Все{!statusFilter && <Check className="ml-auto h-3.5 w-3.5 opacity-70" />}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {allStatusOptions.map((opt) => {
                    const n = statusCounts?.[opt.value];
                    const active = statusFilter === opt.value;
                    return (
                      <DropdownMenuItem key={opt.value} onClick={() => onStatusFilterChange(active ? null : opt.value)}>
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: `hsl(${opt.color})` }} />
                        <span className="truncate">{opt.label}</span>
                        {typeof n === "number" && n > 0 ? <span className="ml-auto opacity-60">{n}</span> : null}
                        {active && <Check className={cn("h-3.5 w-3.5 opacity-70", !(typeof n === "number" && n > 0) && "ml-auto")} />}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}

            {canFilterMine && onMineOnlyChange && (
              <DropdownMenuItem onClick={() => onMineOnlyChange(!mineOnly)} className="hidden sm:flex">
                <UserRound className="h-3.5 w-3.5" /> Мои
                {mineOnly && <Check className="ml-auto h-3.5 w-3.5 opacity-70" />}
              </DropdownMenuItem>
            )}

            {onSaveView && onApplyView && onDeleteView && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Bookmark className="h-3.5 w-3.5" /> Виды{savedViews && savedViews.length ? ` (${savedViews.length})` : ""}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem onClick={onSaveView}>
                    <Plus className="h-3.5 w-3.5" /> Сохранить текущий вид
                  </DropdownMenuItem>
                  {savedViews && savedViews.length > 0 && <DropdownMenuSeparator />}
                  {savedViews?.map((view) => (
                    <DropdownMenuItem key={view.id} onClick={() => onApplyView(view)}>
                      <Bookmark className="h-3.5 w-3.5" /> {view.name}
                    </DropdownMenuItem>
                  ))}
                  {savedViews && savedViews.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>Удалить вид</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                          {savedViews.map((view) => (
                            <DropdownMenuItem key={view.id} onClick={() => onDeleteView(view)}>
                              {view.name}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    </>
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}

            {viewMode === "table" && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Rows3 className="h-3.5 w-3.5" /> Плотность: {DENSITY_LABELS[density]}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {(Object.keys(DENSITY_LABELS) as TableToolbarProps["density"][]).map((d) => (
                      <DropdownMenuItem key={d} onClick={() => onDensityChange(d)}>
                        {DENSITY_LABELS[d]}
                        {density === d && " ✓"}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                {onPageSizeChange && typeof pageSize === "number" && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <ListOrdered className="h-3.5 w-3.5" /> Постранично: {pageSizeLabel(pageSize)}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {PAGE_SIZES.map((size) => (
                        <DropdownMenuItem key={String(size)} onClick={() => onPageSizeChange(size)}>
                          {pageSizeLabel(size)}
                          {pageSize === size && " ✓"}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                {onAutoSizeAll && (
                  <DropdownMenuItem onClick={onAutoSizeAll}>
                    <Columns3 className="h-3.5 w-3.5" /> Подогнать ширину всех столбцов
                  </DropdownMenuItem>
                )}
              </>
            )}

            {/* Скрытые столбцы: раньше цветная кнопка в строке, теперь подменю —
                единственная цветная рамка в тулбаре должна быть у активного чипа. */}
            {hiddenColumnCount > 0 && onShowColumn && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Eye className="h-3.5 w-3.5" /> Скрыто столбцов: {hiddenColumnCount}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {hiddenColumns.map((c) => (
                    <DropdownMenuItem key={c.id} onClick={() => onShowColumn(c.key)}>
                      <Eye className="h-3.5 w-3.5" /> {c.label || "Без названия"}
                    </DropdownMenuItem>
                  ))}
                  {hiddenColumnCount > 1 && onShowAllColumns && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={onShowAllColumns}>Показать все</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}

            {/* Резервный вход в быстрый заказ: кнопка живёт в шапке стола, а
                шапка на весь экран скрыта — из меню заказ доступен всегда. */}
            {canEdit && onQuickOrder && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onQuickOrder}>
                  <ClipboardList className="h-3.5 w-3.5" /> Быстрый заказ
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onExportCsv}>
              <Download className="h-3.5 w-3.5" /> Экспорт CSV
            </DropdownMenuItem>
            {onCopyTable && (
              <DropdownMenuItem onClick={onCopyTable}>
                <Copy className="h-3.5 w-3.5" /> Копировать таблицу (для Excel)
              </DropdownMenuItem>
            )}
            {canEditStructure && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onOpenSchema ?? onAddColumn}>
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Столбцы
                  {hiddenColumnCount > 0 && ` (скрыто: ${hiddenColumnCount})`}
                </DropdownMenuItem>
                {canManageStatuses && (
                  <DropdownMenuItem onClick={onManageStatuses}>
                    <Palette className="h-3.5 w-3.5" /> Статусы
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={onAddColumn}>
                  <Columns3 className="h-3.5 w-3.5" /> Добавить столбец
                </DropdownMenuItem>
              </>
            )}
            {/* Отменить/вернуть — здесь на всех экранах; хоткеи Ctrl+Z/Ctrl+Y
                живут в GlobalUndoHotkeys и от кнопок не зависят. */}
            {canEdit && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void undo()} disabled={!undoState.canUndo}>
                  <Undo2 className="h-3.5 w-3.5" /> Отменить
                  {undoState.canUndo && undoState.undoCount > 0 ? (
                    <span className="ml-auto text-[10px] opacity-60">{undoState.undoCount}</span>
                  ) : null}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void redo()} disabled={!undoState.canRedo}>
                  <Redo2 className="h-3.5 w-3.5" /> Вернуть
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setShortcutsHelpOpen(true)}>
              <Keyboard className="h-3.5 w-3.5" /> Горячие клавиши
            </DropdownMenuItem>
            {countLabel && (
              <DropdownMenuLabel className="font-mono text-[10px] font-normal uppercase tracking-[0.12em] text-muted-foreground">
                {countLabel} стр.
              </DropdownMenuLabel>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
