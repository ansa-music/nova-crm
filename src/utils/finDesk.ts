/**
 * «Финстол» (24.12.2026): листы Google-таблицы ОС, собранные по клиентам.
 * Клиент → заказы (новые и остатки) → апсейлы → строки таблицы (оплаты).
 *
 * Вход — те же листы, что рисует «Листы» (`DeskOriginalTab`), поэтому сумма
 * касс по клиентам обязана совпасть с полосой `deskOriginalCash` до тиына:
 * столбец кассы и разбор ячейки берём оттуда же, своих правил не заводим.
 * Чистый модуль: без React и сети, ничего не пишет.
 */

import { ymdPartsInTimeZone } from "@/utils/date";
import {
  AUTO_HEADER,
  PERSON_TITLES,
  cashColumn,
  moneyCell,
  sheetMonth,
  sheetRank,
  titleKey,
  type DeskOriginalKind,
  type DeskOriginalTab,
} from "@/utils/deskOriginal";
import { sumMinor } from "@/utils/money";

/** Что показывает «Финстол»: клиентов или листы как в таблице. */
export type FinDeskView = "clients" | "sheets";

/** Откуда строка: оформление, остатки, апсейлы или другой лист с кассой. */
export type FinKind = "new" | "rest" | "upsell" | "other";

/** Этап по словам статуса. `none` — статус пуст, `other` — слово незнакомое. */
export type FinStage = "prep" | "work" | "wait" | "none" | "other" | "done" | "lost";

export type FinFilter = "all" | "open" | FinStage | "debt" | "upsell";

/** Одна строка таблицы — один платёж (или доля технаря). Деньги — в тиынах; null — пусто, не число или нет столбца. */
export interface FinLine {
  sheet: string;
  /** Номер строки в Google-таблице (с 1). Не ключ: вставка строки его сдвигает. */
  rowNo: number | null;
  /** Полная цена: «Грязная касса» / «Сумма апсейла». */
  price: number | null;
  /** Оплачено клиентом: «Чистая касса» / «Вошедшая сумма апсейла». */
  paid: number | null;
  /** Доплата этого месяца — только остатки («Оплаты в …»). */
  extra: number | null;
  /** В кассу — столбец полосы итогов. */
  cash: number | null;
  method: string;
  status: string;
  os: string;
  tech: string;
  /** Столбцы, где вместо числа стоит другое. */
  bad: string[];
}

/** Заказ или апсейл: одна строка таблицы или несколько (две оплаты, два технаря). */
export interface FinDeal {
  key: string;
  kind: FinKind;
  sheet: string;
  /** Дата заказа, у апсейла — дата апсейла: «2026-12-14»; null — пусто или не дата. */
  day: string | null;
  /** Та же дата словами таблицы. */
  dateText: string;
  /** Только апсейл: дата заказа, к которому он продан. */
  orderDay: string | null;
  orderDateText: string;
  /** Слова таблицы, с большой буквы; пусто — статус не вписан. */
  status: string;
  stage: FinStage;
  /** Вторая сторона: на столе ОС — технари, у технаря — ОС. Пусто — не вписан. */
  people: string[];
  price: number | null;
  paid: number | null;
  extra: number | null;
  cash: number | null;
  /** Цена − оплачено, не меньше нуля; null — цены нет или она не число. */
  debt: number | null;
  /** Цена или оплата — не число: долг не посчитать, и это надо сказать. */
  debtUnclear: boolean;
  /** «Длительность» и «Дата сдачи», если вписаны. */
  length: string;
  due: string;
  lines: FinLine[];
  /** Апсейлы этого заказа, старые выше. У апсейла — пусто. */
  upsells: FinDeal[];
  /** Апсейл, чей заказ не нашёлся: past — заказ прошлых месяцев, absent — не на этом столе, nodate — дата заказа не вписана. */
  gap: "past" | "absent" | "nodate" | null;
  /** Та же сделка есть на листе более нового месяца: долг, этап и счёт — по нему, касса остаётся у обеих. */
  old: boolean;
}

