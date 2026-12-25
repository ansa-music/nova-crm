import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Moment } from "@/components/interns/game/Moments";
import { taskTitle, type InternSeat, type InternStage, type InternTask } from "@/services/internService";
import { heroCode, levelsOf, parseHero, rankOf, xpOf, type InternAward, type InternGameData, type InternHero } from "@/utils/internGame";

/**
 * Что случилось, пока стажёр не смотрел: новое задание, оценка, возврат,
 * награда, звание, премьера. Сравниваем базу с тем, что человек уже видел на
 * этом устройстве, и показываем сценами по одной.
 *
 * Пока сцена не показана, экран живёт в «прошлом» (`view`): уровень ещё закрыт,
 * опыт прежний. Иначе герой убегал бы на новый остров раньше, чем с него
 * слетит чехол, а полоса опыта росла бы до экрана с оценкой.
 */

const DAY = 86_400_000;
const FIRST_LOOK_MS = 7 * DAY;
const MAX_IN_ROW = 3;

export interface GameSnapshot {
  tasks: readonly InternTask[];
  game: InternGameData;
  promoted: boolean;
}

type GameEvent = { key: string; at: number } & (
  | { kind: "unlock" | "returned"; task: InternTask }
  /** `prev` — прошлая оценка, если её поменяли. */
  | { kind: "grade"; task: InternTask; prev: number | null }
  | { kind: "award"; award: InternAward }
  | { kind: "rankup"; level: number }
  | { kind: "premiere" }
);

/** Память устройства. `last` — чем закончилась игра: взятому в команду база задания уже не отдаёт. */
export interface SeenGame {
  keys: ReadonlySet<string>;
  rank: number | null;
  /** Уже поставлены в очередь: при новых событиях с экрана не пропадают. */
  queued: readonly string[];
  /** На этом устройстве игру ещё не открывали. */
  first: boolean;
}

export interface LastGame {
  stars: Partial<Record<InternStage, 0 | 1 | 2 | 3>>;
  xp: number;
  hero: InternHero | null;
}

const seenKey = (internId: string) => `nova:intern-seen:${internId}`;

interface StoredSeen {
  keys?: unknown;
  rank?: unknown;
  last?: { stars?: LastGame["stars"]; xp?: number; hero?: string | null };
}

function readStored(internId: string): StoredSeen | null {
  try {
    const raw = window.localStorage.getItem(seenKey(internId));
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" ? (v as StoredSeen) : null;
  } catch {
    return null;
  }
}

export function readSeen(internId: string): SeenGame {
  const v = readStored(internId);
  if (!v || !Array.isArray(v.keys)) return { keys: new Set(), rank: null, queued: [], first: true };
  return {
    keys: new Set(v.keys.filter((k): k is string => typeof k === "string")),
    rank: typeof v.rank === "number" ? v.rank : null,
    queued: [],
    first: false,
  };
}

export function readLastGame(internId: string): LastGame | null {
  const last = readStored(internId)?.last;
  return last ? { stars: last.stars ?? {}, xp: Number(last.xp) || 0, hero: parseHero(last.hero) } : null;
}

function writeSeen(internId: string, seen: SeenGame, last: LastGame | null) {
  try {
    const stored: StoredSeen = {
      keys: [...seen.keys],
      rank: seen.rank,
      last: last ? { ...last, hero: last.hero ? heroCode(last.hero) : null } : undefined,
    };
    window.localStorage.setItem(seenKey(internId), JSON.stringify(stored));
  } catch {
    /* приватный режим: сцены повторятся после перезагрузки */
  }
}

/** Номер дубля в ключе: та же оценка за переснятую работу — новая новость. */
const gradeKey = (t: InternTask) => `grade:${t.id}:${t.returns}:${t.score}`;

function lastScoreSeen(keys: ReadonlySet<string>, t: InternTask): number | null {
  const prefix = `grade:${t.id}:${t.returns}:`;
  for (const k of keys) if (k.startsWith(prefix)) return Number(k.slice(prefix.length));
  return null;
}

/** Из оценок задания помним только последнюю: 9 → 6 → 9 — опять новость. */
function remember(keys: Set<string>, key: string) {
  if (key.startsWith("grade:")) {
    const task = key.split(":").slice(0, -2).join(":") + ":";
    for (const k of keys) if (k.startsWith(task)) keys.delete(k);
  }
  keys.add(key);
}

function eventsOf(s: GameSnapshot, keys: ReadonlySet<string>): GameEvent[] {
  const out: GameEvent[] = [];
  let lastGrade = 0;
  for (const t of s.tasks) if (t.status === "graded") lastGrade = Math.max(lastGrade, t.gradedAt ?? 0);
  for (const task of s.tasks) {
    if (task.status === "graded" && task.score !== null) {
      out.push({ kind: "grade", key: gradeKey(task), at: task.gradedAt ?? 0, task, prev: lastScoreSeen(keys, task) });
    } else if (task.status === "active" && task.returns > 0) {
      out.push({ kind: "returned", key: `return:${task.id}:${task.returns}`, at: task.returnedAt ?? 0, task });
    } else if (task.status === "active") {
      // Задание из очереди могли завести раньше, чем оценили прошлое: открылось оно всё равно после оценки.
      out.push({ kind: "unlock", key: `open:${task.id}`, at: Math.max(task.issuedAt, lastGrade + 1), task });
    }
  }
  for (const award of s.game.awards) out.push({ kind: "award", key: `award:${award.id}`, at: award.at, award });
  if (s.promoted) out.push({ kind: "premiere", key: "premiere", at: Number.MAX_SAFE_INTEGER });
  return out.sort((a, b) => a.at - b.at);
}

