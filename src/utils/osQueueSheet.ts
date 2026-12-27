import type { OsQueueIssue } from "@/services/osQueueService";
import { formatDate } from "@/utils/date";
import { sheetMonth, sheetRank, titleKey } from "@/utils/deskOriginal";
import { firstPhone } from "@/utils/finDesk";
import { checkOsSheetValue, columnTitle, normalizeSheetDate, rowAt, type OsSheetTab } from "@/utils/osSheet";

/**
 * Заказ из «Очереди ОС» строкой для листа «… оформление» таблицы ОС: ячейки
 * через табуляцию, в порядке столбцов листа. Чистый модуль, без сети.
 */

/** Начало листа, если саму таблицу прочитать не вышло. */
const USUAL_TITLES = ["имя", "Дата", "Номер телефона", "Грязная касса", "Чистая касса"];

/** Лист новых заказов: этого месяца, а если его ещё не завели — какой есть (столбцы те же). `month` — 1…12. */
export function newOrdersSheet(tabs: readonly OsSheetTab[], month: number): OsSheetTab | null {
  const own = tabs.filter((t) => sheetRank(t.meta.name) === 0);
  return own.find((t) => sheetMonth(t.meta.name) === month) ?? own[0] ?? null;
}

const titlesOf = (tab: OsSheetTab): string[] => tab.meta.cols.map((_, c) => columnTitle(tab, c));

const tail = (phone: string): string => firstPhone(phone).slice(-10);

/** Номера, которые на листе уже есть (последние 10 цифр). */
export function sheetPhones(tab: OsSheetTab | null): Set<string> {
  const out = new Set<string>();
  const c = tab ? titlesOf(tab).findIndex((t) => PHONE_TITLES.includes(titleKey(t))) : -1;
  if (!tab || c < 0) return out;
  for (let r = tab.meta.hdr; r < tab.meta.n; r++) {
    const phone = tail(rowAt(tab, r).cells[c] ?? "");
    if (phone.length === 10) out.add(phone);
  }
  return out;
}

export const phoneKnown = (phones: ReadonlySet<string>, phone: string): boolean => phones.has(tail(phone));

const PHONE_TITLES = ["номер телефона", "номер", "телефон"];

/** Одна ячейка: без переносов и без знака, с которого таблица начала бы считать формулу. */
const cellText = (v: string): string => v.replace(/\s+/g, " ").replace(/^[\s=+@-]+/, "").trim();
const cellMoney = (n: number | null): string => (n === null ? "" : String(Math.round(n)));

export interface QueueSheetLine {
  text: string;
  /** Столбец, в который её вставлять. */
  start: string;
  /** Столбцы, которые человек впишет сам: дальше в листе идёт формула или в списке нет такого варианта. */
  left: string[];
}

export function queueSheetLine(issue: OsQueueIssue, opts: { tab: OsSheetTab | null; payLabel: string; osName: string }): QueueSheetLine {
  const p = issue.payload;
  // Цифрами: «+7 …» таблица приняла бы за формулу.
  const phone = firstPhone(p?.phone ?? "") || (p?.phone ?? "");
  const values: Record<string, string> = {
    имя: p?.client || issue.summary.client,
    дата: formatDate(issue.issuedAt, "dd.MM.yyyy"),
    "грязная касса": cellMoney(p?.total ?? null),
    "чистая касса": cellMoney(p?.prepay ?? null),
    "метод оплаты": opts.payLabel,
    "менеджер ос": opts.osName,
    длительность: p?.minutes ? `${String(p.minutes).replace(".", ",")} мин` : "",
    "дата сдачи": normalizeSheetDate(p?.deadline ?? "") ?? "",
  };
  for (const title of PHONE_TITLES) values[title] = phone;

  const titles = opts.tab ? titlesOf(opts.tab) : USUAL_TITLES;
  const cells: string[] = [];
  const left: string[] = [];
  let start = "";
  let open = true;
  titles.forEach((title, c) => {
    const col = opts.tab?.meta.cols[c];
    // Пустая ячейка вставкой стёрла бы формулу листа: строка кончается перед ней.
    if (col?.formula) {
      if (start) open = false;
      return;
    }
    const value = cellText(values[titleKey(title)] ?? "");
    if (!start && !value) return;
    if (!start) start = title;
    const checked = checkOsSheetValue(col, value);
    if (value && !(open && checked.ok)) left.push(title);
    if (open) cells.push(checked.ok ? checked.value : "");
  });
  while (cells.length > 0 && !cells[cells.length - 1]) cells.pop();
  return { text: cells.join("\t"), start, left };
}