export interface FinContact {
  kind: "phone" | "nick" | "none";
  /** Ключ клиента; null — склеивать не по чему, строка сама по себе. */
  key: string | null;
  /** Как в таблице, без невидимых знаков. */
  text: string;
}

export interface FinClient {
  /** Постоянный: по нему помнится раскрытая карточка. */
  key: string;
  name: string;
  /** Другие имена под тем же контактом. */
  otherNames: string[];
  contact: FinContact;
  /** Свежие выше. */
  orders: FinDeal[];
  /** Апсейлы, чьего заказа на этих листах нет. */
  loose: FinDeal[];
  /** Сделка, которая держит клиента: самая неготовая. Её статус и показываем. */
  main: FinDeal;
  stage: FinStage;
  /** Есть что доделать или получить ответ. */
  open: boolean;
  people: string[];
  /** Апсейлов всего. */
  upsells: number;
  cash: number | null;
  /** Сумма долгов по заказам и апсейлам. */
  debt: number;
  /** Чей-то долг не посчитан: вместо цены или оплаты не число. */
  debtUnclear: boolean;
  /** В кассу вошло не всё: в какой-то строке вместо кассы не число. */
  cashUnclear: boolean;
  /** Самая свежая дата клиента. */
  day: string | null;
  bad: string[];
}

export interface FinDesk {
  /** Уже в порядке показа. */
  clients: FinClient[];
  /** Месяц листов 1…12; 0 — в названиях его нет. */
  month: number;
  counts: Record<FinFilter, number>;
}

/** От самого неготового к готовому: так выбирается `main`. */
export const FIN_STAGE_ORDER: readonly FinStage[] = ["prep", "work", "wait", "none", "other", "done", "lost"];

export const FIN_STAGE_LABELS: Record<FinStage, string> = {
  prep: "До работы",
  work: "В работе",
  wait: "Ждём оплату",
  none: "Без статуса",
  other: "Другое",
  done: "Готово",
  lost: "Отказ",
};

export const FIN_KIND_LABELS: Record<FinKind, string> = { new: "Новый", rest: "Остаток", upsell: "Апсейл", other: "Другой лист" };

const NO_COUNTS: Record<FinFilter, number> = { all: 0, open: 0, prep: 0, work: 0, wait: 0, none: 0, other: 0, done: 0, lost: 0, debt: 0, upsell: 0 };

export const isOpenStage = (stage: FinStage): boolean => stage !== "done" && stage !== "lost";

// ---------------------------------------------------------------------------
// Чистка и сравнение.

/** Невидимые знаки приезжают вместе с номером из WhatsApp и заметок: глазом их нет, а строки уже разные. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g;
const clean = (t: string | undefined): string => (t ?? "").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();

/** Непустые без повторов: «Лилия» и «лилия» — одно. Остаётся первое написание. */
function distinct(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) if (v && !seen.has(titleKey(v))) seen.set(titleKey(v), v);
  return [...seen.values()];
}

/** Сумма чисел; null — ни одного числа нет (это не ноль). */
function total(values: Array<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length > 0 ? sumMinor(known) : null;
}

/** «…#2» повторам. Основы кончаются на «|», поэтому номер ни с чьей основой не совпадёт. */
function numbering(): (base: string) => string {
  const seen = new Map<string, number>();
  return (base) => {
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  };
}

const keyOf = (...parts: Array<string | number | null>): string => parts.map((p) => `${p ?? ""}|`).join("");

function pushTo<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

/** Свежие выше / старые выше; без даты — всегда в конце. */
const newestFirst = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? 1 : -1);
const oldestFirst = (a: string | null, b: string | null): number => (a && b ? newestFirst(b, a) : newestFirst(a, b));

// ---------------------------------------------------------------------------
// Этап и контакт.

/** `\b` с кириллицей не работает — границы слова «не» свои. */
const NOT_WORD = /(^|[^а-яa-z0-9])не([^а-яa-z0-9]|$)/;

