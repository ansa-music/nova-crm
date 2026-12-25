import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { parseScript, safeHref, sceneName } from "@/components/interns/game/taskText";
import { MESSAGE_MAX, askMentor, fetchMyTalks, readMyTalk, type InternMessage } from "@/services/internDeskService";
import { stageLabel, type InternTask } from "@/services/internService";
import { useAuthStore } from "@/store/authStore";
import { ymdInTimeZone } from "@/utils/date";

/**
 * Переписка стажёра с ответственным: общий ход для обеих сторон (`useTalk` —
 * его же берёт `TalkPanel` пульта) и сторона стажёра (`useMyTalk`).
 *
 * Переписка живёт вне экрана: закрыли окно или выбрали другого стажёра, пока
 * сообщение летит, — оно всё равно уйдёт, а вернулись — лента уже на месте.
 */

type Side = InternMessage["from"];

/** О чём сообщение. Сцена — номер раздела с единицы (`TaskScene.id`). */
export interface TalkAbout {
  taskId: string;
  scene: number | null;
}

/** Своё сообщение, которое ещё не подтвердила база. */
export interface OutMessage {
  key: string;
  text: string;
  about: TalkAbout | null;
  at: number;
  /** Время базы у последнего известного сообщения: новее и с тем же текстом — это оно и дошло. */
  after: number;
  /** null — отправляется. */
  error: string | null;
}

interface Loaded {
  messages: InternMessage[];
  unread: number;
}

export interface TalkSource {
  side: Side;
  uid: string | null;
  /** `none` — переписки у этого места нет, `missing` — её ещё нет в базе. Обрыв связи — исключение. */
  load: () => Promise<Loaded | "none" | "missing">;
  post: (text: string, about: TalkAbout | null) => Promise<InternMessage | null>;
  read: () => Promise<void>;
  /** Отправили или прочли — счётчики рядом устарели. */
  onChange?: () => void;
}

interface TalkState {
  status: "loading" | "ready" | "none" | "missing" | "error";
  messages: InternMessage[];
  unread: number;
  outbox: OutMessage[];
}

interface Talk {
  key: string;
  state: TalkState;
  source: TalkSource;
  listeners: Set<() => void>;
  /** Растёт с каждой своей записью: ответ, начатый до неё, уже старый. */
  version: number;
  loading: Promise<void> | null;
  reading: Promise<void> | null;
  tail: Promise<void>;
  askedAt: number;
}

const EMPTY: TalkState = { status: "loading", messages: [], unread: 0, outbox: [] };
const MISSING_RETRY_MS = 10 * 60_000;
const talks = new Map<string, Talk>();

// ---------------------------------------------------------------------
// Память устройства: неотправленное переживает перезагрузку.
// ---------------------------------------------------------------------

const STORE = "nova:intern-talk:";

export function readTalkText(key: string): string {
  try {
    return window.localStorage.getItem(`${STORE}draft:${key}`) ?? "";
  } catch {
    return "";
  }
}

export function writeTalkText(key: string, text: string) {
  try {
    if (text.trim()) window.localStorage.setItem(`${STORE}draft:${key}`, text);
    else window.localStorage.removeItem(`${STORE}draft:${key}`);
  } catch {
    /* приватный режим */
  }
}

function readOutbox(key: string): OutMessage[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(`${STORE}out:${key}`) ?? "[]") as OutMessage[];
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((o) => o && typeof o.key === "string" && typeof o.text === "string")
      .map((o) => ({ ...o, about: o.about ?? null, at: Number(o.at) || Date.now(), after: Number(o.after) || 0, error: o.error ?? "Отправка прервалась." }));
  } catch {
    return [];
  }
}

function writeOutbox(key: string, outbox: readonly OutMessage[]) {
  try {
    if (outbox.length) window.localStorage.setItem(`${STORE}out:${key}`, JSON.stringify(outbox));
    else window.localStorage.removeItem(`${STORE}out:${key}`);
  } catch {
    /* приватный режим */
  }
}

// ---------------------------------------------------------------------
// Ход переписки.
// ---------------------------------------------------------------------

function talkOf(key: string, source: TalkSource): Talk {
  let t = talks.get(key);
  if (!t) {
    t = { key, state: { ...EMPTY, outbox: readOutbox(key) }, source, listeners: new Set(), version: 0, loading: null, reading: null, tail: Promise.resolve(), askedAt: 0 };
    talks.set(key, t);
  }
  return t;
}

