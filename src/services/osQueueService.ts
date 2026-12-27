import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { listenTopic, ringTopic } from "@/services/sb/topicDoorbell";
import { sendNotification } from "@/services/notificationService";
import { finOnlyOf } from "@/services/periodService";
import { formatTengeShort } from "@/utils/osQueueParse";

/**
 * «Очередь ОС» (SQL 20261064_os_queue.sql). ОС получают заказы на свой стол
 * по очереди; выдают Тимлиды, Owner и ответственные. Видят раздел только ОС,
 * Тимлид, Тимлид+ и Owner — это держит база (`os_queue_get` → 42501).
 *
 * Таблицы закрыты целиком, всё — через RPC; каждая правка возвращает снимок
 * очереди целиком (экран кладёт его сразу, не дожидаясь звонка). Живость —
 * звонок `nova:{ws}:osq` (звонит и база, и своя запись) + опрос 60 с на виду.
 * Нет SQL (42P01 / PGRST202 / PGRST205) — `available: false`.
 *
 * Когда столы ведутся по таблице ОС (`finOnlyOf`), строки на стол нет: ОС
 * видит выданный заказ карточкой на экране очереди и вписывает его в таблицу.
 */

export type OsQueueShift = "day" | "night";

export interface OsQueueMember {
  uid: string;
  shift: OsQueueShift;
  pos: number;
  paused: boolean;
  /** Роль ОС ещё есть (сняли — в очереди висит, но заказ не получит). */
  eligible: boolean;
}

/** Разобранный заказ — его сессия-доставщик кладёт строкой на стол ОС. */
export interface OsQueuePayload {
  client: string;
  phone: string;
  /** «Цена» строки — общая сумма, ₸. */
  total: number | null;
  prepay: number | null;
  /** Остаток — «2-й транш» на столе ОС. */
  rest: number | null;
  minutes: number | null;
  persons: number | null;
  /** YYYY-MM-DD или "". */
  deadline: string;
  /** Пожелания клиента — визитка, видит технарь. */
  wishes: string;
  /** Заметка ОС — столбец «Примечание». */
  osNote: string;
  /** id способа оплаты workspace или "". */
  payMethodId: string;
}

export interface OsQueueIssue {
  id: string;
  shift: OsQueueShift;
  recipientUid: string;
  recipientName: string;
  issuedBy: string;
  issuedByName: string;
  issuedAt: number;
  summary: { client: string; minutes: number | null; total: number | null };
  status: "pending" | "delivered" | "cancelled";
  deliveredAt: number | null;
  /** null — ещё не лёг, или строки нет вовсе: ОС вписывает заказ в таблицу. */
  desk: { page: string; tab: string; row: string } | null;
  cancelledAt: number | null;
  cancelledBy: string | null;
  attempts: number;
  lastError: string | null;
  /** После неудачной доставки — раньше этого времени база выдачу не отдаст. */
  nextTryAt: number | null;
  cancelUntil: number;
  /** Только у выдающих и у получателя. */
  payload: OsQueuePayload | null;
}

export interface OsQueueState {
  settings: { dayStart: number; nightStart: number; rev: number; updatedAt: number };
  canManage: boolean;
  /** Назначать ответственных: Owner и Тимлиды. */
  canAssign: boolean;
  isOs: boolean;
  /** Время базы — по нему «отменить в течение 3 минут». */
  now: number;
  responsibles: string[];
  members: OsQueueMember[];
  next: Record<OsQueueShift, string | null>;
  templates: Record<OsQueueShift, string[]>;
  issues: OsQueueIssue[];
}

const POLL_MS = 60_000;
const RING_SETTLE_MS = 250;

const CODE_TEXT: Record<string, string> = {
  NV409: "Очередь изменилась — посмотрите, кто теперь следующий",
  NV420: "Человек не ОС этой смены",
  NV421: "Слишком часто — подождите пару минут",
  NV423: "Эту выдачу отменить уже нельзя",
  P0002: "Записи уже нет — обновите страницу",
  "42501": "Нет прав на очередь ОС",
  "22023": "Проверьте данные",
};

export class OsQueueMissing extends Error {}

export function osQueueTopic(workspaceId: string) {
  return `nova:${workspaceId}:osq`;
}

