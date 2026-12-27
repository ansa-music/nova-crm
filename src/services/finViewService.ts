import { useEffect, useSyncExternalStore } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import type { DeskOriginalKind } from "@/utils/deskOriginal";

/**
 * Раздел «Финстолы»: чьи «Финстолы» открыты МНЕ (SQL 20261081). Кому не
 * открыто, база отвечает одно и то же «нет» — и меню, и страница молчат.
 * Один крошечный запрос на вкладку; вернулись на неё через 5 минут — ещё один.
 */
export interface FinViewDesk {
  page: string;
  uid: string;
  kind: DeskOriginalKind;
}

export interface FinView {
  status: "loading" | "ready" | "error";
  on: boolean;
  desks: FinViewDesk[];
}

const IDLE: FinView = { status: "loading", on: false, desks: [] };
const RECHECK_MS = 5 * 60_000;

interface Entry {
  ws: string;
  view: FinView;
  users: number;
  at: number;
  inflight: Promise<void> | null;
}

/** Ключ — с uid: вошли под другим человеком в той же вкладке — чужой ответ ему не достанется. */
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function entryOf(uid: string, ws: string): Entry {
  const key = `${uid}|${ws}`;
  let entry = entries.get(key);
  if (!entry) {
    entry = { ws, view: IDLE, users: 0, at: 0, inflight: null };
    entries.set(key, entry);
  }
  return entry;
}

export function parseFinView(raw: unknown): FinView {
  const row = (raw ?? {}) as { on?: unknown; desks?: unknown };
  const desks: FinViewDesk[] = [];
  if (row.on === true && Array.isArray(row.desks)) {
    for (const d of row.desks as Array<Record<string, unknown> | null>) {
      if (typeof d?.page === "string" && typeof d.uid === "string") desks.push({ page: d.page, uid: d.uid, kind: d.kind === "os" ? "os" : "tech" });
    }
  }
  return { status: "ready", on: row.on === true, desks };
}

function put(entry: Entry, view: FinView) {
  // Ответ тот же — меню не перерисовываем.
  if (JSON.stringify(view) === JSON.stringify(entry.view)) return;
  entry.view = view;
  for (const l of [...listeners]) l();
}

function load(entry: Entry): Promise<void> {
  entry.inflight ??= (async () => {
    try {
      const { data, error } = await supabaseRows.rpc("fin_view_desks", { p_workspace: entry.ws });
      if (error) throw error;
      put(entry, parseFinView(data));
    } catch (error) {
      if (isSbMissingError(error)) put(entry, { status: "ready", on: false, desks: [] });
      // Обрыв связи: уже открытый раздел из меню не пропадает.
      else if (entry.view.status !== "ready") put(entry, { ...IDLE, status: "error" });
    } finally {
      entry.at = Date.now();
      entry.inflight = null;
    }
  })();
  return entry.inflight;
}

let bound = false;
function bindReturn() {
  if (bound || typeof document === "undefined") return;
  bound = true;
  const onBack = () => {
    if (document.visibilityState !== "visible") return;
    for (const entry of entries.values()) if (entry.users > 0 && Date.now() - entry.at > RECHECK_MS) void load(entry);
  };
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFinView(uid: string | null | undefined, ws: string | null | undefined, enabled: boolean): FinView {
  useEffect(() => {
    if (!uid || !ws || !enabled) return;
    const entry = entryOf(uid, ws);
    entry.users += 1;
    bindReturn();
    if (entry.at === 0 || entry.view.status === "error") void load(entry);
    return () => {
      entry.users -= 1;
    };
  }, [uid, ws, enabled]);
  return useSyncExternalStore(subscribe, () => (uid && ws && enabled ? entryOf(uid, ws).view : IDLE));
}

export function refreshFinView(uid: string, ws: string): Promise<void> {
  return load(entryOf(uid, ws));
}

/** Owner смотрит сайт под другой ролью — раздела у него нет, как и у той роли. */
export function finViewShown(view: FinView, who: { realRole: string; actsAsOwner: boolean }): boolean {
  return view.on && (who.actsAsOwner || who.realRole !== "owner");
}