function set(t: Talk, patch: Partial<TalkState>) {
  const outbox = t.state.outbox;
  t.state = { ...t.state, ...patch };
  if (t.state.outbox !== outbox) writeOutbox(t.key, t.state.outbox);
  t.listeners.forEach((l) => l());
}

const sameMessages = (a: readonly InternMessage[], b: readonly InternMessage[]) =>
  a.length === b.length && a.every((m, i) => m.id === b[i].id && m.readAt === b[i].readAt && m.text === b[i].text && m.scene === b[i].scene);

/** Ответ базы мог потеряться по дороге: сообщение дошло, а у нас ошибка. Такое убираем, чтобы его не послали дважды. */
function undelivered(t: Talk, messages: readonly InternMessage[]): OutMessage[] {
  const { side, uid } = t.source;
  const taken = new Set<string>();
  const left = t.state.outbox.filter((o) => {
    const hit = messages.find((m) => m.from === side && m.at > o.after && m.text === o.text && !taken.has(m.id) && (!uid || !m.authorUid || m.authorUid === uid));
    if (hit) taken.add(hit.id);
    return !hit;
  });
  return left.length === t.state.outbox.length ? t.state.outbox : left;
}

function load(t: Talk): Promise<void> {
  t.loading ??= (async () => {
    for (;;) {
      await t.reading;
      const { version } = t;
      t.askedAt = Date.now();
      let next: Loaded | "none" | "missing" | "error";
      try {
        next = await t.source.load();
      } catch {
        next = "error";
      }
      if (version !== t.version) continue;
      if (next === "error") {
        // Обрыв связи уже показанную ленту не убирает.
        if (t.state.status === "loading") set(t, { status: "error" });
      } else if (typeof next === "string") {
        if (t.state.status !== next) set(t, { status: next, messages: [], unread: 0 });
      } else {
        const messages = sameMessages(t.state.messages, next.messages) ? t.state.messages : next.messages;
        const outbox = undelivered(t, messages);
        if (t.state.status !== "ready" || messages !== t.state.messages || outbox !== t.state.outbox || next.unread !== t.state.unread) {
          set(t, { status: "ready", messages, unread: next.unread, outbox });
        }
      }
      return;
    }
  })().finally(() => {
    t.loading = null;
  });
  return t.loading;
}

function patchOut(t: Talk, key: string, patch: Partial<OutMessage>) {
  set(t, { outbox: t.state.outbox.map((o) => (o.key === key ? { ...o, ...patch } : o)) });
}

/** По одному и по порядку: три быстрых сообщения не должны поменяться местами. */
function deliver(t: Talk, key: string, again: boolean) {
  t.tail = t.tail.then(async () => {
    if (again) await load(t);
    const item = t.state.outbox.find((o) => o.key === key);
    if (!item) return;
    try {
      const m = await t.source.post(item.text, item.about);
      t.version += 1;
      const outbox = t.state.outbox.filter((o) => o.key !== key).map((o) => (m ? { ...o, after: Math.max(o.after, m.at) } : o));
      set(t, { outbox, messages: m && !t.state.messages.some((x) => x.id === m.id) ? [...t.state.messages, m] : t.state.messages });
      if (!m) void load(t);
      t.source.onChange?.();
    } catch (e) {
      patchOut(t, key, { error: e instanceof Error && e.message ? e.message : "Не удалось отправить." });
      void load(t);
    }
  });
}

let outCount = 0;

function send(t: Talk, text: string, about: TalkAbout | null) {
  const at = Date.now();
  const last = t.state.messages[t.state.messages.length - 1];
  outCount += 1;
  // Ленты ещё нет — сверяемся по своим часам с запасом на их расхождение.
  const item: OutMessage = { key: `${at}-${outCount}`, text: text.trim(), about, at, after: last?.at ?? at - 60_000, error: null };
  set(t, { outbox: [...t.state.outbox, item] });
  deliver(t, item.key, false);
}

