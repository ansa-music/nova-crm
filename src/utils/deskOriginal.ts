/**
 * «Финстол» на столе (23.12.2026, SQL 20261070_desk_original.sql): разбор
 * ответа `os_sheet_mine` — листы Google-таблицы ОС, в каждом шапка и строки
 * ТОЛЬКО человека этого стола (чужие отсекает база, сюда они не приходят).
 *
 * Лист превращается в тот же `OsSheetTab`, что у «Таблицы ОС», — рисует его
 * общая сетка `OsSheetGrid` без права правки. Чистый модуль: без React и сети.
 */

import { formatCount } from "@/utils/format";
import { sumMinor, toMinor } from "@/utils/money";
import { parseLooseNumber } from "@/utils/numberInput";
import { OS_SHEET_MAX_TABS, parseOsSheetRow, parseOsSheetTabMeta, type OsSheetTab } from "@/utils/osSheet";

export type DeskOriginalKind = "os" | "tech";
export type DeskOriginalStatus = "idle" | "loading" | "ready" | "missing" | "error";

export interface DeskOriginalTab {
  name: string;
  gid: number | null;
  /** Своих заказов на листе. */
  count: number;
  /** null — на листе нет столбца «ОС» / «Технарь», отобрать свои нельзя. */
  sheet: OsSheetTab | null;
  /** Номера строк в Google-таблице (с 1): `rowNos[i]` ↔ `sheet.rows[i + 1]`; 0 — неизвестен. */
  rowNos: number[];
}

export interface DeskOriginalState {
  status: DeskOriginalStatus;
  /** Последнее чтение не удалось, но прежние листы на экране. */
  stale: boolean;
  allowed: boolean;
  connected: boolean;
  amountsHidden: boolean;
  /** Owner выключил «Финстол» на столах; сам он его по-прежнему видит. */
  off: boolean;
  /** Руководство: видит, чьё имя, и связывает имена. */
  lead: boolean;
  kind: DeskOriginalKind;
  person: string | null;
  /** Имена человека в таблице; пусто — не нашлись. */
  names: string[];
  title: string | null;
  /** id Google-таблицы — только руководству. */
  source: string | null;
  pushedAt: number | null;
  seenAt: number | null;
  pulledAt: number | null;
  stamp: string | null;
  /** null — листы ещё не читали (известно только, есть ли что показать). */
  tabs: DeskOriginalTab[] | null;
  checkedAt: number;
}

export const DESK_ORIGINAL_IDLE: DeskOriginalState = {
  status: "idle",
  stale: false,
  allowed: false,
  connected: false,
  amountsHidden: false,
  off: false,
  lead: false,
  kind: "tech",
  person: null,
  names: [],
  title: null,
  source: null,
  pushedAt: null,
  seenAt: null,
  pulledAt: null,
  stamp: null,
  tabs: null,
  checkedAt: 0,
};