/** Первое совпадение сверху вниз: «не завершено» — ещё не «готово», поэтому «не» раньше. */
const STAGE_RULES: Array<[FinStage, (s: string) => boolean]> = [
  ["none", (s) => /^[-–—]*$/.test(s)],
  ["other", (s) => NOT_WORD.test(s)],
  ["lost", (s) => /отказ|пропал|отмен/.test(s)],
  // С начала слова: «оплата подтверждена» — уже не ждём. Раньше «готово»: «завершено, ждём оплату» ещё не закончено.
  ["wait", (s) => /(^|[^а-я])(жде|ожида)/.test(s) && /[оп]плат/.test(s)],
  // «завершение», «закрытие» — ещё идёт.
  ["done", (s) => /^(успешно|завершен(?!и)|закрыт(?!и))|^готов[оаы]?$/.test(s)],
  ["work", (s) => /в работе|в процессе|передел|правк/.test(s)],
  ["prep", (s) => /утвержден|бриф|связал|сценари/.test(s)],
];

/** Этап по словам статуса из таблицы. */
export function finStageOf(status: string): FinStage {
  const s = titleKey(clean(status));
  return STAGE_RULES.find(([, fits]) => fits(s))?.[0] ?? "other";
}

/** Цифры первого номера: дальше в ячейке бывают второй номер, «доб. 12», «(2)», «whatsapp». */
export function firstPhone(raw: string): string {
  let digits = "";
  for (const ch of raw.replace(INVISIBLE, "").trim()) {
    if (/\d/.test(ch)) digits += ch;
    else if (digits.length < 10 ? /[\p{L}@]/u.test(ch) : !/[^\S\r\n]|[.-]/.test(ch)) break;
  }
  // Два номера через пробел: дольше 13 цифр номеров не бывает.
  // Казахстанский и российский — ровно 11 цифр: дальше второй номер или приписка.
  const local = /^[78][79]\d{9}/.exec(digits);
  if (local) return local[0];
  return digits.length > 13 ? (/^\D*(\d{10,13})(?!\d)/.exec(raw.replace(INVISIBLE, ""))?.[1] ?? digits) : digits;
}

/** Контакт из ячейки номера: телефон, ник «@…» или ничего. */
export function finContactOf(raw: string, name: string): FinContact {
  const text = clean(raw);
  const word = text.replace(/\s/g, "").toLowerCase();
  // Дата в столбце номера — описка: по ней разных людей не склеиваем.
  if (/^\d{1,2}[./]\d{1,2}[./]\d{4}( |$)/.test(text)) return { kind: "none", key: null, text };
  const phone = firstPhone(raw);
  if (phone.length >= 10) return { kind: "phone", key: `phone:${phone.slice(-10)}`, text };
  if (word.includes("@")) {
    const nick = word.replace(/@/g, "");
    return nick ? { kind: "nick", key: `nick:${nick}`, text } : { kind: "none", key: null, text };
  }
  if (/[a-z]/.test(word)) {
    // «instagram» пишут у разных людей: различает их только имя, а без имени не склеиваем вовсе.
    const who = titleKey(clean(name));
    return { kind: "nick", key: who ? `word:${word}|${who}` : null, text };
  }
  const digits = word.replace(/\D/g, "");
  // Последние 10: «+7…», «8…» и номер без кода — один человек.
  return digits.length >= 7 ? { kind: "phone", key: `phone:${digits.slice(-10)}`, text } : { kind: "none", key: null, text };
}

// ---------------------------------------------------------------------------
// Даты: в таблице их пишут и без года, а в названии листа есть только месяц.

interface When {
  day: string | null;
  text: string;
  /** Для сравнения: «05.12» и «05.12.2026» — одно; не дата — сам текст. */
  key: string;
}

/** Месяцы одним числом: год × 12 + месяц (0…11). */
function monthNow(now: number): number {
  const { year, month } = ymdPartsInTimeZone(now);
  return year * 12 + month;
}

/** Месяц листа — этот, следующий или прошедший: в январе «Декабрь» — прошлый год. null — месяца в названии нет. */
function monthOfSheet(name: string, current: number): number | null {
  const month = sheetMonth(name);
  if (month === 0) return null;
  const ahead = (month - 1 - (current % 12) + 12) % 12;
  return current + (ahead < 2 ? ahead : ahead - 12);
}

