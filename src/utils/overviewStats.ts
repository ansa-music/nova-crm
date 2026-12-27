import { isDoneStatusLabel } from "@/utils/columnOptions";
import { worksAsTechnician } from "@/utils/peopleDesks";
import {
  roundMoney,
  addTechLoad,
  autoTechLoadKind,
  EMPTY_TECH_LOAD,
  findStatusOption,
  finStatusOption,
  NO_STATUS_KEY,
  summarizeDeskLoad,
  techLoadKindForOption,
  type TechLoadSummary,
} from "@/utils/techLoad";
import {
  type DeskLoad,
  type DeskLoadArchive,
  type OrderRatingTotals,
  type StatusOption,
  type TechLoadKind,
  type WorkspaceMember,
  type WorkspacePage,
} from "@/types";

/**
 * «Дашборд» numbers. Everything here comes from the aggregates every
 * member may read — DeskLoad (this month's counts and sums per desk),
 * DeskLoadArchive (finished months) and ratings — never from rows, so a
 * Тимлид, an ОС or a Viewer sees the same dashboard as the Owner.
 */

type SharedPart = NonNullable<DeskLoad["shared"]>;
const NOTHING_SHARED: SharedPart = { total: 0, sum: 0, done: 0 };
const addShared = (a: SharedPart, b: SharedPart = NOTHING_SHARED): SharedPart => ({ total: a.total + b.total, sum: a.sum + b.sum, done: a.done + b.done });

/** Итоги команды: заказ, который делают двое, у каждого стоит целиком, а здесь — один раз. */
export function teamTotals(techs: readonly OverviewTechnician[]): { orders: number; grandTotal: number; doneTotal: number } {
  const shared = techs.reduce((acc, t) => addShared(acc, t.shared), NOTHING_SHARED);
  const sum = (of: (t: OverviewTechnician) => number) => techs.reduce((n, t) => n + of(t), 0);
  return {
    orders: Math.round(sum((t) => t.summary.total) - shared.total),
    grandTotal: roundMoney(sum((t) => t.grandTotal) - shared.sum),
    doneTotal: roundMoney(sum((t) => t.doneTotal) - shared.done),
  };
}

export interface OverviewTechnician {
  member: WorkspaceMember;
  desks: WorkspacePage[];
  /** Some desk of theirs has counts for this month's tab (and their name is in the Google sheet, when counted from it). */
  counted: boolean;
  summary: TechLoadSummary;
  grandTotal: number;
  /** «Готово» money — statuses whose label reads as done, like the table's «Готово» total. */
  doneTotal: number;
  /** «Ждём оплату» money — statuses of kind `payment` («ABS»: касса, которая ещё не пришла). */
  paymentTotal: number;
  /** Сколько из этих цифр посчитано и у напарника (`DeskLoad.shared`) — вычитают итоги команды. */
  shared: SharedPart;
  busy: boolean;
  /** Средняя оценка заказов за месяц, 1–10 (null — оценок нет). */
  ratingAvg: number | null;
  /** Сколько заказов оценено. */
  ratingCount: number;
  updatedAt: number;
}

export interface OverviewDay {
  day: number;
  count: number;
  sum: number;
}

export interface OverviewOsShare {
  osValue: string;
  label: string;
  color: string | null;
  count: number;
}

export interface OverviewData {
  technicians: OverviewTechnician[];
  totals: {
    orders: number;
    grandTotal: number;
    doneTotal: number;
    summary: TechLoadSummary;
    ratingAvg: number | null;
    ratingCount: number;
    techs: number;
    freeTechs: number;
    busyTechs: number;
    avgCheck: number | null;
    today: { orders: number; sum: number };
    week: { orders: number; sum: number };
    updatedAt: number;
  };
  statusCounts: Record<string, number>;
  statusSums: Record<string, number>;
  days: OverviewDay[];
  os: OverviewOsShare[];
}

