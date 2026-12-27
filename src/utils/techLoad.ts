import { isBlankRow } from "@/utils/blankRow";
import { ymdInTimeZone } from "@/utils/date";
import { parseLooseNumber } from "@/utils/numberInput";
import {
  APPROVAL_STATUS_OPTION,
  findInProgressStatusOption,
  isApprovalOption,
  isDoneStatusLabel,
  isFreezeStatusLabel,
  isOptionInactive,
  isWaitingStatusLabel,
} from "@/utils/columnOptions";
import { FIN_STAGE_LABELS, finStageOf, type FinStage } from "@/utils/finDesk";
import { findQuickOrderColumns } from "@/utils/quickOrder";
import { DEFAULT_PERIODS, dayInPeriod, type PeriodSettings } from "@/utils/periods";
import type { DeskLoad, OsOrderItem, PageColumn, PageRow, StatusOption, TechLoadKind, Workspace, WorkspacePage } from "@/types";

/**
 * Key for orders with an empty status. Not "__none__": Firestore reserves
 * field names matching __.*__.
 */
export const NO_STATUS_KEY = "_none";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * An ОС may rate a Технарь while an order from them was created or touched
 * within this window. Mirrored in firestore.rules (techRatings) — change both.
 */
export const OS_RATING_WINDOW_MS = 30 * DAY_MS;

/** How long a desk remembers an ОС's last order after it left the month tab. */
const OS_ACTIVITY_KEEP_MS = 40 * DAY_MS;

export type DeskLoadCounts = Pick<DeskLoad, "total" | "statusCounts"> &
  Required<
    Pick<DeskLoad, "osCounts" | "osStatusCounts" | "osLastOrderAt" | "grandTotal" | "statusSums" | "dayCounts" | "daySums">
  >;

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/** "DD" of the order inside period `key` — by the order date column, else the row's creation day; null when neither falls in that period. */
function orderDayInPeriod(
  cells: PageRow["cells"],
  dateCol: PageColumn | undefined,
  row: PageRow,
  key: string,
  periods: PeriodSettings
): string | null {
  const fromDate = dateCol ? Number(cells[dateCol.key]) : NaN;
  for (const ms of [fromDate, millisOf(row.createdAt)]) {
    if (!Number.isFinite(ms) || ms <= 0) continue;
    const day = dayInPeriod(ymdInTimeZone(ms), key, periods);
    if (day) return day;
  }
  return null;
}

/** «ОС» typed as plain text still counts, matched to the shared list by label. */
const OS_COLUMN_LABEL = /^(ос|os)$/i;

function millisOf(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value && typeof value === "object") {
    const ts = value as { toMillis?: () => number; seconds?: number };
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.seconds === "number") return ts.seconds * 1000;
  }
  return 0;
}

/** ОС columns of a desk: every «Ответственный» column plus a text column named «ОС». */
export function osColumnsOf(columns: PageColumn[]): PageColumn[] {
  return columns.filter((c) => c.type === "responsible" || (c.type === "text" && OS_COLUMN_LABEL.test(c.label.trim())));
}

function osOptionMaps(responsibleOptions: StatusOption[]) {
  return {
    byValue: new Map(responsibleOptions.map((o) => [o.value, o])),
    byLabel: new Map(responsibleOptions.map((o) => [o.label.trim().toLowerCase(), o])),
  };
}

/** Resolves the ОС cells of one row to «Ответственный» option values. */
function rowOsValues(
  cells: PageRow["cells"],
  osColumns: PageColumn[],
  byValue: Map<string, StatusOption>,
  byLabel: Map<string, StatusOption>
): Set<string> {
  const values = new Set<string>();
  for (const column of osColumns) {
    const raw = String(cells[column.key] ?? "").trim();
    if (!raw) continue;
    const option = byValue.get(raw) ?? byLabel.get(raw.toLowerCase());
    if (option) values.add(option.value);
    else if (column.type === "responsible" && byValue.size === 0) values.add(raw);
  }
  return values;
}

