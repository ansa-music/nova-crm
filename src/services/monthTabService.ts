import { runTransaction } from "firebase/firestore";
import { auth, db } from "@/firebase/firebase";
import { paths } from "@/firebase/firestore";
import { corePagesOnSupabase, stripUndefined, writePageDoc } from "@/services/pageService";
import { archiveSubPage, fetchSubPages } from "@/services/subPageService";
import { commitCore, docToSubPage, subPageWrite } from "@/services/coreStore";
import { isFinPeriodOf, periodSettingsOf } from "@/services/periodService";
import { finLoadTabId, isHalfKey, isPeriodKey, periodLabel } from "@/utils/periods";
import { ymdInTimeZone } from "@/utils/date";
import { computeOsFieldKeys, sameOsFieldKeys } from "@/utils/osFieldKeys";
import { worksAsTechnician } from "@/utils/peopleDesks";
import { type PageColumn, type SubPage, type WorkspaceMember, type WorkspacePage } from "@/types";

/**
 * Month autopilot. Every Технарь desk works in one tab per calendar month
 * (Asia/Almaty): on the first visit of a new month the tab is created — or
 * an existing hand-made one like «Сентябрь 2026» is adopted — and becomes
 * the tab the desk opens on. Orders in older tabs stay where they are; only
 * the current month's tab counts on the «Технари» screen.
 *
 * Runs client-side (no backend): the Owner's session covers every Технарь
 * desk, a Технарь's own session covers their own desk (useMonthTabAutopilot).
 */

/**
 * "YYYY-MM" of `now` in Asia/Almaty — КАЛЕНДАРНЫЙ месяц (график смен).
 * Столы, счётчики и оценки живут по ПЕРИОДАМ (utils/periods.ts,
 * services/periodService.ts): ключ там либо тот же «2026-09», либо половина
 * «2026-10-1»/«2026-10-2». Для столов сюда не ходить.
 */
export function currentMonthKey(now: number = Date.now()): string {
  return ymdInTimeZone(now).slice(0, 7);
}

export function nextMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

export function previousMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

/**
 * Deterministic doc id — two sessions ensuring the same month at once end up
 * on the same document instead of two «Сентябрь 2026» tabs.
 */
export function monthTabId(monthKey: string): string {
  return `month-${monthKey}`;
}

/**
 * Отказ завести вкладку месяца, который ведут только по Google-таблице
 * («Финстол»). Видит его тот, кто сам нажал кнопку; фоновые проходы такой
 * период проверяют заранее (`isFinPeriodOf`) и сюда не доходят.
 */
export const FIN_PERIOD_TEXT = "Столы ведутся по таблице ОС — вкладок этого месяца в Nova нет";

/**
 * Столы, которые ведёт автопилот: за столом Технарь или Owner
 * (`worksAsTechnician`), либо стол помечен «Стол технаря» руками.
 */
export function isMonthlyDesk(page: WorkspacePage, members: WorkspaceMember[]): boolean {
  if (!page.responsibleUserId || page.isDashboard) return false;
  if (page.technicianDesk) return true;
  return members.some((m) => m.uid === page.responsibleUserId && worksAsTechnician(m));
}

/** The subpage holding the current month's orders, or null if the autopilot hasn't reached this desk this month. */
export function currentMonthSubPageId(page: WorkspacePage, monthKey: string): string | null {
  return page.autoMonthKey === monthKey && page.autoMonthSubPageId ? page.autoMonthSubPageId : null;
}

/**
 * «Вкладка» счётчиков стола за период — для всех, кто читает `desk_loads`.
 * В финский период вкладки нет, счётчики считает база по Google-таблице
 * (SQL 20261080) и подписывает служебным именем. Строки по этому id не читать.
 */
export function currentLoadTabId(page: WorkspacePage, periodKey: string): string | null {
  return isFinPeriodOf(page.workspaceId, periodKey) ? finLoadTabId(periodKey) : currentMonthSubPageId(page, periodKey);
}

const MONTH_TOKEN_PATTERNS: RegExp[] = [
  /^январ/,
  /^феврал/,
  /^март/,
  /^апрел/,
  /^ма[йя]$/,
  /^июн/,
  /^июл/,
  /^август/,
  /^сентябр/,
  /^октябр/,
  /^ноябр/,
  /^декабр/,
];

type NameMatch = "with-year" | "without-year" | null;

/**
 * Whether a hand-named tab means this month: «Сентябрь 2026», «сентябрь»,
 * «Сентябрь 26», «Заказы сентябрь». A name naming another month or another
 * year never matches; a name without a year only matches a tab created this
 * month or the month before (someone preparing «Сентябрь» on Aug 31), so
 * last year's «Сентябрь» is never adopted.
 */