/** Кто работает за столом (`worksAsTechnician`: Технарь или Owner) плюс столы, помеченные «Стол технаря», — с их столами. */
export function technicianDesks(
  members: WorkspaceMember[],
  pages: WorkspacePage[]
): { member: WorkspaceMember; desks: WorkspacePage[] }[] {
  const flaggedOwners = new Set(pages.filter((p) => p.technicianDesk && p.responsibleUserId).map((p) => p.responsibleUserId));
  return members
    .filter((m) => m.status === "active" && (worksAsTechnician(m) || flaggedOwners.has(m.uid)))
    .map((member) => ({
      member,
      desks: pages
        .filter(
          (p) =>
            p.responsibleUserId === member.uid &&
            !p.isDashboard &&
            (worksAsTechnician(member) || Boolean(p.technicianDesk))
        )
        .sort((a, b) => a.order - b.order),
    }));
}

/** «Готово» money out of per-status sums, judged by the status label the way the table's totals bar does. */
/** Сумма заказов в статусах вида «Ждём оплату» (`payment` по карте Owner или по названию). */
export function paymentSumFromStatusSums(
  statusSums: Record<string, number> | undefined,
  statusOptions: StatusOption[],
  kinds: Record<string, TechLoadKind> | undefined
): number {
  let sum = 0;
  for (const [raw, value] of Object.entries(statusSums ?? {})) {
    const option = statusOptions.find((o) => o.value === raw || o.label === raw) ?? finStatusOption(raw);
    const kind = option ? techLoadKindForOption(option, kinds) : autoTechLoadKind(raw, raw);
    if (kind === "payment") sum += value;
  }
  return sum;
}

export function doneSumFromStatusSums(statusSums: Record<string, number> | undefined, statusOptions: StatusOption[]): number {
  let done = 0;
  for (const [raw, sum] of Object.entries(statusSums ?? {})) {
    if (raw === NO_STATUS_KEY || !sum) continue;
    const option = findStatusOption(raw, statusOptions);
    if (isDoneStatusLabel(option?.label ?? raw) || (option?.value ?? raw) === "done") done += sum;
  }
  return done;
}

function addRecord(into: Record<string, number>, from: Record<string, number> | undefined) {
  for (const [key, n] of Object.entries(from ?? {})) into[key] = (into[key] ?? 0) + n;
}

