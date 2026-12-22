import { useEffect, useSyncExternalStore } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { osSheetTopic } from "@/services/osSheetService";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { listenTopic, ringTopic } from "@/services/sb/topicDoorbell";
import {
  DESK_ORIGINAL_IDLE as IDLE,
  applyDeskOriginal,
  parseSheetNames,
  type DeskOriginalKind,
  type DeskOriginalState,
  type SheetName,
} from "@/utils/deskOriginal";

/**
 * «Оригинал» на столе (23.12.2026, SQL 20261070_desk_original.sql): копия
 * Google-таблицы ОС, где видны только заказы человека этого стола. ТОЛЬКО
 * ЧТЕНИЕ: функций записи в таблицу здесь нет и быть не должно.
 *
 * Пока человек в обычном виде, стол один раз спрашивает «есть ли что
 * показать» (без строк) — от ответа зависит кнопка. Открыл «Оригинал» —
 * читаются листы; дальше запрос несёт отпечаток прошлого ответа, и пока в
 * таблице ничего не сменилось, база отвечает «то же самое». Живость — звонок
 * «Таблицы ОС» и опрос раз в 20 с, пока вид открыт и на виду. Вид закрыт —
 * вопрос о кнопке раз в 5 минут: Owner мог включить «Оригинал» или выключить.
 *
 * Ключ состояния — с uid: вышли и вошли под другим человеком в той же вкладке
 * — прежние листы ему не достанутся.
 */

const POLL_MS = 20_000;
const STALE_MS = 20_000;
/** «Есть ли что показать» — не чаще; после сбоя — через минуту. */
const PROBE_MS = 5 * 60_000;
const RETRY_MS = 60_000;

