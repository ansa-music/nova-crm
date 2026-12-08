/**
 * Диагностика стола — скрытая, включается адресом `?diag=table` (и живёт до
 * закрытия вкладки, sessionStorage), выключается `?diag=off` или кнопкой в
 * самой плашке. Нужна для жалоб, которые на стенде не повторяются («таблица
 * дрожит» 25.09.2026): человек открывает стол с `?diag=table`, ждёт 10 с и
 * присылает то, что скопировала кнопка «Скопировать». В базу ничего не пишет.
 *
 * Выключенная — один `if` на вызов: счётчики стоят в горячих местах (рендер
 * стола, приход строк), и в обычной работе они не должны стоить ничего.
 */

const FLAG_KEY = "nova:diag-table";
const MAX_EVENTS = 4000;

export interface DiagEvent {
  name: string;
  at: number;
  detail?: string;
}

let enabled = readFlag();
const events: DiagEvent[] = [];
const listeners = new Set<() => void>();

function readFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const param = new URLSearchParams(window.location.search).get("diag");
    if (param === "table") window.sessionStorage.setItem(FLAG_KEY, "1");
    if (param === "off") window.sessionStorage.removeItem(FLAG_KEY);
    return window.sessionStorage.getItem(FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

export function isTableDiagEnabled(): boolean {
  return enabled;
}

/** Адрес с `?diag=` пришёл уже в открытой вкладке (переход внутри сайта). */
export function syncTableDiagFlag(param: string | null) {
  if (param !== "table" && param !== "off") return;
  const next = param === "table";
  try {
    if (next) window.sessionStorage.setItem(FLAG_KEY, "1");
    else window.sessionStorage.removeItem(FLAG_KEY);
  } catch {
    /* без sessionStorage — только на эту загрузку */
  }
  if (next === enabled) return;
  enabled = next;
  events.length = 0;
  listeners.forEach((fn) => fn());
}

export function disableTableDiag() {
  syncTableDiagFlag("off");
}

export function subscribeTableDiag(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function tableDiagEnabledSnapshot(): boolean {
  return enabled;
}

/** Отметить событие. Выключенная диагностика — ничего не делает. */
export function diag(name: string, detail?: string) {
  if (!enabled) return;
  const at = Date.now();
  push(name, at, detail);
  if (name === "rows:data") pairRingWithRows(at);
}

function push(name: string, at: number, detail?: string) {
  events.push({ name, at, detail: detail ? detail.slice(0, 160) : undefined });
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
}

export function clearTableDiag() {
  events.length = 0;
  ringMark = null;
}

// ---------------------------------------------------------------------------
// Звонки (PLAN.md, B2): сколько пришло и от кого — `ring:rows:client`,
// `ring:rows:db`, `ring:topic:…` (`db-dup` — звонок базы о своей записи,
// пропущен), и «звонок → строки на экране»: от прихода звонка стола до
// ближайшего `rows:data` (usePageRows отдал строки). Пара приблизительная:
// звонок по другой вкладке или без перемен строк не даёт `rows:data`, и тогда
// ждём не дольше RING_PAIR_MS — дальше считаем, что звонок ничего не показал.
// ---------------------------------------------------------------------------

/** Дольше этого «звонок → строки» не связываем. */
const RING_PAIR_MS = 5000;
export const RING_LATENCY_EVENT = "ring→rows";

let ringMark: { at: number; source: string } | null = null;

export type RingSource = "client" | "db" | "db-dup";

/** Пришёл звонок (`kind` — стол или тема). Выключенная диагностика — ничего. */
export function diagRing(kind: "rows" | "topic", source: RingSource, detail?: string) {
  if (!enabled) return;
  const at = Date.now();
  push(`ring:${kind}:${source}`, at, detail);
  if (kind === "rows" && (!ringMark || at - ringMark.at > RING_PAIR_MS)) ringMark = { at, source };
}

function pairRingWithRows(at: number) {
  const mark = ringMark;
  if (!mark) return;
  ringMark = null;
  const ms = at - mark.at;
  if (ms > RING_PAIR_MS) return;
  push(RING_LATENCY_EVENT, at, `${ms} ms ${mark.source}`);
}

export interface RingLatencyStats {
  count: number;
  medianMs: number | null;
  maxMs: number | null;
  /** Звонков стола и тем за окно: от клиента / от базы / звонок базы о своей записи. */
  rings: { client: number; db: number; dbDup: number };
}

/** «Звонок → строки на экране» и звонки по источнику за последние `windowMs`. */
export function ringLatencyStats(windowMs: number, now = Date.now()): RingLatencyStats {
  const from = now - windowMs;
  const values: number[] = [];
  const rings = { client: 0, db: 0, dbDup: 0 };
  for (const event of events) {
    if (event.at < from) continue;
    if (event.name === RING_LATENCY_EVENT) {
      const ms = Number.parseInt(event.detail ?? "", 10);
      if (Number.isFinite(ms)) values.push(ms);
    } else if (event.name.startsWith("ring:")) {
      if (event.name.endsWith(":db-dup")) rings.dbDup += 1;
      else if (event.name.endsWith(":db")) rings.db += 1;
      else if (event.name.endsWith(":client")) rings.client += 1;
    }
  }
  values.sort((x, y) => x - y);
  return {
    count: values.length,
    medianMs: values.length ? values[Math.floor((values.length - 1) / 2)] : null,
    maxMs: values.length ? values[values.length - 1] : null,
    rings,
  };
}

export interface DiagSummary {
  name: string;
  count: number;
  /** Последние подробности (до трёх, самые свежие последними). */
  details: string[];
}

/** Счётчики за последние `windowMs`, самые частые — первыми. */
export function summarizeTableDiag(windowMs: number, now = Date.now()): DiagSummary[] {
  const from = now - windowMs;
  const byName = new Map<string, DiagSummary>();
  for (const event of events) {
    if (event.at < from) continue;
    const entry = byName.get(event.name) ?? { name: event.name, count: 0, details: [] };
    entry.count += 1;
    if (event.detail) {
      entry.details.push(event.detail);
      if (entry.details.length > 3) entry.details.shift();
    }
    byName.set(event.name, entry);
  }
  return [...byName.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
