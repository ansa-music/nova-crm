import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import {
  addInternTask,
  internErrorText,
  parseInternTask,
  parseStaffData,
  refreshInternStaff,
  saveInternTemplate,
  type Intern,
  type InternStaffData,
  type InternStage,
  type InternTask,
  type InternTemplate,
} from "@/services/internService";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { withDbTimeout } from "@/utils/dbError";

/**
 * Пульт ответственного (25.12.2026, SQL 20261073_intern_desk.sql): переписка со
 * стажёром, порядок очереди и правка выданного задания, при которой отметки
 * «снято» остаются у своих сцен. Остальное — прежние `internService` и
 * `internGameService`.
 */

export interface InternMessage {
  id: string;
  from: "staff" | "intern";
  authorUid: string | null;
  text: string;
  /** О каком задании и сцене речь — если писали прямо из них. */
  taskId: string | null;
  scene: number | null;
  at: number;
  readAt: number | null;
}

/** Строка списка: что нового в переписке со стажёром. */
export interface InternTalkInfo {
  internId: string;
  /** Непрочитанные ответственным сообщения стажёра. */
  unread: number;
  lastAt: number | null;
  lastText: string;
  lastFrom: "staff" | "intern" | null;
}

export interface InternMyTalk {
  workspaceId: string;
  internId: string;
  /** Непрочитанные стажёром сообщения ответственного. */
  unread: number;
  messages: InternMessage[];
}

export const MESSAGE_MAX = 2000;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export function parseInternMessage(v: unknown): InternMessage | null {
  const o = obj(v);
  if (!str(o.id)) return null;
  return {
    id: str(o.id),
    from: o.from === "intern" ? "intern" : "staff",
    authorUid: str(o.authorUid) || null,
    text: str(o.text),
    taskId: str(o.taskId) || null,
    scene: numOrNull(o.scene),
    at: numOrNull(o.at) ?? 0,
    readAt: numOrNull(o.readAt),
  };
}

const parseMessages = (v: unknown) => arr(v).map(parseInternMessage).filter((m): m is InternMessage => Boolean(m));

function deskErrorText(error: { code?: string; message?: string }, fallback: string): string {
  const msg = error.message ?? "";
  if (msg.includes("task changed")) return "Задание уже изменил кто-то другой.";
  if (msg.includes("text required")) return "Напишите сообщение.";
  if (msg.includes("too many messages")) return "Слишком много сообщений подряд — подождите немного.";
  if (msg.includes("bad order")) return "Очередь уже изменилась — попробуйте ещё раз.";
  return internErrorText(error, fallback);
}

/** Задание изменили, пока его правили здесь: форма спрашивает, чей вариант оставить. */
export class InternTaskChangedError extends Error {
  /** `task` — задание, как оно сейчас в базе; null — узнать не вышло. */
  constructor(
    message: string,
    readonly task: InternTask | null = null
  ) {
    super(message);
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown>, fallback: string, parse: (data: unknown) => T): Promise<T> {
  const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc(fn, args)), fallback);
  if (error) throw new Error(deskErrorText(error, fallback));
  return parse(data);
}

// --- свежие данные ----------------------------------------------------

/** Что в базе прямо сейчас, мимо общего списка. Не прочиталось — ошибка, а не старые данные. */
export async function fetchInternStaffNow(ws: string): Promise<InternStaffData> {
  return rpc("intern_staff_state", { p_workspace: ws }, "Нет связи — не удалось проверить, что сейчас в базе", parseStaffData);
}

const REREAD_WAIT_MS = 3000;

/**
 * Список после своей записи. Чтение, которое уже идёт, началось до неё и вернёт
 * старый текст, поэтому ждём его и читаем ещё раз — но окно дольше трёх секунд не держим.
 */
export async function rereadInternStaff(ws: string): Promise<void> {
  const fresh = refreshInternStaff(ws).then(() => refreshInternStaff(ws));
  await Promise.race([fresh, new Promise<void>((resolve) => setTimeout(resolve, REREAD_WAIT_MS))]);
}

const plain = (text: string) => text.replace(/\r/g, "").trim();

/** Записи, на которые ответ не пришёл: что было в базе до первой попытки. */
const unsure = new Map<string, ReadonlySet<string>>();

/**
 * Создать ровно один раз. Ответ мог потеряться уже после записи, и повтор завёл
 * бы второе такое же: после сбоя и перед повтором смотрим, не появилось ли оно.
 */
