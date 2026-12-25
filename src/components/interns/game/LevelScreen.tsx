import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { Check, Clapperboard, GraduationCap, Map as MapIcon, NotebookText, Send, Sparkles, X } from "lucide-react";
import { InternText } from "@/components/interns/InternParts";
import type { InternQuizResult } from "@/services/internGameService";
import { useAppDialogStore } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import {
  lessonStageLabel,
  type InternLesson,
  type InternLessonDone,
  type InternLessonStage,
  type InternLevel,
  type InternShots,
} from "@/utils/internGame";
import { GameButton, Stars, levelStyle } from "./GameUi";
import { LessonList, LessonView } from "./LessonView";
import { LEVEL_META } from "./levelMeta";
import { LeaderDial, RichBlocks, ScenePlayer, filmStyle, type Foot } from "./ScenePlayer";
import { GradeView, SentView, SubmitStep, type SentWork } from "./SubmitStep";
import { parseScript, useTaskWork } from "./taskText";

/**
 * Экран уровня — здесь стажёр работает: Уроки, Промпты, Съёмка, Сдача. Шаги —
 * кадры плёнки под шапкой, внизу всегда ОДНА главная кнопка. Прежний кабинет
 * показывал всё одной лентой, и стажёры не понимали, что делать сейчас.
 */

export interface LevelScreenProps {
  ws: string;
  node: InternLessonStage;
  level: InternLevel | null;
  stageNote: string;
  general: string;
  lessons: readonly InternLesson[];
  done: readonly InternLessonDone[];
  shots: InternShots | null;
  /** Сколько заданий ждёт в очереди после этого. */
  queued: number;
  /** «Глазами стажёра» у ответственного: ничего не пишет. */
  readOnly: boolean;
  /** Пришли по кнопке, которая назвала урок или памятку, — открыть сразу их. */
  startAt?: { lesson?: string; guide?: boolean };
  /** Где помнить «правила прочитаны»: у каждого стажёра на общем компьютере — своё. */
  rulesKey?: string;
  onSpark: () => void;
  onLessonDone: (lessonId: string, r: InternQuizResult) => void;
  /** Идёт тест или его разбор: прерывать нельзя, ответы пропадут. */
  onQuiz?: (on: boolean) => void;
  onShots: (taskId: string, s: InternShots) => void;
  /** База не приняла отметки: на экране устаревшее задание — перечитать. */
  onStale?: () => void;
  onSubmitted: () => Promise<void>;
  onClose: () => void;
}

type StepKey = "rules" | "lessons" | "prompts" | "shoot" | "submit" | "guide";
type Phase = "start" | "locked" | "work" | "review" | "done";

interface Step {
  key: StepKey;
  label: string;
  hint: string;
  done: boolean;
  icon: ReactNode;
}

