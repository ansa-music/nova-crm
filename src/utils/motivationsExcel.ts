import { columnName, downloadXlsx, type XlsxCell, type XlsxSheet } from "@/utils/xlsx";
import { monthLabel, monthOf, type Motivation } from "@/services/motivationService";

/**
 * «Мотивашки → Скачать Excel» (просьба владельца 13.12.2026: «красивые,
 * чёткие и простые данные»; 16.12.2026 — простой и подробный, «Выдано» по
 * желанию). Простой — только «Итоги». Подробный — «Итоги», «По месяцам» (когда
 * месяцев несколько), «По технарям» (каждая мотивашка с подытогом) и «Все
 * мотивашки» (по строке на запись).
 * Чистый модуль: ни базы, ни React.
 */

export type MotivationsExcelKind = "simple" | "detailed";

export interface MotivationsExcelInput {
  items: readonly Motivation[];
  /** Месяцы выгрузки YYYY-MM по порядку. */
  months: readonly string[];
  nameOf: (uid: string, fallback: string) => string;
  /**
   * «Простой» — один лист: кому сколько за период. «Подробный» — ещё каждая
   * мотивашка: сумма, дата, причина (просьба владельца 16.12.2026). Нет поля —
   * подробный, как было.
   */
  kind?: MotivationsExcelKind;
  /** Столбцы «Выдано / Осталось / Когда выдано». Нет поля — есть. */
  withPaid?: boolean;
}

const H = (v: string): XlsxCell => ({ v, s: "header" });

function almatyDate(ms: number | null): string {
  return ms ? new Date(ms + 5 * 3_600_000).toISOString().slice(0, 10) : "";
}

function periodTitle(months: readonly string[]): string {
  const first = months[0];
  const last = months[months.length - 1];
  if (months.length === 1) return monthLabel(first);
  const wholeYear = months.length === 12 && first.slice(0, 4) === last.slice(0, 4);
  return wholeYear ? `${first.slice(0, 4)} год` : `${monthLabel(first)} — ${monthLabel(last)}`;
}

const reasonOf = (it: Motivation) => it.note.trim() || "—";
const byDate = (a: Motivation, b: Motivation) => a.onDate.localeCompare(b.onDate) || a.createdAt - b.createdAt;

interface Person {
  uid: string;
  name: string;
  count: number;
  sum: number;
  paid: number;
  byMonth: Map<string, number>;
  items: Motivation[];
}

