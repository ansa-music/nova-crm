import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router";
import { useDeskOriginal } from "@/services/deskOriginalService";
import type { DeskOriginalState } from "@/utils/deskOriginal";
import type { FinDeskView } from "@/utils/finDesk";

/**
 * «Своя | Финстол» на столе: что открыто, есть ли переключатель, какой вид и
 * лист выбраны.
 *
 * Выбор — один на человека и на все столы, в localStorage: за Финстолом сидят
 * весь день. Меняет его только сам человек. Ссылка на строку и закрытие не по
 * его воле показывают «Свою» на время — это помнит sessionStorage, по столу.
 */

interface Choice {
  on: boolean;
  view: FinDeskView;
  tab: string | null;
  /** Финстол уже был доступен: переключатель виден до ответа базы и при её сбое. */
  had: boolean;
}

/** «Здесь показали «Свою» на время» + последний разобранный адрес стола. */
export interface FinDeskVisit {
  own: boolean;
  key: string | null;
  row: string | null;
}

interface Memory {
  /** Ключ выбора; null — ещё не знаем, кто это и в какой компании. */
  key: string | null;
  choice: Choice;
  page: string | null;
  visit: FinDeskVisit;
}

interface Address {
  key: string;
  type: "PUSH" | "REPLACE" | "POP";
  row: string | null;
  tab: boolean;
  /** Кнопка «Назад» в шапке стола: PUSH, но по смыслу — возврат (см. `useMainScroll`). */
  back: boolean;
}

const NO_CHOICE: Choice = { on: false, view: "clients", tab: null, had: false };
const NO_VISIT: FinDeskVisit = { own: false, key: null, row: null };

const text = (v: unknown) => (typeof v === "string" ? v : null);

function readChoice(key: string | null): Choice {
  if (!key) return NO_CHOICE;
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Record<keyof Choice, unknown>> | null;
    return { on: raw?.on === true, view: raw?.view === "sheets" ? "sheets" : "clients", tab: text(raw?.tab), had: raw?.had === true };
  } catch {
    return NO_CHOICE;
  }
}

function writeChoice(key: string, patch: Partial<Choice>) {
  try {
    // Свежее из хранилища, а не из памяти: соседняя вкладка могла сменить другое поле.
    localStorage.setItem(key, JSON.stringify({ ...readChoice(key), ...patch }));
  } catch {
    /* память вида — удобство, не данные */
  }
}

const visitKey = (page: string) => `nova:fin-desk-own:${page}`;

function readVisit(page: string): FinDeskVisit {
  try {
    const raw = JSON.parse(sessionStorage.getItem(visitKey(page)) ?? "null") as Partial<Record<keyof FinDeskVisit, unknown>> | null;
    return { own: raw?.own === true, key: text(raw?.key), row: text(raw?.row) };
  } catch {
    return NO_VISIT;
  }
}

function writeVisit(page: string, visit: FinDeskVisit) {
  try {
    sessionStorage.setItem(visitKey(page), JSON.stringify(visit));
  } catch {
    /* память вида — удобство, не данные */
  }
}

/** Вход из меню: ни строки, ни вкладки в адресе. */
const fromMenu = (nav: Address) => nav.type === "PUSH" && !nav.back && nav.row === null && !nav.tab;

/**
 * Что новый адрес значит для «Своей на время». `mounted` — этот экземпляр
 * страницы адрес этого стола уже разбирал.
 */
export function nextFinDeskVisit(prev: FinDeskVisit, nav: Address & { mounted: boolean }): FinDeskVisit {
  // Тот же переход: F5, перемонтаж от «Скрыть суммы». Строку сверяем тоже: у первой записи
  // вкладки ключ всегда «default». Без строки ключа хватает: в prev.row лежит прошлая ссылка.
  if (nav.key === prev.key && (nav.row === null || nav.row === prev.row)) return prev;
  const visit = (own: boolean): FinDeskVisit => ({ own, key: nav.key, row: nav.row ?? prev.row });
  // Страница сама переписала адрес (месяц, `?pick`) — `?row=` в нём мог остаться, это не ссылка.
  if (nav.type === "REPLACE" && nav.mounted) return visit(prev.own);
  // Возврат: новая строка — это ссылка, открытая в новой вкладке браузера.
  if (nav.type === "POP" || (nav.type === "PUSH" && nav.back)) return visit(prev.own || (nav.row !== null && nav.row !== prev.row));
  if (nav.row !== null) return visit(true);
  if (nav.tab) return visit(nav.type === "PUSH" || prev.own);
  return visit(false);
}

