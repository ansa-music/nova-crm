import {
  INTERN_STAGES,
  openTaskOf,
  stageLabel,
  stageScore,
  type InternStage,
  type InternTask,
} from "@/services/internService";

/**
 * Игра стажёра (25.12.2026) — чистая логика: уровни, звёзды, опыт, звания,
 * достижения и «что делать дальше». Одна и та же у стажёра (`/intern`) и у
 * ответственного (`/interns`), поэтому цифры у обоих всегда совпадают.
 *
 * Опыт НИГДЕ не хранится: он выводится из того, что уже лежит в базе (сцены,
 * сдачи, оценки, уроки, награды ответственного). Поменяли оценку — опыт
 * пересчитался сам, накрутить его нечем.
 */

/** Точка карты: старт, четыре уровня и премьера («в команду»). */
export type WorldNode = "start" | InternStage | "final";
export const WORLD_NODES: readonly WorldNode[] = ["start", "econom", "base", "premium", "ultima", "final"];

/** Урок может стоять до первого уровня («Старт») или на любом уровне. */
export type InternLessonStage = "start" | InternStage;
export const LESSON_STAGES: ReadonlyArray<{ key: InternLessonStage; label: string }> = [
  { key: "start", label: "Старт" },
  ...INTERN_STAGES,
];

export function lessonStageLabel(stage: InternLessonStage): string {
  return stage === "start" ? "Старт" : stageLabel(stage);
}

export function nodeLabel(node: WorldNode): string {
  if (node === "start") return "Старт";
  if (node === "final") return "Премьера";
  return stageLabel(node);
}

// ---------------------------------------------------------------------
// Уроки, тесты, награды, герой.
// ---------------------------------------------------------------------

export interface InternQuizQuestion {
  q: string;
  options: string[];
  /** Номер верного ответа (с нуля). Стажёру база его НЕ отдаёт. */
  answer?: number;
  /** Пояснение — стажёр видит после ответа. */
  why?: string;
}

export interface InternLesson {
  id: string;
  stage: InternLessonStage;
  title: string;
  body: string;
  videoUrl: string | null;
  quiz: InternQuizQuestion[];
  sort: number;
  published: boolean;
  updatedAt: number;
}

export interface InternLessonDone {
  lessonId: string;
  doneAt: number;
  /** Верных ответов в лучшей попытке и сколько было вопросов (0 — урок без теста). */
  correct: number;
  total: number;
  attempts: number;
}

export const AWARD_ICONS = ["star", "trophy", "rocket", "flame", "heart", "bolt", "crown", "diamond"] as const;
export type InternAwardIcon = (typeof AWARD_ICONS)[number];

export interface InternAward {
  id: string;
  icon: InternAwardIcon;
  title: string;
  note: string;
  xp: number;
  at: number;
}

export const HERO_KINDS = ["robot", "clapper", "lamp", "mic"] as const;
export type HeroKind = (typeof HERO_KINDS)[number];
export const HERO_COLORS = ["red", "blue", "yellow", "mint", "violet", "orange"] as const;
export type HeroColor = (typeof HERO_COLORS)[number];
export interface InternHero {
  kind: HeroKind;
  color: HeroColor;
}
export const HERO_NAME: Record<HeroKind, string> = {
  robot: "Кадрик",
  clapper: "Хлоп",
  lamp: "Софит",
  mic: "Микро",
};
export const HERO_ABOUT: Record<HeroKind, string> = {
  robot: "камера на ножках",
  clapper: "хлопушка-непоседа",
  lamp: "светит всем вокруг",
  mic: "всё слышит",
};
export const HERO_COLOR_HEX: Record<HeroColor, string> = {
  red: "#EF4B5F",
  blue: "#3E8BF2",
  yellow: "#FFC234",
  mint: "#2BB98B",
  violet: "#8A5BE8",
  orange: "#FF8A3D",
};
export const DEFAULT_HERO: InternHero = { kind: "robot", color: "red" };

export function parseHero(v: unknown): InternHero | null {
  if (typeof v !== "string") return null;
  const [kind, color] = v.split(":");
  return (HERO_KINDS as readonly string[]).includes(kind) && (HERO_COLORS as readonly string[]).includes(color)
    ? { kind: kind as HeroKind, color: color as HeroColor }
    : null;
}

export function heroCode(hero: InternHero): string {
  return `${hero.kind}:${hero.color}`;
}

/** Какие сцены задания стажёр отметил снятыми (номера разделов) и сколько их всего. */
export interface InternShots {
  scenes: number[];
  total: number;
  at: number | null;
  /** Раскладка сцен: растёт, когда ответственный переставил сцены и база перенесла отметки (20261073). */
  rev?: number;
}