async function once<T>(
  ws: string,
  key: string,
  known: readonly string[],
  write: () => Promise<T>,
  written: (now: InternStaffData, was: ReadonlySet<string>) => T | undefined
): Promise<T> {
  const was = unsure.get(key) ?? new Set(known);
  const landed = async () => {
    const found = written(await fetchInternStaffNow(ws), was);
    if (found === undefined) return undefined;
    unsure.delete(key);
    void rereadInternStaff(ws);
    return found;
  };
  if (unsure.has(key)) {
    const found = await landed();
    if (found !== undefined) return found;
  }
  try {
    const out = await write();
    unsure.delete(key);
    return out;
  } catch (e) {
    unsure.set(key, was);
    const found = await landed().catch(() => undefined);
    if (found === undefined) throw e;
    return found;
  }
}

type TaskText = Pick<InternTask, "stage" | "scenario" | "instructions">;

/** Выдать задание. Повтор после обрыва связи второго такого же не заведёт. */
export function giveTaskOnce(ws: string, intern: Intern, t: TaskText): Promise<"active" | "queued"> {
  return once<"active" | "queued">(
    ws,
    ["task", ws, intern.id, t.stage, plain(t.scenario)].join("\n"),
    intern.tasks.map((x) => x.id),
    () => addInternTask(ws, intern.id, t.stage, t.scenario, t.instructions),
    (now, was) => {
      const found = now.interns
        .find((i) => i.id === intern.id)
        ?.tasks.find((x) => !was.has(x.id) && x.stage === t.stage && plain(x.scenario) === plain(t.scenario));
      return found && (found.status === "queued" ? "queued" : "active");
    }
  );
}

/** Завести готовое задание — тоже ровно одно. `known` — какие готовые уже есть. */
export function addTemplateOnce(ws: string, t: TaskText & { title: string }, known: readonly InternTemplate[]): Promise<true> {
  return once<true>(
    ws,
    ["template", ws, t.stage, plain(t.title), plain(t.scenario)].join("\n"),
    known.map((x) => x.id),
    () => saveInternTemplate(ws, { id: null, stage: t.stage, title: t.title, scenario: t.scenario, instructions: t.instructions }).then(() => true as const),
    (now, was) => (now.templates.some((x) => !was.has(x.id) && x.stage === t.stage && plain(x.scenario) === plain(t.scenario)) ? true : undefined)
  );
}

// --- переписка: сторона ответственного -------------------------------

export type InternTalksState =
  | { status: "loading" | "missing" | "error"; talks: null }
  | { status: "ready"; talks: Record<string, InternTalkInfo> };

const TALKS_POLL_MS = 30_000;