function markRead(t: Talk) {
  const other: Side = t.source.side === "staff" ? "intern" : "staff";
  const fresh = (m: InternMessage) => m.from === other && !m.readAt;
  if (t.reading || (!t.state.unread && !t.state.messages.some(fresh))) return;
  const now = Date.now();
  t.version += 1;
  set(t, { unread: 0, messages: t.state.messages.map((m) => (fresh(m) ? { ...m, readAt: now } : m)) });
  // Не записалось — следующий опрос вернёт «не прочитано», и окно попробует снова.
  t.reading = t.source
    .read()
    .then(() => t.source.onChange?.())
    .catch(() => undefined)
    .finally(() => {
      t.version += 1;
      t.reading = null;
    });
}

export interface TalkFeed extends TalkState {
  /** Лента перечитана с тех пор, как её открыли (до этого — из памяти). */
  synced: boolean;
  send: (text: string, about?: TalkAbout | null) => void;
  retry: (key: string) => void;
  /** Убрать неотправленное (текст возвращается в поле). */
  drop: (key: string) => void;
  markRead: () => void;
  refresh: () => Promise<void>;
}

/** `key` null — переписки нет и читать нечего: ни запросов, ни памяти устройства. */
export function useTalk(key: string | null, source: TalkSource, pollMs: number): TalkFeed {
  const talk = key ? talkOf(key, source) : null;
  useEffect(() => {
    if (talk) talk.source = source;
  });
  const subscribe = useCallback(
    (cb: () => void) => {
      talk?.listeners.add(cb);
      return () => void talk?.listeners.delete(cb);
    },
    [talk]
  );
  const state = useSyncExternalStore(subscribe, () => talk?.state ?? EMPTY);

  const [syncedKey, setSyncedKey] = useState<string | null>(null);
  useEffect(() => {
    if (!talk) return;
    let gone = false;
    void load(talk).then(() => !gone && setSyncedKey(talk.key));
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (talk.state.status === "missing" && Date.now() - talk.askedAt < MISSING_RETRY_MS) return;
      void load(talk);
    };
    const timer = window.setInterval(tick, pollMs);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      gone = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [talk, pollMs]);

  return useMemo<TalkFeed>(
    () => ({
      ...state,
      synced: talk !== null && syncedKey === talk.key && state.status === "ready",
      send: (text, about = null) => {
        if (talk && !talkProblem(text)) send(talk, text, about);
      },
      retry: (k) => {
        if (!talk) return;
        patchOut(talk, k, { error: null, at: Date.now() });
        deliver(talk, k, true);
      },
      drop: (k) => {
        if (talk) set(talk, { outbox: talk.state.outbox.filter((o) => o.key !== k) });
      },
      markRead: () => {
        if (talk) markRead(talk);
      },
      refresh: () => (talk ? load(talk) : Promise.resolve()),
    }),
    [state, syncedKey, talk]
  );
}

/** Что не так с текстом; null — можно отправлять. */
export function talkProblem(text: string): string | null {
  const n = text.trim().length;
  if (!n) return "Напишите сообщение.";
  return n > MESSAGE_MAX ? `Слишком длинно: ${n} знаков, а можно ${MESSAGE_MAX}.` : null;
}

// ---------------------------------------------------------------------
// Сторона стажёра.
// ---------------------------------------------------------------------

export interface MyTalk {
  /** Переписка включена: есть в базе и открыта этому стажёру. */
  available: boolean;
  unread: number;
  messages: InternMessage[];
  outbox: OutMessage[];
  synced: boolean;
  send: (text: string, about?: TalkAbout | null) => void;
  retry: (key: string) => void;
  drop: (key: string) => void;
  markRead: () => void;
  refresh: () => Promise<void>;
  /** Под этим ключом устройство помнит недописанное. */
  draftKey: string | null;
}

const MY_POLL_MS = 30_000;

/** `live` false — просмотр «глазами стажёра» или место без переписки: не читаем и не пишем. */
export function useMyTalk(ws: string, live: boolean): MyTalk {
  const uid = useAuthStore((s) => s.firebaseUser?.uid ?? null);
  const key = live && ws && uid ? `intern:${ws}:${uid}` : null;
  const source: TalkSource = {
    side: "intern",
    uid,
    load: async () => {
      const res = await fetchMyTalks();
      if (res.kind === "error") throw new Error("Переписка не прочиталась");
      if (res.kind === "missing") return "missing";
      const seat = res.seats.find((s) => s.workspaceId === ws);
      return seat ? { messages: seat.messages, unread: seat.unread } : "none";
    },
    post: (text, about) => askMentor(ws, text, about ?? {}),
    read: () => readMyTalk(ws),
  };
  const { status, unread, messages, outbox, synced, send: post, retry, drop, markRead: read, refresh } = useTalk(key, source, MY_POLL_MS);
  return useMemo(
    () => ({ available: status === "ready", unread, messages, outbox, synced, send: post, retry, drop, markRead: read, refresh, draftKey: key }),
    [status, unread, messages, outbox, synced, post, retry, drop, read, refresh, key]
  );
}