interface Entry {
  ws: string;
  page: string;
  state: DeskOriginalState;
  inflight: Promise<void> | null;
  again: boolean;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function entryOf(uid: string, ws: string, page: string): Entry {
  const key = `${uid}|${ws}|${page}`;
  let entry = entries.get(key);
  if (!entry) {
    entry = { ws, page, state: IDLE, inflight: null, again: false };
    entries.set(key, entry);
  }
  return entry;
}

function setState(entry: Entry, state: DeskOriginalState) {
  entry.state = state;
  for (const listener of [...listeners]) listener();
}

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

function load(entry: Entry, rows: boolean): Promise<void> {
  if (entry.inflight) {
    // Уже читаем: после — ещё раз (открыли вид, пока шёл вопрос о кнопке, или позвонили).
    if (rows) entry.again = true;
    return entry.inflight;
  }
  if (entry.state.status === "idle" || entry.state.status === "error") setState(entry, { ...entry.state, status: "loading" });
  entry.inflight = (async () => {
    try {
      const { data, error } = await supabaseRows.rpc("os_sheet_mine", {
        p_workspace: entry.ws,
        p_page: entry.page,
        p_stamp: rows && entry.state.tabs ? entry.state.stamp : null,
        p_rows: rows,
      });
      if (error) throw error;
      setState(entry, applyDeskOriginal(entry.state, data));
    } catch (error) {
      const missing = isSbMissingError(error);
      if (!missing) console.warn("[desk-original] read failed", error);
      const checkedAt = missing || rows ? Date.now() : Date.now() - PROBE_MS + RETRY_MS;
      // Листы уже на экране — оставляем их и говорим, что обновить не вышло. Не
      // вышел фоновый вопрос о кнопке — кнопка остаётся: иначе она пропадала бы
      // от одного обрыва связи.
      const keep = !missing && (entry.state.tabs !== null || (!rows && entry.state.status === "ready"));
      if (keep) setState(entry, { ...entry.state, status: "ready", stale: true, checkedAt });
      else setState(entry, { ...IDLE, status: missing ? "missing" : "error", checkedAt });
    } finally {
      entry.inflight = null;
      if (entry.again) {
        entry.again = false;
        void load(entry, true);
      }
    }
  })();
  return entry.inflight;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Состояние «Оригинала» стола. `enabled` — человеку его вообще можно
 * показывать (свой стол или руководство), `open` — вид открыт.
 */
export function useDeskOriginal(
  uid: string | null | undefined,
  ws: string | null | undefined,
  page: string | null | undefined,
  enabled: boolean,
  open: boolean
): DeskOriginalState {
  const active = Boolean(uid && ws && page && enabled);

  useEffect(() => {
    if (!active || open || !uid || !ws || !page) return;
    const entry = entryOf(uid, ws, page);
    const probe = () => {
      if (visible() && Date.now() - entry.state.checkedAt >= PROBE_MS) void load(entry, false);
    };
    const onOnline = () => {
      if (entry.state.stale || entry.state.status === "error") void load(entry, false);
    };
    if (entry.state.status === "idle" || entry.state.status === "error") void load(entry, false);
    else probe();
    const timer = setInterval(probe, RETRY_MS);
    document.addEventListener("visibilitychange", probe);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", probe);
      window.removeEventListener("online", onOnline);
    };
  }, [active, open, uid, ws, page]);

  useEffect(() => {
    if (!active || !open || !uid || !ws || !page) return;
    const entry = entryOf(uid, ws, page);
    const read = () => {
      if (visible()) void load(entry, true);
    };
    const onBack = () => {
      if (Date.now() - entry.state.checkedAt > STALE_MS) read();
    };
    void load(entry, true);
    const stopRing = listenTopic(osSheetTopic(ws), read);
    const timer = setInterval(read, POLL_MS);
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      stopRing();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [active, open, uid, ws, page]);

  return useSyncExternalStore(subscribe, () => (active && uid && ws && page ? entryOf(uid, ws, page).state : IDLE));
}

export function refreshDeskOriginal(uid: string, ws: string, page: string): Promise<void> {
  return load(entryOf(uid, ws, page), true);
}

/** Включить или выключить «Оригинал» на всех столах — только Owner (`page` — стол, с которого он это делает). */
export async function setDeskOriginalOn(uid: string, ws: string, page: string, on: boolean): Promise<void> {
  const { error } = await supabaseRows.rpc("os_sheet_desks_set", { p_workspace: ws, p_on: on });
  if (error) throw error;
  // Открытые «Оригиналы» закроются сразу, а не через опрос.
  ringTopic(osSheetTopic(ws));
  const entry = entryOf(uid, ws, page);
  // Чтение, начатое до записи, принесло бы прежнее положение — ждём его и читаем заново.
  if (entry.inflight) await entry.inflight;
  await load(entry, true);
  // Перечитать не вышло — запись всё равно прошла, и переключатель стоит верно.
  if (entry.state.status === "ready" && entry.state.off === on) setState(entry, { ...entry.state, off: !on });
}

// ---------------------------------------------------------------------------
// «Кто есть кто» — только руководство. Пишет в Nova, не в таблицу.

export async function fetchSheetNames(ws: string, kind: DeskOriginalKind): Promise<SheetName[]> {
  const { data, error } = await supabaseRows.rpc("os_sheet_names", { p_workspace: ws, p_kind: kind });
  if (error) throw error;
  return parseSheetNames(data);
}

/** uid — имя этого человека, "" — ничьё, null — снова по нику. */
export async function assignSheetName(ws: string, kind: DeskOriginalKind, name: string, uid: string | null): Promise<void> {
  const { error } = await supabaseRows.rpc("os_sheet_assign", { p_workspace: ws, p_kind: kind, p_name: name, p_uid: uid });
  if (error) throw error;
  // Открытые «Оригиналы» перечитают свои строки сразу.
  ringTopic(osSheetTopic(ws));
}

export function sheetNameErrorText(error: unknown, fallback = "Не удалось сохранить. Проверьте связь и попробуйте ещё раз."): string {
  const msg = (error as { message?: string } | null)?.message ?? "";
  if (isSbMissingError(error)) return "Это ещё не включено в базе — Owner должен обновить SQL.";
  if (msg.includes("only owner")) return "Включает и выключает только Owner.";
  if (msg.includes("desks off")) return "«Оригинал» сейчас выключен — включает его Owner.";
  if (msg.includes("only lead")) return "Имена связывает руководство.";
  if (msg.includes("read-only")) return "Доступ компании приостановлен.";
  if (msg.includes("no such member")) return "Этого человека уже нет в команде — обновите страницу.";
  if (msg.includes("bad name")) return "С этим именем не получится: в нём запятая или пусто.";
  return fallback;
}
