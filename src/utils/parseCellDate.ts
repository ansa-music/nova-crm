import { almatyNoonMillis, formatOrderDate, ymdPartsInTimeZone } from "@/utils/date";

/**
 * Дата ячейки ↔ текст. В базе дата — миллисекунды (полдень того дня по часам
 * компании), а человек вставляет её из Excel, Google Sheets и другого стола
 * текстом. Чистый модуль: таблица, буфер и карточка читают одно и то же.
 */

/** По первым трём буквам: «окт», «окт.», «октября». Май — «май» и «мая». */
const MONTH_PREFIXES = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

/** «12:30» или «12:30:00» после даты — Excel отдаёт её вместе со временем. */
const TIME_TAIL = "(?:[ T,]+\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?Z?)?";
const DAY_FIRST_RE = new RegExp(`^(\\d{1,2})\\s*[./-]\\s*(\\d{1,2})\\s*[./-]\\s*(\\d{4}|\\d{2})(?:\\s*г\\.?)?${TIME_TAIL}$`, "i");
const ISO_RE = new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})${TIME_TAIL}$`, "i");
const WORD_MONTH_RE = /^(\d{1,2})\s+([а-яё]{3,})\.?\s+(\d{4})(?:\s*г\.?)?$/i;
const MILLIS_RE = /^\d{12,13}$/;

/** Полдень дня по часам компании; нет такого дня (31.02) — null. */
function noonOf(year: number, month: number, day: number): number | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  const ms = almatyNoonMillis(year, month - 1, day);
  return Number.isFinite(ms) ? ms : null;
}

/** Текст → миллисекунды полудня этого дня. null — это не дата. */
export function parseCellDate(raw: string): number | null {
  const text = raw.replace(/\u00a0/g, " ").trim();
  if (!text) return null;
  if (MILLIS_RE.test(text)) {
    const day = ymdPartsInTimeZone(Number(text));
    return noonOf(day.year, day.month + 1, day.day);
  }
  const iso = ISO_RE.exec(text);
  if (iso) return noonOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dots = DAY_FIRST_RE.exec(text);
  if (dots) {
    const year = dots[3].length === 2 ? 2000 + Number(dots[3]) : Number(dots[3]);
    return noonOf(year, Number(dots[2]), Number(dots[1]));
  }
  const words = WORD_MONTH_RE.exec(text);
  if (words) {
    const prefix = words[2].toLowerCase().slice(0, 3).replace("мая", "май");
    const month = MONTH_PREFIXES.indexOf(prefix) + 1;
    return month > 0 ? noonOf(Number(words[3]), month, Number(words[1])) : null;
  }
  return null;
}

/** Дата ячейки для чужой таблицы — «15.10.2026»; не дата — как есть. */
export function cellDateForExport(raw: string): string {
  const ms = parseCellDate(raw);
  if (ms === null) return raw;
  const { year, month, day } = ymdPartsInTimeZone(ms);
  return `${String(day).padStart(2, "0")}.${String(month + 1).padStart(2, "0")}.${year}`;
}

/**
 * Дата ячейки для показа. Текст, который датой не стал (вставляли раньше),
 * показываем как есть: иначе он читался бы сегодняшним днём.
 */
export function cellDateLabel(raw: string): string {
  if (!raw) return "";
  const ms = Number(raw);
  return Number.isFinite(ms) && ms > 0 ? formatOrderDate(ms) : raw;
}
