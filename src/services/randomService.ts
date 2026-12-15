import { useEffect, useState, useSyncExternalStore } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { OrderAlreadyIssuedError } from "@/services/orderService";
import { ringTopic } from "@/services/sb/topicDoorbell";
import { updateRandomSettings } from "@/services/workspaceService";
import { randomSettingsKey, sanitizeRandomSettings, type RandomSettings } from "@/types/randomSettings";
import { sanitizeRandomRules, type RandomRules } from "@/types/randomRules";

/**
 * «Рандом» на сервере (03.10.2026, SQL 20261044_random_server.sql).
 *
 * Просьба Nurba: шансы — «только у Owner, никто другой не должен про них
 * знать», а барабан — «все видят, если на сайте; кто не на сайте, не видят».
 *
 * - Шансы лежат в Supabase `random_settings`; читает и пишет только Owner
 *   (`random_settings_get/set`). Раньше было поле `workspace.randomSettings`,
 *   которое читали все участники: сессия Owner переносит его сюда и стирает
 *   (`useRandomSettings`, один раз).
 * - Бросок делает база (`random_draw`): выдающий присылает пул и сумму чека,
 *   победителя база выбирает по скрытым шансам и пишет «спин». Нет функции
 *   (SQL не накатан) — `null`, и окно крутит поровну, как раньше.
 * - После броска — звонок `nova:{ws}:wheel` без данных. Открытые вкладки
 *   спрашивают последний спин (`random_spin_latest`) и показывают барабан,
 *   только если ему меньше 15 секунд по часам базы (`useLiveWheel`).
 */

export const WHEEL_TOPIC = (ws: string) => `nova:${ws}:wheel`;
export const WHEEL_FRESH_MS = 15_000;

// ---------------------------------------------------------------- шансы (Owner)

export type RandomSettingsStatus = "idle" | "loading" | "ready" | "missing" | "error";

export interface RandomSettingsSnapshot {
  status: RandomSettingsStatus;
  data: RandomSettings;
}

const IDLE: RandomSettingsSnapshot = { status: "idle", data: {} };
const STALE_MS = 2 * 60_000;