function fail(error: { code?: string; message?: string }): Error {
  if (isSbMissingError(error)) return new OsQueueMissing("«Очередь ОС» ещё не включена в базе");
  const code = error.code ?? "";
  // Своё сообщение базы понятнее общего (оно по-русски) — кроме служебных.
  const own = error.message && /[а-яё]/i.test(error.message) ? error.message.replace(/^[a-z_]+:\s*/, "") : "";
  return Object.assign(new Error(own || CODE_TEXT[code] || "Нет связи с базой"), { code: code || "unavailable" });
}

export function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
}

async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseRows.rpc(name, params);
  if (error) throw fail(error);
  return (typeof data === "string" ? JSON.parse(data) : data) as T;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function shiftOf(v: unknown): OsQueueShift {
  return v === "night" ? "night" : "day";
}

function toPayload(raw: unknown): OsQueuePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  return {
    client: str(p.client),
    phone: str(p.phone),
    total: numOrNull(p.total),
    prepay: numOrNull(p.prepay),
    rest: numOrNull(p.rest),
    minutes: numOrNull(p.minutes),
    persons: numOrNull(p.persons),
    deadline: str(p.deadline),
    wishes: str(p.wishes),
    osNote: str(p.osNote),
    payMethodId: str(p.payMethodId),
  };
}