const INK = "#221f3d";
/** Мелкий текст цветом уровня: сам цвет на светлой подложке не дотягивает до 4,5:1. */
const LEVEL_INK = { "--level-ink": "color-mix(in srgb, var(--level) 84%, #221f3d)" } as CSSProperties;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function rulesSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function LevelScreen(props: LevelScreenProps) {
  const { node, level, readOnly, onClose } = props;
  const meta = LEVEL_META[node];
  const reduced = Boolean(useReducedMotion());
  const panelRef = useRef<HTMLElement>(null);
  // На компьютере панель выезжает сбоку, на телефоне поднимается снизу.
  const [wide] = useState(() => window.matchMedia("(min-width: 900px)").matches);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const locked = node !== "start" && (!level || level.status === "locked");
  const task = level?.task ?? null;
  return (
    <motion.aside
      ref={panelRef}
      tabIndex={-1}
      aria-label={node === "start" ? "Старт" : `Уровень ${lessonStageLabel(node)}`}
      className={cn(
        // Тонкие значки сайта (1,25 px) рядом с толстыми рамками игры терялись.
        "[&_.lucide-check]:[stroke-width:3.6] [&_.lucide]:[stroke-width:2.3]",
        "ig-root ig-level fixed inset-x-0 top-0 z-40 flex h-[100dvh] flex-col overflow-hidden bg-white outline-none",
        "min-[900px]:inset-y-3 min-[900px]:left-auto min-[900px]:right-3 min-[900px]:h-auto min-[900px]:w-[560px] min-[900px]:rounded-[24px] min-[900px]:border-2 min-[900px]:border-[#221f3d] min-[900px]:shadow-[0_6px_0_rgb(34_31_61/0.9)]"
      )}
      style={{ ...levelStyle(locked ? "#5a567a" : meta.accent, locked ? "#efeef6" : meta.tint), ...LEVEL_INK }}
      initial={reduced ? false : wide ? { x: 90, opacity: 0 } : { y: 70, opacity: 0 }}
      animate={{ x: 0, y: 0, opacity: 1 }}
      exit={reduced ? { opacity: 0 } : wide ? { x: 90, opacity: 0 } : { y: 70, opacity: 0 }}
      transition={{ duration: 0.32, ease: [0.2, 0.9, 0.3, 1] }}
    >
      <LevelHeader node={node} level={level} locked={locked} onClose={onClose} />
      {/* Новое задание, возврат или переставленные сцены — экран начинается заново со своим черновиком. */}
      <LevelBody key={`${node}:${task?.id ?? "-"}:${task?.returns ?? 0}:${props.shots?.rev ?? 0}:${readOnly}`} {...props} locked={locked} />
    </motion.aside>
  );
}

// ---------------------------------------------------------------------
// Шапка — хлопушка в цвете уровня.
// ---------------------------------------------------------------------