/** Открыть окно «Ответственный» про эту сцену. null — переписки нет, кнопку не показываем. */
export const AskMentorContext = createContext<((about: TalkAbout) => void) | null>(null);

// ---------------------------------------------------------------------
// Лента на экране.
// ---------------------------------------------------------------------

export interface TalkItem {
  key: string;
  text: string;
  at: number;
  about: { taskId: string; scene: number | null } | null;
  /** id сообщения базы; null — своё, ещё не подтверждённое. */
  id: string | null;
  out: OutMessage | null;
}

export interface TalkGroup {
  key: string;
  from: Side;
  authorUid: string | null;
  items: TalkItem[];
}

export interface TalkDay {
  key: string;
  label: string;
  groups: TalkGroup[];
}

/** Паузу длиннее показываем отдельной группой со своим временем. */
const GROUP_GAP_MS = 10 * 60_000;

export function talkTime(ms: number, zone: string): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(ms);
}

function dayLabel(ms: number, zone: string): string {
  const day = ymdInTimeZone(ms, zone);
  const now = Date.now();
  if (day === ymdInTimeZone(now, zone)) return "Сегодня";
  if (day === ymdInTimeZone(now - 86_400_000, zone)) return "Вчера";
  const year = day.slice(0, 4) === ymdInTimeZone(now, zone).slice(0, 4) ? undefined : "numeric";
  return new Intl.DateTimeFormat("ru-RU", { timeZone: zone, day: "numeric", month: "long", year }).format(ms);
}

/** Дни → подряд идущие сообщения одного человека. Неотправленные — в конце, как в поле и писали. */
export function talkDays(messages: readonly InternMessage[], outbox: readonly OutMessage[], side: Side, uid: string | null, zone: string): TalkDay[] {
  const days: TalkDay[] = [];
  let prev = 0;
  const push = (from: Side, author: string | null, item: TalkItem) => {
    // Стажёру всё равно, кто из руководства ответил, — для него это «ответственный».
    const authorUid = side === "staff" ? author : null;
    const key = ymdInTimeZone(item.at, zone);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: dayLabel(item.at, zone), groups: [] };
      days.push(day);
    }
    let group = day.groups[day.groups.length - 1];
    if (!group || group.from !== from || group.authorUid !== authorUid || item.at - prev > GROUP_GAP_MS) {
      group = { key: item.key, from, authorUid, items: [] };
      day.groups.push(group);
    }
    group.items.push(item);
    prev = item.at;
  };
  for (const m of messages) {
    push(m.from, m.authorUid, { key: m.id, id: m.id, text: m.text, at: m.at, about: m.taskId ? { taskId: m.taskId, scene: m.scene } : null, out: null });
  }
  for (const o of outbox) push(side, uid, { key: o.key, id: null, text: o.text, at: Math.max(o.at, prev), about: o.about, out: o });
  return days;
}

/** Последнее своё, которое уже прочли; дальше идёт ответ — и так понятно, что прочли. */
export function lastSeenId(messages: readonly InternMessage[], side: Side): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.from !== side) return null;
    if (m.readAt) return m.id;
  }
  return null;
}

export interface AboutLabel {
  task: InternTask | null;
  label: string;
  /** Название сцены, если автор его дал. */
  title: string;
  /** Сцена с таким номером в задании ещё есть. */
  found: boolean;
}

/** Подписи «о чём речь». Сценарий разбираем один раз на задание. */
export function aboutLabels(tasks: readonly InternTask[]): (about: TalkAbout) => AboutLabel {
  const parsed = new Map<string, ReturnType<typeof parseScript>>();
  return ({ taskId, scene }) => {
    const task = tasks.find((t) => t.id === taskId) ?? null;
    if (scene === null) return { task, label: task ? `Задание «${stageLabel(task.stage)}»` : "Задание", title: "", found: false };
    if (task && !parsed.has(taskId)) parsed.set(taskId, parseScript(task.scenario));
    const hit = parsed.get(taskId)?.scenes.find((s) => s.id === scene);
    if (!hit) return { task, label: `Сцена ${scene}`, title: "", found: false };
    return { task, label: sceneName(hit), title: hit.num !== null ? hit.title : "", found: true };
  };
}

