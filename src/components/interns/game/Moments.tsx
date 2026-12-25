import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import confetti from "canvas-confetti";
import { AnimatePresence, motion, useReducedMotion, type Target, type Transition } from "framer-motion";
import { useBackCloses } from "@/hooks/useBackCloses";
import { INTERN_STAGES, stageLabel, type InternStage, type InternTask } from "@/services/internService";
import { RANKS, XP, gradeXp, rankOf, starsOf, type InternAward, type InternRank } from "@/utils/internGame";
import { cn } from "@/utils/cn";
import { AwardArt, StarShape } from "./AwardArt";
import { GameButton, levelStyle, type GameTone } from "./GameUi";
import { playGame } from "./gameSound";
import { LEVEL_META } from "./levelMeta";
import { CarpetRopes, DirectorChair, Pelmet, PosterArt } from "./momentsArt";
import type { WorldEffect } from "./world/types";
import "./moments.css";

/**
 * Сцены-награды поверх мира, по одной из очереди. Мир под ними не прячется:
 * пока на экране хлопушка, на острове встают звёзды, пока падает афиша — с
 * уровня слетает чехол. Первое касание (или Enter, Esc) доигрывает сцену до
 * конца, второе ведёт дальше; кнопка появляется не позже четвёртой секунды.
 */

export type Moment =
  /** `title` — что снимаем, одной строкой; нет — на афише только декорация. */
  | { kind: "unlock"; stage: InternStage; title?: string }
  /** `prev` — прошлая оценка, если ответственный её поменял. */
  | { kind: "grade"; task: InternTask; prev?: number | null; xpBefore: number; xpAfter: number }
  | { kind: "returned"; task: InternTask }
  | { kind: "award"; award: InternAward }
  | { kind: "rankup"; rank: InternRank }
  | { kind: "premiere"; nick: string; workspaceName: string; onEnter: () => void };

export interface MomentsProps {
  /** Показываем первый; досмотрели — `onDone`, и экран убирает его из очереди. */
  queue: readonly Moment[];
  /** `go` — нажали главную кнопку («К заданию»), а не пролистали: экран может сразу открыть уровень. */
  onDone: (moment: Moment, go: boolean) => void;
  play: (effect: WorldEffect) => Promise<void>;
}

// ---------------------------------------------------------------------
// Ход сцены.
// ---------------------------------------------------------------------

const SCORE_TICK = 115;

/** Когда (мс от начала) наступает каждый такт; последний — появление кнопки. */
function beatsOf(m: Moment): number[] {
  if (m.kind === "grade") {
    const counted = 820 + (m.task.score ?? 0) * SCORE_TICK + 220;
    return [560, 820, counted, counted + 130, counted + 420, counted + 1150];
  }
  // Афиша ждёт, пока с острова слетит чехол: ради него сцена и есть.
  if (m.kind === "unlock") return [1900, 2300, 3200];
  if (m.kind === "returned") return [350, 900, 1500];
  if (m.kind === "award") return [250, 1000, 2000];
  if (m.kind === "rankup") return [350, 950, 2100];
  return [550, 1600, 2300, 2700, 3500];
}

function effectOf(m: Moment): { effect: WorldEffect; at: number } | null {
  if (m.kind === "grade") return { effect: { kind: "grade", node: m.task.stage, stars: starsOf(m.task.score) || 1 }, at: 2 };
  if (m.kind === "unlock") return { effect: { kind: "unlock", node: m.stage }, at: 0 };
  if (m.kind === "award") return { effect: { kind: "award", icon: m.award.icon }, at: 0 };
  if (m.kind === "rankup") return { effect: { kind: "rankup" }, at: 0 };
  // Салют — когда занавес уже поехал, иначе его никто не увидит.
  if (m.kind === "premiere") return { effect: { kind: "premiere" }, at: 1 };
  return null;
}

function keyOf(m: Moment): string {
  if (m.kind === "unlock") return `unlock:${m.stage}`;
  if (m.kind === "grade") return `grade:${m.task.id}:${m.task.returns}:${m.task.score}`;
  if (m.kind === "returned") return `returned:${m.task.id}:${m.task.returns}`;
  if (m.kind === "award") return `award:${m.award.id}`;
  if (m.kind === "rankup") return `rankup:${m.rank.level}`;
  return "premiere";
}

interface Run {
  beat: number;
  done: boolean;
  /** Пропустили: всё, что ещё не доехало, встаёт на место сразу. */
  rushed: boolean;
  /** «Меньше движения» — сцена стоит готовой с первого кадра. */
  still: boolean;
}