/** Снимок без ещё не показанных событий. */
function hide(s: GameSnapshot, hidden: readonly GameEvent[]): GameSnapshot {
  if (!hidden.length) return s;
  let { tasks, game, promoted } = s;
  for (const e of hidden) {
    if (e.kind === "unlock") tasks = tasks.filter((t) => t.id !== e.task.id);
    else if (e.kind === "returned")
      tasks = tasks.map((t) => (t.id === e.task.id ? { ...t, status: "submitted", returnNote: null, returns: t.returns - 1 } : t));
    else if (e.kind === "grade")
      tasks = tasks.map((t) =>
        t.id !== e.task.id ? t : e.prev !== null ? { ...t, score: e.prev } : { ...t, status: "submitted", score: null, gradedAt: null, review: null }
      );
    else if (e.kind === "award") game = { ...game, awards: game.awards.filter((a) => a.id !== e.award.id) };
    else if (e.kind === "premiere") promoted = false;
  }
  return { tasks, game, promoted };
}

const totalXp = (s: GameSnapshot) => xpOf(s.tasks, s.game).total;

export interface MomentPlan {
  queue: GameEvent[];
  /** Старое — молча считаем увиденным. */
  silent: string[];
  view: GameSnapshot;
  rank: number;
}

/** Оценку, возврат и новый уровень не выбрасываем никогда; предел подряд — только для наград. */
function pickFresh(rest: readonly GameEvent[], kept: number, s: GameSnapshot): GameEvent[] {
  // После этой оценки он уже сдавал другую работу — значит, видел её на другом устройстве.
  const sentAt = Math.max(0, ...s.tasks.map((t) => t.submittedAt ?? 0));
  const news = rest.filter((e) => !(e.kind === "grade" && e.prev === null && e.at < sentAt));
  const awards = news.filter((e) => e.kind === "award");
  const shown = new Set(awards.slice(-Math.max(1, MAX_IN_ROW - kept - (news.length - awards.length))));
  return news.filter((e) => e.kind !== "award" || shown.has(e));
}

/** Чистый расчёт: что показать и как выглядит экран до показа. */
export function planMoments(s: GameSnapshot, seen: SeenGame, now: number, rankKnown = true): MomentPlan {
  const fresh = eventsOf(s, seen.keys).filter((e) => !seen.keys.has(e.key));
  const kept = seen.queued.map((k) => fresh.find((e) => e.key === k)).filter((e): e is GameEvent => Boolean(e));
  const rest = fresh.filter((e) => !seen.queued.includes(e.key));
  // Впервые на устройстве — только самое свежее: иначе старые оценки шли бы сценами подряд.
  const chosen = seen.first ? rest.filter((e) => e.at >= now - FIRST_LOOK_MS).slice(-1) : pickFresh(rest, kept.length, s);
  const queue = [...kept, ...chosen];

  const before = rankOf(totalXp(hide(s, queue))).level;
  const known = seen.rank ?? before;
  if (rankKnown) {
    // Звание — сразу после того, что его дало. Уже стояло в очереди — с места не двигаем: его могли начать показывать.
    const held = seen.queued.findIndex((k) => k.startsWith("rank:"));
    const places = held < 0 ? [] : [kept.filter((e) => seen.queued.indexOf(e.key) < held).length];
    places.push(queue.reduce((at, e, i) => (e.kind === "grade" || e.kind === "award" ? i + 1 : at), 0) || queue.length);
    for (const at of places) {
      const level = rankOf(totalXp(hide(s, queue.slice(at)))).level;
      if (level <= known) continue;
      queue.splice(at, 0, { kind: "rankup", key: `rank:${level}`, at: now, level });
      break;
    }
  }

  // Мимо очереди — то, что молча считаем увиденным: выданное и уже сданное тоже.
  const shown = new Set(queue.map((e) => e.key));
  const silent = fresh.filter((e) => !shown.has(e.key)).map((e) => e.key);
  for (const t of s.tasks) if (!shown.has(`open:${t.id}`) && !seen.keys.has(`open:${t.id}`)) silent.push(`open:${t.id}`);
  return { queue, silent: [...new Set(silent)], view: hide(s, queue), rank: Math.max(known, 1) };
}