export function buildOverview(input: {
  members: WorkspaceMember[];
  pages: WorkspacePage[];
  loads: DeskLoad[];
  /** Итоги оценок заказов (сумма/число по парам ОС × технарь), любые месяцы — берётся `monthKey`. */
  ratingTotals: OrderRatingTotals[];
  monthKey: string;
  statusOptions: StatusOption[];
  kinds: Record<string, TechLoadKind> | undefined;
  responsibleOptions: StatusOption[];
  /** «Вкладка» счётчиков стола за период, or null (monthTabService.currentLoadTabId). */
  currentTabOf: (desk: WorkspacePage) => string | null;
  /** День месяца сегодня (по Алматы) и дни периода (1..31 или 16..31 — utils/periods.periodRange). */
  today: number;
  days: number[];
}): OverviewData {
  const { loads, monthKey, statusOptions, kinds } = input;
  const ratingTotals = input.ratingTotals.filter((t) => t.monthKey === monthKey);
  const loadByPage = new Map(loads.map((l) => [l.pageId, l]));
  const statusCounts: Record<string, number> = {};
  const statusSums: Record<string, number> = {};
  const dayCounts: Record<string, number> = {};
  const daySums: Record<string, number> = {};
  const osCounts: Record<string, number> = {};
  let updatedAt = 0;

  const technicians: OverviewTechnician[] = technicianDesks(input.members, input.pages).map(({ member, desks }) => {
    let summary = EMPTY_TECH_LOAD;
    let grandTotal = 0;
    let doneTotal = 0;
    let paymentTotal = 0;
    let shared = NOTHING_SHARED;
    let counted = false;
    let techUpdatedAt = 0;
    for (const desk of desks) {
      const load = loadByPage.get(desk.id);
      const tab = input.currentTabOf(desk);
      if (!load || !tab || load.monthKey !== monthKey || load.subPageId !== tab) continue;
      if (load.named !== false) counted = true;
      summary = addTechLoad(summary, summarizeDeskLoad(load, statusOptions, kinds));
      grandTotal += load.grandTotal ?? 0;
      shared = addShared(shared, load.shared);
      doneTotal += doneSumFromStatusSums(load.statusSums, statusOptions);
      paymentTotal += paymentSumFromStatusSums(load.statusSums, statusOptions, kinds);
      addRecord(statusCounts, load.statusCounts);
      addRecord(statusSums, load.statusSums);
      addRecord(dayCounts, load.dayCounts);
      addRecord(daySums, load.daySums);
      addRecord(osCounts, load.osCounts);
      techUpdatedAt = Math.max(techUpdatedAt, load.updatedAt ?? 0);
    }
    updatedAt = Math.max(updatedAt, techUpdatedAt);
    let ratingSum = 0;
    let ratingCount = 0;
    for (const t of ratingTotals) {
      if (t.technicianUid !== member.uid) continue;
      ratingSum += t.sum;
      ratingCount += t.count;
    }
    return {
      member,
      desks,
      counted,
      summary,
      grandTotal,
      doneTotal,
      paymentTotal,
      shared,
      busy: summary.busy > 0,
      ratingAvg: ratingCount > 0 ? ratingSum / ratingCount : null,
      ratingCount,
      updatedAt: techUpdatedAt,
    };
  });

  const summary = technicians.reduce((acc, t) => addTechLoad(acc, t.summary), EMPTY_TECH_LOAD);
  const { orders, grandTotal, doneTotal } = teamTotals(technicians);
  const ratingCount = technicians.reduce((n, t) => n + t.ratingCount, 0);
  const ratingSum = technicians.reduce((n, t) => n + (t.ratingAvg ?? 0) * t.ratingCount, 0);
  const withDesk = technicians.filter((t) => t.desks.length > 0);

  const days: OverviewDay[] = input.days.map((day) => {
    const key = String(day).padStart(2, "0");
    return { day, count: dayCounts[key] ?? 0, sum: daySums[key] ?? 0 };
  });
  const lastWeek = days.filter((d) => d.day <= input.today && d.day > input.today - 7);
  const todayRow = days.find((d) => d.day === input.today);

  const os: OverviewOsShare[] = Object.entries(osCounts)
    .filter(([, count]) => count > 0)
    .map(([osValue, count]) => {
      const option = input.responsibleOptions.find((o) => o.value === osValue);
      return { osValue, label: option?.label ?? osValue, color: option?.color ?? null, count };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ru"));

  return {
    technicians,
    totals: {
      orders,
      grandTotal,
      doneTotal,
      summary,
      ratingAvg: ratingCount > 0 ? ratingSum / ratingCount : null,
      ratingCount,
      techs: withDesk.length,
      freeTechs: withDesk.filter((t) => !t.busy).length,
      busyTechs: withDesk.filter((t) => t.busy).length,
      avgCheck: orders > 0 && grandTotal > 0 ? grandTotal / orders : null,
      today: { orders: todayRow?.count ?? 0, sum: todayRow?.sum ?? 0 },
      week: {
        orders: lastWeek.reduce((n, d) => n + d.count, 0),
        sum: lastWeek.reduce((n, d) => n + d.sum, 0),
      },
      updatedAt,
    },
    statusCounts,
    statusSums,
    days,
    os,
  };
}

export interface OverviewMonth {
  monthKey: string;
  orders: number;
  grandTotal: number;
  doneTotal: number;
  /** This month is still running. */
  current: boolean;
}

/**
 * Month-by-month totals: finished months from the archive, the running one
 * from live counts. Only desks that still count as technician desks, so a
 * desk that stopped being one doesn't inflate old months either.
 */
export function monthlySeries(input: {
  monthKeys: string[];
  currentMonthKey: string;
  history: DeskLoadArchive[];
  currentTotals: { orders: number; grandTotal: number; doneTotal: number };
  deskIds: Set<string>;
  statusOptions: StatusOption[];
}): OverviewMonth[] {
  const latest = new Map<string, DeskLoadArchive>();
  for (const doc of input.history) {
    if (!input.deskIds.has(doc.pageId)) continue;
    const key = `${doc.pageId}_${doc.monthKey}`;
    const prev = latest.get(key);
    if (!prev || (doc.archivedAt ?? 0) > (prev.archivedAt ?? 0)) latest.set(key, doc);
  }
  return input.monthKeys.map((monthKey) => {
    if (monthKey === input.currentMonthKey) return { monthKey, current: true, ...input.currentTotals };
    let orders = 0;
    let grandTotal = 0;
    let doneTotal = 0;
    let shared = NOTHING_SHARED;
    for (const doc of latest.values()) {
      if (doc.monthKey !== monthKey) continue;
      orders += doc.total ?? 0;
      grandTotal += doc.grandTotal ?? 0;
      shared = addShared(shared, doc.shared);
      doneTotal += doneSumFromStatusSums(doc.statusSums, input.statusOptions);
    }
    return {
      monthKey,
      current: false,
      orders: Math.round(orders - shared.total),
      grandTotal: roundMoney(grandTotal - shared.sum),
      doneTotal: roundMoney(doneTotal - shared.done),
    };
  });
}

/**
 * Премия за место в рейтинге «Готово» (index — с нуля). Только первым трём и
 * только тем, у кого «Готово» больше нуля: пустой месяц премию не приносит.
 * Суммы — `workspace.techBonuses` (правит Owner в «Настройки → Касса»).
 */
export function bonusForPlace(bonuses: readonly number[], index: number, doneTotal: number): number {
  if (index < 0 || index > 2 || !(doneTotal > 0)) return 0;
  return bonuses[index] ?? 0;
}

export interface MonthDoneEntry {
  uid: string;
  doneTotal: number;
  orders: number;
}

/**
 * Рейтинг «Готово» за ПРОШЛЫЙ месяц — по архиву `deskLoadHistory` (его пишет
 * `publishDeskLoad` при первой публикации нового месяца). Столы сводятся к
 * людям по ответственному; берётся последняя архивная запись каждого стола.
 */
export function monthDoneRanking(input: {
  history: DeskLoadArchive[];
  monthKey: string;
  statusOptions: StatusOption[];
  /** Кого считать (технари рейтинга) — чужие столы не в счёт. */
  uids: Set<string>;
}): MonthDoneEntry[] {
  const latest = new Map<string, DeskLoadArchive>();
  for (const doc of input.history) {
    if (doc.monthKey !== input.monthKey || !input.uids.has(doc.responsibleUserId)) continue;
    const prev = latest.get(doc.pageId);
    if (!prev || (doc.archivedAt ?? 0) > (prev.archivedAt ?? 0)) latest.set(doc.pageId, doc);
  }
  const byUid = new Map<string, MonthDoneEntry>();
  for (const doc of latest.values()) {
    const entry = byUid.get(doc.responsibleUserId) ?? { uid: doc.responsibleUserId, doneTotal: 0, orders: 0 };
    entry.doneTotal += doneSumFromStatusSums(doc.statusSums, input.statusOptions);
    entry.orders += doc.total ?? 0;
    byUid.set(doc.responsibleUserId, entry);
  }
  return [...byUid.values()].sort((a, b) => b.doneTotal - a.doneTotal || b.orders - a.orders);
}

/** Place in a ranking (1-based) of `uid`, or null when not ranked. */
export function placeOf<T extends { member: WorkspaceMember }>(ranked: T[], uid: string): number | null {
  const index = ranked.findIndex((t) => t.member.uid === uid);
  return index < 0 ? null : index + 1;
}

/**
 * By «Готово» money, then orders, then name — every technician with a desk.
 * `noDataLast` — период ведут по Google-таблице: у кого цифр нет, тот ниже
 * тех, у кого честный ноль, и места не занимает.
 */
export function rankByDone(technicians: OverviewTechnician[], noDataLast = false): OverviewTechnician[] {
  return technicians
    .filter((t) => t.desks.length > 0)
    .slice()
    .sort(
      (a, b) =>
        (noDataLast ? Number(b.counted) - Number(a.counted) : 0) ||
        b.doneTotal - a.doneTotal ||
        b.summary.total - a.summary.total ||
        (a.member.nickname || a.member.name).localeCompare(b.member.nickname || b.member.name, "ru")
    );
}

/** По средней оценке заказов (1–10), потом по числу оценённых — только те, у кого оценки есть. */
export function rankByRating(technicians: OverviewTechnician[]): OverviewTechnician[] {
  return technicians
    .filter((t) => t.ratingCount > 0 && t.ratingAvg !== null)
    .slice()
    .sort((a, b) => (b.ratingAvg ?? 0) - (a.ratingAvg ?? 0) || b.ratingCount - a.ratingCount);
}
