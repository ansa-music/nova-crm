import { useEffect, useRef } from "react";
import { motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { Check, Clapperboard, Clock, DoorOpen, Film, GraduationCap, Hourglass, PartyPopper, Smile, Star, Undo2, type LucideIcon } from "lucide-react";
import { LEVEL_META } from "@/components/interns/game/levelMeta";
import { GameButton, levelStyle, type GameTone } from "@/components/interns/game/GameUi";
import { countSections } from "@/components/interns/InternParts";
import { INTERN_STAGES, averageScore, nextStage, openTaskOf, stageLabel, type InternSeat, type InternTask } from "@/services/internService";
import { lessonsOf, openLessons, type InternGameData, type InternLesson, type InternLessonStage, type WorldNode } from "@/utils/internGame";
import { cn } from "@/utils/cn";
import { timeAgo } from "@/utils/date";
import { formatCount, pluralRu } from "@/utils/format";

/**
 * «Что делать сейчас» — хлопушка: одна мысль, одна кнопка. Стажёры теряются,
 * когда выбирать надо самим, поэтому шаг всегда один, остальное — на островах.
 */

export type NowAction =
  | { kind: "hero" }
  /** `lesson` — сразу открыть этот урок, `guide` — памятку: кнопка назвала их сама. */
  | { kind: "level"; node: InternLessonStage; lesson?: string; guide?: boolean }
  | { kind: "profile" }
  | { kind: "desk" };

export interface NowStep {
  /** Сменился — хлопушка хлопает. */
  id: string;
  node: WorldNode;
  icon: LucideIcon;
  title: string;
  text: string;
  /** Чужие слова (что исправить) — в кавычках и отдельной плашкой. */
  quote?: string;
  fields: Array<{ label: string; value: string }>;
  scenes?: { done: number; total: number };
  action: NowAction;
  button: string;
  tone: GameTone;
  /** Ждём ответственного: пояснение остаётся и на телефоне на боку. */
  wait?: boolean;
}

export function scenesOf(task: InternTask, game: InternGameData): { done: number; total: number } | null {
  const shots = game.shots[task.id];
  const total = shots?.total || countSections(task.scenario);
  return total > 1 ? { done: Math.min(total, new Set(shots?.scenes ?? []).size), total } : null;
}

export function nowOf({
  seat,
  tasks,
  game,
  lessons,
  heroChosen,
  promoted,
  started = false,
}: {
  seat: InternSeat;
  tasks: readonly InternTask[];
  game: InternGameData;
  lessons: readonly InternLesson[];
  heroChosen: boolean;
  promoted: boolean;
  /** Открытое задание уже начато: прочитано, отмечена сцена или вписана ссылка. */
  started?: boolean;
}): NowStep {
  if (promoted)
    return {
      id: "desk",
      node: "final",
      icon: PartyPopper,
      title: "Вас взяли в команду!",
      text: `${seat.workspaceName ? `Теперь вы работаете в «${seat.workspaceName}»` : "Теперь вы работаете с нами"}${seat.nick ? `, ваш ник — «${seat.nick}»` : ""}. Стол уже готов: заказы придут прямо в него.`,
      fields: [],
      action: { kind: "desk" },
      button: "Открыть мой стол",
      tone: "sun",
    };

  const guide = heroChosen && Boolean(seat.general.trim());
  if (!seat.approved)
    return {
      id: `wait:${heroChosen}`,
      wait: true,
      node: "start",
      icon: Hourglass,
      title: heroChosen ? "Скоро начнём" : "Пока ждём — выберите героя",
      text: "Ответственный проверит, что это вы, и даст ник. Потом здесь само откроется первое задание — обновлять страницу не нужно.",
      fields: [],
      action: guide ? { kind: "level", node: "start", guide } : { kind: "hero" },
      button: guide ? "Прочитать правила" : heroChosen ? "Сменить героя" : "Выбрать героя",
      tone: guide ? "level" : heroChosen ? "paper" : "red",
    };

  const open = openTaskOf(tasks);
  // Задание важнее: героя можно выбрать и потом, из своего профиля.
  if (!heroChosen && !open)
    return {
      id: "hero",
      node: "start",
      icon: Smile,
      title: "Выберите своего героя",
      text: "Он побежит по киноленте от уровня к уровню вместе с вами.",
      fields: [],
      action: { kind: "hero" },
      button: "Выбрать героя",
      tone: "red",
    };

  const doneIds = new Set(game.done.map((d) => d.lessonId));
  const available = openLessons(lessons, tasks);
  const lessonFor = (stage: InternLessonStage) => lessonsOf(available, stage).find((l) => !doneIds.has(l.id)) ?? null;
  // Есть оценка — «Старт» позади: урок, добавленный туда позже, не должен опережать съёмку.
  const rookie = !tasks.some((t) => t.status === "graded");
  const number = open ? INTERN_STAGES.findIndex((s) => s.key === open.stage) + 1 : 0;
  const level = { label: "Уровень", value: `${number} из ${INTERN_STAGES.length}` };

  const lessonStep = (l: InternLesson): NowStep => {
    const list = lessonsOf(available, l.stage);
    return {
      id: `lesson:${l.id}`,
      node: l.stage,
      icon: GraduationCap,
      title: `Урок: ${l.title}`,
      text: l.quiz.length
        ? `В конце — ${l.quiz.length} ${pluralRu(l.quiz.length, ["вопрос", "вопроса", "вопросов"])}. За урок и верные ответы дают опыт.`
        : "Прочитайте и отметьте, что поняли. За урок дают опыт.",
      fields: [{ label: l.stage === "start" ? "Старт" : stageLabel(l.stage), value: `урок ${list.findIndex((x) => x.id === l.id) + 1} из ${list.length}` }],
      action: { kind: "level", node: l.stage, lesson: l.id },
      button: "Пройти урок",
      tone: "level",
    };
  };

  if (open?.status === "active") {
    const scenes = scenesOf(open, game);
    if (open.returnNote)
      return {
        id: `fix:${open.id}:${open.returns}`,
        node: open.stage,
        icon: Undo2,
        title: "Нужен ещё один дубль",
        text: "",
        quote: open.returnNote,
        fields: [level, { label: "Дубль", value: String(open.returns + 1) }],
        action: { kind: "level", node: open.stage },
        button: "Исправить",
        tone: "red",
      };
    const lesson = (rookie ? lessonFor("start") : null) ?? lessonFor(open.stage);
    if (lesson && !started && !scenes?.done) return lessonStep(lesson);
    const allShot = Boolean(scenes && scenes.done >= scenes.total);
    const about = `Выдано ${timeAgo(open.issuedAt)}.${seat.queued > 0 ? ` Впереди ещё ${formatCount(seat.queued, ["задание", "задания", "заданий"])}.` : ""}`;
    return {
      id: `shoot:${open.id}:${allShot}`,
      node: open.stage,
      icon: allShot ? Check : Clapperboard,
      title: allShot ? "Всё снято — пора сдавать" : `Съёмка: ${stageLabel(open.stage)}`,
      text: `${
        allShot
          ? "Соберите ролик, вставьте ссылку и отправьте на проверку."
          : scenes?.done
            ? "Продолжайте с того места, где остановились."
            : scenes
              ? "Снимайте по одной сцене и отмечайте готовые."
              : "Прочитайте задание, сделайте ролик и сдайте ссылку."
      } ${about}`,
      fields: [level, ...(scenes ? [{ label: "Снято", value: `${scenes.done} из ${scenes.total}` }] : [])],
      scenes: scenes ?? undefined,
      action: { kind: "level", node: open.stage },
      button: allShot ? "Сдать работу" : scenes?.done ? "Продолжить съёмку" : "Начать съёмку",
      tone: allShot ? "mint" : "level",
    };
  }

  const stages = INTERN_STAGES.map((s) => s.key);
  const waiting = (rookie ? (["start", ...stages] as const) : ([...stages, "start"] as const)).map(lessonFor).find(Boolean) ?? null;

  if (open?.status === "submitted")
    return {
      id: `review:${open.id}`,
      wait: true,
      node: open.stage,
      icon: Clock,
      title: "Работа на проверке",
      text: `Отправлено ${open.submittedAt ? timeAgo(open.submittedAt) : "только что"}. Оценка появится здесь сама.${waiting ? " А пока можно пройти урок." : ""}`,
      fields: [level, ...(open.returns ? [{ label: "Дубль", value: String(open.returns + 1) }] : [])],
      action: { kind: "level", node: waiting?.stage ?? open.stage, lesson: waiting?.id },
      button: waiting ? "Пройти урок" : "Посмотреть работу",
      tone: waiting ? "level" : "paper",
    };

  const graded = tasks.filter((t) => t.status === "graded" && t.score !== null);
  const last = graded.reduce<InternTask | null>((a, b) => (!a || (b.gradedAt ?? 0) >= (a.gradedAt ?? 0) ? b : a), null);

  if (nextStage(tasks) === null) {
    const avg = averageScore(tasks);
    return {
      id: "all",
      wait: true,
      node: "final",
      icon: Star,
      title: "Премьера скоро",
      text: "Все уровни пройдены! Брать ли вас в команду, решает ответственный. Ответ появится здесь.",
      fields: avg !== null ? [{ label: "Средний балл", value: `${String(avg).replace(".", ",")} из 10` }] : [],
      action: { kind: "profile" },
      button: "Мои достижения",
      tone: "sun",
    };
  }

  if (waiting) return lessonStep(waiting);

  return {
    id: last ? `next:${last.id}` : "first",
    wait: true,
    node: last?.stage ?? "start",
    icon: Film,
    title: last ? "Ждём следующее задание" : "Ждём первое задание",
    text: last ? "Ответственный откроет новый уровень — он появится здесь сам." : "Ответственный скоро откроет первый уровень. Пока посмотрите, как всё устроено.",
    fields: last ? [{ label: `Оценка за «${stageLabel(last.stage)}»`, value: `${last.score} из 10` }] : [],
    action: last ? { kind: "profile" } : { kind: "level", node: "start" },
    button: last ? "Мои оценки" : "Как всё устроено",
    tone: "paper",
  };
}

/** Полосатая планка хлопушки: верхняя — на шарнире. */
function Clapper({ hit }: { hit: string }) {
  const reduced = useReducedMotion();
  const top = useAnimationControls();
  const seen = useRef(hit);
  useEffect(() => {
    if (seen.current === hit) return;
    seen.current = hit;
    if (reduced) return;
    void top.start({ rotate: [-3, -15, 0], transition: { duration: 0.52, times: [0, 0.62, 1], ease: ["easeOut", "easeIn"] } }).then(() => top.start({ rotate: -3, transition: { duration: 0.25 } }));
  }, [hit, reduced, top]);
  const stripes = (dir: 1 | -1) => ({
    backgroundImage: `repeating-linear-gradient(${dir * 62}deg, #fff 0 15px, var(--game-ink) 15px 32px)`,
  });
  return (
    <div className="relative h-[27px]" aria-hidden>
      <motion.div
        className="absolute inset-x-0 top-0 h-[15px] rounded-[5px] border-2 border-[color:var(--game-ink)]"
        style={{ ...stripes(-1), originX: 0.02, originY: 1 }}
        initial={{ rotate: -3 }}
        animate={top}
      />
      <div className="absolute inset-x-0 bottom-0 h-[13px] rounded-t-[5px] border-x-2 border-t-2 border-[color:var(--game-ink)]" style={stripes(1)} />
    </div>
  );
}

/** Сколько сцен снято — кадрами на плёнке. */
export function SceneFilm({ done, total, className }: { done: number; total: number; className?: string }) {
  return (
    <div
      className={cn("flex h-[22px] items-center gap-[3px] rounded-md bg-[color:var(--game-ink)] px-1.5", className)}
      role="img"
      aria-label={`Снято сцен: ${done} из ${total}`}
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className="h-2.5 min-w-0 flex-1 rounded-[2px] transition-colors duration-300 motion-reduce:transition-none"
          style={{ background: i < done ? "var(--game-sun)" : "rgb(255 255 255 / 0.22)" }}
        />
      ))}
    </div>
  );
}