interface Entry {
  snap: RandomSettingsSnapshot;
  loadedAt: number;
  inflight: Promise<void> | null;
  migrated: boolean;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function entryOf(ws: string): Entry {
  let entry = entries.get(ws);
  if (!entry) {
    entry = { snap: IDLE, loadedAt: 0, inflight: null, migrated: false };
    entries.set(ws, entry);
  }
  return entry;
}

function setSnap(ws: string, snap: RandomSettingsSnapshot) {
  entryOf(ws).snap = snap;
  for (const l of listeners) l();
}

function errorText(error: { code?: string; message?: string } | null | undefined, fallback: string): string {
  if (!error) return fallback;
  if (isSbMissingError(error)) return "Шансы ещё не включены в базе — обновите SQL.";
  if (error.code === "42501") return "Шансы «Фортуны» видит и правит только Owner.";
  return error.message || fallback;
}

/**
 * Перенос старого поля `workspace.randomSettings` (его читали все) в закрытую
 * таблицу и стирание поля. Один раз на вкладку, только у Owner.
 */
async function migrateLegacy(ws: string, legacy: RandomSettings | null | undefined, exists: boolean) {
  const entry = entryOf(ws);
  if (entry.migrated || legacy === undefined || legacy === null) return;
  entry.migrated = true;
  try {
    const clean = sanitizeRandomSettings(legacy);
    if (!exists && Object.keys(clean).length > 0) {
      const { error } = await supabaseRows.rpc("random_settings_set", { p_workspace: ws, p_data: clean });
      if (error) throw error;
      setSnap(ws, { status: "ready", data: clean });
    }
    await updateRandomSettings(ws, {});
  } catch (error) {
    entry.migrated = false;
    console.warn("[random] legacy settings move failed", error);
  }
}

function load(ws: string, legacy: RandomSettings | null | undefined): Promise<void> {
  const entry = entryOf(ws);
  if (entry.inflight) return entry.inflight;
  if (entry.snap.status === "idle") setSnap(ws, { status: "loading", data: {} });
  entry.inflight = (async () => {
    try {
      const { data, error } = await supabaseRows.rpc("random_settings_get", { p_workspace: ws });
      if (error) {
        const missing = isSbMissingError(error);
        if (!missing) console.warn("[random] settings read failed", error);
        setSnap(ws, { status: missing ? "missing" : "error", data: entry.snap.data });
        return;
      }
      const row = (data ?? {}) as { data?: RandomSettings; exists?: boolean };
      entry.loadedAt = Date.now();
      setSnap(ws, { status: "ready", data: sanitizeRandomSettings(row.data) });
      void migrateLegacy(ws, legacy, Boolean(row.exists));
    } catch (error) {
      console.warn("[random] settings read failed", error);
      setSnap(ws, { status: "error", data: entry.snap.data });
    } finally {
      entry.inflight = null;
    }
  })();
  return entry.inflight;
}

/**
 * Шансы «Рандома» — только для Owner (`enabled = actsAsOwner`). `legacy` —
 * старое поле из документа workspace: если оно есть, переносится и стирается.
 */
export function useRandomSettings(
  ws: string | null | undefined,
  enabled: boolean,
  legacy?: RandomSettings | null
): RandomSettingsSnapshot {
  const active = Boolean(ws && enabled);
  const legacyKey = legacy ? randomSettingsKey(legacy) : "";
  useEffect(() => {
    if (!ws || !enabled) return;
    const entry = entryOf(ws);
    if (entry.snap.status === "idle" || entry.snap.status === "error" || Date.now() - entry.loadedAt > STALE_MS) {
      void load(ws, legacy);
    } else if (legacy) {
      void migrateLegacy(ws, legacy, true);
    }
    // legacy сравниваем по подписи — объект пересобирается на каждый снимок.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, enabled, legacyKey]);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (active && ws ? entryOf(ws).snap : IDLE)
  );
}

export async function saveRandomSettings(ws: string, settings: RandomSettings): Promise<RandomSettings> {
  const clean = sanitizeRandomSettings(settings);
  const { error } = await supabaseRows.rpc("random_settings_set", { p_workspace: ws, p_data: clean });
  if (error) throw new Error(errorText(error, "Не удалось сохранить шансы"));
  entryOf(ws).loadedAt = Date.now();
  setSnap(ws, { status: "ready", data: clean });
  bumpChances();
  return clean;
}

// ---------------------------------------------------------------- бросок

export interface DrawPoolEntry {
  uid: string;
  name: string;
  /** Заказов за текущий период — для «меньше заказов — выше шанс». */
  count: number;
  /** Заказов «в работе» сейчас — правило «меньше в работе» (SQL 20261062; старая база не читает). */
  busy?: number;
}

export class RandomNoWinnerError extends Error {}

/** Спины, которые крутила ЭТА вкладка: свой звонок её барабан второй раз не открывает. */
const ownSpins = new Set<string>();
export function isOwnSpin(id: string): boolean {
  return ownSpins.has(id);
}

/**
 * Бросок на сервере. `null` — функции в базе нет (SQL не накатан): крутим
 * поровну в браузере, как раньше.
 *
 * С SQL 20261058 бросок по заказу из `work_orders` сразу и ВЫДАЁТ его
 * победителю (одна транзакция, строка заказа под замком): `assigned: true`.
 * Заказ уже выдан/отменён — OrderAlreadyIssuedError «Заказ уже выдан: <имя>».
 * `reassignFrom` — «Переназначить»: заказ выдан именно этому uid
 * (`random_redraw`; нет функции — прежний `random_draw`).
 */
export async function drawOnServer(args: {
  ws: string;
  orderId: string | null;
  title: string;
  pool: DrawPoolEntry[];
  checkTotal: number | null;
  byName: string;
  reassignFrom?: string | null;
}): Promise<{ spinId: string; winnerUid: string; assigned: boolean } | null> {
  const common = {
    p_workspace: args.ws,
    p_order_id: args.orderId,
    p_title: args.title,
    p_pool: args.pool.map((p) => ({ uid: p.uid, name: p.name, count: p.count, busy: p.busy ?? 0 })),
    p_check: args.checkTotal && args.checkTotal > 0 ? args.checkTotal : null,
    p_by_name: args.byName,
  };
  let { data, error } =
    args.reassignFrom && args.orderId
      ? await supabaseRows.rpc("random_redraw", { ...common, p_from_uid: args.reassignFrom })
      : await supabaseRows.rpc("random_draw", common);
  // Нет random_redraw (SQL старее 20261058) — старый random_draw заказ не
  // проверяет и не выдаёт: выдачу с переназначением пишет клиент.
  if (error && args.reassignFrom && isSbMissingError(error)) {
    ({ data, error } = await supabaseRows.rpc("random_draw", common));
  }
  if (error) {
    // Нет функции (SQL не накатан) или компания без копии прав в Supabase
    // (строки в Firestore) — крутим поровну в браузере, как раньше.
    if (isSbMissingError(error) || (error.message ?? "").includes("не участник workspace")) return null;
    if (error.code === "NV410") throw new OrderAlreadyIssuedError(error.message?.trim() || "Заказ уже выдан");
    if (error.code === "P0002") throw new Error("Заказа уже нет — обновите страницу");
    const text = `${error.message ?? ""} ${(error as { hint?: string }).hint ?? ""}`;
    // Owner видит настоящую причину; остальным база отвечает нейтрально
    // (hint unavailable — и «все ×0», и частые броски): по тексту не понять,
    // что кого-то исключили.
    if (text.includes("all_zero") || text.includes("некому выпасть")) {
      throw new RandomNoWinnerError("Выпасть некому: у всех в барабане шанс ×0 — выдайте заказ вручную");
    }
    if (text.includes("unavailable")) {
      throw new RandomNoWinnerError("«Фортуна» сейчас не сработала — выдайте заказ вручную или попробуйте позже");
    }
    throw new Error(errorText(error, "Не удалось крутить барабан"));
  }
  const row = (data ?? {}) as { id?: unknown; winner?: unknown; assigned?: unknown };
  if (typeof row.id !== "string" || typeof row.winner !== "string") throw new Error("База не вернула победителя");
  ownSpins.add(row.id);
  return { spinId: row.id, winnerUid: row.winner, assigned: row.assigned === true };
}

/** Позвать всех, у кого открыт сайт, посмотреть на барабан. */
export function announceSpin(ws: string) {
  ringTopic(WHEEL_TOPIC(ws));
}

// ---------------------------------------------------------------- смотреть чужой спин

export interface LiveSpin {
  id: string;
  orderId: string | null;
  title: string;
  pool: { uid: string; name: string }[];
  winnerUid: string;
  byUid: string | null;
  byName: string;
  ageMs: number;
}

export function parseSpin(raw: unknown): LiveSpin | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.winner !== "string" || !Array.isArray(r.pool)) return null;
  const pool = r.pool
    .map((p) => (p && typeof p === "object" ? (p as Record<string, unknown>) : null))
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p.uid === "string"))
    .map((p) => ({ uid: String(p.uid), name: typeof p.name === "string" ? p.name : "" }));
  if (pool.length === 0) return null;
  return {
    id: r.id,
    orderId: typeof r.orderId === "string" ? r.orderId : null,
    title: typeof r.title === "string" ? r.title : "",
    pool,
    winnerUid: r.winner,
    byUid: typeof r.byUid === "string" ? r.byUid : null,
    byName: typeof r.byName === "string" ? r.byName : "",
    ageMs: typeof r.ageMs === "number" ? r.ageMs : Number(r.ageMs ?? Infinity),
  };
}