function nextMemory(prev: Memory | null, key: string | null, page: string | null, nav: Address): Memory {
  const mounted = prev !== null && prev.page === page;
  const before = mounted ? prev.visit : page ? readVisit(page) : NO_VISIT;
  const visit = page ? nextFinDeskVisit(before, { ...nav, mounted }) : before;
  // Зашли на стол — выбор перечитываем: его могли сменить в другой вкладке браузера.
  const entered = !mounted || (visit !== before && fromMenu(nav));
  const choice = prev && prev.key === key && !entered ? prev.choice : readChoice(key);
  if (mounted && prev.key === key && visit === before && choice === prev.choice) return prev;
  return { key, choice, page, visit };
}

export interface DeskOriginalMode {
  /** Показывать переключатель. */
  available: boolean;
  /** На экране «Финстол», а не таблица стола. */
  open: boolean;
  state: DeskOriginalState;
  tab: string | null;
  setTab: (name: string) => void;
  view: FinDeskView;
  setView: (view: FinDeskView) => void;
  setOpen: (on: boolean) => void;
}

export function useDeskOriginalMode(opts: {
  uid: string | null | undefined;
  ws: string | null | undefined;
  /** Стол из адреса: он известен раньше самого стола, и переход по ссылке не теряется. */
  page: string | null | undefined;
  /** Свой стол или руководство, и суммы от человека не скрыты. */
  enabled: boolean;
  /** Owner видит Финстол и до подключения таблицы, и когда выключил его у всех — оттуда он и включит. */
  canConnect: boolean;
  /** Owner скрыл суммы от этого человека — Финстол ему закрыт. */
  revoked: boolean;
}): DeskOriginalMode {
  const { uid, ws, page, enabled, canConnect, revoked } = opts;
  const location = useLocation();
  const type = useNavigationType();
  const params = new URLSearchParams(location.search);
  const nav: Address = {
    key: location.key,
    type,
    row: params.get("row"),
    tab: params.has("tab"),
    back: (location.state as { restoreScroll?: unknown } | null)?.restoreScroll === true,
  };
  const key = uid && ws ? `nova:fin-desk:${uid}:${ws}` : null;
  const pageId = page || null;
  const [stored, setStored] = useState<Memory>(() => nextMemory(null, key, pageId, nav));
  // В рендере, а не в эффекте: иначе на кадр мелькал бы не тот вид.
  const memory = nextMemory(stored, key, pageId, nav);
  if (memory !== stored) setStored(memory);
  const { choice, visit } = memory;

  const chosen = choice.on && !visit.own;
  const wanted = Boolean(enabled && uid && ws && page && chosen);
  const state = useDeskOriginal(uid, ws, page, enabled, wanted);
  // Таблица ещё ничего не передала — людям показывать нечего; руководство видит, чего ждём.
  const empty = state.pushedAt === null && !state.lead;
  const denied =
    state.status === "missing" ||
    (state.status === "ready" && (!state.allowed || state.amountsHidden || ((state.off || !state.connected || empty) && !canConnect)));
  const known = state.status === "ready" && !denied;
  const ready = !denied && (known || choice.had);

  const change = useCallback(
    (patch: Partial<Choice>) => {
      if (!key) return;
      writeChoice(key, patch);
      setStored((prev) => (prev.key === key ? { ...prev, choice: { ...prev.choice, ...patch } } : prev));
    },
    [key]
  );
  const markOwn = useCallback(
    (own: boolean) =>
      setStored((prev) => (prev.page === pageId && prev.visit.own !== own ? { ...prev, visit: { ...prev.visit, own } } : prev)),
    [pageId]
  );
  const setOpen = useCallback(
    (on: boolean) => {
      change({ on });
      markOwn(false);
    },
    [change, markOwn]
  );
  const setTab = useCallback((tab: string) => change({ tab }), [change]);
  const setView = useCallback((view: FinDeskView) => change({ view }), [change]);

  useEffect(() => {
    if (pageId) writeVisit(pageId, visit);
  }, [pageId, visit]);

  // Сбой связи `had` не трогает: переключатель не должен пропадать от обрыва.
  const had = known ? true : denied ? false : choice.had;
  useEffect(() => {
    if (had !== choice.had) change({ had });
  }, [had, choice.had, change]);

  // Закрылось не человеком: Owner выключил, отключил таблицу, скрыл суммы, или база так и не
  // ответила. «Своя» — на время, выбор цел: включат обратно — стол сам не перескочит посреди
  // работы, а при следующем входе из меню откроется запомненное.
  const closed = chosen && (revoked || denied || (state.status === "error" && !choice.had));
  useEffect(() => {
    if (closed) markOwn(true);
  }, [closed, markOwn]);

  return { available: enabled && ready, open: wanted && ready, state, tab: choice.tab, setTab, view: choice.view, setView, setOpen };
}
