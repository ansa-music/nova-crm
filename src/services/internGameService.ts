import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { internErrorText } from "@/services/internService";
import {
  AWARD_ICONS,
  EMPTY_GAME,
  LESSON_STAGES,
  heroCode,
  parseHero,
  type InternAward,
  type InternAwardIcon,
  type InternGameData,
  type InternHero,
  type InternLesson,
  type InternLessonDone,
  type InternLessonStage,
  type InternQuizQuestion,
  type InternShots,
} from "@/utils/internGame";
import { withDbTimeout } from "@/utils/dbError";

/**
 * Игра стажёра: уроки с тестами, герой, снятые сцены, награды (SQL
 * `20261072_intern_game.sql`). Отдельно от `internService`: задания и оценки
 * живут там, как раньше. Функций ещё нет в базе — игра работает без уроков и
 * наград (`status: "missing"`), сам кабинет от этого не ломается.
 */

const STAGES = new Set<string>(LESSON_STAGES.map((s) => s.key));
const ICONS = new Set<string>(AWARD_ICONS);

function obj(v: unknown): Record<string, unknown> {
  if (typeof v === "string") {
    try {
      return obj(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

function parseQuestion(v: unknown): InternQuizQuestion | null {
  const o = obj(v);
  const options = arr(o.options).filter((x): x is string => typeof x === "string");
  if (!str(o.q) || options.length < 2) return null;
  return {
    q: str(o.q),
    options,
    ...(typeof o.answer === "number" ? { answer: o.answer } : {}),
    ...(str(o.why) ? { why: str(o.why) } : {}),
  };
}

export function parseLesson(v: unknown): InternLesson | null {
  const o = obj(v);
  if (!str(o.id) || !STAGES.has(str(o.stage))) return null;
  return {
    id: str(o.id),
    stage: o.stage as InternLessonStage,
    title: str(o.title),
    body: str(o.body),
    videoUrl: str(o.videoUrl) || null,
    quiz: arr(o.quiz).map(parseQuestion).filter((q): q is InternQuizQuestion => Boolean(q)),
    sort: num(o.sort),
    published: o.published !== false,
    updatedAt: num(o.updatedAt),
  };
}

function parseDone(v: unknown): InternLessonDone | null {
  const o = obj(v);
  return str(o.lessonId)
    ? { lessonId: str(o.lessonId), doneAt: num(o.doneAt), correct: num(o.correct), total: num(o.total), attempts: num(o.attempts) }
    : null;
}

function parseAward(v: unknown): InternAward | null {
  const o = obj(v);
  if (!str(o.id)) return null;
  const icon = ICONS.has(str(o.icon)) ? (o.icon as InternAwardIcon) : "star";
  return { id: str(o.id), icon, title: str(o.title), note: str(o.note), xp: num(o.xp), at: num(o.at) };
}

function parseGame(v: unknown): InternGameData {
  const o = obj(v);
  const shots: Record<string, InternShots> = {};
  for (const [taskId, raw] of Object.entries(obj(o.shots))) {
    const s = obj(raw);
    shots[taskId] = { scenes: arr(s.scenes).map(num), total: num(s.total), at: num(s.at) || null, rev: typeof s.rev === "number" ? s.rev : undefined };
  }
  return {
    hero: parseHero(o.hero),
    done: arr(o.done).map(parseDone).filter((d): d is InternLessonDone => Boolean(d)),
    awards: arr(o.awards).map(parseAward).filter((a): a is InternAward => Boolean(a)),
    shots,
  };
}

const parseLessons = (v: unknown) => arr(v).map(parseLesson).filter((l): l is InternLesson => Boolean(l));

async function rpc<T>(fn: string, args: Record<string, unknown>, fallback: string, parse: (data: unknown) => T): Promise<T> {
  const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc(fn, args)), fallback);
  // Код базы — рядом с понятным текстом: по нему отличают отказ от обрыва связи.
  if (error) throw Object.assign(new Error(gameErrorText(error, fallback)), { code: error.code });
  return parse(data);
}

function gameErrorText(error: { code?: string; message?: string }, fallback: string): string {
  const msg = error.message ?? "";
  if (msg.includes("lesson not found")) return "Урок уже удалён — обновите страницу.";
  if (msg.includes("bad quiz")) return "Проверьте тест: у вопроса нужны текст, хотя бы два ответа и отмеченный верный.";
  if (msg.includes("bad video")) return "Ссылка на видео должна начинаться с http:// или https://.";
  if (msg.includes("too many lessons")) return "Уроков уже 200 — удалите ненужные.";
  if (msg.includes("too many awards")) return "У стажёра уже 100 наград.";
  if (msg.includes("lesson closed")) return "Этот урок ещё не открыт.";
  if (msg.includes("bad answers")) return "Ответьте на все вопросы.";
  return internErrorText(error, fallback);
}

// --- сторона стажёра -------------------------------------------------

export interface InternGameSeat extends InternGameData {
  workspaceId: string;
  internId: string;
  /** Только открытые стажёру уроки и без верных ответов. */
  lessons: InternLesson[];
}

export type InternGameMe = { kind: "ok"; seats: InternGameSeat[] } | { kind: "missing" } | { kind: "error" };

export async function fetchInternGameMe(): Promise<InternGameMe> {
  try {
    const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_game_me", {})), "Игра");
    if (error) return isSbMissingError(error) ? { kind: "missing" } : { kind: "error" };
    return {
      kind: "ok",
      seats: arr(obj(data).seats).map((s) => {
        const o = obj(s);
        return { ...parseGame(o), workspaceId: str(o.workspaceId), internId: str(o.internId), lessons: parseLessons(o.lessons) };
      }),
    };
  } catch {
    return { kind: "error" };
  }
}

export async function setInternHero(ws: string, hero: InternHero) {
  await rpc("intern_hero_set", { p_workspace: ws, p_hero: heroCode(hero) }, "Не удалось сохранить героя", () => null);
}

/**
 * `stale` — ответственный тем временем переставил сцены: номера у нас старые, база
 * их не взяла. `rev` нет (отметок в базе ещё нет или функция старая) — пишем как есть.
 */
export async function saveInternShots(ws: string, taskId: string, scenes: readonly number[], total: number, rev?: number): Promise<{ stale: boolean; rev?: number }> {
  return rpc(
    "intern_shots_save",
    { p_workspace: ws, p_task: taskId, p_scenes: [...new Set(scenes)].sort((a, b) => a - b), p_total: total, ...(rev === undefined ? {} : { p_rev: rev }) },
    "Не удалось сохранить сцены",
    (data) => {
      const s = obj(data);
      return { stale: s.stale === true, rev: typeof s.rev === "number" ? s.rev : undefined };
    }
  );
}

export interface InternQuizResult {
  passed: boolean;
  correct: number;
  total: number;
  /** Верный ответ каждого вопроса и пояснение — приходят только ПОСЛЕ попытки. */
  right: number[];
  why: string[];
}

/** Урок пройден. Есть тест — `answers` по порядку вопросов; проверяет база. */
export async function finishInternLesson(ws: string, lessonId: string, answers: readonly number[]): Promise<InternQuizResult> {
  return rpc("intern_lesson_done", { p_workspace: ws, p_lesson: lessonId, p_answers: [...answers] }, "Не удалось отметить урок", (data) => {
    const o = obj(data);
    return {
      passed: o.passed === true,
      correct: num(o.correct),
      total: num(o.total),
      right: arr(o.right).map(num),
      why: arr(o.why).map(str),
    };
  });
}

// --- сторона ответственного -------------------------------------------

export interface InternGameStaff {
  /** Все уроки, вместе со скрытыми и верными ответами. */
  lessons: InternLesson[];
  /** По id стажёра. */
  interns: Record<string, InternGameData>;
}

export type InternGameStaffState =
  | { status: "loading"; data: null }
  | { status: "missing"; data: null }
  | { status: "error"; data: InternGameStaff | null }
  | { status: "ready"; data: InternGameStaff };

export async function fetchInternGameStaff(ws: string): Promise<InternGameStaffState> {
  try {
    const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_game_staff", { p_workspace: ws })), "Игра");
    if (error) return isSbMissingError(error) ? { status: "missing", data: null } : { status: "error", data: null };
    const o = obj(data);
    const interns: Record<string, InternGameData> = {};
    for (const raw of arr(o.interns)) {
      const id = str(obj(raw).internId);
      if (id) interns[id] = parseGame(raw);
    }
    return { status: "ready", data: { lessons: parseLessons(o.lessons), interns } };
  } catch {
    return { status: "error", data: null };
  }
}

const STAFF_POLL_MS = 60_000;

/** Уроки и игровой прогресс для «Стажёров»: перечитка раз в минуту на видимой вкладке. */
export function useInternGameStaff(ws: string | null | undefined): InternGameStaffState & { refresh: () => Promise<void> } {
  const [state, setState] = useState<InternGameStaffState>({ status: "loading", data: null });
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const refresh = useCallback(async () => {
    if (!ws) return;
    const next = await fetchInternGameStaff(ws);
    if (wsRef.current !== ws) return;
    // Обрыв связи прошлые уроки с экрана не убирает.
    setState((cur) => (next.status === "error" && cur.data ? { status: "ready", data: cur.data } : next));
  }, [ws]);
  useEffect(() => {
    setState({ status: "loading", data: null });
    void refresh();
    let last = 0;
    const tick = () => {
      // Возврат в окно — два события подряд. Список стажёров перечитывается по ним же: текст и отметки сцен приходят вместе.
      if (document.visibilityState !== "visible" || Date.now() - last < 700) return;
      last = Date.now();
      void refresh();
    };
    const timer = window.setInterval(tick, STAFF_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);
  return { ...state, refresh };
}

export interface InternLessonDraft {
  id: string | null;
  stage: InternLessonStage;
  title: string;
  body: string;
  videoUrl: string;
  quiz: InternQuizQuestion[];
  published: boolean;
}

export async function saveInternLesson(ws: string, d: InternLessonDraft): Promise<InternLesson | null> {
  return rpc(
    "intern_lesson_save",
    {
      p_workspace: ws,
      p_id: d.id,
      p_stage: d.stage,
      p_title: d.title,
      p_body: d.body,
      p_video: d.videoUrl.trim() || null,
      p_quiz: d.quiz,
      p_published: d.published,
    },
    "Не удалось сохранить урок",
    parseLesson
  );
}

/** Сразу несколько уроков (готовый набор). Урок с тем же этапом и названием не дублируется; ответ — сколько добавлено. */
export async function addInternLessons(ws: string, items: ReadonlyArray<Omit<InternLessonDraft, "id">>): Promise<number> {
  return rpc(
    "intern_lessons_add",
    {
      p_workspace: ws,
      p_items: items.map((d) => ({ stage: d.stage, title: d.title, body: d.body, videoUrl: d.videoUrl.trim() || null, quiz: d.quiz, published: d.published })),
    },
    "Не удалось добавить уроки",
    (data) => num(obj(data).added)
  );
}

export async function deleteInternLesson(ws: string, id: string) {
  await rpc("intern_lesson_delete", { p_workspace: ws, p_id: id }, "Не удалось удалить урок", () => null);
}

/** Порядок уроков этапа — список id сверху вниз. */
export async function orderInternLessons(ws: string, stage: InternLessonStage, ids: readonly string[]) {
  await rpc("intern_lessons_order", { p_workspace: ws, p_stage: stage, p_ids: [...ids] }, "Не удалось переставить уроки", () => null);
}

export interface InternAwardDraft {
  icon: InternAwardIcon;
  title: string;
  note: string;
  xp: number;
}

export async function giveInternAward(ws: string, internId: string, d: InternAwardDraft) {
  await rpc(
    "intern_award_give",
    { p_workspace: ws, p_intern: internId, p_icon: d.icon, p_title: d.title, p_note: d.note, p_xp: d.xp },
    "Не удалось наградить",
    () => null
  );
}

export async function deleteInternAward(ws: string, id: string) {
  await rpc("intern_award_delete", { p_workspace: ws, p_id: id }, "Не удалось снять награду", () => null);
}

export { EMPTY_GAME };
