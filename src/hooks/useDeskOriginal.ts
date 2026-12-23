import { useCallback, useEffect, useState } from "react";
import { useDeskOriginal } from "@/services/deskOriginalService";
import type { DeskOriginalState } from "@/utils/deskOriginal";

/**
 * «Обычный вид ↔ Оригинал» на столе: открыт ли «Оригинал», есть ли кнопка и
 * какой лист выбран. Выбор живёт в sessionStorage — F5 и возврат на стол вид
 * не сбрасывают, а новая вкладка начинает с обычного.
 */

interface Memory {
  key: string;
  on: boolean;
  tab: string | null;
  /** Переход по ссылке на строку (`?row=`), ради которого вид уже закрывали. */
  link: string | null;
}

function readMemory(key: string): Memory {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? "null") as { on?: unknown; tab?: unknown; link?: unknown } | null;
    const text = (v: unknown) => (typeof v === "string" ? v : null);
    return { key, on: raw?.on === true, tab: text(raw?.tab), link: text(raw?.link) };
  } catch {
    return { key, on: false, tab: null, link: null };
  }
}

function writeMemory(m: Memory) {
  try {
    sessionStorage.setItem(m.key, JSON.stringify({ on: m.on, tab: m.tab, link: m.link }));
  } catch {
    /* память вида — удобство, не данные */
  }
}

export interface DeskOriginalMode {
  /** Показывать кнопку. */
  available: boolean;
  /** «Оригинал» открыт вместо таблицы стола. */
  open: boolean;
  state: DeskOriginalState;
  tab: string | null;
  setOpen: (on: boolean) => void;
  setTab: (name: string) => void;
}

export function useDeskOriginalMode(opts: {
  uid: string | null | undefined;
  ws: string | null | undefined;
  page: string | null | undefined;
  /** Свой стол или руководство, и суммы от человека не скрыты. */
  enabled: boolean;
  /** Owner видит кнопку и до подключения таблицы, и когда выключил её у всех — оттуда он и включит. */
  canConnect: boolean;
  /** Owner скрыл суммы от этого человека — «Оригинал» ему закрыт. */
  revoked: boolean;
  /**
   * Переход по ссылке на строку стола (её видно только в обычном виде): ключ
   * перехода + строка. F5 оставляет тот же ключ, новое нажатие той же ссылки —
   * даёт новый.
   */
  rowLink: string | null;
}): DeskOriginalMode {
  const { uid, ws, page, enabled, canConnect, revoked, rowLink } = opts;
  const key = `nova:desk-original:${ws ?? ""}:${page ?? ""}`;
  const [stored, setStored] = useState<Memory>(() => readMemory(key));
  let memory = stored.key === key ? stored : readMemory(key);
  if (rowLink && memory.link !== rowLink) memory = { ...memory, on: false, link: rowLink };
  if (memory !== stored) setStored(memory);

  const wanted = Boolean(enabled && ws && page && memory.on);
  const state = useDeskOriginal(uid, ws, page, enabled, wanted);
  // Таблица ещё ничего не передала — людям показывать нечего; руководство видит, чего ждём.
  const empty = state.pushedAt === null && !state.lead;
  const denied =
    state.status === "missing" ||
    (state.status === "ready" && (!state.allowed || state.amountsHidden || ((state.off || !state.connected || empty) && !canConnect)));
  const known = state.status === "ready" && !denied;

  const change = useCallback(
    (patch: Partial<Pick<Memory, "on" | "tab">>) =>
      setStored((prev) => {
        const next = { ...(prev.key === key ? prev : readMemory(key)), ...patch };
        writeMemory(next);
        return next;
      }),
    [key]
  );
  const setOpen = useCallback((on: boolean) => change({ on }), [change]);
  const setTab = useCallback((tab: string) => change({ tab }), [change]);

  // Owner выключил, отключил таблицу или скрыл суммы — человек возвращается в обычный вид и
  // остаётся в нём: откроют снова — стол не должен сам перескочить на таблицу посреди работы.
  const closed = memory.on && (revoked || (wanted && state.status === "ready" && denied));
  useEffect(() => {
    if (closed) setOpen(false);
  }, [closed, setOpen]);

  const open = wanted && !denied;
  return { available: enabled && (known || open), open, state, tab: memory.tab, setOpen, setTab };
}