/** Игровая часть одного стажёра: приезжает отдельной функцией базы. */
export interface InternGameData {
  hero: InternHero | null;
  done: InternLessonDone[];
  awards: InternAward[];
  /** По id задания. */
  shots: Record<string, InternShots>;
}

export const EMPTY_GAME: InternGameData = { hero: null, done: [], awards: [], shots: {} };

// ---------------------------------------------------------------------
// Уровни и звёзды.
// ---------------------------------------------------------------------

export type LevelStatus = "locked" | "active" | "returned" | "review" | "done";

export interface InternLevel {
  stage: InternStage;
  status: LevelStatus;
  /** Открытое задание уровня, иначе последнее оценённое. */
  task: InternTask | null;
  score: number | null;
  stars: 0 | 1 | 2 | 3;
}

/** Звёзды за оценку — те же пороги, что у цвета оценки: 1–4, 5–7, 8–10. */
export function starsOf(score: number | null): 0 | 1 | 2 | 3 {
  if (score === null) return 0;
  return score >= 8 ? 3 : score >= 5 ? 2 : 1;
}

export function levelOf(tasks: readonly InternTask[], stage: InternStage): InternLevel {
  const open = openTaskOf(tasks);
  const score = stageScore(tasks, stage);
  if (open?.stage === stage) {
    const status: LevelStatus = open.status === "submitted" ? "review" : open.returnNote ? "returned" : "active";
    return { stage, status, task: open, score, stars: starsOf(score) };
  }
  if (score === null) return { stage, status: "locked", task: null, score: null, stars: 0 };
  const graded = [...tasks].reverse().find((t) => t.stage === stage && t.status === "graded" && t.score !== null) ?? null;
  return { stage, status: "done", task: graded, score, stars: starsOf(score) };
}

export function levelsOf(tasks: readonly InternTask[]): InternLevel[] {
  return INTERN_STAGES.map((s) => levelOf(tasks, s.key));
}

/** Где стоит герой: на открытом уровне, иначе на последнем пройденном; всё пройдено — у премьеры. */
export function heroNode(tasks: readonly InternTask[], promoted = false): WorldNode {
  if (promoted) return "final";
  const open = openTaskOf(tasks);
  if (open) return open.stage;
  const levels = levelsOf(tasks);
  if (levels.every((l) => l.status === "done")) return "final";
  let last: InternTask | null = null;
  for (const t of tasks) if (t.status === "graded" && (!last || (t.gradedAt ?? 0) >= (last.gradedAt ?? 0))) last = t;
  return last ? last.stage : "start";
}

/** Уроки, которые стажёру уже открыты: «Старт» — всегда, уровень — когда ответственный его открыл. */
export function openLessons(lessons: readonly InternLesson[], tasks: readonly InternTask[]): InternLesson[] {
  const opened = new Set<string>(["start"]);
  for (const t of tasks) if (t.status === "active" || t.status === "submitted" || t.status === "graded") opened.add(t.stage);
  return lessons.filter((l) => l.published && opened.has(l.stage));
}

export function lessonsOf(lessons: readonly InternLesson[], stage: InternLessonStage): InternLesson[] {
  return lessons.filter((l) => l.stage === stage).sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title, "ru"));
}

/** Сколько верных ответов нужно, чтобы урок зачёлся (70 %, как в базе). */
export function quizPassMark(total: number): number {
  return total <= 0 ? 0 : Math.ceil(total * 0.7);
}

// ---------------------------------------------------------------------
// Опыт и звания.
// ---------------------------------------------------------------------

export const XP = {
  lesson: 20,
  quizRight: 5,
  scene: 2,
  sceneMax: 60,
  submit: 30,
  scorePoint: 20,
  firstTake: 40,
} as const;

export interface XpParts {
  lessons: number;
  scenes: number;
  tasks: number;
  awards: number;
  total: number;
}

/** Работу уже сдавали. Вернули на доработку — сдача всё равно была: опыт и «Первый дубль» не отбираем. */
const wasSent = (t: InternTask) => t.status === "submitted" || t.status === "graded" || (t.status === "active" && t.returns > 0);

export function xpOf(tasks: readonly InternTask[], game: InternGameData): XpParts {
  let lessons = 0;
  for (const d of game.done) lessons += XP.lesson + Math.min(d.correct, d.total) * XP.quizRight;
  let scenes = 0;
  let work = 0;
  for (const t of tasks) {
    if (t.status === "cancelled" || t.status === "queued") continue;
    const shot = game.shots[t.id];
    if (shot) scenes += Math.min(XP.sceneMax, new Set(shot.scenes).size * XP.scene);
    if (wasSent(t)) work += XP.submit;
    if (t.status === "graded" && t.score !== null) work += t.score * XP.scorePoint + (t.returns === 0 ? XP.firstTake : 0);
  }
  let awards = 0;
  for (const a of game.awards) awards += a.xp;
  return { lessons, scenes, tasks: work, awards, total: lessons + scenes + work + awards };
}