function momentOf(e: GameEvent, s: GameSnapshot, rest: readonly GameEvent[], seat: InternSeat, onEnter: () => void): Moment {
  switch (e.kind) {
    case "unlock":
      return { kind: "unlock", stage: e.task.stage, title: taskTitle(e.task.scenario) };
    case "returned":
      return { kind: "returned", task: e.task };
    case "grade":
      return { kind: "grade", task: e.task, prev: e.prev, xpBefore: totalXp(hide(s, [e, ...rest])), xpAfter: totalXp(hide(s, rest)) };
    case "award":
      return { kind: "award", award: e.award };
    case "rankup":
      return { kind: "rankup", rank: rankOf(totalXp(hide(s, rest))) };
    case "premiere":
      return { kind: "premiere", nick: seat.nick?.trim() || seat.name, workspaceName: seat.workspaceName, onEnter };
  }
}

export interface GameMoments {
  queue: Moment[];
  /** Первая сцена очереди показана. */
  finish: () => void;
  /** Снять всё разом: сцены не смогли показаться. */
  finishAll: () => void;
  /** Экран до непоказанных событий. */
  view: GameSnapshot;
}

export function useGameMoments({
  seat,
  tasks,
  game,
  promoted,
  ready,
  full,
  preview,
  onEnter,
}: GameSnapshot & {
  seat: InternSeat;
  /** Ответ про уроки и награды уже есть, пусть и отказ, — сцены можно показывать. */
  ready: boolean;
  /** Он не отказ: опыт настоящий, и по нему можно судить о звании. */
  full: boolean;
  /** «Глазами стажёра»: сцен нет, память устройства не трогаем. */
  preview: boolean;
  /** Кнопка премьеры «Открыть мой стол»: пролистать её нельзя, это единственный выход. */
  onEnter: () => void;
}): GameMoments {
  const id = seat.internId;
  const [seen, setSeen] = useState<{ id: string; v: SeenGame }>(() => ({ id, v: readSeen(id) }));
  const mine = seen.id === id ? seen.v : readSeen(id);
  if (seen.id !== id) setSeen({ id, v: mine });

  const snapshot = useMemo<GameSnapshot>(() => ({ tasks, game, promoted }), [tasks, game, promoted]);
  const plan = useMemo(() => (preview ? null : planMoments(snapshot, mine, Date.now(), full)), [preview, snapshot, mine, full]);

  // Одна и та же сцена обязана оставаться тем же объектом: опрос базы раз в 30 с не должен запускать её заново.
  // Запоминаем только первую: у остальных опыт и звание ещё зависят от того, что придёт раньше них.
  const cache = useRef(new Map<string, Moment>());
  const enterRef = useRef(onEnter);
  enterRef.current = onEnter;
  const queue = useMemo(() => {
    if (!plan || !ready) return [];
    return plan.queue.map((e, i) => {
      const key = `${id}:${e.key}`;
      const known = i === 0 ? cache.current.get(key) : undefined;
      if (known) return known;
      const made = momentOf(e, snapshot, plan.queue.slice(i + 1), seat, () => enterRef.current());
      if (i === 0) cache.current.set(key, made);
      return made;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, ready, id]);

  // Увиденное и очередь — в память. Только когда игра дочитана: иначе прежние награды сошли бы за новые.
  useEffect(() => {
    if (!plan || !ready) return;
    const queued = plan.queue.map((e) => e.key);
    const same = !(full && (mine.first || mine.rank === null)) && !plan.silent.length && queued.join() === mine.queued.join();
    const keys = new Set(mine.keys);
    for (const k of plan.silent) remember(keys, k);
    const next: SeenGame = same ? mine : { keys, rank: full ? (mine.rank ?? plan.rank) : mine.rank, queued, first: full ? false : mine.first };
    const stars: LastGame["stars"] = {};
    for (const l of levelsOf(snapshot.tasks)) if (l.stars) stars[l.stage] = l.stars;
    // Взятому в команду задания уже не приходят — последнее, что знали, не затираем.
    writeSeen(id, next, promoted || !full ? readLastGame(id) : { stars, xp: totalXp(snapshot), hero: snapshot.game.hero });
    if (!same) setSeen({ id, v: next });
  }, [plan, ready, full, id, mine, snapshot, promoted]);

  const planRef = useRef(plan);
  planRef.current = plan;
  const markSeen = useCallback(
    (count: number) => {
      const done = planRef.current?.queue.slice(0, count) ?? [];
      if (!done.length) return;
      for (const e of done) cache.current.delete(`${id}:${e.key}`);
      setSeen((cur) => {
        if (cur.id !== id) return cur;
        const keys = new Set(cur.v.keys);
        let rank = cur.v.rank;
        for (const e of done) {
          if (e.kind === "rankup") rank = Math.max(rank ?? 1, e.level);
          else remember(keys, e.key);
        }
        const v: SeenGame = { ...cur.v, keys, rank, queued: cur.v.queued.filter((k) => !done.some((e) => e.key === k)) };
        // Сразу на диск: вкладку могут закрыть до следующей отрисовки.
        writeSeen(id, v, readLastGame(id));
        return { id, v };
      });
    },
    [id]
  );

  return {
    queue,
    finish: useCallback(() => markSeen(1), [markSeen]),
    finishAll: useCallback(() => markSeen(Number.MAX_SAFE_INTEGER), [markSeen]),
    view: plan?.view ?? snapshot,
  };
}
