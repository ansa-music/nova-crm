import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { Lock, Ticket } from "lucide-react";
import { toast } from "sonner";
import { GameHelp } from "@/components/interns/game/GameHelp";
import { useGameTheme } from "@/components/interns/game/GameUi";
import { HeroPicker } from "@/components/interns/game/HeroPicker";
import { Hud } from "@/components/interns/game/Hud";
import { LevelScreen } from "@/components/interns/game/LevelScreen";
import { Moments, type Moment } from "@/components/interns/game/Moments";
import { NowCard, nowOf, type NowAction } from "@/components/interns/game/NowCard";
import { ProfileSheet } from "@/components/interns/game/ProfileSheet";
import { TalkButton, TalkSheet } from "@/components/interns/game/TalkSheet";
import { WorldStage, type WorldRef } from "@/components/interns/game/WorldStage";
import { playGame } from "@/components/interns/game/gameSound";
import { parseScript, readDraft, unsentScenes } from "@/components/interns/game/taskText";
import { readLastGame, useGameMoments } from "@/components/interns/game/useGameMoments";
import { AskMentorContext, useMyTalk, type TalkAbout } from "@/components/interns/game/useMyTalk";
import type { WorldEffect, WorldInsets, WorldState } from "@/components/interns/game/world/types";
import { useBackCloses } from "@/hooks/useBackCloses";
import { saveInternShots, setInternHero, type InternGameSeat, type InternQuizResult } from "@/services/internGameService";
import { openTaskOf, stageLabel, type InternSeat, type InternStage, type InternTask } from "@/services/internService";
import {
  DEFAULT_HERO,
  EMPTY_GAME,
  heroCode,
  heroNode,
  levelOf,
  lessonsOf,
  nodeLabel,
  openLessons,
  parseHero,
  rankOf,
  worldNodesOf,
  xpOf,
  type InternGameData,
  type InternHero,
  type InternLesson,
  type InternLessonDone,
  type InternLessonStage,
  type InternShots,
  type WorldNode,
} from "@/utils/internGame";
import { cn } from "@/utils/cn";

/**
 * Вся игра стажёра: мир на весь экран, поверх — герой с опытом, хлопушка «Что
 * делать сейчас», панель уровня и сцены-награды. Её же ответственный открывает
 * «глазами стажёра» (`preview`): тогда ничего не пишется — ни в базу, ни в
 * память устройства.
 */
export interface GameShellProps {
  seat: InternSeat;
  /** Уроки, герой, награды. null — ещё не пришли или их в базе нет. */
  game: InternGameSeat | null;
  /** `missing` — функций игры в базе ещё нет: играем без уроков и наград. */
  gameStatus: "loading" | "ok" | "ready" | "missing" | "error";
  /** По умолчанию — уроки из `game`. */
  lessons?: readonly InternLesson[];
  /** «Глазами стажёра» у ответственного. */
  preview?: boolean;
  /** Перечитать базу (после сдачи, урока, выбора героя). */
  onRefresh?: () => Promise<void>;
  /** Стажёр — выйти из аккаунта, ответственный — закрыть просмотр. */
  onExit: () => void;
  /** Стажировка сразу в нескольких компаниях. */
  seats?: readonly InternSeat[];
  onSeat?: (internId: string) => void;
  /** Взяли в команду — открыть рабочий стол. */
  onOpenDesk?: () => Promise<void>;
}

/** Размеры панели задаёт `LevelScreen`: от этой ширины она сбоку, уже — на весь экран. */
const PANEL_FROM = 900;
const PANEL_W = 584;

/**
 * Тот же ключ, что у «Как играть» на старте: одни и те же правила дважды не
 * показываем. Свой у каждого стажёра: на общем компьютере второй не видел бы
 * вступления, а прежний общий ключ ставил ещё старый кабинет — про игру он молчит.
 */
const introKey = (internId: string) => `nova:intern-help-seen:${internId}`;
const heroKey = (internId: string) => `nova:intern-hero:${internId}`;

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* приватный режим */
  }
}