export function NowCard({ step, busy = false, onAction }: { step: NowStep; busy?: boolean; onAction: (a: NowAction) => void }) {
  const meta = LEVEL_META[step.node];
  const Icon = step.icon;
  return (
    <section aria-label="Что делать сейчас" style={levelStyle(meta.accent, meta.tint)} className="w-full">
      <Clapper hit={step.id} />
      <div className="rounded-b-[22px] border-2 border-t-0 border-[color:var(--game-ink)] bg-white p-3.5 shadow-[0_6px_0_rgb(34_31_61/0.9)] sm:p-5">
        <div aria-live="polite">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--level)] text-white sm:h-12 sm:w-12">
              <Icon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="ig-display line-clamp-2 text-[1.02rem] font-bold leading-[1.22] sm:text-[1.3rem]">{step.title}</h1>
              {/* Телефон на боку: карточка не должна закрыть героя — остаётся главное. Ждать без объяснения нельзя. */}
              {step.text ? <p className={cn("mt-1 text-[13.5px] leading-[1.4] text-muted-foreground sm:mt-1.5 sm:text-[15px] sm:leading-[1.45]", step.wait ? "[@media(max-height:480px)]:line-clamp-2 [@media(max-height:480px)]:!text-[13px] [@media(max-height:480px)]:!leading-[1.35]" : "[@media(max-height:480px)]:hidden")}>{step.text}</p> : null}
            </div>
          </div>
          {step.quote ? (
            <blockquote className="mt-2.5 line-clamp-3 whitespace-pre-line [@media(max-height:480px)]:!block [@media(max-height:480px)]:truncate rounded-xl bg-[var(--level-tint)] px-3 py-2 text-[14px] leading-[1.45] sm:line-clamp-4 sm:text-[15px]">«{step.quote.trim()}»</blockquote>
          ) : null}
        </div>
        {step.fields.length ? (
          <dl className="mt-3 flex [@media(max-height:480px)]:hidden divide-x-2 divide-[color:var(--game-edge)] overflow-hidden rounded-xl border-2 border-[color:var(--game-edge)]">
            {step.fields.map((f) => (
              <div key={f.label} className="flex min-w-0 flex-1 items-baseline justify-between gap-2 px-3 py-1.5">
                <dt className="truncate text-[12.5px] text-muted-foreground">{f.label}</dt>
                <dd className="shrink-0 text-[14px] font-bold tabular-nums">{f.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {step.scenes ? <SceneFilm {...step.scenes} className="mt-2.5 [@media(max-height:480px)]:hidden" /> : null}
        <GameButton tone={step.tone} size="lg" className="mt-3.5 w-full sm:mt-4" disabled={busy} onClick={() => onAction(step.action)}>
          {step.button}
          {step.action.kind === "desk" ? <DoorOpen className="h-5 w-5" aria-hidden /> : null}
        </GameButton>
      </div>
    </section>
  );
}
