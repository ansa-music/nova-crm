import { useEffect, useSyncExternalStore } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";

/**
 * Кому отдать открытый заказ — решает Owner до броска (SQL 20261077).
 * Модуль грузится только у Owner (вместе с `OwnerPickButton`), база отвечает
 * только ему. `list` — короткий список людей, `picks` — {заказ: uid}.
 */
export interface RandomPicks {
  list: string[];
  picks: Record<string, string>;
}

export type RandomPicksState = { status: "loading" | "ready" | "missing" | "error"; data: RandomPicks };

const EMPTY: RandomPicksState = { status: "loading", data: { list: [], picks: {} } };
const states = new Map<string, RandomPicksState>();
const listeners = new Set<() => void>();
/** Номер последнего запроса: опоздавший ответ не перебивает свежий. */
let run = 0;

function put(ws: string, state: RandomPicksState) {
  states.set(ws, state);
  for (const l of listeners) l();
}

function clean(raw: unknown): RandomPicks {
  const row = (raw ?? {}) as { list?: unknown; picks?: unknown };
  const picks: Record<string, string> = {};
  if (row.picks && typeof row.picks === "object") {
    for (const [id, uid] of Object.entries(row.picks as Record<string, unknown>)) if (typeof uid === "string") picks[id] = uid;
  }
  return { list: Array.isArray(row.list) ? row.list.filter((u): u is string => typeof u === "string") : [], picks };
}

async function call(ws: string, fn: string, args: Record<string, unknown>): Promise<void> {
  const mine = ++run;
  const { data, error } = await supabaseRows.rpc(fn, { p_workspace: ws, ...args });
  if (error) throw error;
  if (mine === run) put(ws, { status: "ready", data: clean(data) });
}

export async function loadRandomPicks(ws: string): Promise<void> {
  try {
    await call(ws, "random_picks_get", {});
  } catch (error) {
    put(ws, { status: isSbMissingError(error) ? "missing" : "error", data: states.get(ws)?.data ?? EMPTY.data });
  }
}

/** `uid: null` — крутить как обычно. */
export function setRandomPick(ws: string, orderId: string, uid: string | null): Promise<void> {
  return call(ws, "random_picks_set", { p_order_id: orderId, p_uid: uid });
}

export function setRandomPickList(ws: string, uids: string[]): Promise<void> {
  return call(ws, "random_pick_list_set", { p_uids: uids });
}

export function useRandomPicks(ws: string): RandomPicksState {
  useEffect(() => {
    if (states.has(ws)) return;
    states.set(ws, EMPTY);
    void loadRandomPicks(ws);
  }, [ws]);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => states.get(ws) ?? EMPTY
  );
}