function asObject(v: unknown): Record<string, unknown> {
  if (typeof v === "string") {
    try {
      return asObject(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);

function millis(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return v != null && Number.isFinite(n) && n > 0 ? n : null;
}

/** «Column 14», «Столбец 20» — название Google дал сам, человек столбец не заводил. */
export const AUTO_HEADER = /^(column|столбец)\s*\d+$/i;

/** Служебные столбцы расчётов: «Флаг чистой кассы ОП», «Фикс чистая ОП 1–15 (НЕ ТРОГАТЬ)», «НЕ ТРОГАТЬ». */
const SERVICE_HEADER = /^(флаг|фикс)(?![а-яё])|не\s+трогать/i;

function parseTab(raw: unknown): DeskOriginalTab | null {
  const o = asObject(raw);
  const name = str(o.name, 100);
  if (!name) return null;
  const gid = Number.isInteger(o.gid) ? (o.gid as number) : null;
  if (o.noColumn === true) return { name, gid, count: 0, sheet: null, rowNos: [] };
  const [headCells, headStyles] = [list(list(o.head)[0]), list(list(o.head)[1])];
  const kinds = list(o.k);
  const widths = list(o.w);
  const body = list(o.rows).filter((r): r is unknown[] => Array.isArray(r) && r.length >= 2);
  const nCols = Math.max(kinds.length, headCells.length);
  // Служебные и пустые столбцы-заготовки не показываем; у заготовки есть хоть одно значение — показываем.
  const keep: number[] = [];
  for (let c = 0; c < nCols; c++) {
    const title = String(headCells[c] ?? "").trim();
    if (SERVICE_HEADER.test(title)) continue;
    const auto = title === "" || AUTO_HEADER.test(title);
    if (!auto || body.some((r) => String(list(r[1])[c] ?? "").trim() !== "")) keep.push(c);
  }
  const take = (cells: unknown[]) => keep.map((c) => cells[c]);
  const meta = parseOsSheetTabMeta({
    name,
    gid,
    fr: 1,
    // Первый столбец стоит на месте при прокрутке вбок — видно, какая это строка.
    fc: 1,
    hdr: 1,
    w: take(widths),
    cols: take(kinds).map((k) => ({ k })),
    st: o.st,
    n: body.length + 1,
  });
  if (!meta) return null;
  const rows = [parseOsSheetRow(take(headCells), take(headStyles), null, keep.length)];
  const rowNos: number[] = [];
  for (const r of body.slice(0, meta.n - 1)) {
    rows.push(parseOsSheetRow(take(list(r[1])), take(list(r[2])), null, keep.length));
    // База считает строки листа с нуля, в таблице — с единицы.
    rowNos.push(Number.isInteger(r[0]) && (r[0] as number) >= 0 ? (r[0] as number) + 1 : 0);
  }
  return { name, gid, count: rows.length - 1, sheet: { meta, rows }, rowNos };
}

/** Ответ базы поверх прежнего состояния (`same` — листы прежние). */
export function applyDeskOriginal(prev: DeskOriginalState, raw: unknown, now = Date.now()): DeskOriginalState {
  const o = asObject(raw);
  const allowed = o.allowed === true;
  const next: DeskOriginalState = {
    ...DESK_ORIGINAL_IDLE,
    status: "ready",
    allowed,
    checkedAt: now,
  };
  // Доступ закрыли — прежних листов на экране не оставляем.
  if (!allowed) return next;
  next.off = o.off === true;
  next.connected = o.connected === true;
  next.amountsHidden = o.amountsHidden === true;
  next.lead = o.lead === true;
  next.kind = o.kind === "os" ? "os" : "tech";
  next.person = str(o.person);
  if (!next.connected || next.amountsHidden) return next;
  next.names = list(o.names).filter((n): n is string => typeof n === "string" && n !== "");
  next.title = str(o.title);
  next.source = typeof o.source === "string" && /^[A-Za-z0-9_-]{10,100}$/.test(o.source) ? o.source : null;
  next.pushedAt = millis(o.pushedAt);
  next.seenAt = millis(o.seenAt);
  next.pulledAt = millis(o.pulledAt);
  const samePerson = prev.person === next.person && prev.kind === next.kind;
  if (Array.isArray(o.tabs)) {
    next.stamp = str(o.stamp);
    next.tabs = o.tabs.slice(0, OS_SHEET_MAX_TABS).map(parseTab).filter((t): t is DeskOriginalTab => t !== null);
  } else if (samePerson) {
    next.stamp = prev.stamp;
    next.tabs = prev.tabs;
  }
  return next;
}

export const PERSON_TITLES: Record<DeskOriginalKind, string[]> = {
  os: ["менеджер ос", "мос", "ос"],
  tech: ["технарь", "тех", "техник"],
};

/** Как столбец человека назван на этом листе: «Менеджер ОС», а на апсейлах — «МОС». */
export function personColumnTitle(sheet: OsSheetTab, kind: DeskOriginalKind): string {
  const titles = (sheet.rows[0]?.cells ?? []).map((t) => t.replace(/\s+/g, " ").trim());
  return PERSON_TITLES[kind].map((want) => titles.find((t) => t.toLowerCase() === want)).find(Boolean) ?? (kind === "os" ? "ОС" : "Технарь");
}

/** Шире закреплённый столбец на телефоне съел бы экран. */
const PHONE_FIRST_COL = 140;

/** Лист для телефона: закреплённый первый столбец не шире трети экрана. */
export function fitForPhone(sheet: OsSheetTab): OsSheetTab {
  const [first] = sheet.meta.widths;
  if (first === undefined || first <= PHONE_FIRST_COL) return sheet;
  return { ...sheet, meta: { ...sheet.meta, widths: [PHONE_FIRST_COL, ...sheet.meta.widths.slice(1)] } };
}

const MONTHS = [/январ/, /феврал/, /март/, /апрел/, /ма[йя](?![а-яё])/, /июн/, /июл/, /август/, /сентябр/, /октябр/, /ноябр/, /декабр/];
const monthOf = (name: string): number => {
  const n = name.toLowerCase();
  return MONTHS.findIndex((re) => re.test(n));
};

/**
 * С какого листа начать: выбранный человеком, иначе — лист открытого на столе
 * месяца («Декабрь» → «Декабрь оформление», а не «Остатки заказов до
 * Декабря»), иначе первый, где есть свои заказы.
 */
export function pickOriginalTab(tabs: DeskOriginalTab[], chosen: string | null, deskTabName: string | null): DeskOriginalTab | null {
  const hit = chosen ? tabs.find((t) => t.name === chosen) : undefined;
  if (hit) return hit;
  const month = deskTabName ? monthOf(deskTabName) : -1;
  let best: DeskOriginalTab | null = null;
  let bestScore = -Infinity;
  for (const t of tabs) {
    const n = t.name.toLowerCase();
    const score =
      (month >= 0 && monthOf(n) === month ? 8 : 0) + (n.includes("оформлен") ? 4 : 0) + (t.count > 0 ? 2 : 0) - (n.includes("остат") ? 1 : 0) - (t.sheet ? 0 : 16);
    if (score > bestScore) {
      best = t;
      bestScore = score;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// «Кто есть кто»: имена из столбца и чьи они (только руководство).

export interface SheetName {
  name: string;
  /** Строк с этим именем во всех переданных листах. */
  n: number;
  uid: string | null;
  /** Решило руководство (uid пуст — «ничьё»); иначе имя нашлось по нику. */
  set: boolean;
}

export function parseSheetNames(raw: unknown): SheetName[] {
  const out: SheetName[] = [];
  for (const x of list(asObject(raw).names)) {
    const o = asObject(x);
    const name = str(o.name, 100);
    if (name) out.push({ name, n: Math.max(0, Number(o.n) || 0), uid: str(o.uid), set: o.set === true });
  }
  return out;
}

/** Лист с апсейлами: «Апсейлы ОС Декабрь». */
export const isUpsellSheet = (name: string): boolean => /апсейл/i.test(name);

/** Сколько своих строк на листе: «12 заказов», на листе апсейлов — «3 апсейла». */
export function sheetRowsWord(name: string, n: number): string {
  return formatCount(n, isUpsellSheet(name) ? ["апсейл", "апсейла", "апсейлов"] : ["заказ", "заказа", "заказов"]);
}

/** Вид листа: 0 — оформление, 1 — апсейлы, 2 — остатки, 3 — другой. */
export function sheetRank(name: string): number {
  if (/оформлен/i.test(name)) return 0;
  if (isUpsellSheet(name)) return 1;
  return /остат/i.test(name) ? 2 : 3;
}

/**
 * Листы одного месяца из всех листов таблицы, по видам: оформление, апсейлы,
 * остатки («Декабрь оформление», «Апсейлы ОС Декабрь», «Остатки заказов до
 * Декабря»). `month` — 0…11.
 */
function monthSheets(sheets: string[], month: number): string[][] {
  return [0, 1, 2].map((kind) => sheets.filter((name) => MONTHS[month].test(name.toLowerCase()) && sheetRank(name) === kind));
}

/**
 * Какие листы скрипт возьмёт сам, когда ничего не выбрано: этого месяца, а
 * если их ещё не завели — последнего, что есть. Завели не все — недостающий
 * вид берётся из прошлого месяца. Правило то же, что в скрипте
 * (`novaMonthSheets_`), здесь — чтобы показать Owner, что он получит.
 * `month` — 1…12.
 */
export function autoMonthSheets(sheets: string[], month: number): string[] {
  for (let back = 0; back < 12; back++) {
    const found = monthSheets(sheets, (month - 1 - back + 12) % 12);
    if (found.every((list) => list.length === 0)) continue;
    const before = monthSheets(sheets, (month - 2 - back + 24) % 12);
    const list = found.flatMap((own, kind) => (own.length > 0 ? own : before[kind]));
    // Остатков нового месяца ещё нет — незаконченные заказы стоят только на прошлом «оформлении».
    return (found[0].length > 0 && found[2].length === 0 ? [...list, ...before[0]] : list).slice(0, OS_SHEET_MAX_TABS);
  }
  return [];
}

/** Месяц, названный в листе: 1…12; 0 — месяца в названии нет. */
export const sheetMonth = (name: string): number => monthOf(name) + 1;

/** «январь», «января» — для фраз о листах и месяцах; `month` — 1…12. */
export const monthWord = (month: number): string => new Date(2000, month - 1, 1).toLocaleDateString("ru-RU", { month: "long" });
export const monthWordOf = (month: number): string =>
  new Date(2000, month - 1, 1).toLocaleDateString("ru-RU", { day: "numeric", month: "long" }).replace(/^\d+\s+/, "");

/** Имя листа для сравнения — как в скрипте (`novaSheetKey_`): регистр и лишние пробелы не важны. */
const sheetKey = (name: string) => name.replace(/[\s\u00a0\u202f]+/g, " ").trim().toLowerCase();
export const hasSheet = (sheets: string[], name: string): boolean => sheets.some((s) => sheetKey(s) === sheetKey(name));

/** Листы самого нового месяца, если среди `chosen` нет ни одного из них; иначе пусто. `month` — 1…12. */
export function missedMonthSheets(sheets: string[], chosen: string[], month: number): string[] {
  const newest = newestMonthSheets(sheets, month);
  return chosen.some((name) => hasSheet(newest, name)) ? [] : newest;
}

/**
 * Ручной выбор для нового месяца: пусто — листы месяца скрипт берёт сам. Был
 * отмечен и лист без месяца («Прайс») — он остаётся, а месячные меняются на новые.
 */
export function pickForNewMonth(sheets: string[], pick: string[], month: number): string[] {
  const other = pick.filter((name) => sheetMonth(name) === 0);
  return other.length === 0 ? [] : [...other, ...newestMonthSheets(sheets, month)].slice(0, OS_SHEET_MAX_TABS);
}

/** Листы самого нового месяца, без добора из прошлого. `month` — 1…12. */
export function newestMonthSheets(sheets: string[], month: number): string[] {
  for (let back = 0; back < 12; back++) {
    const found = monthSheets(sheets, (month - 1 - back + 12) % 12).flat();
    if (found.length > 0) return found;
  }
  return [];
}

// ---------------------------------------------------------------------------
// Итоги под листами (просьба 23.12.2026): касса каждого листа и всех вместе.

/** Что складываем: кассу с учётом рассрочки, а где такого столбца нет (остатки) — «Чистую кассу». */
const CASH_TITLES = ["чистая касса с учетом рассрочки", "чистая касса"];
const SHORT_NAMES = ["Оформление", "Апсейлы", "Остатки"];
export const titleKey = (t: string) => t.replace(/[\s\u00a0\u202f]+/g, " ").trim().toLowerCase().replace(/ё/g, "е");

/** Столбец кассы на листе по названиям из шапки (уже через `titleKey`); -1 — его нет. */
export function cashColumn(titles: string[]): number {
  return CASH_TITLES.map((want) => titles.indexOf(want)).find((c) => c >= 0) ?? -1;
}

/** Деньги из ячейки: тиыны; null — пусто или прочерк; "bad" — вместо числа другое. */
export function moneyCell(text: string | undefined): number | null | "bad" {
  const s = (text ?? "").trim();
  if (/^[-–—]*$/.test(s)) return null;
  const n = parseLooseNumber(s);
  return n === null ? "bad" : toMinor(n);
}

export interface SheetCash {
  name: string;
  /** «Оформление» — а если листы разных месяцев или видов, имя листа целиком. */
  label: string;
  /** Название столбца, как в таблице; null — такого столбца на листе нет. */
  column: string | null;
  /** Сумма в тиынах. */
  sum: number;
  /** Ячеек, где вместо числа что-то другое: в сумму они не вошли. */
  skipped: number;
}

export interface DeskCash {
  sheets: SheetCash[];
  /** Общая сумма в тиынах. */
  total: number;
}

/** Касса своих заказов по листам — по тем же числам, что на экране. Складывать нечего или заказов нет — null. */
export function deskOriginalCash(tabs: DeskOriginalTab[] | null): DeskCash | null {
  const sheets: SheetCash[] = [];
  if (!tabs?.some((t) => t.count > 0)) return null;
  for (const tab of tabs) {
    if (!tab.sheet) continue;
    const [head, ...body] = tab.sheet.rows;
    const titles = (head?.cells ?? []).map(titleKey);
    const col = cashColumn(titles);
    // Прайс и сводка кассы и не обещают; на листе заказов её нет — об этом надо сказать.
    if (col < 0 && sheetRank(tab.name) === 3) continue;
    const sums: number[] = [];
    let skipped = 0;
    for (const row of col < 0 ? [] : body) {
      const money = moneyCell(row?.cells[col]);
      if (money === "bad") skipped++;
      else if (money !== null) sums.push(money);
    }
    sheets.push({ name: tab.name, label: tab.name, column: col < 0 ? null : (head?.cells[col] ?? "").replace(/\s+/g, " ").trim(), sum: sumMinor(sums), skipped });
  }
  if (!sheets.some((s) => s.column !== null)) return null;
  const ranks = sheets.map((s) => sheetRank(s.name));
  const oneMonth = new Set(sheets.map((s) => sheetMonth(s.name))).size === 1;
  if (oneMonth && !ranks.includes(3) && new Set(ranks).size === ranks.length) sheets.forEach((s, i) => (s.label = SHORT_NAMES[ranks[i]]));
  return { sheets, total: sumMinor(sheets.map((s) => s.sum)) };
}