function matchMonthName(sub: SubPage, monthKey: string): NameMatch {
  const [year, month] = monthKey.split("-").map(Number);
  const tokens = sub.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const monthsNamed = new Set<number>();
  for (const token of tokens) {
    MONTH_TOKEN_PATTERNS.forEach((pattern, index) => {
      if (pattern.test(token)) monthsNamed.add(index);
    });
  }
  if (monthsNamed.size !== 1 || !monthsNamed.has(month - 1)) return null;

  const fullYear = tokens.find((t) => /^\d{4}$/.test(t));
  if (fullYear) return Number(fullYear) === year ? "with-year" : null;
  const shortYear = tokens.find((t) => /^\d{2}$/.test(t));
  if (shortYear) return Number(shortYear) === year % 100 ? "with-year" : null;

  const createdAt = createdAtMillis(sub.createdAt);
  const createdMonth = createdAt ? currentMonthKey(createdAt) : "";
  return createdMonth === monthKey || createdMonth === previousMonthKey(monthKey) ? "without-year" : null;
}

/** Plain ms, or null when unknown — never "now", or a dateless legacy tab would look freshly made. */
function createdAtMillis(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  const ts = value as { toMillis?: () => number } | null;
  if (ts && typeof ts.toMillis === "function") return ts.toMillis();
  return null;
}

function isOrdinaryTab(sub: SubPage): boolean {
  return !sub.personalOwnerUid;
}

/** Existing tab for this month, most trustworthy signal first. */
export function findMonthTab(subPages: SubPage[], monthKey: string): SubPage | null {
  const ordinary = subPages.filter(isOrdinaryTab);
  const byId = ordinary.find((s) => s.id === monthTabId(monthKey));
  if (byId) return byId;
  const byKey = ordinary.find((s) => s.monthKey === monthKey && !s.isArchived);
  if (byKey) return byKey;
  // Половина месяца ищется только по id и monthKey: ручная «Октябрь 2026»
  // не должна стать вкладкой «1–15 октября».
  if (isHalfKey(monthKey)) return null;

  const newestFirst = ordinary
    .filter((s) => !s.isArchived)
    .sort((a, b) => (createdAtMillis(b.createdAt) ?? 0) - (createdAtMillis(a.createdAt) ?? 0));
  return (
    newestFirst.find((s) => matchMonthName(s, monthKey) === "with-year") ??
    newestFirst.find((s) => matchMonthName(s, monthKey) === "without-year") ??
    null
  );
}

/** Columns for a new month: the tab the desk opens on now, else its last tab, else «Основная». */
function columnSource(page: WorkspacePage, subPages: SubPage[]): SubPage | null {
  const visible = subPages
    .filter((s) => isOrdinaryTab(s) && !s.isArchived)
    .sort((a, b) => a.order - b.order);
  const def = page.defaultSubPageId ? visible.find((s) => s.id === page.defaultSubPageId) : undefined;
  if (def) return def;
  if (page.hideMainTab) return visible[visible.length - 1] ?? null;
  return null;
}

/**
 * Столбцы, с которыми завелась бы новая вкладка периода этого стола. По ним
 * база выводит ключи ячеек для ещё не заведённой вкладки стола ОС
 * (`rows_os_target`, SQL 20261045) — самопроверка Owner сверяет то же самое.
 */
export function monthTabColumnsFor(page: WorkspacePage, subPages: SubPage[]): PageColumn[] {
  return columnSource(page, subPages)?.columns ?? page.columns;
}

async function createMonthTabOnce(page: WorkspacePage, subPages: SubPage[], monthKey: string, uid: string): Promise<SubPage> {
  if (!db) throw new Error("Firebase не настроен");
  const firestore = db;
  const id = monthTabId(monthKey);
  const source = columnSource(page, subPages);
  const now = Date.now();
  const tab: SubPage = {
    id,
    pageId: page.id,
    workspaceId: page.workspaceId,
    name: periodLabel(monthKey, periodSettingsOf(page.workspaceId)),
    color: source?.color ?? page.color,
    icon: source?.icon ?? page.icon,
    order: subPages.reduce((max, s) => Math.max(max, s.order ?? 0), -1) + 1,
    isArchived: false,
    monthKey,
    columns: source?.columns ?? page.columns,
    createdAt: now,
    updatedAt: now,
    createdBy: uid,
  };
  if (corePagesOnSupabase(page.workspaceId)) {
    // «create» в базе — то же «завести один раз»: есть — отдаёт существующую.
    const [doc] = await commitCore(page.workspaceId, [subPageWrite(page.id, id, "create", stripUndefined(tab) as unknown as Record<string, unknown>)]);
    return doc ? docToSubPage(doc, page.id) : tab;
  }
  const ref = paths.subPage(page.workspaceId, page.id, id);
  return runTransaction(firestore, async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists()) return { ...(snap.data() as SubPage), id };
    tx.set(ref, stripUndefined(tab));
    return tab;
  });
}

/**
 * Records the month on the desk and makes its tab the default — one page-doc write.
 *
 * Столбцы новой вкладки сюда передают НЕ ради удобства: вместе с месяцем в
 * том же write уезжает карта `osFieldKeys` (куда ОС писать заказ). Без этого
 * 1-го числа карта указывает на прошлую вкладку, и ОС не может выдать заказ,
 * пока технарь сам не откроет свой стол (`useOsFieldKeysPublisher`) — ровно
 * на это напоролся перенос 23.09.2026, когда 15 столов «не сообщили ключи».
 * Лишней записи это не стоит: поле добавляется в уже идущий merge.
 */