/**
 * Order counts for one desk tab. A blank row isn't an order. ОС columns are
 * every «Ответственный» column plus a text column named «ОС»; their values
 * are the shared «Ответственный» options, where a Тимлид puts each ОС nick.
 */
export function countDeskLoad(
  columns: PageColumn[],
  rows: PageRow[],
  responsibleOptions: StatusOption[] = [],
  /** Ключ периода вкладки («2026-09» / «2026-10-2») — включает корзины по дням. */
  monthKey?: string,
  periods: PeriodSettings = DEFAULT_PERIODS
): DeskLoadCounts {
  const statusCol = columns.find((c) => c.type === "status");
  const priceCol = columns.find((c) => c.type === "currency") ?? columns.find((c) => c.key === "price");
  const dateCol = columns.find((c) => c.type === "date");
  const osColumns = osColumnsOf(columns);
  const { byValue, byLabel } = osOptionMaps(responsibleOptions);
  const statusSums: Record<string, number> = {};
  const dayCounts: Record<string, number> = {};
  const daySums: Record<string, number> = {};
  let grandTotal = 0;
  const statusCounts: Record<string, number> = {};
  const osCounts: Record<string, number> = {};
  const osStatusCounts: Record<string, Record<string, number>> = {};
  const osLastOrderAt: Record<string, number> = {};
  let total = 0;
  for (const row of rows) {
    if (isBlankRow(row)) continue;
    const cells = row.cells ?? {};
    total += 1;
    const raw = statusCol ? String(cells[statusCol.key] ?? "").trim() : "";
    const key = raw || NO_STATUS_KEY;
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;
    const price = priceCol ? parseLooseNumber(String(cells[priceCol.key] ?? "")) ?? 0 : 0;
    if (price) {
      grandTotal += price;
      statusSums[key] = roundMoney((statusSums[key] ?? 0) + price);
    }
    if (monthKey) {
      const day = orderDayInPeriod(cells, dateCol, row, monthKey, periods);
      if (day) {
        dayCounts[day] = (dayCounts[day] ?? 0) + 1;
        if (price) daySums[day] = roundMoney((daySums[day] ?? 0) + price);
      }
    }
    if (osColumns.length === 0) continue;
    const touchedDay = Math.floor(Math.max(millisOf(row.createdAt), millisOf(row.updatedAt)) / DAY_MS) * DAY_MS;
    for (const os of rowOsValues(cells, osColumns, byValue, byLabel)) {
      osCounts[os] = (osCounts[os] ?? 0) + 1;
      const perStatus = osStatusCounts[os] ?? {};
      perStatus[key] = (perStatus[key] ?? 0) + 1;
      osStatusCounts[os] = perStatus;
      if (touchedDay > 0) osLastOrderAt[os] = Math.max(osLastOrderAt[os] ?? 0, touchedDay);
    }
  }
  return {
    total,
    statusCounts,
    osCounts,
    osStatusCounts,
    osLastOrderAt,
    grandTotal: roundMoney(grandTotal),
    statusSums,
    dayCounts,
    daySums,
  };
}

/** Most orders one OsOrders doc carries — a Firestore doc is 1 MiB, an ОС rarely gives more a month. */
const OS_ORDERS_LIMIT = 150;

/**
 * This month's orders per ОС (by option value): title from the «Клиент»/
 * first text column, raw status, order date. Newest first. Blank rows are
 * skipped like everywhere else.
 *
 * `onlyOsManaged` — стол «только для Owner»: в список ОС идут только строки,
 * которые ведёт сам ОС (`osUid`), — остальные строки такого стола ему не
 * видны и в базе. Ник, у которого на столе только чужие строки, получает
 * ПУСТОЙ список: он перезапишет список, опубликованный до закрытия стола.
 */
