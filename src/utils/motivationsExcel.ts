import { columnName, downloadXlsx, type XlsxCell, type XlsxSheet } from "@/utils/xlsx";
import { monthLabel, monthOf, type Motivation } from "@/services/motivationService";

/**
 * «Мотивашки → Скачать Excel» (просьба владельца 13.12.2026: «красивые,
 * чёткие и простые данные»). Листы: «Итоги» — по строке на технаря, «Все
 * мотивашки» — по строке на запись, «По месяцам» — когда месяцев несколько.
 * Чистый модуль: ни базы, ни React.
 */

export interface MotivationsExcelInput {
  items: readonly Motivation[];
  /** Месяцы выгрузки YYYY-MM по порядку. */
  months: readonly string[];
  nameOf: (uid: string, fallback: string) => string;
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

export function buildMotivationSheets({ items, months, nameOf }: MotivationsExcelInput): XlsxSheet[] {
  const period = periodTitle(months);
  const people = new Map<string, { name: string; count: number; sum: number; paid: number; byMonth: Map<string, number> }>();
  for (const it of items) {
    const row = people.get(it.recipientUid) ?? { name: nameOf(it.recipientUid, it.recipientName), count: 0, sum: 0, paid: 0, byMonth: new Map() };
    row.count += 1;
    row.sum += it.amount;
    if (it.paid) row.paid += it.amount;
    const m = monthOf(it.onDate);
    row.byMonth.set(m, (row.byMonth.get(m) ?? 0) + it.amount);
    people.set(it.recipientUid, row);
  }
  const ranked = [...people.values()].sort((a, b) => b.sum - a.sum || a.name.localeCompare(b.name, "ru"));
  const total = ranked.reduce((s, p) => s + p.sum, 0);
  const paid = ranked.reduce((s, p) => s + p.paid, 0);

  // --- Итоги: шапка в 4-й строке, данные с 5-й. ---
  const first = 5;
  const last = first + ranked.length - 1;
  const sumOf = (col: string, v: number, s: "totalInt" | "totalMoney"): XlsxCell => ({ f: `SUM(${col}${first}:${col}${last})`, v, s });
  const summary: XlsxSheet = {
    name: "Итоги",
    widths: [6, 30, 14, 18, 18, 18],
    freezeRows: 4,
    merges: ["A1:F1", "A2:F2"],
    autoFilter: ranked.length ? `A4:F${last}` : undefined,
    rows: [
      [{ v: `Мотивашки · ${period}`, s: "title" }],
      [{ v: "Кому сколько начислено и сколько ещё отдать", s: "subtitle" }],
      [],
      [H("№"), H("Технарь"), H("Мотивашек"), H("Начислено"), H("Выдано"), H("Осталось выдать")],
      ...ranked.map((p, i): XlsxCell[] => [
        { v: i + 1, s: "center" },
        { v: p.name, s: "text" },
        { v: p.count, s: "int" },
        { v: p.sum, s: "money" },
        { v: p.paid, s: "money" },
        { f: `D${first + i}-E${first + i}`, v: p.sum - p.paid, s: "money" },
      ]),
      ranked.length
        ? [
            { v: "", s: "totalText" },
            { v: "Итого", s: "totalText" },
            sumOf("C", items.length, "totalInt"),
            sumOf("D", total, "totalMoney"),
            sumOf("E", paid, "totalMoney"),
            sumOf("F", total - paid, "totalMoney"),
          ]
        : [null, { v: "За это время мотивашек не было", s: "subtitle" }],
    ],
  };

  // --- Все записи: от первой к последней. ---
  const sorted = [...items].sort((a, b) => a.onDate.localeCompare(b.onDate) || a.createdAt - b.createdAt);
  const list: XlsxSheet = {
    name: "Все мотивашки",
    widths: [13, 26, 16, 46, 11, 14, 24],
    freezeRows: 1,
    landscape: true,
    autoFilter: sorted.length ? `A1:G${sorted.length + 1}` : undefined,
    rows: [
      [H("Дата"), H("Технарь"), H("Сумма"), H("За что"), H("Выдано"), H("Когда выдано"), H("Кто записал")],
      ...sorted.map((it): XlsxCell[] => {
        const paidOn = it.paid ? almatyDate(it.paidAt) : "";
        return [
          { date: it.onDate, s: "date" },
          { v: nameOf(it.recipientUid, it.recipientName), s: "text" },
          { v: it.amount, s: "money" },
          { v: it.note.trim(), s: "wrap" },
          it.paid ? { v: "Да", s: "yes" } : { v: "Нет", s: "no" },
          paidOn ? { date: paidOn, s: "date" } : { v: "", s: "center" },
          { v: nameOf(it.createdBy, it.createdByName), s: "text" },
        ];
      }),
    ],
  };

  if (months.length < 2 || !ranked.length) return [summary, list];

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
  return [summary, byMonth, list];
}

export function downloadMotivationsExcel(input: MotivationsExcelInput & { suffix?: string }) {
  const suffix = input.suffix ? ` — ${input.suffix}` : "";
  downloadXlsx(`Мотивашки — ${periodTitle(input.months)}${suffix}.xlsx`, buildMotivationSheets(input));
}