export async function fetchLatestSpin(ws: string): Promise<LiveSpin | null> {
  const { data, error } = await supabaseRows.rpc("random_spin_latest", { p_workspace: ws });
  if (error) {
    if (!isSbMissingError(error)) console.warn("[random] spin read failed", error);
    return null;
  }
  return parseSpin(data);
}

// ---------------------------------------------------------------- правила (Owner + руководство)

/**
 * Правила-параметры шансов (SQL 20261062, `random_rules`): читают и пишут
 * Owner, Тимлид, Тимлид+. В ответе только правила — ни людей, ни весов.
 * `missing` — функции в базе нет (SQL не накатан): панель так и говорит.
 */
export interface RandomRulesSnapshot {
  status: RandomSettingsStatus;
  data: RandomRules;
}

const RULES_IDLE: RandomRulesSnapshot = { status: "idle", data: {} };
const rulesEntries = new Map<string, { snap: RandomRulesSnapshot; loadedAt: number; inflight: Promise<void> | null }>();

function rulesEntryOf(ws: string) {
  let entry = rulesEntries.get(ws);
  if (!entry) {
    entry = { snap: RULES_IDLE, loadedAt: 0, inflight: null };
    rulesEntries.set(ws, entry);
  }
  return entry;
}

function setRulesSnap(ws: string, snap: RandomRulesSnapshot) {
  rulesEntryOf(ws).snap = snap;
  for (const l of listeners) l();
}