export function collectOsOrders(
  columns: PageColumn[],
  rows: PageRow[],
  responsibleOptions: StatusOption[] = [],
  options: { onlyOsManaged?: boolean } = {}
): Record<string, OsOrderItem[]> {
  const visible = columns.filter((c) => !c.hidden);
  const titleCol = findQuickOrderColumns(visible).client ?? visible[0] ?? columns[0];
  const statusCol = columns.find((c) => c.type === "status");
  const dateCol = columns.find((c) => c.type === "date");
  const osColumns = osColumnsOf(columns);
  const { byValue, byLabel } = osOptionMaps(responsibleOptions);
  const out: Record<string, OsOrderItem[]> = {};
  if (osColumns.length === 0) return out;
  for (const row of rows) {
    if (isBlankRow(row)) continue;
    const cells = row.cells ?? {};
    const values = rowOsValues(cells, osColumns, byValue, byLabel);
    if (values.size === 0) continue;
    if (options.onlyOsManaged && !row.osUid) {
      for (const os of values) out[os] ??= [];
      continue;
    }
    const dateRaw = dateCol ? Number(cells[dateCol.key]) : NaN;
    const item: OsOrderItem = {
      rowId: row.id,
      title: titleCol ? String(cells[titleCol.key] ?? "").trim().slice(0, 120) : "",
      status: statusCol ? String(cells[statusCol.key] ?? "").trim() : "",
      date: Number.isFinite(dateRaw) && dateRaw > 0 ? dateRaw : null,
      createdAt: millisOf(row.createdAt),
      updatedAt: Math.max(millisOf(row.createdAt), millisOf(row.updatedAt)),
    };
    for (const os of values) (out[os] ??= []).push(item);
  }
  for (const os of Object.keys(out)) {
    out[os].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
    if (out[os].length > OS_ORDERS_LIMIT) out[os] = out[os].slice(0, OS_ORDERS_LIMIT);
  }
  return out;
}

/**
 * Stable comparison key of one ОС's published order list.
 *
 * Без `updatedAt` заказа (в сам документ он по-прежнему пишется): он
 * меняется от ЛЮБОЙ правки строки — цены, ссылки, заметки, — и каждая такая
 * правка переписывала списки всех ОС этой строки, хотя по делу ОС видит
 * только название, статус и дату. Порядок (свежие сверху) в подписи остался:
 * если правка подняла заказ наверх, список и так перепишется.
 * `responsibleUserId` — в подписи, потому что подпись теперь переживает
 * перезагрузку (localStorage): переназначенный стол с теми же заказами иначе
 * так и держал бы в документе прежнего технаря.
 */
export function osOrdersSignature(orders: OsOrderItem[], subPageId: string, monthKey: string, responsibleUserId: string): string {
  return JSON.stringify([monthKey, subPageId, responsibleUserId, orders.map((o) => [o.rowId, o.title, o.status, o.date])]);
}