/** Текст и ссылки по порядку; точка или скобка в конце фразы — не часть адреса. */
export function splitLinks(text: string): Array<{ text: string; href: string | null }> {
  const out: Array<{ text: string; href: string | null }> = [];
  let from = 0;
  for (const hit of text.matchAll(/https?:\/\/[^\s<>"'«»]+/g)) {
    const url = hit[0].replace(/[.,;:!?)\]]+$/, "");
    const href = safeHref(url);
    if (!href) continue;
    if (hit.index > from) out.push({ text: text.slice(from, hit.index), href: null });
    out.push({ text: url, href });
    from = hit.index + url.length;
  }
  if (from < text.length) out.push({ text: text.slice(from), href: null });
  return out;
}

/** Поле растёт вместе с текстом до `max` пикселей, дальше — прокрутка внутри. */
export function useGrowingField(field: RefObject<HTMLTextAreaElement | null>, value: string, max: number) {
  const fit = useCallback(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    // Скрытая вкладка: высоты нет, померим, когда поле покажут.
    if (!el.scrollHeight) return;
    const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(full, max)}px`;
    el.style.overflowY = full > max ? "auto" : "hidden";
  }, [field, max]);
  useLayoutEffect(fit, [fit, value]);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    let width = 0;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [field, fit]);
}

/** Быстро перебирают стажёров — это ещё не «прочитал». */
const SEEN_MS = 700;

/**
 * Прокрутка ленты и «прочитано». Человек внизу — держим низ (и когда растёт
 * поле, и когда выезжает клавиатура); отлистал вверх — не дёргаем, а говорим,
 * что пришло новое. Прочитанным считаем, только если конец ленты на экране.
 */
export function useTalkView(feed: Pick<TalkFeed, "messages" | "synced" | "markRead">, side: Side) {
  const { messages, synced, markRead: read } = feed;
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const opened = useRef(false);
  /** Перед этим сообщением — черта «Новые»: прочитанным оно станет сразу, а найти его глазами надо. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [missed, setMissed] = useState(false);
  const unread = messages.find((m) => m.from !== side && !m.readAt)?.id ?? null;

  const measure = useCallback(() => {
    const el = box.current;
    if (!el || !el.clientHeight) return;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atEnd.current) setMissed(false);
  }, []);

  /** К черте «Новые»; она уже на экране или выше — тогда в самый низ. */
  const toFresh = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const line = el.querySelector("[data-fresh]");
    const to = line ? line.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 8 : 0;
    el.scrollTop = opened.current && to <= el.scrollTop + 8 ? el.scrollHeight : to;
    measure();
  }, [measure]);

  useLayoutEffect(() => {
    if (!synced || !unread) {
      if (synced) opened.current = true;
      return;
    }
    if (opened.current && atEnd.current) return;
    if (opened.current) setMissed(true);
    // Прежняя черта уже прочитана — ведём к новому, а не к ней.
    setFresh((cur) => (cur && messages.some((m) => m.id === cur && !m.readAt) ? cur : unread));
  }, [messages, synced, unread]);

  useLayoutEffect(() => {
    if (!fresh || opened.current) return;
    toFresh();
    opened.current = true;
  }, [fresh, toFresh]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);

  const [shown, setShown] = useState(false);
  const io = useRef<IntersectionObserver | null>(null);
  const endRef = useCallback((el: HTMLElement | null) => {
    io.current?.disconnect();
    if (!el) return setShown(false);
    io.current = new IntersectionObserver((entries) => setShown(entries[entries.length - 1].isIntersecting));
    io.current.observe(el);
  }, []);
  const [tab, setTab] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const on = () => setTab(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  useEffect(() => {
    if (!shown || !tab || !synced || !unread) return;
    const t = window.setTimeout(read, SEEN_MS);
    return () => window.clearTimeout(t);
  }, [read, shown, synced, tab, unread]);

  /** Написали сами — ответили на новое, лента внизу. */
  const onSent = useCallback(() => {
    setFresh(null);
    setMissed(false);
    atEnd.current = true;
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  return { box, endRef, onScroll: measure, fresh, missed, toFresh, onSent };
}