function loadRules(ws: string): Promise<void> {
  const entry = rulesEntryOf(ws);
  if (entry.inflight) return entry.inflight;
  if (entry.snap.status === "idle") setRulesSnap(ws, { status: "loading", data: {} });
  entry.inflight = (async () => {
    try {
      const { data, error } = await supabaseRows.rpc("random_rules_get", { p_workspace: ws });
      if (error) {
        const missing = isSbMissingError(error);
        if (!missing) console.warn("[random] rules read failed", error);
        setRulesSnap(ws, { status: missing ? "missing" : "error", data: entry.snap.data });
        return;
      }
      entry.loadedAt = Date.now();
      setRulesSnap(ws, { status: "ready", data: sanitizeRandomRules((data as { data?: unknown } | null)?.data) });
    } catch (error) {
      console.warn("[random] rules read failed", error);
      setRulesSnap(ws, { status: "error", data: entry.snap.data });
    } finally {
      entry.inflight = null;
    }
  })();
  return entry.inflight;
}

/** Правила шансов — только Owner и руководство (`enabled`). */
export function useRandomRules(ws: string | null | undefined, enabled: boolean): RandomRulesSnapshot {
  const active = Boolean(ws && enabled);
  useEffect(() => {
    if (!ws || !enabled) return;
    const entry = rulesEntryOf(ws);
    if (entry.snap.status === "idle" || entry.snap.status === "error" || Date.now() - entry.loadedAt > STALE_MS) void loadRules(ws);
  }, [ws, enabled]);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (active && ws ? rulesEntryOf(ws).snap : RULES_IDLE)
  );
}

export async function saveRandomRules(ws: string, rules: RandomRules): Promise<RandomRules> {
  const clean = sanitizeRandomRules(rules);
  const { data, error } = await supabaseRows.rpc("random_rules_set", { p_workspace: ws, p_data: clean });
  if (error) {
    if (isSbMissingError(error)) throw new Error("Правила шансов ещё не включены в базе — обновите SQL.");
    if (error.code === "42501") throw new Error("Правила шансов меняют Owner и руководство.");
    throw new Error(error.message || "Не удалось сохранить правила");
  }
  const saved = sanitizeRandomRules((data as { data?: unknown } | null)?.data ?? clean);
  rulesEntryOf(ws).loadedAt = Date.now();
  setRulesSnap(ws, { status: "ready", data: saved });
  // Проценты Owner зависят от правил — пересчитать.
  chanceEpoch += 1;
  for (const l of listeners) l();
  return saved;
}

// ---------------------------------------------------------------- проценты (ТОЛЬКО Owner)

export interface ServerChance {
  uid: string;
  /** Итоговый процент (0…100, десятые). */
  percent: number;
  /** Ручной вес Owner с группой чека и коэффициентом — до правил. */
  base: number;
  /** Какие правила сработали у этого человека. */
  rules: string[];
}

/** Растёт при сохранении шансов или правил — хуки процентов перечитывают. */
let chanceEpoch = 0;
export function bumpChances() {
  chanceEpoch += 1;
  for (const l of listeners) l();
}

/**
 * Настоящие проценты пула из базы (`random_chances`, только Owner) — та же
 * формула, по которой база крутит, с правилами и суммами из выданных
 * заказов. `null` — функции нет (SQL старее 20261062) или отказ: окно
 * берёт прежний расчёт в браузере.
 */