function sortedEntries<T>(record: Record<string, T> | undefined): [string, T][] {
  return Object.entries(record ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

function countsSignature(load: Partial<DeskLoadCounts> & Pick<DeskLoad, "subPageId" | "monthKey">) {
  return [
    load.monthKey,
    load.subPageId,
    load.total ?? 0,
    sortedEntries(load.statusCounts),
    sortedEntries(load.osCounts),
    sortedEntries(load.osStatusCounts).map(([os, counts]) => [os, sortedEntries(counts)]),
    load.grandTotal ?? 0,
    sortedEntries(load.statusSums),
    sortedEntries(load.dayCounts),
    sortedEntries(load.daySums),
  ];
}

/**
 * Stable comparison key of everything counted from the rows — publish only
 * when it changed. `responsibleUserId` входит по той же причине, что и в
 * osOrdersSignature: подпись помнится между перезагрузками, а правила и
 * оценки технарей (techRatings) верят именно `responsibleUserId` документа.
 */
export function deskLoadSignature(
  load: Partial<DeskLoadCounts> & Pick<DeskLoad, "subPageId" | "monthKey" | "responsibleUserId">
): string {
  return JSON.stringify([...countsSignature(load), sortedEntries(load.osLastOrderAt), load.responsibleUserId]);
}

/**
 * Whether freshly counted rows would change the stored doc. The stored
 * `osLastOrderAt` also keeps ОС from past months, so it only has to be at
 * least as new as the rows say.
 */
export function deskLoadNeedsPublish(
  current: DeskLoad | undefined,
  next: Partial<DeskLoadCounts> & Pick<DeskLoad, "subPageId" | "monthKey">
): boolean {
  if (!current) return true;
  if (JSON.stringify(countsSignature(current)) !== JSON.stringify(countsSignature(next))) return true;
  return Object.entries(next.osLastOrderAt ?? {}).some(([os, at]) => (current.osLastOrderAt?.[os] ?? 0) < at);
}

/** Keeps each ОС's newest order day, drops ones older than the keep window. */
export function mergeOsLastOrderAt(
  previous: Record<string, number> | undefined,
  next: Record<string, number>,
  now: number
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const [os, at] of Object.entries(previous ?? {})) {
    if (typeof at === "number" && at > now - OS_ACTIVITY_KEEP_MS) merged[os] = at;
  }
  for (const [os, at] of Object.entries(next)) merged[os] = Math.max(merged[os] ?? 0, at);
  return merged;
}

/** True while this desk had an order from the ОС (by option value) recently enough to rate. */
export function hasRecentOsOrder(load: DeskLoad | undefined, osValue: string, now: number): boolean {
  const at = load?.osLastOrderAt?.[osValue];
  return typeof at === "number" && at > now - OS_RATING_WINDOW_MS;
}

// ---------------------------------------------------------------------
// Счётчики по Google-таблице («Финстол», с января 2027).
// ---------------------------------------------------------------------

const FIN_PREFIX = "fin:";
const FIN_WORK_KEY = "fin:work";
const FIN_PREP_KEY = "fin:prep";

/** Цвета этапов, которым не нашлось статуса в списке workspace. */
const FIN_STAGE_COLORS: Record<FinStage, string> = {
  prep: APPROVAL_STATUS_OPTION.color,
  work: "38 92% 50%",
  wait: "160 60% 45%",
  none: "240 4% 60%",
  other: "217 20% 60%",
  done: "142 71% 45%",
  lost: "240 4% 45%",
};

/** Этап из ключа «fin:work»; не ключ этапа — null, незнакомый этап — «Другое». */
function finStageOfKey(raw: string): FinStage | null {
  if (!raw.startsWith(FIN_PREFIX)) return null;
  const stage = raw.slice(FIN_PREFIX.length);
  return stage in FIN_STAGE_LABELS ? (stage as FinStage) : "other";
}

/** Служебный статус для ключа этапа, которому нет пары в списке workspace: подпись как в Финстоле. */
export function finStatusOption(raw: string): StatusOption | undefined {
  const stage = finStageOfKey(raw);
  return stage ? { value: raw, label: FIN_STAGE_LABELS[stage], color: FIN_STAGE_COLORS[stage] } : undefined;
}

/**
 * Какой статус workspace стоит за каждым этапом таблицы. Берём только статус,
 * который экраны и дальше поймут так же: «Ожидание» они считают работой, а
 * «Отказ» — занятостью, и чужой вид загрузки сделал бы человека занятым зря.
 * Пары нет — остаётся сам ключ этапа (`finStatusOption`). «Другое» пары не
 * имеет никогда: это незнакомое слово, а не первый попавшийся статус.
 */
function finStageKeys(statusOptions: StatusOption[]): Record<FinStage, string> {
  const options = [...statusOptions].sort((a, b) => Number(isOptionInactive(a)) - Number(isOptionInactive(b)));
  const kindOf = (o: StatusOption) => autoTechLoadKind(o.label, o.value);
  const pick = (stage: FinStage, fits: (o: StatusOption) => boolean) =>
    (options.find((o) => fits(o) && finStageOf(o.label) === stage) ?? options.find(fits))?.value ?? `${FIN_PREFIX}${stage}`;
  const work = findInProgressStatusOption(options);
  return {
    prep: pick("prep", isApprovalOption),
    work: work && kindOf(work) === "busy" ? work.value : FIN_WORK_KEY,
    wait: pick("wait", (o) => isPaymentStatusOption(o) && isWaitingStatusLabel(o.label)),
    done: pick("done", (o) => isDoneStatusLabel(o.label) && kindOf(o) === "free"),
    lost: pick("lost", (o) => isCancelledStatus(o.label, o.value)),
    none: NO_STATUS_KEY,
    other: `${FIN_PREFIX}other`,
  };
}

/**
 * Счётчики, посчитанные базой по Google-таблице: ключи этапов → статусы
 * workspace. Единственное место разбора — зовут его чтения счётчиков и архива
 * (hooks/useDeskLoads), дальше экраны работают с ними как с обычными. Два
 * этапа в один статус складываются. Обычные счётчики не трогаем; нет ни одного
 * из таблицы — отдаём тот же массив.
 *
 * Кого в таблице нет по имени (`named: false`), того здесь выбрасываем: его
 * нули читались бы как «свободен», а без счётчиков экраны пишут «нет данных».
 * Остаётся только тот, кому заказ уже выдан, а имя ещё не вписали, — он занят.
 */
export function readFinLoads<T extends DeskLoad>(loads: T[], statusOptions: StatusOption[]): T[] {
  if (!loads.some((load) => load.src === "fin")) return loads;
  const personOf = (load: DeskLoad) => `${load.responsibleUserId}:${load.monthKey}`;
  const unnamed = new Set(loads.filter((load) => load.named === false).map(personOf));
  const keys = finStageKeys(statusOptions);
  const toStatuses = (byStage: Record<string, number> | undefined) => {
    const out: Record<string, number> = {};
    for (const [raw, n] of Object.entries(byStage ?? {})) {
      const stage = finStageOfKey(raw);
      const key = stage ? keys[stage] : raw;
      out[key] = roundMoney((out[key] ?? 0) + n);
    }
    return out;
  };
  return loads.flatMap((load) => {
    if (load.src !== "fin") return [load];
    if (unnamed.has(personOf(load)) && !load.openCounts?.[FIN_WORK_KEY]) return [];
    return [
      {
        ...load,
        statusCounts: toStatuses(load.statusCounts),
        statusSums: toStatuses(load.statusSums),
        osStatusCounts: Object.fromEntries(Object.entries(load.osStatusCounts ?? {}).map(([os, counts]) => [os, toStatuses(counts)])),
        osShared: Object.fromEntries(Object.entries(load.osShared ?? {}).map(([os, counts]) => [os, toStatuses(counts)])),
      },
    ];
  });
}

export const TECH_LOAD_KIND_LABELS: Record<TechLoadKind, string> = {
  free: "Свободен",
  busy: "Занят",
  rework: "Переделка",
  freeze: "Заморозка",
  payment: "Ждём оплату",
};

/** «Ждём оплату», «Ждем оплату», «Ожидание оплаты», «Ждёт оплаты»… — not «Оплачено». */
export function isAwaitingPaymentLabel(label: string): boolean {
  return /(ожид|жд[её]|жду).{0,12}оплат/i.test(label);
}

function isCancelledStatus(label: string, value: string): boolean {
  const l = label.toLowerCase();
  return l.includes("отмен") || l.includes("cancel") || value === "cancelled";
}

/** Label-based default: «Заморозка», «Переделка», done-like and cancelled statuses; anything else is work in progress. */
export function autoTechLoadKind(label: string, value: string): TechLoadKind {
  const l = label.toLowerCase();
  // Этап таблицы без пары в списке статусов: занимает только «В работе».
  const stage = finStageOfKey(value);
  if (stage === "prep" || stage === "lost" || stage === "other") return "free";
  if (isFreezeStatusLabel(label) || value === "freeze") return "freeze";
  if (l.includes("передел")) return "rework";
  if (isAwaitingPaymentLabel(label)) return "payment";
  if (isDoneStatusLabel(label) || value === "done") return "free";
  if (isCancelledStatus(label, value)) return "free";
  return "busy";
}

/**
 * Статус вида «Ждём оплату» (по названию): заказ сделан, ждут только деньги.
 * Он ВСЕГДА `payment` — карта статусов Owner его не переопределяет (просьба
 * владельца 10.12.2026: «Ждём оплату» не делает занятым и не снижает шанс
 * «Фортуны»). Одно место для всех: «Технари», дашборд, «Заказы», перенос.
 */
export function isPaymentStatusOption(option: Pick<StatusOption, "label" | "value">): boolean {
  return autoTechLoadKind(option.label, option.value) === "payment";
}

export function techLoadKindForOption(option: StatusOption, kinds: Record<string, TechLoadKind> | undefined): TechLoadKind {
  if (isPaymentStatusOption(option)) return "payment";
  return kinds?.[option.value] ?? autoTechLoadKind(option.label, option.value);
}

/**
 * The Owner's status mapping as it should be read now. A map saved before
 * version 2 recorded every status, including ones never touched — and back
 * then «Ждём оплату» fell into «Занят» on its own. Those entries go back to
 * the automatic kind; everything else the Owner saved stays.
 */
export function effectiveTechLoadKinds(
  workspace: Pick<Workspace, "techLoadStatusKinds" | "techLoadStatusKindsVersion" | "statusOptions"> | null | undefined
): Record<string, TechLoadKind> | undefined {
  const kinds = workspace?.techLoadStatusKinds;
  if (!kinds) return kinds;
  // Статус вида «Ждём оплату» — всегда `payment`, какой бы ни была карта
  // (и старая, и версии 2): его запись из карты выкидываем.
  const next = { ...kinds };
  for (const option of workspace?.statusOptions ?? []) {
    if (isPaymentStatusOption(option)) delete next[option.value];
  }
  return next;
}

export interface TechLoadSummary {
  total: number;
  busy: number;
  free: number;
  rework: number;
  freeze: number;
  /** «Ждём оплату» — separate, never busy. */
  payment: number;
  /**
   * «Утверждение» — заказ ещё не согласован, технарь им не занят (просьба
   * Nurba 03.10.2026: отклик закрывает только «в работе»). Отдельно, чтобы ни
   * карта статусов Owner, ни разбор по названию не сделали его «занят».
   */
  approval: number;
  /** Finished orders: `free` statuses except cancelled ones and orders without a status. */
  done: number;
}

export const EMPTY_TECH_LOAD: TechLoadSummary = { total: 0, busy: 0, free: 0, rework: 0, freeze: 0, payment: 0, approval: 0, done: 0 };

export function findStatusOption(raw: string, statusOptions: StatusOption[]): StatusOption | undefined {
  const lower = raw.toLowerCase();
  return (
    statusOptions.find((o) => o.value === raw) ?? statusOptions.find((o) => o.label.toLowerCase() === lower) ?? finStatusOption(raw)
  );
}

/**
 * Classifies a desk's raw status counts with the CURRENT status list and
 * mapping. A raw value is matched by option value first, then by label
 * (legacy rows stored the label); an empty status never makes anyone busy.
 * С `openCounts` (счётчики по таблице) «в работе» — клиенты по всем листам,
 * вместе с остатками прошлых месяцев: в `total` их нет.
 */
export function summarizeDeskLoad(
  load: Pick<DeskLoad, "total" | "statusCounts" | "openCounts">,
  statusOptions: StatusOption[],
  kinds: Record<string, TechLoadKind> | undefined
): TechLoadSummary {
  const summary: TechLoadSummary = { ...EMPTY_TECH_LOAD, total: load.total };
  for (const [raw, count] of Object.entries(load.statusCounts)) {
    if (raw === NO_STATUS_KEY) {
      summary.free += count;
      continue;
    }
    const option = findStatusOption(raw, statusOptions);
    if (raw === FIN_PREP_KEY || isApprovalOption(option ?? { value: raw, label: raw })) {
      summary.approval += count;
      continue;
    }
    // «Отказ» и «Другое» из таблицы: не занимают, но и не готовы.
    const stage = finStageOfKey(raw);
    if (stage === "lost" || stage === "other") {
      summary.free += count;
      continue;
    }
    // «Ждём оплату» — всегда `payment` (`techLoadKindForOption`), занятым не делает.
    const kind = option ? techLoadKindForOption(option, kinds) : autoTechLoadKind(raw, raw);
    summary[kind] += count;
    if (kind === "free" && !isCancelledStatus(option?.label ?? raw, option?.value ?? raw)) summary.done += count;
  }
  if (load.openCounts) summary.busy = load.openCounts[FIN_WORK_KEY] ?? 0;
  return summary;
}

export function addTechLoad(a: TechLoadSummary, b: TechLoadSummary): TechLoadSummary {
  return {
    total: a.total + b.total,
    busy: a.busy + b.busy,
    free: a.free + b.free,
    rework: a.rework + b.rework,
    freeze: a.freeze + b.freeze,
    payment: a.payment + b.payment,
    approval: a.approval + b.approval,
    done: a.done + b.done,
  };
}

export function addStatusCounts(into: Record<string, number>, counts: Record<string, number> | undefined) {
  for (const [key, n] of Object.entries(counts ?? {})) into[key] = (into[key] ?? 0) + n;
  return into;
}

export interface StatusBreakdownItem {
  key: string;
  label: string;
  /** HSL triplet, or null for «Без статуса». */
  color: string | null;
  count: number;
  kind: TechLoadKind;
}

/** Every status with orders, in the order of the shared status list; unknown legacy values last. */
export function statusBreakdown(
  statusCounts: Record<string, number>,
  statusOptions: StatusOption[],
  kinds: Record<string, TechLoadKind> | undefined
): StatusBreakdownItem[] {
  const merged = new Map<string, StatusBreakdownItem & { rank: number }>();
  for (const [raw, count] of Object.entries(statusCounts)) {
    if (!count) continue;
    if (raw === NO_STATUS_KEY) {
      const item = merged.get(NO_STATUS_KEY);
      if (item) item.count += count;
      else merged.set(NO_STATUS_KEY, { key: NO_STATUS_KEY, label: "Без статуса", color: null, count, kind: "free", rank: Number.MAX_SAFE_INTEGER });
      continue;
    }
    const option = findStatusOption(raw, statusOptions);
    const key = option?.value ?? raw;
    const existing = merged.get(key);
    if (existing) {
      existing.count += count;
      continue;
    }
    merged.set(key, {
      key,
      label: option?.label ?? raw,
      color: option?.color ?? null,
      count,
      kind: option ? techLoadKindForOption(option, kinds) : autoTechLoadKind(raw, raw),
      rank: option && statusOptions.includes(option) ? statusOptions.indexOf(option) : statusOptions.length,
    });
  }
  return [...merged.values()]
    .sort((a, b) => a.rank - b.rank || b.count - a.count)
    .map((item) => ({ key: item.key, label: item.label, color: item.color, count: item.count, kind: item.kind }));
}

/**
 * У кого счётчики текущего периода вообще есть. Остальные в финский период —
 * «нет данных», а не «свободен»: таблица молчит или имени в ней нет.
 */
export function countedUids(input: Parameters<typeof currentOrderCounts>[0]): Set<string> {
  return new Set(currentOrderCounts(input).keys());
}

/**
 * Кто прямо сейчас «занят» — у кого есть заказ «в работе» в ТЕКУЩЕЙ месячной
 * вкладке живого стола. Правило то же, что на «Технарях» (там оно применено
 * внутри большого цикла по участникам): берём только активные столы (`pages`
 * из useWorkspace — без «Неактуальных»), без дашборд-страниц, и верим
 * счётчику, только если он посчитан за этот месяц и эту вкладку.
 *
 * Без этих проверок «Заказы» расходились с «Технарями»: документ deskLoad
 * живёт один на стол через все месяцы, поэтому 1-го числа сентябрьские «в
 * работе» закрывали отклик человеку, у которого в октябре ещё ничего нет; а
 * стол, убранный в «Неактуальные», не пересчитывается никогда, и его старые
 * строки навсегда держали технаря «занятым».
 */
/**
 * Заказов у каждого технаря за текущий период — для шансов «Рандома»
 * («меньше заказов — выше шанс»). Те же правила, что у `currentBusyUids`:
 * только активные столы и только счётчик текущей вкладки периода.
 */
export function currentOrderCounts(input: {
  pages: WorkspacePage[];
  loads: DeskLoad[];
  monthKey: string;
  currentTabOf: (page: WorkspacePage) => string | null;
}): Map<string, number> {
  const loadByPage = new Map(input.loads.map((load) => [load.pageId, load]));
  const counts = new Map<string, number>();
  for (const page of input.pages) {
    if (page.isDashboard || !page.responsibleUserId) continue;
    const load = loadByPage.get(page.id);
    if (!load) continue;
    const tab = input.currentTabOf(page);
    if (!tab || load.monthKey !== input.monthKey || load.subPageId !== tab) continue;
    // Занят выданным заказом, а имени в таблице ещё нет: его ноль — не цифра.
    if (load.named === false) continue;
    counts.set(page.responsibleUserId, (counts.get(page.responsibleUserId) ?? 0) + (load.total ?? 0));
  }
  return counts;
}

export function currentBusyUids(input: {
  pages: WorkspacePage[];
  loads: DeskLoad[];
  monthKey: string;
  statusOptions: StatusOption[];
  kinds: Record<string, TechLoadKind> | undefined;
  /** «Вкладка» счётчиков стола за этот период (currentLoadTabId). */
  currentTabOf: (page: WorkspacePage) => string | null;
}): Set<string> {
  const loadByPage = new Map(input.loads.map((load) => [load.pageId, load]));
  const busy = new Set<string>();
  for (const page of input.pages) {
    if (page.isDashboard || !page.responsibleUserId) continue;
    const load = loadByPage.get(page.id);
    if (!load) continue;
    const tab = input.currentTabOf(page);
    if (!tab || load.monthKey !== input.monthKey || load.subPageId !== tab) continue;
    if (summarizeDeskLoad(load, input.statusOptions, input.kinds).busy > 0) busy.add(page.responsibleUserId);
  }
  return busy;
}

/**
 * Сколько заказов «в работе» у каждого — по тем же правилам, что
 * `currentBusyUids` (активные столы, счётчик текущей вкладки периода). Для
 * подписи «в работе: N» у запросов отклика.
 */
export function currentBusyCounts(input: Parameters<typeof currentBusyUids>[0]): Map<string, number> {
  const loadByPage = new Map(input.loads.map((load) => [load.pageId, load]));
  const counts = new Map<string, number>();
  for (const page of input.pages) {
    if (page.isDashboard || !page.responsibleUserId) continue;
    const load = loadByPage.get(page.id);
    if (!load) continue;
    const tab = input.currentTabOf(page);
    if (!tab || load.monthKey !== input.monthKey || load.subPageId !== tab) continue;
    const busy = summarizeDeskLoad(load, input.statusOptions, input.kinds).busy;
    if (busy > 0) counts.set(page.responsibleUserId, (counts.get(page.responsibleUserId) ?? 0) + busy);
  }
  return counts;
}