export function buildMotivationSheets({ items, months, nameOf, kind = "detailed", withPaid = true }: MotivationsExcelInput): XlsxSheet[] {
  const period = periodTitle(months);
  const detailed = kind === "detailed";
  const people = new Map<string, Person>();
  for (const it of items) {
    const row: Person = people.get(it.recipientUid) ?? { uid: it.recipientUid, name: nameOf(it.recipientUid, it.recipientName), count: 0, sum: 0, paid: 0, byMonth: new Map(), items: [] };
    row.count += 1;
    row.sum += it.amount;
    if (it.paid) row.paid += it.amount;
    const m = monthOf(it.onDate);
    row.byMonth.set(m, (row.byMonth.get(m) ?? 0) + it.amount);
    row.items.push(it);
    people.set(it.recipientUid, row);
  }
  const ranked = [...people.values()].sort((a, b) => b.sum - a.sum || a.name.localeCompare(b.name, "ru"));
  const total = ranked.reduce((s, p) => s + p.sum, 0);
  const paid = ranked.reduce((s, p) => s + p.paid, 0);

  // --- Итоги: шапка в 4-й строке, данные с 5-й. ---
  const first = 5;
  const last = first + ranked.length - 1;
  const sumOf = (col: string, v: number, s: "totalInt" | "totalMoney"): XlsxCell => ({ f: `SUM(${col}${first}:${col}${last})`, v, s });
  const lastCol = withPaid ? "F" : "D";
  const summary: XlsxSheet = {
    name: "Итоги",
    widths: withPaid ? [6, 30, 14, 18, 18, 18] : [6, 30, 14, 18],
    freezeRows: 4,
    merges: [`A1:${lastCol}1`, `A2:${lastCol}2`],
    autoFilter: ranked.length ? `A4:${lastCol}${last}` : undefined,
    rows: [
      [{ v: `Мотивашки · ${period}`, s: "title" }],
      [{ v: withPaid ? "Кому сколько начислено и сколько ещё отдать" : "Кому сколько начислено", s: "subtitle" }],
      [],
      [H("№"), H("Технарь"), H("Мотивашек"), H("Начислено"), ...(withPaid ? [H("Выдано"), H("Осталось выдать")] : [])],
      ...ranked.map((p, i): XlsxCell[] => [
        { v: i + 1, s: "center" },
        { v: p.name, s: "text" },
        { v: p.count, s: "int" },
        { v: p.sum, s: "money" },
        ...(withPaid
          ? [{ v: p.paid, s: "money" } as XlsxCell, { f: `D${first + i}-E${first + i}`, v: p.sum - p.paid, s: "money" } as XlsxCell]
          : []),
      ]),
      ranked.length
        ? [
            { v: "", s: "totalText" },
            { v: "Итого", s: "totalText" },
            sumOf("C", items.length, "totalInt"),
            sumOf("D", total, "totalMoney"),
            ...(withPaid ? [sumOf("E", paid, "totalMoney"), sumOf("F", total - paid, "totalMoney")] : []),
          ]
        : [null, { v: "За это время мотивашек не было", s: "subtitle" }],
    ],
  };
  if (!detailed) return [summary];

  // --- По технарям: у каждого свои мотивашки по датам и подытог. ---
  const personCols = withPaid ? 5 : 3;
  const personEnd = columnName(personCols - 1);
  const personRows: XlsxCell[][] = [
    [{ v: `Мотивашки по технарям · ${period}`, s: "title" }],
    [{ v: "Сумма, дата и причина каждой мотивашки", s: "subtitle" }],
    [],
  ];
  const personMerges = [`A1:${personEnd}1`, `A2:${personEnd}2`];
  for (const p of ranked) {
    const head = personRows.length + 1;
    personRows.push([{ v: p.name, s: "totalText" }, ...Array.from({ length: personCols - 1 }, (): XlsxCell => ({ v: "", s: "totalText" }))]);
    personMerges.push(`A${head}:${personEnd}${head}`);
    personRows.push([H("Дата"), H("Сумма"), H("Причина"), ...(withPaid ? [H("Выдано"), H("Когда выдано")] : [])]);
    const from = personRows.length + 1;
    for (const it of [...p.items].sort(byDate)) {
      const paidOn = it.paid ? almatyDate(it.paidAt) : "";
      personRows.push([
        { date: it.onDate, s: "date" },
        { v: it.amount, s: "money" },
        { v: reasonOf(it), s: "wrap" },
        ...(withPaid
          ? [it.paid ? ({ v: "Да", s: "yes" } as XlsxCell) : ({ v: "Нет", s: "no" } as XlsxCell), paidOn ? ({ date: paidOn, s: "date" } as XlsxCell) : ({ v: "", s: "center" } as XlsxCell)]
          : []),
      ]);
    }
    const to = personRows.length;
    personRows.push([
      { v: `Итого · ${p.count}`, s: "totalText" },
      { f: `SUM(B${from}:B${to})`, v: p.sum, s: "totalMoney" },
      { v: "", s: "totalText" },
      ...(withPaid ? [{ v: `выдано ${p.paid.toLocaleString("ru-RU")} ₸`, s: "totalText" } as XlsxCell, { v: "", s: "totalText" } as XlsxCell] : []),
    ]);
    personRows.push([]);
  }
  const byPerson: XlsxSheet = {
    name: "По технарям",
    widths: withPaid ? [14, 16, 50, 11, 14] : [14, 16, 56],
    merges: personMerges,
    landscape: true,
    rows: personRows,
  };

  // --- Все записи: от первой к последней. ---
  const sorted = [...items].sort(byDate);
  const listEnd = withPaid ? "G" : "E";
  const list: XlsxSheet = {
    name: "Все мотивашки",
    widths: withPaid ? [13, 26, 16, 46, 11, 14, 24] : [13, 26, 16, 50, 24],
    freezeRows: 1,
    landscape: true,
    autoFilter: sorted.length ? `A1:${listEnd}${sorted.length + 1}` : undefined,
    rows: [
      [H("Дата"), H("Технарь"), H("Сумма"), H("Причина"), ...(withPaid ? [H("Выдано"), H("Когда выдано")] : []), H("Кто записал")],
      ...sorted.map((it): XlsxCell[] => {
        const paidOn = it.paid ? almatyDate(it.paidAt) : "";
        return [
          { date: it.onDate, s: "date" },
          { v: nameOf(it.recipientUid, it.recipientName), s: "text" },
          { v: it.amount, s: "money" },
          { v: reasonOf(it), s: "wrap" },
          ...(withPaid
            ? [it.paid ? ({ v: "Да", s: "yes" } as XlsxCell) : ({ v: "Нет", s: "no" } as XlsxCell), paidOn ? ({ date: paidOn, s: "date" } as XlsxCell) : ({ v: "", s: "center" } as XlsxCell)]
            : []),
          { v: nameOf(it.createdBy, it.createdByName), s: "text" },
        ];
      }),
    ],
  };

  if (months.length < 2 || !ranked.length) return [summary, byPerson, list];

  // --- По месяцам: технарь × месяц. ---
  const totalCol = months.length + 1;
  const byMonth: XlsxSheet = {
    name: "По месяцам",
    widths: [28, ...months.map(() => 14), 16],
    freezeRows: 1,
    landscape: true,
    rows: [
      [H("Технарь"), ...months.map((m) => H(monthLabel(m))), H("Всего")],
      ...ranked.map((p, i): XlsxCell[] => [
        { v: p.name, s: "text" },
        ...months.map((m): XlsxCell => {
          const v = p.byMonth.get(m) ?? 0;
          return v ? { v, s: "money" } : { v: "", s: "money" };
        }),
        { f: `SUM(B${i + 2}:${columnName(months.length)}${i + 2})`, v: p.sum, s: "money" },
      ]),
      [
        { v: "Итого", s: "totalText" },
        ...months.map((m, i): XlsxCell => {
          const col = columnName(i + 1);
          return { f: `SUM(${col}2:${col}${ranked.length + 1})`, v: ranked.reduce((s, p) => s + (p.byMonth.get(m) ?? 0), 0), s: "totalMoney" };
        }),
        { f: `SUM(${columnName(totalCol)}2:${columnName(totalCol)}${ranked.length + 1})`, v: total, s: "totalMoney" },
      ],
    ],
  };
  return [summary, byMonth, byPerson, list];
}

export function downloadMotivationsExcel(input: MotivationsExcelInput & { suffix?: string }) {
  const suffix = input.suffix ? ` — ${input.suffix}` : "";
  const kind = input.kind === "simple" ? " (простой)" : "";
  downloadXlsx(`Мотивашки — ${periodTitle(input.months)}${suffix}${kind}.xlsx`, buildMotivationSheets(input));
}