export async function fetchServerChances(
  ws: string,
  pool: DrawPoolEntry[],
  checkTotal: number | null
): Promise<Map<string, ServerChance> | null> {
  if (pool.length === 0) return new Map();
  const { data, error } = await supabaseRows.rpc("random_chances", {
    p_workspace: ws,
    p_pool: pool.slice(0, 50).map((p) => ({ uid: p.uid, name: p.name, count: p.count, busy: p.busy ?? 0 })),
    p_check: checkTotal && checkTotal > 0 ? checkTotal : null,
  });
  if (error || !Array.isArray(data)) {
    if (error && !isSbMissingError(error) && error.code !== "42501") console.warn("[random] chances read failed", error);
    return null;
  }
  const out = new Map<string, ServerChance>();
  for (const raw of data as Record<string, unknown>[]) {
    if (!raw || typeof raw.uid !== "string") continue;
    out.set(raw.uid, {
      uid: raw.uid,
      percent: Number(raw.percent) || 0,
      base: Number(raw.base) || 0,
      rules: Array.isArray(raw.rules) ? raw.rules.filter((r): r is string => typeof r === "string") : [],
    });
  }
  return out;
}

/**
 * Проценты пула у Owner — из базы, с перечитыванием при смене состава,
 * суммы чека, шансов или правил. Не Owner — всегда `null` и НИКАКОГО запроса.
 */
export function useServerChances(
  ws: string | null | undefined,
  enabled: boolean,
  pool: DrawPoolEntry[],
  checkTotal: number | null
): Map<string, ServerChance> | null {
  const epoch = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => chanceEpoch
  );
  const key = enabled && ws ? JSON.stringify([ws, checkTotal ?? null, pool.map((p) => [p.uid, p.count, p.busy ?? 0])]) : "";
  const [state, setState] = useState<{ key: string; epoch: number; data: Map<string, ServerChance> | null } | null>(null);
  useEffect(() => {
    if (!key || !ws) return;
    let alive = true;
    void fetchServerChances(ws, pool, checkTotal).then((data) => {
      if (alive) setState({ key, epoch, data });
    });
    return () => {
      alive = false;
    };
    // pool и checkTotal входят в key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, epoch]);
  if (!key || !state || state.key !== key) return null;
  return state.data;
}

// ---------------------------------------------------------------- тайные запреты

/**
 * Тайные запреты «Фортуны» (SQL `20261067_random_blocks.sql`, только Owner):
 * `{автор заказа: [кому заказы этого автора не выпадают]}`. Бросок в базе
 * ставит таким вес 0; отклик, колесо и ответ броска — как обычно.
 */
export type RandomBlocks = Record<string, string[]>;

export function cleanRandomBlocks(raw: unknown): RandomBlocks {
  const out: RandomBlocks = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [author, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const uids = [...new Set(list.filter((u): u is string => typeof u === "string" && u.length > 0 && u !== author))];
    if (uids.length > 0) out[author] = uids;
  }
  return out;
}

export type RandomBlocksState =
  | { status: "loading" }
  | { status: "ready"; data: RandomBlocks }
  | { status: "missing" }
  | { status: "error"; message: string };

export function useRandomBlocks(ws: string | null | undefined, enabled: boolean) {
  const [state, setState] = useState<RandomBlocksState>({ status: "loading" });
  useEffect(() => {
    if (!ws || !enabled) return;
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      const { data, error } = await supabaseRows.rpc("random_blocks_get", { p_workspace: ws });
      if (cancelled) return;
      if (error) {
        setState(isSbMissingError(error) ? { status: "missing" } : { status: "error", message: errorText(error, "Не удалось загрузить запреты") });
        return;
      }
      setState({ status: "ready", data: cleanRandomBlocks(data) });
    })();
    return () => {
      cancelled = true;
    };
  }, [ws, enabled]);
  return [state, setState] as const;
}

export async function saveRandomBlocks(ws: string, blocks: RandomBlocks): Promise<RandomBlocks> {
  const { data, error } = await supabaseRows.rpc("random_blocks_set", { p_workspace: ws, p_data: cleanRandomBlocks(blocks) });
  if (error) throw new Error(errorText(error, "Не удалось сохранить запрет"));
  return cleanRandomBlocks(data);
}