function ymd(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** `last` — месяц, позже которого дата без года быть не может. */
function dayOf(text: string, last: number): string | null {
  const m = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}|\d{2}))?$/.exec(text);
  if (!m) return null;
  const [day, month] = [Number(m[1]), Number(m[2])];
  if (m[3]) return ymd(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), month, day);
  const year = Math.floor((last - (month - 1)) / 12);
  // Восемь лет назад — ради 29.02: реже високосный год не бывает.
  for (let back = 0; back <= 8; back++) {
    const found = ymd(year - back, month, day);
    if (found) return found;
  }
  return null;
}

function whenOf(text: string, last: number): When {
  const day = dayOf(text, last);
  return { day, text, key: day ?? titleKey(text) };
}

// ---------------------------------------------------------------------------
// Лист → строки.

const KINDS: FinKind[] = ["new", "upsell", "rest", "other"];
const MONEY = ["price", "paid", "extra", "cash"] as const;

interface Row {
  kind: FinKind;
  name: string;
  contact: FinContact;
  line: FinLine;
  stage: FinStage;
  /** Дата заказа, у апсейла — дата апсейла. */
  when: When;
  /** Дата заказа, к которому продан апсейл; у заказа пусто. */
  orderWhen: When;
  /** В цене или оплате не число: долг не посчитать. */
  unclear: boolean;
  /** В кассе не число. */
  cashBad: boolean;
  length: string;
  due: string;
  /** Первое число месяца листа. */
  monthStart: string | null;
}

/** Где что на листе; -1 — столбца нет. Названия ищем по списку, а не по порядку столбцов. */
function columnsOf(titles: string[], kind: FinKind) {
  const find = (...wants: string[]) => wants.map((want) => titles.indexOf(want)).find((c) => c >= 0) ?? -1;
  const upsell = kind === "upsell";
  const named = find("имя", "имя клиента", "клиент", "фио");
  // Столбец имени в остатках без названия — но только самый первый и правда безымянный: иначе за имя сошла бы дата.
  const unnamedFirst = titles.length > 0 && (titles[0] === "" || AUTO_HEADER.test(titles[0]));
  return {
    name: named < 0 && unnamedFirst ? 0 : named,
    contact: find("номер телефона", "номер телефона клиента", "номер клиента", "телефон клиента", "номер", "телефон"),
    date: upsell ? find("дата апсейла") : find("дата", "даты", "дата заказа", "дата оформления"),
    orderDate: upsell ? find("дата оформления", "дата заказа") : -1,
    price: find(upsell ? "сумма апсейла" : "грязная касса"),
    paid: find(upsell ? "вошедшая сумма апсейла" : "чистая касса"),
    extra: kind === "rest" ? titles.findIndex((t) => t.startsWith("оплаты в ") && !t.includes("%")) : -1,
    cash: cashColumn(titles),
    method: find("метод оплаты"),
    status: find("статус", "статус заказа"),
    os: find(...PERSON_TITLES.os),
    tech: find(...PERSON_TITLES.tech),
    length: titles.findIndex((t) => t.startsWith("длительность")),
    due: find("дата сдачи"),
  };
}