/** Непрочитанное по всем стажёрам. `missing` — функций в базе ещё нет: переписку не показываем. */
export function useInternTalks(ws: string | null | undefined): InternTalksState & { refresh: () => Promise<void> } {
  const [state, setState] = useState<InternTalksState>({ status: "loading", talks: null });
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const refresh = useCallback(async () => {
    if (!ws) return;
    let next: InternTalksState;
    try {
      const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_desk_state", { p_workspace: ws })), "Переписка");
      if (error) {
        next = { status: isSbMissingError(error) ? "missing" : "error", talks: null };
      } else {
        const talks: Record<string, InternTalkInfo> = {};
        for (const raw of arr(obj(data).talks)) {
          const o = obj(raw);
          const internId = str(o.internId);
          if (!internId) continue;
          talks[internId] = {
            internId,
            unread: numOrNull(o.unread) ?? 0,
            lastAt: numOrNull(o.lastAt),
            lastText: str(o.lastText),
            lastFrom: o.lastFrom === "intern" ? "intern" : o.lastFrom === "staff" ? "staff" : null,
          };
        }
        next = { status: "ready", talks };
      }
    } catch {
      next = { status: "error", talks: null };
    }
    if (wsRef.current !== ws) return;
    // Обрыв связи уже показанную переписку с экрана не убирает.
    setState((cur) => (next.status === "error" && cur.talks ? cur : next));
  }, [ws]);
  useEffect(() => {
    setState({ status: "loading", talks: null });
    void refresh();
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(tick, TALKS_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh]);
  return { ...state, refresh };
}

/** Последние сообщения переписки, старые сверху. */
export async function fetchInternTalk(ws: string, internId: string): Promise<InternMessage[]> {
  return rpc("intern_talk", { p_workspace: ws, p_intern: internId }, "Не удалось открыть переписку", (d) => parseMessages(obj(d).messages));
}

export async function sendInternMessage(
  ws: string,
  internId: string,
  text: string,
  about: { taskId?: string | null; scene?: number | null } = {}
): Promise<InternMessage | null> {
  return rpc(
    "intern_message_send",
    { p_workspace: ws, p_intern: internId, p_text: text, p_task: about.taskId ?? null, p_scene: about.scene ?? null },
    "Не удалось отправить",
    parseInternMessage
  );
}

export async function readInternTalk(ws: string, internId: string) {
  await rpc("intern_talk_read", { p_workspace: ws, p_intern: internId }, "Не удалось отметить прочитанным", () => null);
}

// --- задания ----------------------------------------------------------

/** Порядок очереди стажёра — id заданий сверху вниз. */
export async function orderInternTasks(ws: string, internId: string, ids: readonly string[]) {
  await rpc("intern_tasks_order", { p_workspace: ws, p_intern: internId, p_ids: [...ids] }, "Не удалось переставить", () => null);
  await rereadInternStaff(ws);
}

export interface InternTaskChange {
  stage: InternStage;
  scenario: string;
  instructions: string;
  /**
   * Откуда взялась каждая сцена нового текста: на месте i — прежний номер сцены
   * (с единицы), он же с минусом — переснять, null — сцена новая. По нему база
   * переносит отметки «снято» и вопросы в переписке.
   */
  map: ReadonlyArray<number | null>;
  /** Сценарий, с которого начинали правку; null — сохранить поверх чужой правки. */
  base: string | null;
  /** Уровень и подсказка, с которых начинали: их чужую правку тоже не затираем. */
  was?: { stage: InternStage; instructions: string };
}

/** Задание из отказа «уже изменили»; база его не приложила — читаем сами. */
async function changedTask(ws: string, taskId: string, details: unknown): Promise<InternTask | null> {
  try {
    const sent = parseInternTask(JSON.parse(str(details)));
    if (sent) return sent;
  } catch {
    // Не JSON — прежняя функция: спросим список.
  }
  try {
    return (await fetchInternStaffNow(ws)).interns.flatMap((i) => i.tasks).find((t) => t.id === taskId) ?? null;
  } catch {
    return null;
  }
}

/** Изменить выданное задание. Функции ещё нет в базе — сохраняем по-старому, без переноса отметок. */
export async function saveInternTask(ws: string, taskId: string, c: InternTaskChange): Promise<InternTask | null> {
  const args = { p_workspace: ws, p_task: taskId, p_stage: c.stage, p_scenario: c.scenario, p_instructions: c.instructions };
  const fallback = "Не удалось изменить задание";
  const first = await withDbTimeout(
    Promise.resolve(
      supabaseRows.rpc("intern_task_save", {
        ...args,
        p_base: c.base,
        p_map: [...c.map],
        p_base_stage: c.was?.stage ?? null,
        p_base_hint: c.was?.instructions ?? null,
      })
    ),
    fallback
  );
  let task: InternTask | null;
  if (first.error && isSbMissingError(first.error)) {
    task = await rpc("intern_task_edit", args, fallback, parseInternTask);
  } else if (first.error) {
    const text = deskErrorText(first.error, fallback);
    if (!(first.error.message ?? "").includes("task changed")) throw new Error(text);
    throw new InternTaskChangedError(text, await changedTask(ws, taskId, first.error.details));
  } else {
    task = parseInternTask(first.data);
  }
  await rereadInternStaff(ws);
  return task;
}

// --- переписка: сторона стажёра ---------------------------------------

export type InternMyTalks = { kind: "ok"; seats: InternMyTalk[] } | { kind: "missing" } | { kind: "error" };

export async function fetchMyTalks(): Promise<InternMyTalks> {
  try {
    const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_talk_me", {})), "Переписка");
    if (error) return isSbMissingError(error) ? { kind: "missing" } : { kind: "error" };
    return {
      kind: "ok",
      seats: arr(obj(data).seats).map((raw) => {
        const o = obj(raw);
        return { workspaceId: str(o.workspaceId), internId: str(o.internId), unread: numOrNull(o.unread) ?? 0, messages: parseMessages(o.messages) };
      }),
    };
  } catch {
    return { kind: "error" };
  }
}

export async function askMentor(ws: string, text: string, about: { taskId?: string | null; scene?: number | null } = {}): Promise<InternMessage | null> {
  return rpc(
    "intern_ask",
    { p_workspace: ws, p_text: text, p_task: about.taskId ?? null, p_scene: about.scene ?? null },
    "Не удалось отправить",
    parseInternMessage
  );
}

export async function readMyTalk(ws: string) {
  await rpc("intern_talk_me_read", { p_workspace: ws }, "Не удалось отметить прочитанным", () => null);
}