function LevelHeader({ node, level, locked, onClose }: { node: InternLessonStage; level: InternLevel | null; locked: boolean; onClose: () => void }) {
  const meta = LEVEL_META[node];
  const status = level?.status;
  const chip =
    node === "start" || locked
      ? null
      : status === "review"
        ? "На проверке"
        : status === "returned"
          ? `Дубль ${(level?.task?.returns ?? 1) + 1}`
          : status === "active"
            ? "Идёт съёмка"
            : null;
  return (
    <header className="shrink-0 bg-[var(--level)] text-white">
      <div aria-hidden className="h-[13px] border-b-2 border-[#221f3d]" style={{ background: `repeating-linear-gradient(115deg, ${INK} 0 22px, #fff 22px 44px)` }} />
      <div className="flex items-center gap-3 py-2 pl-3.5 pr-2 sm:pl-4 [@media(max-height:740px)]:py-1">
        <SkyWindow node={node} dim={locked} className="h-[54px] w-[62px] shrink-0 max-[399px]:hidden sm:h-[62px] sm:w-[76px] [@media(max-height:740px)]:h-[44px] [@media(max-height:740px)]:w-[54px]" />
        <div className="ig-level-name min-w-0 flex-1">
          <h2 className="ig-display truncate text-[21px] font-bold leading-tight sm:text-[24px]">{lessonStageLabel(node)}</h2>
          <p className="truncate text-[13px] leading-5 sm:text-[14px]">
            {locked ? "Уровень ещё закрыт" : cap(meta.time)}
            {locked ? null : <span className="max-sm:hidden">, {meta.place}</span>}
          </p>
        </div>
        {chip ? (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-white px-2.5 py-1.5 text-[12px] font-semibold leading-none text-[#221f3d]">
            {status === "active" ? <span aria-hidden className="ig-rec h-2 w-2 rounded-full bg-[#e2354a]" /> : null}
            {chip}
          </span>
        ) : status === "done" ? (
          <span className="flex shrink-0 items-center rounded-full bg-white px-2 py-1">
            <Stars value={level?.stars ?? 0} size={18} />
          </span>
        ) : null}
        <button
          type="button"
          aria-label="Закрыть уровень"
          onClick={onClose}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white hover:bg-white/15 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-white"
        >
          <X className="h-6 w-6" aria-hidden />
        </button>
      </div>
    </header>
  );
}

/** Окошко с небом уровня: рассвет, день, закат, ночь — и силуэт декорации. */
export function SkyWindow({ node, dim = false, className }: { node: InternLessonStage; dim?: boolean; className?: string }) {
  const id = useId();
  const [top, mid, low] = LEVEL_META[node].sky;
  return (
    <svg viewBox="0 0 76 62" className={className} aria-hidden style={dim ? { filter: "grayscale(1)" } : undefined}>
      <defs>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={top} />
          <stop offset="0.55" stopColor={mid} />
          <stop offset="1" stopColor={low} />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <rect x="1.5" y="1.5" width="73" height="59" rx="11" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect width="76" height="62" fill={`url(#${id}s)`} />
        {node === "econom" ? <circle cx="54" cy="42" r="12" fill="#fff2c2" /> : null}
        {node === "base" ? (
          <>
            <circle cx="58" cy="15" r="8" fill="#fff6d2" />
            <path d="M10 18h16a5 5 0 0 0-5-6 7 7 0 0 0-12 2 3 3 0 0 0 1 4z" fill="#fff" opacity="0.9" />
          </>
        ) : null}
        {node === "premium" ? <circle cx="22" cy="40" r="13" fill="#ffe08a" /> : null}
        {node === "ultima" ? (
          <>
            <path d="M20 10a9 9 0 1 0 8 14 8 8 0 0 1-8-14z" fill="#fff3c4" />
            <g fill="#fff">
              <circle cx="40" cy="10" r="1.3" />
              <circle cx="66" cy="16" r="1.6" />
              <circle cx="36" cy="26" r="1.1" />
              <circle cx="69" cy="33" r="1.1" />
            </g>
          </>
        ) : null}
        <path d="M-2 50q20-7 40-3t42-1v20H-2z" fill={INK} />
        <g fill={INK} stroke={INK} strokeLinecap="round" strokeLinejoin="round">
          {node === "start" ? (
            <>
              <rect x="20" y="24" width="36" height="21" rx="6" />
              <rect x="26" y="29" width="10" height="7" rx="2" fill="#ffd876" stroke="none" />
              <rect x="42" y="30" width="7" height="15" rx="1.5" fill={mid} stroke="none" />
              <circle cx="30" cy="47" r="4" fill="#fff" strokeWidth="2.5" />
            </>
          ) : node === "econom" ? (
            <>
              <path d="M28 32L20 50M28 32l8 18M28 32v18" strokeWidth="2.6" fill="none" />
              <rect x="16" y="20" width="21" height="13" rx="3" />
              <path d="M37 24l7-4v13l-7-4z" />
              <circle cx="22" cy="16" r="4.4" />
              <circle cx="31" cy="16" r="4.4" />
            </>
          ) : node === "base" ? (
            <>
              <rect x="22" y="20" width="30" height="20" rx="3" />
              <rect x="25" y="23" width="24" height="14" rx="1.5" fill="#7cf0c8" stroke="none" />
              <path d="M34 26.5v7l6-3.5z" stroke="none" />
              <path d="M37 40v5M16 46h42" strokeWidth="3" />
            </>
          ) : node === "premium" ? (
            <>
              <path d="M34 48V32l12-9 12 9v16z" />
              <rect x="42" y="36" width="8" height="12" rx="1.5" fill="#ffd876" stroke="none" />
              <path d="M14 48V26L36 14" strokeWidth="2.8" fill="none" />
              <rect x="33" y="9" width="9" height="7" rx="2" />
            </>
          ) : (
            <>
              <path d="M52 12c7 7 7 18 4 27h-8c-3-9-3-20 4-27z" fill="#fff" strokeWidth="2.4" />
              <circle cx="52" cy="25" r="3" fill="#8b93ff" strokeWidth="2" />
              <path d="M47 33l-6 8 7-2M57 33l6 8-7-2" fill="#ef4b5f" strokeWidth="2" />
            </>
          )}
        </g>
      </g>
      <rect x="1.5" y="1.5" width="73" height="59" rx="11" fill="none" stroke={INK} strokeWidth="3" />
    </svg>
  );
}

// ---------------------------------------------------------------------
// Лента шагов.
// ---------------------------------------------------------------------

function StepFilm({ steps, active, onPick }: { steps: readonly Step[]; active: StepKey; onPick: (key: StepKey) => void }) {
  return (
    <nav aria-label="Шаги уровня" className="shrink-0 border-b-2 border-t-2 border-[#221f3d]" style={filmStyle("color-mix(in srgb, var(--level) 62%, #120f2b)", "rgba(255,255,255,0.82)", 15)}>
      <ol className="flex items-stretch gap-1.5 px-2.5 sm:gap-2 sm:px-3">
        {steps.map((s) => {
          const on = s.key === active;
          return (
            <li key={s.key} className={cn("min-w-0 transition-[flex-grow] duration-300 motion-reduce:transition-none", on ? "flex-[1.5_1_0%]" : "flex-1")}>
              <button
                type="button"
                aria-current={on ? "step" : undefined}
                aria-label={`${s.label}${s.hint ? `, ${s.hint}` : ""}${s.done ? ", готово" : ""}`}
                onClick={() => onPick(s.key)}
                className={cn(
                  "relative flex h-[50px] w-full [@media(max-height:740px)]:h-[44px] items-center justify-center gap-2 rounded-[10px] px-1 transition-[background-color,transform] duration-200 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-1 focus-visible:outline-[#ffc234] motion-reduce:transition-none",
                  on ? "scale-y-[1.12] bg-white text-[#221f3d]" : "bg-white/[0.14] text-white hover:bg-white/20"
                )}
              >
                <span className={cn("flex min-w-0 items-center justify-center gap-2", on && "scale-y-[0.893]")}>
                  {on ? <span className="hidden shrink-0 text-[var(--level-ink)] sm:block">{s.icon}</span> : null}
                  <span className="min-w-0 text-center leading-tight">
                    <span className={cn("block truncate font-semibold", on ? "ig-display text-[14px] sm:text-[15px]" : "text-[13px] sm:text-[14px]")}>{s.label}</span>
                    {s.hint ? <span className={cn("block truncate text-[12px]", on ? "text-muted-foreground" : "text-white")}>{s.hint}</span> : null}
                  </span>
                </span>
                {s.done ? (
                  <span aria-hidden className={cn("ig-pop absolute -right-1 -top-1.5 flex h-[20px] w-[20px] items-center justify-center rounded-full border-2 border-[#221f3d] bg-[#ffc234] text-[#221f3d]", on && "scale-y-[0.893]")}>
                    <Check className="h-3 w-3" strokeWidth={4} />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ---------------------------------------------------------------------
// Тело экрана.
// ---------------------------------------------------------------------

function LevelBody({ ws, node, level, stageNote, general, lessons, done, shots, queued, readOnly, locked, startAt, rulesKey = "nova:intern-help-seen", onSpark, onLessonDone, onQuiz, onShots, onStale, onSubmitted, onClose }: LevelScreenProps & { locked: boolean }) {
  const task = level?.task ?? null;
  const reduced = Boolean(useReducedMotion());
  const [footEl, setFootEl] = useState<HTMLDivElement | null>(null);
  const foot = useCallback<Foot>((n) => (footEl ? createPortal(n, footEl) : null), [footEl]);

  const script = useMemo(() => parseScript(task?.scenario ?? ""), [task?.scenario]);
  const note = useMemo(() => parseScript(stageNote.trim()), [stageNote]);
  const total = script.scenes.length;
  // Сдано, а перечитка ещё в пути — экран уже показывает «Работа у ответственного».
  const [sent, setSent] = useState<SentWork | null>(null);
  const inWork = level?.status === "active" || level?.status === "returned";
  const phase: Phase = node === "start" ? "start" : locked ? "locked" : level?.status === "done" ? "done" : level?.status === "review" || sent ? "review" : "work";
  const work = useTaskWork({ ws, taskId: task?.id ?? null, total, shots, live: inWork && !readOnly && !sent, onShots, onStale: () => onStale?.() });

  // Урок отмечается сразу, не дожидаясь перечитки базы.
  const [passed, setPassed] = useState<ReadonlyMap<string, InternLessonDone>>(new Map());
  const doneMap = useMemo(() => {
    const m = new Map(passed);
    for (const d of done) m.set(d.lessonId, d);
    return m;
  }, [done, passed]);
  const lessonsLeft = lessons.filter((l) => !doneMap.has(l.id));
  const [seenRules, setSeenRules] = useState(() => rulesSeen(rulesKey));
  const [seenPrompts, setSeenPrompts] = useState(false);

  const steps = useMemo<Step[]>(() => {
    const out: Step[] = [];
    const icon = "h-5 w-5";
    if (node === "start") {
      out.push({ key: "rules", label: "Как играть", hint: "", done: seenRules, icon: <MapIcon className={icon} /> });
    }
    if (lessons.length) {
      out.push({
        key: "lessons",
        label: "Уроки",
        hint: `${lessons.length - lessonsLeft.length} из ${lessons.length}`,
        done: lessonsLeft.length === 0,
        icon: <GraduationCap className={icon} />,
      });
    }
    if (node === "start") {
      if (general.trim()) out.push({ key: "guide", label: "Правила", hint: "", done: false, icon: <NotebookText className={icon} /> });
      return out;
    }
    const prompts = [note.introBlocks, ...note.scenes.map((s) => s.blocks)].flat().filter((b) => b.kind === "prompt").length;
    if (stageNote.trim()) {
      out.push({ key: "prompts", label: "Промпты", hint: prompts ? `${prompts} шт.` : "", done: seenPrompts || work.done.size > 0 || phase !== "work", icon: <Sparkles className={icon} /> });
    }
    if (task) {
      out.push({
        key: "shoot",
        label: "Съёмка",
        hint: total ? (phase === "work" || work.done.size ? `${work.done.size} из ${total}` : `${total} сц.`) : "",
        done: phase !== "work" || (total ? work.done.size >= total : work.read),
        icon: <Clapperboard className={icon} />,
      });
    }
    if (phase === "done") out.push({ key: "submit", label: "Оценка", hint: `${level?.score ?? 0} из 10`, done: true, icon: <Send className={icon} /> });
    else if (task) out.push({ key: "submit", label: "Сдача", hint: phase === "review" ? "сдано" : "", done: phase === "review", icon: <Send className={icon} /> });
    return out;
  }, [general, lessons.length, lessonsLeft.length, level?.score, node, note, phase, seenPrompts, seenRules, stageNote, task, total, work.done, work.read]);

  const firstStep = (): StepKey => {
    if (startAt?.guide) return "guide";
    if (startAt?.lesson && lessons.some((l) => l.id === startAt.lesson)) return "lessons";
    if (phase === "start") return !seenRules ? "rules" : lessonsLeft.length ? "lessons" : general.trim() ? "guide" : "rules";
    if (phase !== "work") return "submit";
    if (level?.status === "returned") return "shoot";
    const started = work.done.size > 0 || work.read || Boolean(work.link);
    if (total > 0 && work.done.size >= total) return "submit";
    if (!started && lessonsLeft.length === lessons.length && lessons.length > 0) return "lessons";
    return "shoot";
  };
  const [stepRaw, setStep] = useState<StepKey>(firstStep);
  const step = steps.some((s) => s.key === stepRaw) ? stepRaw : (steps[0]?.key ?? "shoot");
  const [lessonId, setLessonId] = useState<string | null>(startAt?.lesson ?? null);
  const lesson = step === "lessons" ? (lessons.find((l) => l.id === lessonId) ?? null) : null;

  // Сдали или пришла оценка — показать итог; открытый урок не прерываем.
  const phaseWas = useRef(phase);
  const lessonOpen = Boolean(lesson);
  useEffect(() => {
    if (phaseWas.current === phase) return;
    phaseWas.current = phase;
    if (!lessonOpen) setStep("submit");
  }, [lessonOpen, phase]);

  const go = (key: StepKey) => {
    setLessonId(null);
    setStep(key);
    if (key === "prompts") setSeenPrompts(true);
  };
  const seeRules = () => {
    setSeenRules(true);
    if (readOnly) return;
    try {
      window.localStorage.setItem(rulesKey, "1");
    } catch {
      /* не страшно */
    }
  };

  // Кнопка, на которой стоял фокус, уехала вместе с шагом — вернуть его в экран.
  const scrollRef = useRef<HTMLDivElement>(null);
  const view = `${step}:${lesson?.id ?? ""}:${step === "submit" ? phase : ""}`;
  const viewWas = useRef(view);
  useEffect(() => {
    if (viewWas.current === view) return;
    viewWas.current = view;
    if (!document.activeElement || document.activeElement === document.body) scrollRef.current?.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || useAppDialogStore.getState().active) return;
      const at = e.target as HTMLElement | null;
      if (at?.closest?.("[role=dialog]")) return;
      // Из поля Esc сначала просто выходит: набранное не должно пропасть из виду.
      if (at?.matches?.("input:not([type=radio]):not([type=checkbox]), textarea")) return at.blur();
      if (lessonOpen) setLessonId(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lessonOpen, onClose]);

  const order = steps.map((s) => s.key);
  const after = order[order.indexOf(step) + 1];
  const nextStep = (): { label: string; run: () => void } => {
    if (after === "prompts") return { label: "К промптам", run: () => go("prompts") };
    if (after === "shoot") return { label: phase === "work" ? "К съёмке" : "К сценам", run: () => go("shoot") };
    if (after === "submit") return { label: "К оценке", run: () => go("submit") };
    if (after === "guide") return { label: "К правилам", run: () => go("guide") };
    if (after === "lessons") return { label: "К урокам", run: () => go("lessons") };
    return { label: "На карту", run: onClose };
  };

  let body: ReactNode = null;
  if (phase === "locked") {
    body = <LockedView foot={foot} onClose={onClose} />;
  } else if (step === "rules") {
    const next = nextStep();
    body = (
      <>
        <RulesStep />
        {foot(
          <GameButton
            size="lg"
            tone={after ? "red" : "level"}
            className="w-full"
            onClick={() => {
              seeRules();
              next.run();
            }}
          >
            {after ? `Понятно, ${next.label.charAt(0).toLowerCase()}${next.label.slice(1)}` : "Понятно, на карту"}
          </GameButton>
        )}
      </>
    );
  } else if (step === "lessons" && lesson) {
    const rest = lessonsLeft.filter((l) => l.id !== lesson.id);
    const next = rest[0] ? { label: "Следующий урок", run: () => setLessonId(rest[0].id) } : nextStep();
    body = (
      <LessonView
        key={lesson.id}
        ws={ws}
        lesson={lesson}
        passed={doneMap.get(lesson.id) ?? null}
        readOnly={readOnly}
        foot={foot}
        next={next}
        onBack={() => setLessonId(null)}
        onQuiz={onQuiz}
        onPassed={(r) => {
          setPassed((m) => new Map(m).set(lesson.id, { lessonId: lesson.id, doneAt: Date.now(), correct: r.correct, total: r.total, attempts: 1 }));
          onLessonDone(lesson.id, r);
          onSpark();
        }}
      />
    );
  } else if (step === "lessons") {
    const next = nextStep();
    body = (
      <>
        <LessonList lessons={lessons} done={doneMap} optional={phase === "work"} onOpen={setLessonId} />
        {foot(
          lessonsLeft[0] ? (
            <GameButton size="lg" className="w-full" onClick={() => setLessonId(lessonsLeft[0].id)}>
              <GraduationCap className="h-6 w-6" aria-hidden />
              {lessonsLeft.length === lessons.length ? "Начать первый урок" : "Следующий урок"}
            </GameButton>
          ) : (
            <GameButton size="lg" tone={after ? "red" : "level"} className="w-full" onClick={next.run}>
              {next.label}
            </GameButton>
          )
        )}
      </>
    );
  } else if (step === "prompts") {
    const next = nextStep();
    body = (
      <>
        <PromptsStep note={note} />
        {foot(
          <GameButton size="lg" tone={after ? "red" : "level"} className="w-full" onClick={next.run}>
            {after === "shoot" ? <Clapperboard className="h-6 w-6" aria-hidden /> : null}
            {next.label}
          </GameButton>
        )}
      </>
    );
  } else if (step === "guide") {
    body = (
      <div className="px-4 pb-6 pt-4 sm:px-5">
        <h3 className="ig-display text-[20px] font-bold leading-tight">Правила от ответственного</h3>
        <InternText text={general} className="mt-3 text-[15px] leading-6" />
        {foot(
          <GameButton tone="level" size="lg" className="w-full" onClick={onClose}>
            На карту
          </GameButton>
        )}
      </div>
    );
  } else if (step === "shoot" && task) {
    body = (
      <ScenePlayer
        task={task}
        script={script}
        work={work}
        mode={phase !== "work" ? "view" : readOnly ? "preview" : "work"}
        foot={foot}
        onSpark={onSpark}
        onToSubmit={() => go("submit")}
        onClose={onClose}
      />
    );
  } else if (phase === "done") {
    body = <GradeView task={task} score={level?.score ?? 0} stars={level?.stars ?? 0} foot={foot} onClose={onClose} />;
  } else if (phase === "review") {
    const slip = sent ?? { link: task?.submitLink ?? null, note: task?.submitNote ?? null, at: task?.submittedAt ?? Date.now() };
    body = <SentView sent={slip} queued={queued} lessonsLeft={lessonsLeft.length} foot={foot} onLessons={() => go("lessons")} onClose={onClose} />;
  } else if (task) {
    body = (
      <SubmitStep
        ws={ws}
        task={task}
        work={work}
        sceneTotal={total}
        readOnly={readOnly}
        foot={foot}
        onBackToScenes={() => go("shoot")}
        onSent={async (s) => {
          setSent(s);
          await onSubmitted();
        }}
      />
    );
  }

  return (
    <>
      {phase !== "locked" && steps.length > 1 ? <StepFilm steps={steps} active={step} onPick={go} /> : null}
      <div key={view} ref={scrollRef} data-ig-scroll="" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-white outline-none">
        <motion.div initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: "easeOut" }}>
          {body}
        </motion.div>
      </div>
      <div className="shrink-0 border-t-2 border-[#221f3d] bg-white px-4 pb-[calc(14px+env(safe-area-inset-bottom))] pt-3 sm:px-5 [@media(max-height:740px)]:pt-2 [@media(max-height:740px)]:pb-[calc(10px+env(safe-area-inset-bottom))]">
        {readOnly && phase !== "locked" ? <p className="mb-2 text-center text-[13px] font-medium text-muted-foreground">Это просмотр: так экран видит стажёр, здесь ничего не сохраняется.</p> : null}
        <div ref={setFootEl} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------
// Старт, промпты, закрытый уровень.
// ---------------------------------------------------------------------

const RULES: ReadonlyArray<{ title: string; text: string }> = [
  { title: "Уровень открывает ответственный", text: "С острова слетает чехол, а внутри вас ждёт задание." },
  { title: "Урок, промпты, съёмка", text: "Идите по кадрам наверху. Что делать сейчас, всегда написано на большой кнопке внизу." },
  { title: "Снимайте по сценам", text: "Скопируйте промпт — готовый текст-запрос, вставьте в нейросеть, сохраните сцену и нажмите «Снято». Отметки сохраняются сами." },
  { title: "Сдайте ссылку, получите звёзды", text: "Ответственный ставит оценку от 1 до 10 или просит дубль." },
];

const DAY: readonly InternLessonStage[] = ["econom", "base", "premium", "ultima"];

function RulesStep() {
  return (
    <div className="px-4 pb-6 pt-4 sm:px-5">
      <h3 className="ig-display text-[20px] font-bold leading-tight">Стажировка — это один съёмочный день</h3>
      <p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">Четыре уровня от рассвета до ночи. Прошли все — вас могут взять в команду, это и есть премьера.</p>
      <ol className="mt-4 grid grid-cols-4 gap-2" aria-label="Уровни">
        {DAY.map((s) => (
          <li key={s} className="min-w-0 text-center">
            <SkyWindow node={s} className="mx-auto w-full max-w-[104px]" />
            <span className="mt-1.5 block truncate text-[14px] font-semibold">{lessonStageLabel(s)}</span>
            <span className="block text-[13px] text-muted-foreground">{LEVEL_META[s].time}</span>
          </li>
        ))}
      </ol>
      <ol className="mt-5 flex flex-col gap-4">
        {RULES.map((r, i) => (
          <li key={r.title} className="flex items-start gap-3.5">
            <LeaderDial size={46}>{i + 1}</LeaderDial>
            <span className="min-w-0 pt-0.5">
              <span className="block text-[16px] font-semibold leading-snug">{r.title}</span>
              <span className="mt-0.5 block text-[15px] leading-6 text-muted-foreground">{r.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PromptsStep({ note }: { note: ReturnType<typeof parseScript> }) {
  return (
    <div className="px-4 pb-6 pt-4 sm:px-5">
      <h3 className="ig-display text-[20px] font-bold leading-tight">Готовые промпты уровня</h3>
      <p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">Скопируйте и вставьте в нейросеть. Они пригодятся в каждой сцене.</p>
      <div className="mt-4 flex flex-col gap-4">
        {note.introBlocks.length ? <RichBlocks blocks={note.introBlocks} /> : null}
        {note.scenes.map((s) => (
          <section key={s.id} className="rounded-2xl border-2 border-[#c9c4e6] p-3.5">
            <h4 className="ig-display mb-2.5 text-[17px] font-bold leading-snug">{s.title || `Раздел ${s.num ?? s.id}`}</h4>
            <RichBlocks blocks={s.blocks} />
          </section>
        ))}
      </div>
    </div>
  );
}

function LockedView({ foot, onClose }: { foot: Foot; onClose: () => void }) {
  return (
    <div className="flex flex-col items-center px-6 pb-8 pt-10 text-center">
      <svg viewBox="0 0 240 170" className="w-full max-w-[280px]" aria-hidden>
        <ellipse cx="120" cy="150" rx="104" ry="13" fill="#e3e0f3" />
        <path d="M34 148C46 96 58 62 84 50c14-8 20-24 38-24s24 14 34 26c22 14 38 50 50 96-12 6-22-4-34 0s-22 6-34 0-24-4-36 0-22 4-34 0-22 4-34 0z" fill="#cfcbe2" stroke="#221f3d" strokeWidth="5" strokeLinejoin="round" />
        <path d="M84 52c-4 30-10 60-16 92M122 28c2 40-2 78-6 114M156 54c8 28 12 58 14 90" fill="none" stroke="#221f3d" strokeOpacity="0.28" strokeWidth="4" strokeLinecap="round" />
        <path d="M48 104c44 16 100 16 146-2" fill="none" stroke="#221f3d" strokeWidth="5" strokeLinecap="round" />
        <circle cx="120" cy="113" r="19" fill="#ffc234" stroke="#221f3d" strokeWidth="5" />
        <path d="M120 108v9" stroke="#221f3d" strokeWidth="6" strokeLinecap="round" />
      </svg>
      <h3 className="ig-display mt-5 text-[21px] font-bold leading-tight">Декорация под чехлом</h3>
      <p className="mt-2 max-w-[36ch] text-[16px] leading-7 text-muted-foreground">Ответственный откроет этот уровень, когда придёт его очередь. Мы сразу покажем вам, что внутри.</p>
      {foot(
        <GameButton tone="level" size="lg" className="w-full" onClick={onClose}>
          На карту
        </GameButton>
      )}
    </div>
  );
}