export async function markMonthTab(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  monthKey: string,
  columns?: PageColumn[]
) {
  if (!db || isFinPeriodOf(workspaceId, monthKey)) return;
  const patch: Record<string, unknown> = {
    defaultSubPageId: subPageId,
    autoMonthKey: monthKey,
    autoMonthSubPageId: subPageId,
    updatedAt: Date.now(),
  };
  if (columns?.length) patch.osFieldKeys = computeOsFieldKeys(subPageId, columns, Date.now());
  await writePageDoc(workspaceId, pageId, patch);
}

/**
 * Вкладка ПРОИЗВОЛЬНОГО месяца — для сегмента «следующий» в шапке стола.
 * Находит существующую или заводит новую, но НЕ зовёт markMonthTab: тот пишет
 * `autoMonthKey`/`defaultSubPageId`, и будущий месяц в них сломал бы
 * awaitingMonthTab (стол ждал бы автопилота вечно) и useDeskLoadPublisher
 * (счётчики уезжали бы за октябрь). Текущий месяц по-прежнему ведёт
 * ensureMonthTab.
 */
export async function ensureMonthTabForKey(
  page: WorkspacePage,
  monthKey: string,
  uid: string
): Promise<{ tab: SubPage; restored: boolean }> {
  if (isFinPeriodOf(page.workspaceId, monthKey)) throw new Error(FIN_PERIOD_TEXT);
  const subPages = await fetchSubPages(page.workspaceId, page.id);
  const found = findMonthTab(subPages, monthKey);
  // findMonthTab по id находит и архивную вкладку — id month-YYYY-MM
  // детерминирован, и заводить вторую нельзя. Сегмент такую вкладку прячет,
  // так что нажатие «следующий» означает «верни её»: снимаем архив, а не
  // отдаём архивную как живую (иначе стол открылся бы на скрытой вкладке).
  if (found?.isArchived) {
    await archiveSubPage(page.workspaceId, page.id, found.id, false);
    return { tab: { ...found, isArchived: false }, restored: true };
  }
  return { tab: found ?? (await createMonthTabOnce(page, subPages, monthKey, uid)), restored: false };
}

/**
 * Документ вкладки периода СТРОГО по id `month-{ключ}` — «завести один раз»,
 * без подхвата вкладки по имени и без markMonthTab.
 *
 * Для авто-передачи ОС (SQL 20261045): база кладёт заказ технаря на стол ОС
 * во вкладку с этим id, даже когда документа вкладки ещё нет — ОС не открывал
 * стол в новом периоде (у `tab_id` строк нет внешнего ключа). Сессия Owner
 * заводит документ, чтобы такие строки было видно; сам стол ОС потом находит
 * ту же вкладку по id (`ensureOsDeskMonth` → `findMonthTab`) и уже сам делает
 * её открываемой по умолчанию. Столбцы — как у обычной новой вкладки
 * (`columnSource`): по ним же база вывела ключи ячеек.
 *
 * Вкладка с таким id уже есть (и архивная тоже) — ничего не делаем. Месяц
 * ведут по таблице ОС — тоже: зовёт это фоновая сессия Owner.
 */
export async function ensureMonthTabDocById(workspaceId: string, page: WorkspacePage, periodKey: string): Promise<void> {
  if (!isPeriodKey(periodKey) || isFinPeriodOf(workspaceId, periodKey)) return;
  const desk = page.workspaceId === workspaceId ? page : { ...page, workspaceId };
  const subPages = await fetchSubPages(workspaceId, desk.id);
  if (subPages.some((s) => s.id === monthTabId(periodKey))) return;
  const uid = auth?.currentUser?.uid || desk.responsibleUserId || desk.createdBy;
  await createMonthTabOnce(desk, subPages, periodKey, uid);
}

/** Finds or creates this month's tab on a desk and makes it the default. Returns the tab id. */
export async function ensureMonthTab(page: WorkspacePage, monthKey: string, uid: string): Promise<string> {
  if (isFinPeriodOf(page.workspaceId, monthKey)) throw new Error(FIN_PERIOD_TEXT);
  const subPages = await fetchSubPages(page.workspaceId, page.id);
  const tab = findMonthTab(subPages, monthKey) ?? (await createMonthTabOnce(page, subPages, monthKey, uid));
  // Карту столбцов обновляем только когда она реально другая: markMonthTab
  // зовут и тогда, когда вкладка уже была, а лишняя запись документа стола
  // рассылается снимком ВСЕМ участникам — это их чтения.
  const columns = tab.columns ?? page.columns;
  // Карта столбцов нужна только столам ТЕХНАРЕЙ: в стол ОС заказы не
  // зеркалят, и лишнее поле там — просто мусор в документе.
  const fresh = columns?.length && !page.osDesk ? computeOsFieldKeys(tab.id, columns, Date.now()) : null;
  const changed = Boolean(fresh && !sameOsFieldKeys(page.osFieldKeys, fresh));
  await markMonthTab(page.workspaceId, page.id, tab.id, monthKey, changed ? columns : undefined);
  return tab.id;
}