function rowsOf(tab: DeskOriginalTab, current: number): Row[] {
  if (!tab.sheet) return [];
  const [head, ...body] = tab.sheet.rows;
  const headCells = head?.cells ?? [];
  const kind = KINDS[sheetRank(tab.name)];
  const col = columnsOf(headCells.map(titleKey), kind);
  // Прайс и сводка: кассы нет — это не заказы.
  if (kind === "other" && col.cash < 0) return [];
  const month = monthOfSheet(tab.name, current);
  const last = month ?? current;
  const monthStart = month === null ? null : ymd(Math.floor(month / 12), (month % 12) + 1, 1);
  const out: Row[] = [];
  body.forEach((row, i) => {
    if (!row) return;
    // Прочерк в ячейке — «ничего нет», как и в деньгах: он не дата, не имя и не технарь.
    const text = (c: number) => clean(row.cells[c]).replace(/^[-–—]+$/, "");
    const name = text(col.name);
    const contact = finContactOf(text(col.contact) && row.cells[col.contact], name);
    // Деньги — как есть, без чистки: разбор обязан совпасть с полосой итогов.
    const money = MONEY.map((m) => moneyCell(row.cells[col[m]]));
    if (!name && !contact.text && money.every((v) => v === null)) return;
    const [price, paid, extra, cash] = money.map((v) => (v === "bad" ? null : v));
    const status = text(col.status);
    const stage = finStageOf(status);
    out.push({
      kind,
      name,
      contact,
      line: {
        sheet: tab.name,
        rowNo: tab.rowNos[i] || null,
        price,
        paid,
        extra,
        cash,
        method: text(col.method),
        status: status.charAt(0).toUpperCase() + status.slice(1),
        os: text(col.os),
        tech: text(col.tech),
        // В остатках «Чистая касса» — и оплачено, и касса: называем один раз.
        bad: [...new Set(MONEY.filter((_, k) => money[k] === "bad").map((m) => clean(headCells[col[m]])))],
      },
      stage,
      when: whenOf(text(col.date), last),
      orderWhen: whenOf(text(col.orderDate), last),
      unclear: money[0] === "bad" || money[1] === "bad",
      cashBad: money[3] === "bad",
      length: text(col.length),
      due: text(col.due),
      monthStart,
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Строки → заказы и апсейлы → клиент.

/** Доплата месяца, не вошедшая в «оплачено»: у готового остатка цена = оплачено + доплата. У неготового так выглядит первая половина — там долг настоящий. */
const extraOutside = ({ kind, stage, line }: Row): boolean =>
  kind === "rest" && stage === "done" && line.extra !== null && line.extra > 0 && line.price === (line.paid ?? 0) + line.extra;

function debtOf(rows: Row[], price: number | null): number | null {
  if (price === null || rows.some((r) => r.unclear)) return null;
  const paid = rows.map((r) => (r.line.paid ?? 0) + (extraOutside(r) ? (r.line.extra ?? 0) : 0));
  return Math.max(0, price - sumMinor(paid));
}

const stageRank = (stage: FinStage): number => FIN_STAGE_ORDER.indexOf(stage);

function dealOf(key: string, rows: Row[], people: "os" | "tech"): FinDeal {
  const [first] = rows;
  const lines = rows.map((r) => r.line);
  const slowest = rows.reduce((a, b) => (stageRank(b.stage) < stageRank(a.stage) ? b : a));
  const price = total(lines.map((l) => l.price));
  return {
    key,
    kind: first.kind,
    sheet: first.line.sheet,
    day: first.when.day,
    dateText: first.when.text,
    orderDay: first.orderWhen.day,
    orderDateText: first.orderWhen.text,
    status: slowest.line.status,
    stage: slowest.stage,
    people: distinct(lines.map((l) => l[people])),
    price,
    paid: total(lines.map((l) => l.paid)),
    extra: total(lines.map((l) => l.extra)),
    cash: total(lines.map((l) => l.cash)),
    debt: debtOf(rows, price),
    debtUnclear: rows.some((r) => r.unclear),
    length: rows.find((r) => r.length)?.length ?? "",
    due: rows.find((r) => r.due)?.due ?? "",
    lines,
    upsells: [],
    gap: null,
    old: false,
  };
}

interface Built {
  first: Row;
  deal: FinDeal;
}

/** Та же сделка есть на листе более нового месяца: «Декабрь оформление» и «Остатки заказов до Января». Верна новая строка, старую больше не ведут. */
function isOld({ first: a, deal: was }: Built, all: Built[]): boolean {
  if (!a.when.day || !a.monthStart) return false;
  return all.some(
    ({ first: b, deal: now }) =>
      (a.kind === "upsell" ? b.kind === "upsell" && b.orderWhen.key === a.orderWhen.key && b.line.price === a.line.price : b.kind === "rest") &&
      b.when.key === a.when.key &&
      titleKey(b.line.os) === titleKey(a.line.os) &&
      b.monthStart !== null &&
      b.monthStart > a.monthStart! &&
      // Неоплаченных строк было больше, чем переехало, — второй заказ того же дня прятать нельзя.
      was.lines.filter((l) => (l.price ?? 0) > (l.paid ?? 0)).length <= now.lines.length
  );
}

/** Строки клиента → сделки в порядке таблицы. Технарь в ключ не входит: один заказ бывает двумя строками с разными технарями. */
function dealsOf(clientKey: string, rows: Row[], people: "os" | "tech"): Built[] {
  const groups = new Map<string, Row[]>();
  const numbered = numbering();
  for (const row of rows) {
    const upsell = row.kind === "upsell";
    const base = keyOf(row.kind, row.line.sheet, row.orderWhen.key, row.when.key, titleKey(row.line.os), upsell ? row.line.price : null);
    // Апсейл без даты или суммы сравнить не с чем — строка сама по себе.
    const alone = upsell && (row.when.key === "" || row.line.price === null);
    pushTo(groups, alone ? numbered(base) : base, row);
  }
  return [...groups].map(([key, own]) => ({ first: own[0], deal: dealOf(`${clientKey}/${key}`, own, people) }));
}

/** Апсейлы — под свои заказы; чей заказ не нашёлся, возвращаем с причиной. */
function attachUpsells(orders: Built[], upsells: Built[]): FinDeal[] {
  const holders = orders.filter(({ first, deal }) => first.kind !== "other" && !deal.old);
  const byDate = new Map<string, Built[]>();
  for (const h of holders) pushTo(byDate, h.first.when.key, h);
  const loose: FinDeal[] = [];
  for (const { first, deal } of upsells) {
    const wanted = first.orderWhen;
    const os = titleKey(first.line.os);
    const score = (h: Built) => (titleKey(h.first.line.os) === os ? 2 : 0) + (h.first.kind === "new" ? 1 : 0);
    // Дата вписана, но другая — не цепляем, даже если заказ один: карточка всё равно общая.
    const only = holders.length === 1 ? holders[0].first.when : null;
    // Продан раньше заказа — значит, к другому, прошлому.
    const single = only && !(first.when.day && only.day && first.when.day < only.day) ? holders : [];
    const fits = wanted.key ? (byDate.get(wanted.key) ?? []) : single;
    if (fits.length > 0) {
      fits.reduce((a, b) => (score(b) > score(a) ? b : a)).deal.upsells.push(deal);
      continue;
    }
    deal.gap = !wanted.key ? "nodate" : wanted.day && first.monthStart && wanted.day < first.monthStart ? "past" : "absent";
    loose.push(deal);
  }
  for (const { deal } of holders) deal.upsells.sort((a, b) => oldestFirst(a.day, b.day));
  return loose.sort((a, b) => oldestFirst(a.day, b.day));
}

function clientOf(key: string, rows: Row[], people: "os" | "tech"): FinClient {
  const built = dealsOf(key, rows, people);
  // Касса остаётся у обеих строк — иначе не сойдётся с полосой итогов, а долг и статус берём с новой.
  for (const b of built) if (b.first.kind !== "other" && isOld(b, built)) Object.assign(b.deal, { old: true, debt: null, debtUnclear: false });
  const orders = built.filter(({ first }) => first.kind !== "upsell");
  const upsells = built.filter(({ first }) => first.kind === "upsell");
  const loose = attachUpsells(orders, upsells);
  // Заказы раньше апсейлов: при равном этапе клиента держит заказ, потом — свежая сделка.
  const deals = [...orders, ...upsells].map(({ deal }) => deal);
  const main = deals.filter((d) => !d.old).reduce((a, b) => {
    const diff = stageRank(b.stage) - stageRank(a.stage) || Number(b.kind === "upsell") - Number(a.kind === "upsell") || newestFirst(b.day, a.day);
    return diff < 0 ? b : a;
  });
  const [name = "", ...otherNames] = distinct(rows.map((r) => r.name));
  return {
    key,
    name,
    otherNames,
    contact: rows[0].contact,
    orders: orders.map(({ deal }) => deal).sort((a, b) => newestFirst(a.day, b.day)),
    loose,
    main,
    stage: main.stage,
    open: isOpenStage(main.stage),
    people: distinct(rows.map((r) => r.line[people])),
    upsells: upsells.filter(({ deal }) => !deal.old).length,
    cash: total(rows.map((r) => r.line.cash)),
    debt: sumMinor(deals.map((d) => d.debt ?? 0)),
    debtUnclear: deals.some((d) => d.debtUnclear),
    cashUnclear: rows.some((r) => r.cashBad),
    day: deals.map((d) => d.day).sort(newestFirst)[0],
    bad: [...new Set(rows.flatMap((r) => r.line.bad))],
  };
}

/** Незаконченные → готовые → отказ. */
const groupRank = (c: FinClient): number => (c.open ? 0 : c.stage === "done" ? 1 : 2);

/** Клиенты стола. `now` нужен только году: в названии листа есть месяц, а года нет. */
export function buildFinDesk(tabs: DeskOriginalTab[] | null, kind: DeskOriginalKind, now = Date.now()): FinDesk {
  const current = monthNow(now);
  const people = kind === "os" ? "tech" : "os";
  const groups = new Map<string, Row[]>();
  const numbered = numbering();
  let latest = -1;
  for (const tab of tabs ?? []) {
    latest = Math.max(latest, monthOfSheet(tab.name, current) ?? -1);
    for (const row of rowsOf(tab, current)) {
      const date = row.kind === "upsell" ? row.orderWhen : row.when;
      // Без контакта строка сама по себе, даже если имена совпали.
      pushTo(groups, row.contact.key ?? numbered(`row:${keyOf(tab.name, row.name, date.text, row.line.os)}`), row);
    }
  }
  const clients = [...groups]
    .map(([key, rows]) => clientOf(key, rows, people))
    .sort((a, b) => groupRank(a) - groupRank(b) || newestFirst(a.day, b.day));
  const counts = { ...NO_COUNTS };
  for (const filter of Object.keys(counts) as FinFilter[]) counts[filter] = filterFinClients(clients, filter).length;
  return { clients, month: latest < 0 ? 0 : (latest % 12) + 1, counts };
}

// ---------------------------------------------------------------------------
// Отбор и поиск.

function fitsFilter(c: FinClient, filter: FinFilter): boolean {
  if (filter === "all") return true;
  if (filter === "open") return c.open;
  if (filter === "debt") return c.debt > 0;
  if (filter === "upsell") return c.upsells > 0;
  return c.stage === filter;
}

export function filterFinClients(clients: FinClient[], filter: FinFilter): FinClient[] {
  return clients.filter((c) => fitsFilter(c, filter));
}

/** Кусок номера: «8 700…», «+7 700…» и «700…» — одно и то же начало. */
function phoneHas(text: string, query: string): boolean {
  const digits = text.replace(/\D/g, "");
  const phone = digits.length === 10 ? `7${digits}` : digits.replace(/^8(?=\d{10})/, "7");
  // Полный номер ищем без кода страны; у куска «8» в начале — это «7», а в середине номера — просто восьмёрка.
  const part = /^[78]\d{10}$/.test(query) ? query.slice(1) : query;
  return phone.includes(part) || (part.startsWith("8") && phone.startsWith(`7${part.slice(1)}`));
}

/** Поиск по имени и номеру; пустой запрос — все. */
export function searchFinClients(clients: FinClient[], query: string): FinClient[] {
  const text = titleKey(clean(query));
  if (!text) return clients;
  const nickOf = (t: string) => t.replace(/[@\s]/g, "").toLowerCase();
  const nick = nickOf(clean(query));
  const digits = /\p{L}/u.test(text) ? "" : text.replace(/\D/g, "");
  return clients.filter(
    (c) =>
      [c.name, ...c.otherNames].some((name) => titleKey(name).includes(text)) ||
      ((c.contact.kind === "nick" || c.contact.text.includes("@")) && nickOf(c.contact.text).includes(nick)) ||
      // У «@ника» цифры — не номер.
      (digits.length >= 3 && (c.contact.kind === "phone" || !c.contact.text.includes("@")) && phoneHas(c.contact.text, digits)),
  );
}