/** Высота элемента вместе с её изменениями: мир держит острова в свободной части экрана. */
function useHeight(): [(el: HTMLElement | null) => void, number] {
  const [height, setHeight] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (!el) return setHeight(0);
    ro.current = new ResizeObserver(() => setHeight(Math.round(el.getBoundingClientRect().height)));
    ro.current.observe(el);
  }, []);
  return [ref, height];
}

/** Сцена-награда упала — считаем показанной: иначе экран навсегда остался бы «до оценки». */
class MomentGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Сам экран уровня рисует `LevelScreen`; здесь «Назад» телефона и «человек печатает — сцены подождут». */
function LevelPanel({ onClose, onTyping, children }: { onClose: () => void; onTyping: (on: boolean) => void; children: ReactNode }) {
  useBackCloses(onClose);
  useEffect(() => () => onTyping(false), [onTyping]);
  const isField = (t: EventTarget) => t instanceof HTMLElement && t.matches("input:not([type=checkbox]):not([type=radio]), textarea");
  return (
    <div className="contents" onFocus={(e) => isField(e.target) && onTyping(true)} onBlur={(e) => isField(e.target) && onTyping(false)}>
      {children}
    </div>
  );
}

export function GameShell({ seat, game, gameStatus, lessons: lessonsProp, preview = false, onRefresh, onExit, seats = [], onSeat, onOpenDesk }: GameShellProps) {
  useGameTheme();
  const reduced = useReducedMotion();
  const ws = seat.workspaceId;
  const refresh = useCallback(async () => {
    if (!preview) await onRefresh?.();
  }, [onRefresh, preview]);

  // -------------------------------------------------------------------
  // Данные: база плюс то, что стажёр сделал секунду назад.
  // -------------------------------------------------------------------
  const [mine, setMine] = useState<{ done: Record<string, InternLessonDone>; shots: Record<string, InternShots> }>({ done: {}, shots: {} });
  const data = useMemo<InternGameData>(() => {
    const base: InternGameData = game ?? EMPTY_GAME;
    const done = new Map(base.done.map((d) => [d.lessonId, d]));
    for (const d of Object.values(mine.done)) {
      const cur = done.get(d.lessonId);
      done.set(d.lessonId, cur ? { ...cur, correct: Math.max(cur.correct, d.correct) } : d);
    }
    const shots = { ...base.shots };
    // Другая раскладка (`rev`) — ответственный переставил сцены, наши номера уже про другие.
    const fresh = (s: InternShots | undefined, base?: InternShots) => Boolean(s) && (s?.at ?? 0) >= (base?.at ?? 0) && (s?.rev ?? 0) === (base?.rev ?? 0);
    for (const [taskId, s] of Object.entries(mine.shots)) if (fresh(s, shots[taskId])) shots[taskId] = s;
    // Что не успело доехать до базы, лежит в черновике на устройстве — показываем вместе с ним.
    const open = openTaskOf(seat.tasks);
    if (!preview && open?.status === "active" && !fresh(mine.shots[open.id], base.shots[open.id])) {
      const scenes = unsentScenes(open.id, base.shots[open.id]);
      // Без времени: экран уровня по нему поймёт, что в базе этого ещё нет, и допишет.
      if (scenes) shots[open.id] = { scenes, total: shots[open.id]?.total ?? 0, at: null, rev: shots[open.id]?.rev };
    }
    return { hero: base.hero, awards: base.awards, done: [...done.values()], shots };
  }, [game, mine, preview, seat.tasks]);

  // Отметки, застрявшие на устройстве, отправляем при входе: ответственный видит их, а не «снято 2 из 8».
  const pushedShots = useRef(false);
  useEffect(() => {
    if (preview || pushedShots.current || !game) return;
    pushedShots.current = true;
    const open = openTaskOf(seat.tasks);
    if (open?.status !== "active") return;
    const base = game.shots[open.id];
    const total = parseScript(open.scenario).scenes.length;
    const scenes = unsentScenes(open.id, base)?.filter((n) => n <= total);
    if (scenes) void saveInternShots(ws, open.id, scenes, total, base?.rev).then(refresh, () => undefined);
  }, [game, preview, refresh, seat.tasks, ws]);

  const enterRef = useRef<() => void>(() => undefined);
  const known = gameStatus === "ok" || gameStatus === "ready" || gameStatus === "missing" || seat.promoted;
  const moments = useGameMoments({
    seat,
    tasks: seat.tasks,
    game: data,
    promoted: seat.promoted,
    ready: gameStatus !== "loading" || seat.promoted,
    full: known,
    preview,
    onEnter: () => enterRef.current(),
  });
  const { tasks, promoted } = moments.view;
  const shownGame = moments.view.game;
  const lessons = useMemo(() => openLessons(lessonsProp ?? game?.lessons ?? [], tasks), [lessonsProp, game?.lessons, tasks]);

  // -------------------------------------------------------------------
  // Герой: база, а пока её ответа нет — это устройство.
  // -------------------------------------------------------------------
  const last = useMemo(() => (preview ? null : readLastGame(seat.internId)), [preview, seat.internId]);
  const [localHero, setLocalHero] = useState<{ id: string; hero: InternHero } | null>(null);
  const storedHero = useMemo(() => (preview ? null : parseHero(readLocal(heroKey(seat.internId)))), [preview, seat.internId]);
  const chosen = (localHero?.id === seat.internId ? localHero.hero : null) ?? data.hero ?? storedHero ?? last?.hero ?? null;
  // Ответ про героя ещё в пути или сорвался — «выберите героя» было бы неправдой.
  const heroKnown = chosen !== null || gameStatus === "loading" || gameStatus === "error";
  const hero = chosen ?? DEFAULT_HERO;

  const saveHero = useCallback(
    async (next: InternHero) => {
      if (preview) return;
      setLocalHero({ id: seat.internId, hero: next });
      writeLocal(heroKey(seat.internId), heroCode(next));
      if (gameStatus === "missing") return;
      try {
        await setInternHero(ws, next);
        await refresh();
      } catch {
        toast.error("Герой пока сохранён только на этом устройстве. Попробуем ещё раз позже.");
      }
    },
    [gameStatus, preview, refresh, seat.internId, ws]
  );
  // Героя выбрали, пока база была недоступна, — дописываем один раз за вход.
  const pushedHero = useRef(false);
  useEffect(() => {
    if (preview || pushedHero.current || !seat.approved || (gameStatus !== "ok" && gameStatus !== "ready") || data.hero || !storedHero) return;
    pushedHero.current = true;
    void setInternHero(ws, storedHero).then(refresh, () => undefined);
  }, [data.hero, gameStatus, preview, refresh, seat.approved, storedHero, ws]);

  // -------------------------------------------------------------------
  // Окна.
  // -------------------------------------------------------------------
  const [panel, setPanelNode] = useState<InternLessonStage | null>(null);
  const [startAt, setStartAt] = useState<{ lesson?: string; guide?: boolean } | undefined>(undefined);
  const setPanel = useCallback((node: InternLessonStage | null, at?: { lesson?: string; guide?: boolean }) => {
    setStartAt(at);
    setPanelNode(node);
  }, []);
  const [profile, setProfile] = useState(false);
  const [picker, setPicker] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // Вступление видят все: и тот, кто ждал подтверждения с открытой вкладкой, и тот, кто начал в прежнем кабинете.
  const [introSeen, setIntroSeen] = useState(() => readLocal(introKey(seat.internId)) === "1");
  const intro = !preview && seat.approved && !seat.promoted && !introSeen && !picker && !profile && panel === null;
  const help: "intro" | "help" | null = helpOpen ? "help" : intro ? "intro" : null;
  const [typing, setTyping] = useState(false);
  const [quiz, setQuiz] = useState(false);
  const [desk, setDesk] = useState(false);
  const [crashes, setCrashes] = useState(0);
  const closePanel = useCallback(() => setPanel(null), [setPanel]);

  // Переписка с ответственным: из шапки — обо всём, из сцены — сразу про неё.
  const talk = useMyTalk(ws, !preview && seat.approved && !seat.promoted);
  const [talkOpen, setTalkOpen] = useState(false);
  const [talkAbout, setTalkAbout] = useState<TalkAbout | null>(null);
  const openTalk = useCallback((about: TalkAbout | null) => {
    setTalkAbout(about);
    setTalkOpen(true);
  }, []);
  const closeTalk = useCallback(() => setTalkOpen(false), []);
  const clearTalkAbout = useCallback(() => setTalkAbout(null), []);

  // Сменили компанию — окна прошлой не переносим.
  useEffect(() => {
    setPanel(null);
    setProfile(false);
    setTalkOpen(false);
  }, [seat.internId, setPanel]);

  const head = moments.queue[0] ?? null;
  // Награда и звание подождут, пока открыт уровень; оценка, возврат и новый уровень — нет (даже если стоят за ними),
  // лишь бы он не печатал и не отвечал на тест.
  const urgent = moments.queue.some((m) => m.kind !== "award" && m.kind !== "rankup");
  const busy = profile || talkOpen || picker || help !== null || (panel !== null && (typing || quiz || !urgent));
  const showing = busy || !head ? [] : moments.queue;
  const live = showing.length > 0;
  useEffect(() => {
    if (live) setPanel(null);
  }, [live, setPanel]);
  // «К заданию», «К съёмке» — сразу в уровень, но после всех сцен очереди.
  const goTo = useRef<InternStage | null>(null);
  const onMomentDone = useCallback(
    (m: Moment, go: boolean) => {
      if (go && m.kind === "unlock") goTo.current = m.stage;
      if (go && m.kind === "returned") goTo.current = m.task.stage;
      if (goTo.current && moments.queue.length <= 1) {
        setPanel(goTo.current);
        goTo.current = null;
      }
      moments.finish();
    },
    [moments.finish, moments.queue.length, setPanel]
  );
  const first = moments.queue.find((m) => m.kind !== "rankup");
  const news = !first ? null : first.kind === "award" ? first.award.id : "task" in first ? `${first.kind}:${first.task.id}:${first.task.returns}:${first.task.score}` : first.kind;
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (!news || live || panel === null || told.current === news) return;
    told.current = news;
    toast("Есть новости от ответственного", { action: { label: "Посмотреть", onClick: closePanel } });
  }, [news, live, panel, closePanel]);

  // -------------------------------------------------------------------
  // Мир.
  // -------------------------------------------------------------------
  const worldRef: WorldRef = useRef(null);
  const play = useCallback((e: WorldEffect) => worldRef.current?.play(e) ?? Promise.resolve(), []);
  const [hudRef, hudH] = useHeight();
  const [cardRef, cardH] = useHeight();
  const [{ width, height }, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  /** Карточке есть место сбоку от мира — компьютер или телефон на боку; иначе она под ним. */
  const side = width >= 1024 || (width >= 640 && height < 560);
  /** Панель уровня заняла весь экран: мир под ней не виден и отдыхает. */
  const covered = panel !== null && width < PANEL_FROM;
  useEffect(() => {
    const on = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  // Письмо от ответственного видно числом на кнопке в шапке. Уровень на весь экран её закрыл — говорим тостом.
  const letter = talk.unread > 0 ? (talk.messages.filter((m) => m.from === "staff").pop()?.id ?? null) : null;
  const toldLetter = useRef<string | null>(null);
  useEffect(() => {
    if (!letter || toldLetter.current === letter) return;
    toldLetter.current = letter;
    if (covered && !talkOpen) toast("Ответственный написал вам", { action: { label: "Прочитать", onClick: () => openTalk(null) } });
  }, [covered, letter, openTalk, talkOpen]);
  const panelW = panel !== null && !covered ? PANEL_W : 0;
  /** Афиша нового уровня: камера сразу у острова, а место под афишу мир оставляет сбоку (на телефоне — снизу). */
  const poster = showing[0]?.kind === "unlock" ? showing[0].stage : null;

  const world = useMemo<WorldState>(() => {
    const nodes = seat.promoted
      ? worldNodesOf(tasks, { approved: true, promoted }).map((n) =>
          // Старая база заданий взятому в команду не отдаёт — тогда звёзды помнит устройство.
          n.key === "final" ? { ...n, status: promoted ? ("done" as const) : ("open" as const) } : { ...n, status: "done" as const, stars: n.key === "start" ? (0 as const) : n.stars || (last?.stars[n.key] ?? 0) }
        )
      : worldNodesOf(tasks, { approved: seat.approved, promoted });
    return {
      nodes,
      heroAt: seat.promoted ? (promoted ? "final" : "ultima") : heroNode(tasks),
      hero,
      focus: poster ?? panel,
      trophies: shownGame.awards.slice(-8).map((a) => a.icon),
    };
  }, [hero, last, panel, poster, promoted, seat.approved, seat.promoted, shownGame.awards, tasks]);

  const insets = useMemo<WorldInsets>(
    () =>
      poster
        ? { top: hudH, right: 0, bottom: side ? 40 : Math.min(340, Math.round(height * 0.62)), left: side ? Math.min(460, Math.round(width * 0.5)) : 0 }
        : {
            // Телефон боком: справа от карточки под шапкой пусто, кроме кнопок в углу.
            top: side && height < 480 ? 12 : hudH,
            right: panelW,
            bottom: side ? 0 : cardH,
            left: side && panel === null ? 430 : 0,
          },
    [cardH, height, hudH, panel, panelW, poster, side, width]
  );

  const shake = useAnimationControls();
  const [hint, setHint] = useState<{ text: string; id: number; final: boolean } | null>(null);
  useEffect(() => {
    if (!hint) return;
    const t = window.setTimeout(() => setHint(null), 4200);
    return () => window.clearTimeout(t);
  }, [hint]);

  const pick = useCallback(
    (node: WorldNode) => {
      const state = world.nodes.find((n) => n.key === node);
      if (node === "start" && !seat.promoted) {
        playGame("click");
        return setPanel("start");
      }
      if (node !== "start" && node !== "final" && !seat.promoted && state && state.status !== "locked") {
        playGame("click");
        return setPanel(node);
      }
      const open = openTaskOf(tasks);
      const text = seat.promoted
        ? "Съёмки закончены — вы в команде!"
        : node === "final"
          ? state?.status === "open"
            ? "Премьера скоро: решает ответственный."
            : "Премьера ждёт в конце. Пройдите все уровни — и вас могут взять в команду."
          : !seat.approved
            ? "Уровни откроются, когда ответственный подтвердит вас."
            : open && open.stage !== node
              ? `Сначала закончите «${stageLabel(open.stage)}». Уровень «${nodeLabel(node)}» откроет ответственный.`
              : "Этот уровень откроет ответственный.";
      setHint({ text, id: Date.now(), final: node === "final" });
      if (!seat.promoted && state?.status === "locked") {
        playGame("step");
        if (!reduced) void shake.start({ x: [0, -7, 6, -4, 3, 0], transition: { duration: 0.36 } });
      }
    },
    [reduced, seat.approved, seat.promoted, setPanel, shake, tasks, world.nodes]
  );

  // -------------------------------------------------------------------
  // Что делать сейчас.
  // -------------------------------------------------------------------
  const openTask = openTaskOf(tasks);
  const draft = !preview && openTask?.status === "active" ? readDraft(openTask.id) : null;
  const step = nowOf({ seat, tasks, game: shownGame, lessons, heroChosen: heroKnown, promoted: seat.promoted, started: Boolean(draft && (draft.read || draft.link)) });
  const openDesk = useCallback(() => {
    if (!onOpenDesk) return;
    setDesk(true);
    void onOpenDesk().finally(() => setDesk(false));
  }, [onOpenDesk]);
  // Не открылся — премьера всё равно показана, а кнопка осталась на карточке внизу.
  enterRef.current = () => {
    moments.finish();
    openDesk();
  };
  const act = useCallback(
    (a: NowAction) => {
      playGame("click");
      if (a.kind === "hero") setPicker(true);
      else if (a.kind === "level") setPanel(a.node, a);
      else if (a.kind === "profile") setProfile(true);
      else openDesk();
    },
    [openDesk, setPanel]
  );

  const closeHelp = useCallback(() => {
    if (help === "intro") {
      writeLocal(introKey(seat.internId), "1");
      setIntroSeen(true);
      if (!heroKnown) setPicker(true);
    }
    setHelpOpen(false);
  }, [help, heroKnown, seat.internId]);

  const escRef = useRef<() => void>(() => undefined);
  escRef.current = () => {
    if (live || profile || talkOpen || picker || help) return;
    // Открытый уровень закрывает себя сам: в уроке Esc сперва выходит из урока.
    if (panel === null && preview) onExit();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"]')) return;
      escRef.current();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  // -------------------------------------------------------------------
  // Панель уровня.
  // -------------------------------------------------------------------
  const level = panel && panel !== "start" ? levelOf(tasks, panel) : null;
  const levelTask: InternTask | null = level?.task ?? null;
  const onLessonDone = useCallback(
    (lessonId: string, r: InternQuizResult) => {
      if (preview || !r.passed) return;
      setMine((cur) => ({
        ...cur,
        done: {
          ...cur.done,
          [lessonId]: { lessonId, doneAt: Date.now(), correct: Math.max(r.correct, cur.done[lessonId]?.correct ?? 0), total: r.total, attempts: (cur.done[lessonId]?.attempts ?? 0) + 1 },
        },
      }));
      void refresh();
    },
    [preview, refresh]
  );
  const onShots = useCallback((taskId: string, s: InternShots) => {
    setMine((cur) => ({ ...cur, shots: { ...cur.shots, [taskId]: { ...s, at: s.at ?? Date.now() } } }));
  }, []);
  const reelRef = useRef<InternStage | null>(null);
  const onSubmitted = useCallback(async () => {
    // Катушка улетает на глазах; на телефоне мир под панелью — ждём, пока её закроют.
    if (panel && panel !== "start") {
      if (covered) reelRef.current = panel;
      else void play({ kind: "submit", node: panel });
    }
    await refresh();
  }, [covered, panel, play, refresh]);
  useEffect(() => {
    const node = reelRef.current;
    if (panel !== null || !node) return;
    reelRef.current = null;
    const t = window.setTimeout(() => void play({ kind: "submit", node }), 350);
    return () => window.clearTimeout(t);
  }, [panel, play]);

  const xp = seat.promoted && !(game && tasks.length) ? (last?.xp ?? 0) : xpOf(tasks, shownGame).total;
  const rank = rankOf(xp);
  const name = seat.nick?.trim() || seat.name;
  const cardShown = panel === null && !live;

  const screen = (
    <div
      className={cn("ig-root overflow-hidden overscroll-none", preview ? "fixed inset-0 z-[150]" : "relative h-[100dvh] w-full")}
      // Не role="dialog": Esc внутри окна уровень принял бы за чужой и не закрылся.
      {...(preview ? { role: "region", "aria-label": `Просмотр глазами стажёра: ${name}` } : {})}
    >
      <motion.div animate={shake} className="absolute inset-0">
        <WorldStage
          state={world}
          insets={insets}
          paused={covered || picker}
          onPick={pick}
          worldRef={worldRef}
          // Таблички островов спорили бы с афишей и титрами премьеры.
          className={poster || showing[0]?.kind === "premiere" ? "[&_[data-node]]:!opacity-0" : undefined}
        />
      </motion.div>

      <div
        ref={hudRef}
        // Сцена-награда идёт на весь экран: шапка просвечивала бы сквозь её титры.
        className={cn("pointer-events-none absolute left-0 top-0 z-20 transition-[right,opacity] duration-300 motion-reduce:transition-none", live && "opacity-0")}
        style={{ right: panelW }}
        inert={covered || live}
      >
        <Hud
            name={name}
            hero={hero}
            rank={rank}
            xp={xp}
            showXp={seat.promoted ? xp > 0 : seat.approved}
            preview={preview}
            compact={panelW > 0}
            seats={seats}
            seatId={seat.internId}
            onSeat={onSeat}
            gameFailed={gameStatus === "error" && !game}
            onRetry={() => void refresh()}
            onProfile={seat.promoted ? null : () => setProfile(true)}
            onHelp={() => setHelpOpen(true)}
            onExit={onExit}
            talk={
              <TalkButton
                talk={talk}
                compact={panelW > 0}
                onClick={() => {
                  playGame("click");
                  openTalk(null);
                }}
              />
            }
        />
      </div>

      <AnimatePresence>
        {cardShown ? (
          <motion.div
            key="now"
            initial={reduced ? { opacity: 0 } : { y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { y: 40, opacity: 0 }}
            transition={{ duration: 0.28, ease: "easeOut" }}
            className={cn("pointer-events-none absolute bottom-0 z-20", side ? "left-0 w-[28rem] px-6 pb-7 [@media(max-height:560px)]:px-3 [@media(max-height:560px)]:pb-3" : "inset-x-0 px-3 pb-[max(env(safe-area-inset-bottom),0.9rem)]")}
          >
            <div ref={cardRef} className="pointer-events-auto mx-auto max-w-[30rem]">
              <NowCard step={step} busy={desk || (preview && step.action.kind === "hero")} onAction={act} />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div role="status" className="pointer-events-none absolute right-3 z-20 flex justify-center" style={{ left: side ? 448 : 12, bottom: side ? 30 : cardH + 26 }}>
        <AnimatePresence mode="wait">
          {hint && panel === null ? (
            <motion.p
              key={hint.id}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="flex max-w-[26rem] items-center gap-3 rounded-2xl border-2 border-[color:var(--game-ink)] bg-white px-4 py-3 text-[14.5px] font-semibold leading-snug text-[color:var(--game-ink)] shadow-[0_4px_0_rgb(34_31_61/0.9)]"
            >
              {hint.final ? <Ticket className="h-5 w-5 shrink-0" aria-hidden /> : <Lock className="h-5 w-5 shrink-0" aria-hidden />}
              {hint.text}
            </motion.p>
          ) : null}
        </AnimatePresence>
      </div>

      <AskMentorContext.Provider value={talk.available ? openTalk : null}>
      <AnimatePresence>
        {panel !== null ? (
          <LevelPanel key="level" onClose={closePanel} onTyping={setTyping}>
            <LevelScreen
              ws={ws}
              node={panel}
              level={level}
              stageNote={panel === "start" ? "" : (seat.stageNotes[panel]?.trim() ?? "")}
              general={seat.general}
              lessons={lessonsOf(lessons, panel)}
              done={shownGame.done}
              shots={levelTask ? (shownGame.shots[levelTask.id] ?? null) : null}
              queued={seat.queued}
              readOnly={preview}
              startAt={startAt}
              rulesKey={introKey(seat.internId)}
              onSpark={() => void play({ kind: "spark" })}
              onLessonDone={onLessonDone}
              onQuiz={setQuiz}
              onShots={onShots}
              onStale={() => void refresh()}
              onSubmitted={onSubmitted}
              onClose={closePanel}
            />
          </LevelPanel>
        ) : null}
      </AnimatePresence>
      </AskMentorContext.Provider>

      <ProfileSheet
        open={profile}
        onOpenChange={setProfile}
        name={name}
        workspaceName={seat.workspaceName}
        hero={hero}
        tasks={tasks}
        game={shownGame}
        promoted={promoted}
        onChangeHero={
          preview
            ? null
            : () => {
                setProfile(false);
                setPicker(true);
              }
        }
      />
      <TalkSheet open={talkOpen} talk={talk} about={talkAbout} tasks={seat.tasks} onClearAbout={clearTalkAbout} onClose={closeTalk} />
      <GameHelp open={help !== null} first={help === "intro"} general={seat.general} onClose={closeHelp} />
      {picker ? (
        <HeroPicker
          value={chosen}
          first={chosen === null}
          onSave={saveHero}
          onClose={() => setPicker(false)}
        />
      ) : null}
      <MomentGuard
        key={crashes}
        onFail={() => {
          moments.finishAll();
          setCrashes((n) => n + 1);
        }}
      >
        <Moments queue={showing} onDone={onMomentDone} play={play} />
      </MomentGuard>
    </div>
  );

  // Каркас сайта держит свои слои — просмотр ложится поверх него в body.
  return preview ? createPortal(screen, document.body) : screen;
}