/** Опыт за одну оценку — для экрана «Дубль принят». */
export function gradeXp(task: Pick<InternTask, "score" | "returns">): number {
  return (task.score ?? 0) * XP.scorePoint + (task.returns === 0 ? XP.firstTake : 0);
}

export const RANKS: ReadonlyArray<{ title: string; from: number }> = [
  { title: "Новичок", from: 0 },
  { title: "Помощник оператора", from: 80 },
  { title: "Оператор", from: 250 },
  { title: "Монтажёр", from: 500 },
  { title: "Режиссёр", from: 800 },
  { title: "Продюсер", from: 1100 },
  { title: "Звезда премьеры", from: 1500 },
];

export interface InternRank {
  /** С единицы. */
  level: number;
  title: string;
  from: number;
  /** null — выше некуда. */
  next: number | null;
  nextTitle: string | null;
  /** Доля пути до следующего звания, 0..1. */
  progress: number;
}

export function rankOf(xp: number): InternRank {
  let i = 0;
  while (i + 1 < RANKS.length && xp >= RANKS[i + 1].from) i++;
  const next = RANKS[i + 1] ?? null;
  return {
    level: i + 1,
    title: RANKS[i].title,
    from: RANKS[i].from,
    next: next?.from ?? null,
    nextTitle: next?.title ?? null,
    progress: next ? Math.max(0, Math.min(1, (xp - RANKS[i].from) / (next.from - RANKS[i].from))) : 1,
  };
}

// ---------------------------------------------------------------------
// Достижения — тоже выводятся, а не хранятся.
// ---------------------------------------------------------------------

export interface InternAchievement {
  id: string;
  title: string;
  text: string;
  got: boolean;
}

const DAY = 86_400_000;

export function achievementsOf(
  tasks: readonly InternTask[],
  game: InternGameData,
  promoted = false
): InternAchievement[] {
  const sent = tasks.filter(wasSent);
  const graded = tasks.filter((t) => t.status === "graded" && t.score !== null);
  const levels = levelsOf(tasks);
  const quizzes = game.done.filter((d) => d.total > 0);
  return [
    { id: "first-take", title: "Первый дубль", text: "Сдать первую работу", got: sent.length > 0 },
    { id: "one-take", title: "С первого дубля", text: "Получить оценку без доработок", got: graded.some((t) => t.returns === 0) },
    { id: "ten", title: "Десятка", text: "Получить 10 из 10", got: graded.some((t) => t.score === 10) },
    {
      id: "fast",
      title: "Быстрая съёмка",
      text: "Сдать задание за сутки",
      // Время первой сдачи после доработки база уже не хранит, но сдача была не позже возврата.
      got: sent.some((t) => Math.min(t.submittedAt ?? Infinity, t.returnedAt ?? Infinity) - t.issuedAt <= DAY),
    },
    {
      id: "comeback",
      title: "Дубль два",
      text: "Исправить работу и получить 8 или выше",
      got: graded.some((t) => t.returns > 0 && (t.score ?? 0) >= 8),
    },
    {
      id: "scholar",
      title: "Теоретик",
      text: "Пройти 5 уроков",
      got: game.done.length >= 5,
    },
    { id: "sharp", title: "Без единой ошибки", text: "Ответить на весь тест верно", got: quizzes.some((d) => d.correct === d.total) },
    { id: "halfway", title: "Полпути", text: "Пройти два уровня", got: levels.filter((l) => l.score !== null).length >= 2 },
    { id: "all-levels", title: "Весь фильм", text: "Пройти все четыре уровня", got: levels.every((l) => l.score !== null) },
    { id: "team", title: "В команде", text: "Попасть на премьеру", got: promoted },
  ];
}

// ---------------------------------------------------------------------
// Состояние мира для 3D-сцены и плоской карты.
// ---------------------------------------------------------------------

export type WorldNodeStatus = "locked" | "open" | "review" | "done";

export interface WorldNodeState {
  key: WorldNode;
  status: WorldNodeStatus;
  stars: 0 | 1 | 2 | 3;
}

export function worldNodesOf(tasks: readonly InternTask[], opts: { approved: boolean; promoted: boolean }): WorldNodeState[] {
  const levels = levelsOf(tasks);
  const allDone = levels.every((l) => l.status === "done");
  return [
    { key: "start", status: tasks.length || !opts.approved ? "done" : "open", stars: 0 },
    ...levels.map(
      (l): WorldNodeState => ({
        key: l.stage,
        status: l.status === "locked" ? "locked" : l.status === "review" ? "review" : l.status === "done" ? "done" : "open",
        stars: l.stars,
      })
    ),
    { key: "final", status: opts.promoted ? "done" : allDone ? "open" : "locked", stars: 0 },
  ];
}