export function toIssue(raw: Record<string, unknown>): OsQueueIssue {
  const s = (raw.summary ?? {}) as Record<string, unknown>;
  const desk = raw.desk && typeof raw.desk === "object" ? (raw.desk as Record<string, unknown>) : null;
  return {
    id: str(raw.id),
    shift: shiftOf(raw.shift),
    recipientUid: str(raw.recipientUid),
    recipientName: str(raw.recipientName),
    issuedBy: str(raw.issuedBy),
    issuedByName: str(raw.issuedByName),
    issuedAt: num(raw.issuedAt),
    summary: { client: str(s.client), minutes: numOrNull(s.minutes), total: numOrNull(s.total) },
    status: raw.status === "delivered" || raw.status === "cancelled" ? raw.status : "pending",
    deliveredAt: numOrNull(raw.deliveredAt),
    desk: desk && desk.row ? { page: str(desk.page), tab: str(desk.tab), row: str(desk.row) } : null,
    cancelledAt: numOrNull(raw.cancelledAt),
    cancelledBy: typeof raw.cancelledBy === "string" ? raw.cancelledBy : null,
    attempts: num(raw.attempts),
    lastError: typeof raw.lastError === "string" && raw.lastError ? raw.lastError : null,
    nextTryAt: typeof raw.nextTryAt === "number" ? raw.nextTryAt : null,
    cancelUntil: num(raw.cancelUntil),
    payload: "payload" in raw ? toPayload(raw.payload) : null,
  };
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function toState(raw: Record<string, unknown> | null): OsQueueState {
  const s = (raw?.settings ?? {}) as Record<string, unknown>;
  const next = (raw?.next ?? {}) as Record<string, unknown>;
  const tpl = (raw?.templates ?? {}) as Record<string, unknown>;
  const members = Array.isArray(raw?.members) ? (raw!.members as Record<string, unknown>[]) : [];
  const issues = Array.isArray(raw?.issues) ? (raw!.issues as Record<string, unknown>[]) : [];
  return {
    settings: {
      dayStart: Number.isFinite(Number(s.dayStart)) ? Number(s.dayStart) : 540,
      nightStart: Number.isFinite(Number(s.nightStart)) ? Number(s.nightStart) : 1260,
      rev: num(s.rev),
      updatedAt: num(s.updatedAt),
    },
    canManage: Boolean(raw?.canManage),
    canAssign: Boolean(raw?.canAssign),
    isOs: Boolean(raw?.isOs),
    now: num(raw?.now) || Date.now(),
    responsibles: strList(raw?.responsibles),
    members: members.map((m) => ({
      uid: str(m.uid),
      shift: shiftOf(m.shift),
      pos: num(m.pos),
      paused: Boolean(m.paused),
      eligible: m.eligible !== false,
    })),
    next: {
      day: typeof next.day === "string" && next.day ? next.day : null,
      night: typeof next.night === "string" && next.night ? next.night : null,
    },
    templates: { day: strList(tpl.day), night: strList(tpl.night) },
    issues: issues.map(toIssue),
  };
}

// ---------------------------------------------------------------------
// Вызовы. Каждая правка звонит в тему (база звонит и сама — триггерами).
// ---------------------------------------------------------------------

export async function fetchOsQueue(workspaceId: string): Promise<OsQueueState> {
  return toState(await rpc<Record<string, unknown> | null>("os_queue_get", { p_workspace: workspaceId }));
}

async function mutate(workspaceId: string, name: string, params: Record<string, unknown>): Promise<OsQueueState> {
  const state = toState(await rpc<Record<string, unknown>>(name, { p_workspace: workspaceId, ...params }));
  ringTopic(osQueueTopic(workspaceId));
  return state;
}

export const osQueueApi = {
  add: (ws: string, uid: string, shift: OsQueueShift) => mutate(ws, "os_queue_add", { p_uid: uid, p_shift: shift }),
  remove: (ws: string, uid: string) => mutate(ws, "os_queue_remove", { p_uid: uid }),
  clear: (ws: string, shift: OsQueueShift) => mutate(ws, "os_queue_clear", { p_shift: shift }),
  reorder: (ws: string, shift: OsQueueShift, uids: string[]) => mutate(ws, "os_queue_reorder", { p_shift: shift, p_uids: uids }),
  move: (ws: string, uid: string, op: "up" | "down" | "first" | "last") => mutate(ws, "os_queue_move", { p_uid: uid, p_op: op }),
  skip: (ws: string, shift: OsQueueShift, rev: number | null) => mutate(ws, "os_queue_skip", { p_shift: shift, p_rev: rev }),
  setPaused: (ws: string, uid: string, paused: boolean) => mutate(ws, "os_queue_set_paused", { p_uid: uid, p_paused: paused }),
  setResponsible: (ws: string, uid: string, on: boolean) => mutate(ws, "os_queue_set_responsible", { p_uid: uid, p_on: on }),
  setBounds: (ws: string, dayStart: number, nightStart: number) =>
    mutate(ws, "os_queue_set_bounds", { p_day_start: dayStart, p_night_start: nightStart }),
  saveTemplate: (ws: string, shift: OsQueueShift) => mutate(ws, "os_queue_save_template", { p_shift: shift }),
  applyTemplate: (ws: string, shift: OsQueueShift) => mutate(ws, "os_queue_apply_template", { p_shift: shift }),
};

/**
 * Выдать заказ. Атомарно в базе: проверка версии, получатель — в конец
 * смены, запись в журнал. Довозит сессия получателя (или Owner) —
 * `useOsQueueDelivery`. Уведомление — ТОЛЬКО получателю.
 */
export async function issueFromQueue(input: {
  workspaceId: string;
  shift: OsQueueShift;
  recipientUid: string;
  recipientName: string;
  rev: number;
  payload: OsQueuePayload;
  issuer: { uid: string; name: string };
}): Promise<{ issue: OsQueueIssue; state: OsQueueState }> {
  const { workspaceId, payload } = input;
  const res = await rpc<Record<string, unknown>>("os_queue_issue", {
    p_workspace: workspaceId,
    p_shift: input.shift,
    p_recipient: input.recipientUid,
    p_rev: input.rev,
    p_args: {
      recipientName: input.recipientName,
      issuerName: input.issuer.name,
      summary: { client: payload.client.trim(), minutes: payload.minutes, total: payload.total },
      payload,
    },
  });
  const issue = toIssue((res.issue ?? {}) as Record<string, unknown>);
  const state = toState((res.state ?? {}) as Record<string, unknown>);
  ringTopic(osQueueTopic(workspaceId));
  const who = payload.phone ? `${payload.client.trim()} · ${payload.phone}` : `Выдал(а) ${input.issuer.name}`;
  void sendNotification(
    {
      workspaceId,
      title: `Вам заказ из очереди: ${issueLine(issue.summary)}`,
      body: finOnlyOf(workspaceId) ? `${who} · впишите его в таблицу ОС` : who,
      priority: "important",
      fromUid: input.issuer.uid,
      fromName: input.issuer.name,
      target: "selected",
      selectedUids: [input.recipientUid],
      href: "/os-queue",
      kind: "os-queue",
    },
    [input.recipientUid]
  ).catch((error) => console.warn("[os-queue] уведомление не ушло:", error));
  return { issue, state };
}

export async function cancelQueueIssue(input: {
  workspaceId: string;
  issue: OsQueueIssue;
  sender: { uid: string; name: string };
}): Promise<{ issue: OsQueueIssue; state: OsQueueState }> {
  const res = await rpc<Record<string, unknown>>("os_queue_cancel", { p_workspace: input.workspaceId, p_id: input.issue.id });
  ringTopic(osQueueTopic(input.workspaceId));
  const issue = toIssue((res.issue ?? {}) as Record<string, unknown>);
  const noRow = finOnlyOf(input.workspaceId) ? "Вписывать его в таблицу ОС не нужно. Уже вписали — уберите строку" : "Заказ на ваш стол не ляжет";
  void sendNotification(
    {
      workspaceId: input.workspaceId,
      title: `Выдачу отменили: ${input.issue.summary.client || "заказ"}`,
      body: issue.desk ? "Строка уже легла на ваш стол — удалите её, если заказ не ваш" : noRow,
      priority: "normal",
      fromUid: input.sender.uid,
      fromName: input.sender.name,
      target: "selected",
      selectedUids: [input.issue.recipientUid],
      href: "/os-queue",
      kind: "os-queue",
    },
    [input.issue.recipientUid]
  ).catch(() => undefined);
  return { issue, state: toState((res.state ?? {}) as Record<string, unknown>) };
}

// Доставка (useOsQueueDelivery).
export async function fetchPendingIssues(workspaceId: string): Promise<OsQueueIssue[]> {
  const list = await rpc<Record<string, unknown>[] | null>("os_queue_pending", { p_workspace: workspaceId });
  return (list ?? []).map(toIssue);
}

/** Захват выдачи: токен от базы нужен для продления, отметки и сбоя. */
export interface OsQueueClaim {
  issue: OsQueueIssue;
  token: string;
}

/** null — выдачу уже довозит другая сессия (в том числе вторая вкладка), она в паузе или не ждёт. */
export async function claimIssue(workspaceId: string, id: string): Promise<OsQueueClaim | null> {
  const raw = await rpc<Record<string, unknown> | null>("os_queue_claim", { p_workspace: workspaceId, p_id: id });
  if (!raw || typeof raw.claimToken !== "string" || !raw.claimToken) return null;
  return { issue: toIssue(raw), token: raw.claimToken };
}

/** Продлить захват перед записью строки. false — захват уже не наш. */
export async function renewIssueClaim(workspaceId: string, id: string, token: string): Promise<boolean> {
  const ok = await rpc<boolean | null>("os_queue_renew", { p_workspace: workspaceId, p_id: id, p_token: token });
  return ok === true;
}

/** `at: null` — строки на столе нет, ОС вписывает заказ в таблицу. База без 20261078 ответит на это 22023. */
export async function markIssueDelivered(
  workspaceId: string,
  id: string,
  token: string,
  at: { page: string; tab: string; row: string } | null,
): Promise<OsQueueIssue> {
  const raw = await rpc<Record<string, unknown>>("os_queue_delivered", {
    p_workspace: workspaceId,
    p_id: id,
    p_token: token,
    p_page: at?.page ?? "",
    p_tab: at?.tab ?? "",
    p_row: at?.row ?? "",
  });
  ringTopic(osQueueTopic(workspaceId));
  return toIssue(raw);
}

/** Сбой доставки: база отпускает захват и ставит паузу 15 с × 2^(попытка-1), до 10 минут. */
export async function releaseIssue(workspaceId: string, id: string, token: string, error: string): Promise<void> {
  await rpc("os_queue_release", { p_workspace: workspaceId, p_id: id, p_token: token, p_error: error });
}

// ---------------------------------------------------------------------
// Смены (Алматы, UTC+5 без перехода на летнее время).
// ---------------------------------------------------------------------

const ALMATY_OFFSET_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

/** Минуты от полуночи по Алматы. */
export function almatyMinutes(ms: number): number {
  const d = new Date(ms + ALMATY_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function almatyTodayStr(ms = Date.now()): string {
  return new Date(ms + ALMATY_OFFSET_MS).toISOString().slice(0, 10);
}

/** Какая смена идёт сейчас. Дневная — [dayStart, nightStart), остальное — ночь. */
export function currentShift(ms: number, dayStart: number, nightStart: number): OsQueueShift {
  const m = almatyMinutes(ms);
  if (dayStart < nightStart) return m >= dayStart && m < nightStart ? "day" : "night";
  // Границы «через полночь» (день 22:00–06:00 — странно, но допустимо).
  return m >= dayStart || m < nightStart ? "day" : "night";
}

/**
 * Начало ТЕКУЩЕГО (или последнего прошедшего) окна смены, мс. Нужно для
 * «получил за смену»: ночная, начавшаяся в 21:00 вчера, в 03:00 ещё идёт.
 */
export function shiftWindowStart(shift: OsQueueShift, ms: number, dayStart: number, nightStart: number): number {
  const start = shift === "day" ? dayStart : nightStart;
  const local = ms + ALMATY_OFFSET_MS;
  const midnight = Math.floor(local / DAY_MS) * DAY_MS;
  let t = midnight + start * 60_000;
  if (t > local) t -= DAY_MS;
  return t - ALMATY_OFFSET_MS;
}

/** Полночь сегодня по Алматы, мс. */
export function almatyMidnight(ms: number): number {
  const local = ms + ALMATY_OFFSET_MS;
  return Math.floor(local / DAY_MS) * DAY_MS - ALMATY_OFFSET_MS;
}

export function minutesLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseTimeLabel(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

export const SHIFT_LABEL: Record<OsQueueShift, string> = { day: "Дневная", night: "Ночная" };

/** «Иван, 2 мин, 156 500 ₸». */
export function issueLine(s: { client: string; minutes: number | null; total: number | null }): string {
  const parts = [s.client || "заказ"];
  if (s.minutes) parts.push(`${String(s.minutes).replace(".", ",")} мин`);
  if (s.total) parts.push(formatTengeShort(s.total));
  return parts.join(", ");
}

// ---------------------------------------------------------------------
// Живая очередь.
// ---------------------------------------------------------------------

export interface OsQueueHookState {
  /** null — ещё не знаем, false — SQL нет, true — работает. */
  available: boolean | null;
  loading: boolean;
  error: string | null;
  /** 42501 — раздел не для этой роли. */
  denied: boolean;
  data: OsQueueState | null;
  refresh: () => void;
  /** Снимок из ответа правки — сразу на экран. */
  apply: (state: OsQueueState) => void;
}

export function useOsQueue(workspaceId: string | null): OsQueueHookState {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [data, setData] = useState<OsQueueState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    setData(null);
    setError(null);
    setDenied(false);
    setLoading(true);
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    const ws = workspaceId;
    let stopped = false;
    let inFlight = false;
    let again = false;
    let unlisten: (() => void) | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let ringTimer: ReturnType<typeof setTimeout> | null = null;

    const stop = () => {
      unlisten?.();
      unlisten = null;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
      if (ringTimer) clearTimeout(ringTimer);
      ringTimer = null;
      document.removeEventListener("visibilitychange", onVisible);
    };

    // Опрос живёт с первой секунды, а не с первого удачного ответа: упало
    // первое чтение — страница поднимется сама, без F5.
    const startPoll = () => {
      if (pollTimer) return;
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") void load();
      }, POLL_MS);
    };

    const load = async () => {
      if (stopped) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      try {
        const next = await fetchOsQueue(ws);
        if (stopped) return;
        setData(next);
        setAvailable(true);
        setError(null);
        if (!unlisten) {
          unlisten = listenTopic(osQueueTopic(ws), () => {
            if (ringTimer) clearTimeout(ringTimer);
            ringTimer = setTimeout(() => void load(), RING_SETTLE_MS);
          });
        }
        // После «SQL нет» опрос снят — удачное «Повторить» заводит его снова.
        startPoll();
      } catch (err) {
        if (stopped) return;
        if (err instanceof OsQueueMissing) {
          setAvailable(false);
          stop();
          return;
        }
        if (errorCode(err) === "42501") {
          setDenied(true);
          stop();
          return;
        }
        setError(err instanceof Error ? err.message : "Нет связи с базой");
      } finally {
        inFlight = false;
        if (!stopped) setLoading(false);
        if (again && !stopped) {
          again = false;
          void load();
        }
      }
    };

    function onVisible() {
      if (document.visibilityState === "visible") void load();
    }

    refreshRef.current = () => {
      // Ни одного ответа ещё не было — «Повторить» снова показывает загрузку.
      if (!unlisten) setLoading(true);
      void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    startPoll();
    void load();
    return () => {
      stopped = true;
      refreshRef.current = () => {};
      stop();
    };
  }, [workspaceId]);

  const refresh = useCallback(() => refreshRef.current(), []);
  const apply = useCallback((state: OsQueueState) => {
    // Снимок из ответа может прийти позже звонка — не откатываемся на старую версию.
    setData((prev) => (prev && prev.settings.rev > state.settings.rev ? prev : state));
  }, []);
  return { available, loading, error, denied, data, refresh, apply };
}