function useRun(moment: Moment, still: boolean): Run & { rush: () => void } {
  const [marks] = useState(() => beatsOf(moment));
  const [beat, setBeat] = useState(still ? marks.length : 0);
  const [rushed, setRushed] = useState(still);
  useEffect(() => {
    if (still) return;
    const timers = marks.map((ms, i) => window.setTimeout(() => setBeat((b) => Math.max(b, i + 1)), ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [marks, still]);
  const rush = useCallback(() => {
    setRushed(true);
    setBeat(marks.length);
  }, [marks]);
  return { beat, done: beat >= marks.length, rushed, still, rush };
}

/** Звук на такт. Сцену пропустили — из всех звуков остаётся один, главный (`main`), а не все разом. */
function useBeatSound(run: Run, { at, main = false }: { at: number; main?: boolean }, fn: () => void) {
  const fired = useRef(false);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (fired.current || run.beat < at) return;
    fired.current = true;
    if (run.beat === at || main) fnRef.current();
  }, [run.beat, at, main]);
}

/** Целые числа по одному: оценка «отщёлкивается», как счётчик кадров. */
function useTicks(to: number, go: boolean, rushed: boolean, onTick: (n: number) => void): number {
  const [n, setN] = useState(rushed ? to : 0);
  const tick = useRef(onTick);
  tick.current = onTick;
  useEffect(() => {
    if (rushed) {
      setN(to);
      return;
    }
    if (!go || n >= to) return;
    const t = window.setTimeout(() => {
      tick.current(n + 1);
      setN(n + 1);
    }, SCORE_TICK);
    return () => window.clearTimeout(t);
  }, [n, to, go, rushed]);
  return n;
}

function useGlide(from: number, to: number, ms: number, go: boolean, rushed: boolean): number {
  const [v, setV] = useState(rushed ? to : from);
  useEffect(() => {
    if (rushed) {
      setV(to);
      return;
    }
    if (!go) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      setV(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [from, to, ms, go, rushed]);
  return v;
}

const HOME: Target = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 };
const SPRING: Transition = { type: "spring", stiffness: 380, damping: 24 };

/** Появление на своём такте. Место занято сразу — вёрстка под появлением не прыгает. */
function Appear({
  run,
  at,
  from = { y: 26 },
  transition = SPRING,
  className,
  style,
  children,
  keep,
}: {
  run: Run;
  at: number;
  from?: Target;
  transition?: Transition;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  /** Внутри читают и выделяют текст — касание здесь сцену не листает. */
  keep?: boolean;
}) {
  const off = { opacity: 0, ...from };
  return (
    <motion.div
      className={className}
      style={style}
      initial={run.still ? false : off}
      animate={run.beat >= at ? HOME : off}
      transition={run.rushed ? { duration: run.still ? 0 : 0.16 } : { ...transition, opacity: { duration: 0.18 } }}
      {...(keep ? { "data-keep": "" } : {})}
    >
      {children}
    </motion.div>
  );
}

/** Главная кнопка сцены: появилась — фокус на ней, Enter ведёт дальше. */
function Next({ run, tone = "red", className, onClick, children }: { run: Run; tone?: GameTone; className?: string; onClick: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (run.done) box.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [run.done]);
  return (
    <div ref={box} className={cn("flex-none", !run.done && "mo-hide", run.done && !run.still && "ig-pop", className)} data-keep="" data-next="">
      <GameButton
        tone={tone}
        size="lg"
        className="w-full min-w-[230px]"
        onClick={() => {
          playGame("click");
          onClick();
        }}
      >
        {children}
      </GameButton>
    </div>
  );
}

function Title({ className, style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <DialogPrimitive.Title asChild>
      <h2 className={cn("mo-title", className)} style={style}>
        {children}
      </h2>
    </DialogPrimitive.Title>
  );
}

/** Длинные слова ответственного: прокрутка, и до неё можно дойти с клавиатуры. */
function Words({ text, label, className }: { text: string; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const look = () => setLong(el.scrollHeight > el.clientHeight + 2);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text]);
  return (
    <div ref={ref} className={cn("mo-scroll", className)} role="region" aria-label={label} data-long={long} tabIndex={long ? 0 : undefined}>
      {text}
    </div>
  );
}

// ---------------------------------------------------------------------
// Конфетти цветами игры — на своём холсте внутри сцены: общий рисует под окнами.
// ---------------------------------------------------------------------

const PAPER_COLORS = ["#FFC234", "#EF4B5F", "#3E8BF2", "#2BB98B", "#8A5BE8", "#FFFDF6"];
type Burst = (o: confetti.Options) => void;

function useConfetti(still: boolean): { canvas: (el: HTMLCanvasElement | null) => void; burst: Burst } {
  const cannon = useRef<confetti.CreateTypes | null>(null);
  const canvas = useCallback((el: HTMLCanvasElement | null) => {
    cannon.current?.reset();
    cannon.current = el ? confetti.create(el, { resize: true }) : null;
  }, []);
  const burst = useCallback<Burst>(
    (o) => {
      if (still) return;
      void cannon.current?.({ colors: PAPER_COLORS, disableForReducedMotion: true, ticks: 170, scalar: 1.1, ...o });
    },
    [still]
  );
  return { canvas, burst };
}

interface SceneProps<K extends Moment["kind"]> {
  m: Extract<Moment, { kind: K }>;
  run: Run;
  burst: Burst;
  /** Главная кнопка сцены. */
  next: () => void;
}

// ---------------------------------------------------------------------
// «Дубль принят!»
// ---------------------------------------------------------------------

/** С какой оценки зажигается каждая звезда — пороги `starsOf`. */
const STAR_FROM = [1, 5, 8] as const;
const GRADE_WORDS = ["", "Принято. Прочитайте отзыв — следующий дубль выйдет сильнее.", "Хорошая работа, и видно, куда расти.", "Отличная работа!"] as const;

function FlyingStar({ n, on, run }: { n: 0 | 1 | 2; on: boolean; run: Run }) {
  const side = n - 1;
  return (
    <span className="mo-star" style={{ rotate: `${side * 12}deg` }}>
      <svg viewBox="0 0 100 100" className="mo-star-hole">
        <path
          d="M50 9L62.3 34.8L90.3 38.6L70 58.2L75 86L50 72.6L25 86L30 58.2L9.7 38.6L37.7 34.8Z"
          fill="rgb(20 17 45 / 0.55)"
          stroke="#fff"
          strokeOpacity="0.55"
          strokeWidth="3"
          strokeDasharray="6 6"
          strokeLinejoin="round"
        />
      </svg>
      {on ? (
        <motion.span
          className="mo-star-fly"
          initial={run.rushed ? false : { x: side * -90, y: 170, scale: 0.15, rotate: -220 }}
          animate={{ x: 0, y: 0, scale: 1, rotate: 0 }}
          transition={{ type: "spring", stiffness: 260, damping: 17 }}
        >
          <svg viewBox="0 0 100 100">
            <StarShape cx={50} cy={52} r={44} stroke={3.5} />
          </svg>
        </motion.span>
      ) : null}
      {on && !run.rushed
        ? Array.from({ length: 8 }, (_, i) => {
            const a = (i / 8) * Math.PI * 2 + 0.3;
            return (
              <motion.i
                key={i}
                className="mo-spark"
                initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
                animate={{ x: Math.cos(a) * 74, y: Math.sin(a) * 74, scale: [0, 1.2, 0], opacity: [1, 1, 0], rotate: 180 }}
                transition={{ duration: 0.55, delay: 0.24, ease: "easeOut" }}
              />
            );
          })
        : null}
    </span>
  );
}

function GradeScene({ m, run, burst, next }: SceneProps<"grade">) {
  const { task } = m;
  const score = task.score ?? 0;
  const stars = starsOf(task.score);
  const meta = LEVEL_META[task.stage];
  const shut = run.beat >= 1;
  const shown = useTicks(score, run.beat >= 2, run.rushed, (n) => {
    const star = STAR_FROM.indexOf(n as 1 | 5 | 8);
    playGame(star < 0 ? "step" : (["star1", "star2", "star3"] as const)[star]);
  });
  const xp = useGlide(m.xpBefore, m.xpAfter, 750, run.beat >= 5, run.rushed);
  const rank = rankOf(Math.round(xp));
  const gained = m.xpAfter - m.xpBefore;
  const changed = typeof m.prev === "number";
  const worse = changed && score < Number(m.prev);
  const now = Math.round(xp) - m.xpBefore;
  // Расклад показываем, только если он сходится с тем, на сколько выросла полоса.
  const parts = gradeXp(task) === gained && task.returns === 0 && gained > 0;

  useBeatSound(run, { at: 1 }, () => playGame("shot"));
  useBeatSound(run, { at: 3, main: true }, () => {
    playGame(worse ? "copy" : "grade");
    if (worse) return;
    if (stars === 3) {
      burst({ particleCount: 90, spread: 75, startVelocity: 52, angle: 62, origin: { x: 0.08, y: 0.85 } });
      burst({ particleCount: 90, spread: 75, startVelocity: 52, angle: 118, origin: { x: 0.92, y: 0.85 } });
    } else if (stars === 2) burst({ particleCount: 60, spread: 80, startVelocity: 36, origin: { x: 0.5, y: 0.35 } });
  });

  return (
    <motion.div className="mo-grade" style={levelStyle(meta.accent)} animate={shut && !run.rushed ? { y: [0, 9, -4, 2, 0] } : { y: 0 }} transition={{ duration: 0.34 }}>
      <div className="mo-stars" aria-hidden>
        {([0, 1, 2] as const).map((n) => (
          <FlyingStar key={n} n={n} on={stars > n && shown >= STAR_FROM[n]} run={run} />
        ))}
      </div>

      <motion.div
        className="mo-clap"
        initial={run.still ? false : { y: -260, rotate: -9, opacity: 0 }}
        animate={{ y: 0, rotate: 0, opacity: 1 }}
        transition={run.rushed ? { duration: 0.16 } : { type: "spring", stiffness: 260, damping: 21 }}
        aria-hidden
      >
        <motion.div
          className="mo-arm"
          initial={run.still ? false : { rotate: -16 }}
          animate={{ rotate: shut ? 0 : -31 }}
          transition={shut ? { duration: 0.07, ease: "easeIn" } : { duration: 0.42, ease: "easeOut" }}
        >
          <div className="mo-stick" />
          <span className="mo-bolt" />
        </motion.div>
        <div className="mo-stick" />
        {shut && !run.rushed ? (
          <motion.span className="mo-flash" initial={{ opacity: 0.95, scale: 0.4 }} animate={{ opacity: 0, scale: 1.25 }} transition={{ duration: 0.42, ease: "easeOut" }} />
        ) : null}
        <div className="mo-slate">
          <div className="mo-slate-row">
            <dl>
              <div>
                <dt>Уровень</dt>
                <dd>{INTERN_STAGES.findIndex((s) => s.key === task.stage) + 1}, {stageLabel(task.stage)}</dd>
              </div>
              <div>
                <dt>Дубль</dt>
                <dd>{task.returns + 1}</dd>
              </div>
              <div>
                <dt>Съёмка</dt>
                <dd>{meta.time}</dd>
              </div>
            </dl>
            <p className="mo-score">
              <motion.b
                key={shown}
                className="ig-display"
                initial={run.rushed || shown === 0 ? false : { scale: shown === score ? 1.5 : 1.16, y: -3 }}
                animate={{ scale: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 520, damping: 16 }}
              >
                {shown}
              </motion.b>
              <span>из 10</span>
            </p>
          </div>
          <div className="mo-ten">
            {Array.from({ length: 10 }, (_, i) => (
              <i key={i} data-on={i < shown} />
            ))}
          </div>
        </div>
      </motion.div>

      <Appear run={run} at={4} from={{ y: 60 }} className="ig-panel mo-card" keep>
        <div className="flex-none">
          <Title className="text-[24px] sm:text-[30px]">{changed ? "Оценка изменилась" : "Дубль принят!"}</Title>
          <p className="sr-only">
            Оценка {score} из 10, звёзд {stars} из 3.
          </p>
          <p className="mt-1.5 text-[15px] leading-snug text-muted-foreground">{changed ? `Было ${m.prev}, стало ${score}.` : GRADE_WORDS[stars]}</p>
        </div>
        <Words className="mo-quote" label="Отзыв ответственного" text={task.review?.trim() || "Ответственный не оставил отзыва."} />
        <div className="mo-xp">
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <span className="font-semibold">{rank.title}</span>
            <span className={cn("ig-display text-[17px] font-bold tabular-nums", gained < 0 ? "text-muted-foreground" : "text-success")}>
              {gained < 0 ? "−" : "+"}
              {Math.abs(now)} опыта
            </span>
          </div>
          <div
            className="mo-xp-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(rankOf(m.xpAfter).progress * 100)}
            aria-label={`Опыт ${m.xpAfter}, ${gained < 0 ? "убавилось" : "прибавилось"} ${Math.abs(gained)}`}
          >
            <i style={{ width: `${rank.progress * 100}%` }} />
          </div>
          <p className="mt-1.5 text-[14px] text-muted-foreground">
            {parts ? `${gained - XP.firstTake} за оценку и ${XP.firstTake} за то, что приняли с первого раза` : rank.next === null ? "Это высшее звание" : `До звания «${rank.nextTitle}» — ещё ${Math.max(0, rank.next - Math.round(xp))}`}
          </p>
        </div>
        <Next run={run} className="mt-4" onClick={next}>
          Дальше
        </Next>
      </Appear>
    </motion.div>
  );
}

// ---------------------------------------------------------------------
// «Уровень открыт»
// ---------------------------------------------------------------------

const BULBS = (() => {
  const out: CSSProperties[] = [];
  const side = (n: number, place: (k: string) => CSSProperties) => {
    for (let i = 0; i < n; i++) out.push(place(`calc(10px + (100% - 20px) * ${(i / n).toFixed(4)})`));
  };
  side(10, (k) => ({ left: k, top: 10 }));
  side(13, (k) => ({ top: k, left: "calc(100% - 10px)" }));
  side(10, (k) => ({ right: k, top: "calc(100% - 10px)", marginRight: -4.5 }));
  side(13, (k) => ({ bottom: k, left: 10, marginBottom: -4.5 }));
  return out;
})();

function UnlockScene({ m, run, burst, next }: SceneProps<"unlock">) {
  const meta = LEVEL_META[m.stage];
  const num = INTERN_STAGES.findIndex((s) => s.key === m.stage) + 1;
  const box = useRef<HTMLDivElement>(null);
  useBeatSound(run, { at: 0, main: true }, () => playGame("unlock"));
  useBeatSound(run, { at: 2 }, () => {
    playGame("shot");
    // Конфетти — над афишей, а не посреди экрана: там остров.
    const at = box.current?.getBoundingClientRect();
    burst({ particleCount: 70, spread: 100, startVelocity: 34, origin: at ? { x: (at.left + at.width / 2) / window.innerWidth, y: at.top / window.innerHeight } : { x: 0.5, y: 0.4 } });
  });
  const show = run.beat >= 1;
  return (
    <div ref={box} className="mo-unlock" style={levelStyle(meta.accent)}>
      <Appear run={run} at={1} from={{ y: -20, scale: 0.9 }} className="relative flex-none">
        <Title className="mo-unlock-title">Уровень открыт</Title>
      </Appear>
      <div className="mo-poster-wrap" data-keep="">
        <motion.div
          className="mo-poster"
          style={{ transformOrigin: "50% -30%" }}
          initial={run.still ? false : { y: "-125%", rotate: -7, rotateX: 28, opacity: 0 }}
          animate={show ? { y: 0, rotate: 0, rotateX: 0, opacity: 1 } : { y: "-125%", rotate: -7, rotateX: 28, opacity: 0 }}
          transition={run.rushed ? { duration: run.still ? 0 : 0.16 } : { type: "spring", stiffness: 150, damping: 14, opacity: { duration: 0.1 } }}
        >
          {BULBS.map((s, i) => (
            <span key={i} className="mo-bulb" style={s} aria-hidden />
          ))}
          <span className="mo-num">
            <svg viewBox="0 0 100 100" aria-hidden>
              <StarShape cx={50} cy={52} r={46} stroke={3} />
            </svg>
            <b className="ig-display">
              <span className="sr-only">Уровень </span>
              {num}
            </b>
          </span>
          <div className="mo-poster-in">
            {show ? <PosterArt stage={m.stage} className="mo-poster-art" /> : <span className="mo-poster-art" />}
            <p className="mo-poster-name ig-display">{stageLabel(m.stage)}</p>
            <dl className="mo-poster-lines">
              {m.title?.trim() ? (
                <div>
                  <dt>Снимаем</dt>
                  <dd>{m.title.trim()}</dd>
                </div>
              ) : null}
              <div>
                <dt>Декорация</dt>
                <dd>{meta.place}</dd>
              </div>
              <div>
                <dt>Время</dt>
                <dd>{meta.time}</dd>
              </div>
            </dl>
            <span className="mo-shine" data-go={run.beat >= 2 && !run.still} aria-hidden />
          </div>
        </motion.div>
      </div>
      <Next run={run} tone="sun" className="relative w-full" onClick={next}>
        К заданию
      </Next>
    </div>
  );
}

// ---------------------------------------------------------------------
// «Нужен ещё дубль»
// ---------------------------------------------------------------------

function ReturnedScene({ m, run, next }: SceneProps<"returned">) {
  const take = m.task.returns + 1;
  useBeatSound(run, { at: 2, main: true }, () => playGame("copy"));
  const turned = run.beat >= 2;
  return (
    <div className="mo-note" style={levelStyle(LEVEL_META.start.accent)}>
      <Appear run={run} at={0} from={{ y: 24 }} className="mo-flip">
        <span className="text-[17px] font-semibold">Дубль</span>
        <span className="mo-flip-num ig-display" aria-label={String(take)}>
          <motion.span aria-hidden initial={false} animate={{ rotateX: turned ? -180 : 0 }} transition={run.rushed ? { duration: 0 } : { duration: 0.55, ease: [0.4, 0, 0.2, 1] }}>
            {take - 1 || 1}
          </motion.span>
          <motion.span aria-hidden initial={false} animate={{ rotateX: turned ? 0 : 180 }} transition={run.rushed ? { duration: 0 } : { duration: 0.55, ease: [0.4, 0, 0.2, 1] }}>
            {take}
          </motion.span>
        </span>
      </Appear>
      <Appear run={run} at={1} from={{ y: 30 }} className="ig-panel flex min-h-0 w-full flex-col px-5 pb-6 pt-9 sm:px-7" keep>
        <Title className="flex-none text-center text-[24px] sm:text-[30px]">Нужен ещё дубль</Title>
        <p className="mt-2 flex-none text-center text-[15px] leading-snug text-muted-foreground [text-wrap:balance] [@media(max-height:480px)]:hidden">Так снимают любое кино: посмотрели, поправили, сняли ещё раз.</p>
        <p className="mt-5 flex-none font-semibold [@media(max-height:480px)]:mt-2">Что поправить</p>
        <Words className="mo-quote !mt-2 !max-h-[42dvh]" label="Что поправить" text={m.task.returnNote?.trim() || "Ответственный вернул работу без пояснения — спросите у него, что поправить."} />
        <Next run={run} tone="level" className="mt-5" onClick={next}>
          К съёмке
        </Next>
      </Appear>
    </div>
  );
}

// ---------------------------------------------------------------------
// Награда ответственного
// ---------------------------------------------------------------------

const GLINTS: Array<[string, string, number]> = [
  ["4%", "18%", 0],
  ["84%", "8%", -0.6],
  ["94%", "52%", -1.2],
  ["-4%", "60%", -1.5],
];

function AwardScene({ m, run, burst, next }: SceneProps<"award">) {
  const { award } = m;
  useBeatSound(run, { at: 1, main: true }, () => {
    playGame("award");
    burst({ particleCount: 110, spread: 360, startVelocity: 30, gravity: 0.75, origin: { x: 0.5, y: 0.36 } });
  });
  return (
    <div className="mo-award" style={{ "--ray": "rgb(255 214 110 / 0.26)" } as CSSProperties}>
      <span className="mo-rays" style={{ top: "26%" }} aria-hidden />
      <Appear run={run} at={1} from={{ scale: 0.1, rotate: -28, y: 120 }} transition={{ type: "spring", stiffness: 210, damping: 13 }} className="relative flex-none">
        <AwardArt icon={award.icon} size={270} className="mo-award-art" />
        {GLINTS.map(([left, top, d]) => (
          <span key={left} className="mo-glint" style={{ left, top, animationDelay: `${d}s` }} aria-hidden />
        ))}
      </Appear>
      <Appear run={run} at={2} className="relative flex min-h-0 w-full flex-col items-center" keep>
        <Title className="mt-5 text-[30px] sm:text-[44px]">{award.title || "Награда"}</Title>
        <p className="mt-2 flex-none text-[17px] font-medium">Награда от ответственного</p>
        {award.note.trim() ? <Words className="mo-words" label="Слова ответственного" text={award.note.trim()} /> : null}
        {award.xp > 0 ? (
          <p className="mt-4 flex-none">
            <span className="mo-sticker">+{award.xp} опыта</span>
          </p>
        ) : null}
      </Appear>
      <Next run={run} className="relative mt-7 w-[min(300px,100%)]" onClick={next}>
        Забрать награду
      </Next>
    </div>
  );
}

// ---------------------------------------------------------------------
// Новое звание
// ---------------------------------------------------------------------

function RankScene({ m, run, burst, next }: SceneProps<"rankup">) {
  const { rank } = m;
  const left = rank.next === null ? 0 : Math.max(0, Math.round((1 - rank.progress) * (rank.next - rank.from)));
  useBeatSound(run, { at: 1, main: true }, () => playGame("rankup"));
  useBeatSound(run, { at: 2 }, () => burst({ particleCount: 80, spread: 110, startVelocity: 40, origin: { x: 0.5, y: 0.42 } }));
  return (
    <>
      <span className="mo-cone" aria-hidden />
      <div className="mo-award">
        <div className="mo-chair flex-none" aria-hidden>
          <motion.div
            initial={run.still ? false : { scaleX: 0.16, y: -70, opacity: 0 }}
            animate={run.beat >= 1 ? { scaleX: 1, y: 0, opacity: 1 } : { scaleX: 0.16, y: -70, opacity: 0 }}
            transition={run.rushed ? { duration: run.still ? 0 : 0.16 } : { type: "spring", stiffness: 230, damping: 15, opacity: { duration: 0.12 } }}
          >
            <DirectorChair fabric="#D92B46" deep="#9C1830" />
          </motion.div>
          <Appear run={run} at={2} from={{ scale: 1.9 }} transition={{ type: "spring", stiffness: 420, damping: 21 }} className="mo-chair-name">
            <span data-long={rank.title.length > 12}>{rank.title}</span>
          </Appear>
        </div>
        <Appear run={run} at={2} className="relative flex flex-col items-center" keep>
          <Title className="mt-5 text-[26px] sm:text-[38px]">
            Новое звание
            <span className="sr-only">: {rank.title}</span>
          </Title>
          <div className="mo-ladder" role="img" aria-label={`Звание ${rank.level} из ${RANKS.length}`}>
            {RANKS.map((r, i) => (
              <i key={r.title} data-got={i + 1 <= rank.level} data-now={i + 1 === rank.level}>
                {i + 1}
              </i>
            ))}
          </div>
          <p className="mt-4 text-[17px]">{rank.next === null ? "Выше только звёзды." : `Дальше — «${rank.nextTitle}», ещё ${left} опыта.`}</p>
        </Appear>
        <Next run={run} className="relative mt-6 w-[min(300px,100%)]" onClick={next}>
          Продолжить
        </Next>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------
// Премьера
// ---------------------------------------------------------------------

function nickSize(nick: string): string {
  if (nick.length <= 8) return "clamp(46px, min(13vw, 13dvh), 108px)";
  if (nick.length <= 14) return "clamp(34px, min(9vw, 10dvh), 82px)";
  return "clamp(26px, min(6.5vw, 7dvh), 54px)";
}

function PremiereScene({ m, run, burst }: SceneProps<"premiere">) {
  const open = run.beat >= 1;
  const nick = m.nick.trim() || "Звезда премьеры";
  useBeatSound(run, { at: 0, main: true }, () => playGame("premiere"));
  const salute = run.beat >= 2 && !run.still;
  useEffect(() => {
    if (!salute) return;
    const shoot = (x: number, angle: number) => burst({ particleCount: 75, spread: 62, startVelocity: 58, angle, origin: { x, y: 0.95 }, ticks: 230 });
    const timers = [0, 500, 1300, 2400].map((ms, i) =>
      window.setTimeout(() => {
        shoot(i % 2 ? 0.02 : 0.12, 64);
        shoot(i % 2 ? 0.98 : 0.88, 116);
      }, ms)
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [salute, burst]);

  const cloth: Transition = run.rushed ? { duration: run.still ? 0 : 0.25 } : { duration: 1.5, ease: [0.5, 0, 0.15, 1] };
  return (
    <>
      <span className="mo-light mo-light-a" aria-hidden />
      <span className="mo-light mo-light-b" aria-hidden />
      <span className="mo-carpet" aria-hidden />
      <CarpetRopes />
      <div className="mo-prem" data-on={run.beat >= 2}>
        <Appear run={run} at={2} from={{ y: -46, scale: 0.8 }}>
          <p className="mo-sign">
            <span>NOVA</span>
          </p>
        </Appear>
        <Title className="!leading-tight">
          <Appear run={run} at={2} from={{ scale: 0.3, y: 50 }} transition={{ type: "spring", stiffness: 200, damping: 14, delay: 0.18 }}>
            <span className="mo-nick block" style={{ fontSize: nickSize(nick) }}>
              {nick}
            </span>
          </Appear>
          <Appear run={run} at={3} from={{ y: 30 }}>
            <span className="mt-3 block text-[23px] sm:text-[36px]" style={{ textShadow: "0 3px 0 rgb(15 8 30 / 0.7)" }}>
              Добро пожаловать в команду
            </span>
          </Appear>
        </Title>
        <Appear run={run} at={4} from={{ y: 46 }} transition={{ duration: 0.8, ease: "easeOut" }}>
          <dl className="mo-credits">
            <div>
              <dt>Режиссёр и оператор</dt>
              <dd>{nick}</dd>
            </div>
            {m.workspaceName.trim() ? (
              <div>
                <dt>Киностудия</dt>
                <dd>{m.workspaceName.trim()}</dd>
              </div>
            ) : null}
            <div>
              <dt>В следующих сериях</dt>
              <dd>настоящие съёмки</dd>
            </div>
          </dl>
        </Appear>
        <Next run={run} tone="sun" className="mt-8 w-[min(340px,100%)]" onClick={m.onEnter}>
          Открыть мой стол
        </Next>
      </div>
      <motion.span className="mo-curtain mo-curtain-l" aria-hidden initial={run.still ? false : { scaleX: 1 }} animate={{ scaleX: open ? 0.17 : 1 }} transition={cloth} />
      <motion.span className="mo-curtain mo-curtain-r" aria-hidden initial={run.still ? false : { scaleX: 1 }} animate={{ scaleX: open ? 0.17 : 1 }} transition={cloth} />
    </>
  );
}

// ---------------------------------------------------------------------
// Рамка сцены и очередь.
// ---------------------------------------------------------------------

interface Remote {
  done: boolean;
  doneAt: number;
  rush: () => void;
  next: () => void;
  /** Премьеру не пролистывают: за ней единственная дверь на свой стол. */
  sticky: boolean;
}

/** Сцена только что доиграла: второе касание «двойного тапа» её не листает. */
const SETTLE_MS = 450;

function Scene({ moment, still, burst, play, onDone, remote }: { moment: Moment; still: boolean; burst: Burst; play: MomentsProps["play"]; onDone: MomentsProps["onDone"]; remote: React.MutableRefObject<Remote | null> }) {
  const run = useRun(moment, still);
  const { beat, done, rush } = run;
  const left = useRef(false);
  const leave = useCallback(
    (go: boolean) => {
      if (left.current) return;
      left.current = true;
      onDone(moment, go);
    },
    [moment, onDone]
  );

  const doneAt = useRef(0);
  if (done && !doneAt.current) doneAt.current = performance.now();
  useEffect(() => {
    const own: Remote = { done, doneAt: doneAt.current, rush, next: () => leave(false), sticky: moment.kind === "premiere" };
    remote.current = own;
    return () => {
      if (remote.current === own) remote.current = null;
    };
  }, [done, rush, leave, moment.kind, remote]);

  const played = useRef(false);
  const playRef = useRef(play);
  playRef.current = play;
  useEffect(() => {
    const e = effectOf(moment);
    if (!e || played.current || beat < e.at) return;
    played.current = true;
    // Мир мог не загрузиться — сцена от него не зависит.
    void Promise.resolve(playRef.current(e.effect)).catch(() => undefined);
  }, [beat, moment]);

  const common = { run, burst, next: () => leave(true) };
  const body =
    moment.kind === "grade" ? (
      <GradeScene m={moment} {...common} />
    ) : moment.kind === "unlock" ? (
      <UnlockScene m={moment} {...common} />
    ) : moment.kind === "returned" ? (
      <ReturnedScene m={moment} {...common} />
    ) : moment.kind === "award" ? (
      <AwardScene m={moment} {...common} />
    ) : moment.kind === "rankup" ? (
      <RankScene m={moment} {...common} />
    ) : (
      <PremiereScene m={moment} {...common} />
    );
  // Чехол слетает на глазах: пока он летит, затемнения нет.
  const veil = moment.kind === "unlock" && beat < 1 ? 0 : 1;
  return (
    <motion.div className="absolute inset-0" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : 0.2 }}>
      <motion.div className="mo-scrim" data-kind={moment.kind} initial={false} animate={{ opacity: veil }} transition={{ duration: still ? 0 : 0.35 }} />
      <div className="mo-frame" data-kind={moment.kind}>
        {body}
      </div>
      {!done && beat > 0 ? (
        <p className="mo-hint" aria-hidden>
          Нажмите, чтобы пропустить
        </p>
      ) : null}
    </motion.div>
  );
}

function BackSkips({ onBack }: { onBack: () => void }) {
  useBackCloses(onBack);
  return null;
}

export function Moments({ queue, onDone, play }: MomentsProps) {
  const still = Boolean(useReducedMotion());
  const moment = queue[0] ?? null;
  const key = moment ? keyOf(moment) : null;
  const remote = useRef<Remote | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<Element | null>(null);
  const { canvas, burst } = useConfetti(still);

  // Оценка пришла, пока вкладка была скрыта: сцена ждёт человека, а не играет в пустоту.
  const [awake, setAwake] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  useEffect(() => {
    if (awake) return;
    const look = () => {
      if (document.visibilityState === "visible") setAwake(true);
    };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [awake]);
  useEffect(() => {
    if (key) setAwake(document.visibilityState === "visible");
  }, [key]);

  /** Одно действие на касание, Enter, Esc и «Назад»: доиграть, а потом дальше. */
  const advance = useCallback(() => {
    const r = remote.current;
    if (!r) return;
    if (!r.done) r.rush();
    else if (!r.sticky && performance.now() - r.doneAt > SETTLE_MS) r.next();
  }, []);

  const onTap = (e: MouseEvent) => {
    const r = remote.current;
    // Внутри карточки читают отзыв и выделяют текст — листает только касание мимо.
    if (r?.done && e.target instanceof Element && e.target.closest("[data-keep]")) return;
    advance();
  };

  const scene = useMemo(() => (moment ? { moment, key: key as string } : null), [moment, key]);
  const open = Boolean(scene) && awake;
  return (
    <DialogPrimitive.Root open={open}>
      <AnimatePresence>
        {open && scene ? (
          <DialogPrimitive.Portal key="moments" forceMount>
            <DialogPrimitive.Content
              asChild
              forceMount
              aria-describedby={undefined}
              onOpenAutoFocus={(e) => {
                e.preventDefault();
                cameFrom.current = document.activeElement;
                root.current?.focus({ preventScroll: true });
              }}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                const el = cameFrom.current;
                if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true });
              }}
              onEscapeKeyDown={(e) => {
                e.preventDefault();
                if (!e.repeat) advance();
              }}
              onInteractOutside={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                const onButton = e.target instanceof Element && e.target.closest("button, a");
                if (remote.current?.done && (onButton || e.key === " ")) {
                  if (e.repeat) e.preventDefault();
                  return;
                }
                e.preventDefault();
                if (e.repeat) return;
                // Щёлкнули мимо, и фокус ушёл с кнопки: Enter всё равно нажимает её — иначе на премьере он бы молчал.
                if (remote.current?.done) root.current?.querySelector<HTMLElement>("[data-next] button")?.click();
                else advance();
              }}
            >
              <motion.div
                ref={root}
                className="mo-root ig-root"
                onClick={onTap}
                initial={still ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: still ? 0 : 0.22 }}
              >
                <BackSkips onBack={advance} />
                <AnimatePresence mode="wait">
                  <Scene key={scene.key} moment={scene.moment} still={still} burst={burst} play={play} onDone={onDone} remote={remote} />
                </AnimatePresence>
                <canvas ref={canvas} className="mo-confetti" aria-hidden />
                {scene.moment.kind === "premiere" ? <Pelmet /> : null}
                <span className="mo-film mo-film-top" aria-hidden />
                <span className="mo-film mo-film-bottom" aria-hidden />
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        ) : null}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
