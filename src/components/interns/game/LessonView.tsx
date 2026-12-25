import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, Check, ChevronRight, ExternalLink, Lightbulb, ListChecks, Loader2, Play, RotateCcw, X } from "lucide-react";
import { InternText } from "@/components/interns/InternParts";
import { finishInternLesson, type InternQuizResult } from "@/services/internGameService";
import { cn } from "@/utils/cn";
import { formatCount } from "@/utils/format";
import { XP, quizPassMark, type InternLesson, type InternLessonDone } from "@/utils/internGame";
import { GameButton } from "./GameUi";
import { LeaderDial, type Foot } from "./ScenePlayer";
import { lessonVideo } from "./taskText";

const QUESTIONS = ["вопрос", "вопроса", "вопросов"] as const;
const RING = "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#221f3d]";

/** Шаг «Уроки»: карточки уроков уровня. */
export function LessonList({
  lessons,
  done,
  optional,
  onOpen,
}: {
  lessons: readonly InternLesson[];
  done: ReadonlyMap<string, InternLessonDone>;
  /** Рядом есть задание — сказать, что уроки его не держат. */
  optional: boolean;
  onOpen: (id: string) => void;
}) {
  const left = lessons.filter((l) => !done.has(l.id)).length;
  return (
    <div className="px-4 py-4 sm:px-5">
      <h3 className="ig-display text-[20px] font-bold leading-tight">{left ? "Сначала короткие уроки" : "Все уроки пройдены"}</h3>
      <p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">
        {left
          ? optional
            ? "С ними снимать проще. Но задание открыто и без них: выберите «Съёмка» наверху."
            : "Пройдите их, пока ждёте задание: пригодится на первой же съёмке."
          : "Любой урок можно открыть снова."}
      </p>
      <ol className="mt-4 flex flex-col gap-3">
        {lessons.map((l, i) => {
          const d = done.get(l.id);
          return (
            <li key={l.id}>
              <button
                type="button"
                onClick={() => onOpen(l.id)}
                className={cn(
                  "group flex w-full items-center gap-3.5 rounded-2xl border-2 p-3.5 text-left transition-[transform,border-color,box-shadow] hover:-translate-y-0.5 hover:border-[#221f3d] hover:shadow-[0_4px_0_#221f3d] motion-reduce:transition-none",
                  d ? "border-[#c9c4e6] bg-[#f7f6fd]" : "border-[#c9c4e6] bg-white",
                  RING
                )}
              >
                <LeaderDial size={48} lit={Boolean(d)}>
                  {d ? <Check className="h-5 w-5" strokeWidth={3.5} aria-hidden /> : i + 1}
                </LeaderDial>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold leading-snug">{l.title || "Урок без названия"}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                    {l.videoUrl ? (
                      <span className="inline-flex items-center gap-1">
                        <Play className="h-3.5 w-3.5" aria-hidden />
                        видео
                      </span>
                    ) : null}
                    {l.quiz.length ? (
                      <span className="inline-flex items-center gap-1">
                        <ListChecks className="h-3.5 w-3.5" aria-hidden />
                        тест, {formatCount(l.quiz.length, QUESTIONS)}
                      </span>
                    ) : (
                      <span>без теста</span>
                    )}
                    {d ? (
                      <span className="font-semibold text-success">{d.total > 0 ? `пройден, верно ${d.correct} из ${d.total}` : "пройден"}</span>
                    ) : null}
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-[#5a567a] transition-transform group-hover:translate-x-0.5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Видео грузится только по нажатию: до него сторонний сайт о стажёре не знает. */
function VideoBox({ url, title }: { url: string; title: string }) {
  const [on, setOn] = useState(false);
  const video = lessonVideo(url);
  if (!video) return null;
  if (!video.embed) {
    return (
      <a href={video.href} target="_blank" rel="noopener noreferrer" className="ig-btn w-full" data-tone="paper">
        <ExternalLink className="h-5 w-5" aria-hidden />
        Открыть видео
        <span className="sr-only"> на сайте {video.site}, откроется в новой вкладке</span>
      </a>
    );
  }
  return (
    <div>
      <div
        className={cn("relative mx-auto overflow-hidden rounded-2xl border-2 border-[#221f3d] bg-[#221f3d]", video.portrait ? "aspect-[9/16] max-h-[60dvh]" : "aspect-video w-full")}
      >
        {on ? (
          <iframe
            src={video.embed}
            title={`Видео к уроку «${title}»`}
            className="absolute inset-0 h-full w-full"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
          />
        ) : (
          <button
            type="button"
            onClick={() => setOn(true)}
            className="group absolute inset-0 flex flex-col items-center justify-center gap-3 text-white focus-visible:outline focus-visible:outline-[4px] focus-visible:outline-offset-[-6px] focus-visible:outline-[#ffc234]"
          >
            <span
              aria-hidden
              className="absolute inset-0"
              style={{ background: "radial-gradient(120% 90% at 50% 0%, var(--level) 0%, #221f3d 72%)" }}
            />
            <svg aria-hidden viewBox="0 0 320 180" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice">
              <path d="M160 26L20 190H300Z" fill="#fff" opacity="0.09" />
              <g fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="2">
                <circle cx="160" cy="84" r="62" />
                <circle cx="160" cy="84" r="50" />
                <path d="M160 6v156M60 84h200" />
              </g>
            </svg>
            <span className="relative flex h-[72px] w-[72px] items-center justify-center rounded-full bg-[#ffc234] text-[#221f3d] shadow-[0_6px_0_#c98a00] transition-transform group-hover:scale-105 group-active:translate-y-1 motion-reduce:transition-none">
              <Play className="ml-1 h-8 w-8 fill-current" aria-hidden />
            </span>
            <span className="ig-display relative mt-1 text-[15px] font-semibold">Смотреть видео</span>
          </button>
        )}
      </div>
      <a
        href={video.href}
        target="_blank"
        rel="noopener noreferrer"
        className={cn("mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[13px] font-medium text-muted-foreground underline underline-offset-4", RING)}
      >
        Не открывается? Посмотрите на {video.site === "YouTube" ? "YouTube" : "Google Диске"}
      </a>
    </div>
  );
}

const LETTERS = ["А", "Б", "В", "Г", "Д", "Е", "Ж", "З", "И", "К"];

export function LessonView({
  ws,
  lesson,
  passed,
  readOnly,
  foot,
  next,
  onBack,
  onPassed,
  onQuiz,
}: {
  ws: string;
  lesson: InternLesson;
  passed: InternLessonDone | null;
  readOnly: boolean;
  foot: Foot;
  /** Куда дальше, когда урок пройден. */
  next: { label: string; run: () => void };
  onBack: () => void;
  onPassed: (r: InternQuizResult) => void;
  onQuiz?: (on: boolean) => void;
}) {
  const { quiz } = lesson;
  const reduced = Boolean(useReducedMotion());
  const [phase, setPhase] = useState<"read" | "quiz" | "result">("read");
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<Array<number | null>>(() => quiz.map(() => null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InternQuizResult | null>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  // Сменился экран урока — к началу, и чтение с экрана начинается отсюда же.
  useEffect(() => {
    topRef.current?.closest<HTMLElement>("[data-ig-scroll]")?.scrollTo({ top: 0 });
    if (!first.current) topRef.current?.focus({ preventScroll: true });
    first.current = false;
  }, [phase, at]);

  // Тест и его разбор живут только на экране: пока они открыты, сцены-награды ждут.
  useEffect(() => {
    if (phase === "read") return;
    onQuiz?.(true);
    return () => onQuiz?.(false);
  }, [onQuiz, phase]);

  // Был ли урок пройден ДО этой попытки: после неё отметка в базе уже стоит, и за первый раз опыт не показывался.
  const wasPassed = useRef(false);
  const start = () => {
    wasPassed.current = passed !== null;
    setAnswers(quiz.map(() => null));
    setAt(0);
    setResult(null);
    setError(null);
    setPhase("quiz");
  };

  async function finish() {
    if (busy || readOnly) return;
    setBusy(true);
    setError(null);
    try {
      const r = await finishInternLesson(
        ws,
        lesson.id,
        answers.map((a) => a ?? -1)
      );
      const ok = r.passed || quiz.length === 0;
      if (ok) onPassed(r);
      if (quiz.length) {
        setResult(r);
        setPhase("result");
      } else {
        next.run();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отметить урок");
    } finally {
      setBusy(false);
    }
  }

  const chosen = answers[at] ?? null;
  const lastQuestion = at === quiz.length - 1;
  const spinner = <Loader2 className="h-5 w-5 animate-spin" aria-hidden />;

  let main: ReactNode;
  if (phase === "quiz") {
    main = (
      <GameButton
        size="lg"
        className="w-full"
        disabled={chosen === null || busy || (lastQuestion && readOnly)}
        onClick={() => (lastQuestion ? void finish() : setAt(at + 1))}
      >
        {busy ? spinner : null}
        {lastQuestion ? (busy ? "Проверяю" : error ? "Проверить ещё раз" : "Проверить ответы") : "Дальше"}
      </GameButton>
    );
  } else if (phase === "result" && result) {
    main = result.passed ? (
      <GameButton tone="mint" size="lg" className="w-full" onClick={next.run}>
        {next.label}
      </GameButton>
    ) : (
      <GameButton size="lg" className="w-full" onClick={start}>
        <RotateCcw className="h-5 w-5" aria-hidden />
        Пройти ещё раз
      </GameButton>
    );
  } else if (passed) {
    main = (
      <GameButton tone="mint" size="lg" className="w-full" onClick={next.run}>
        {next.label}
      </GameButton>
    );
  } else if (quiz.length) {
    main = (
      <GameButton size="lg" className="w-full" onClick={start}>
        <ListChecks className="h-5 w-5" aria-hidden />
        Пройти тест, {formatCount(quiz.length, QUESTIONS)}
      </GameButton>
    );
  } else {
    main = (
      <GameButton size="lg" className="w-full" disabled={busy || readOnly} onClick={() => void finish()}>
        {busy ? spinner : <Check className="h-5 w-5" strokeWidth={3} aria-hidden />}
        {busy ? "Отмечаю" : "Урок пройден"}
      </GameButton>
    );
  }

  const q = quiz[at];
  return (
    <div className="px-4 pb-6 sm:px-5">
      <div ref={topRef} tabIndex={-1} className="flex items-center justify-between gap-3 outline-none">
        <button
          type="button"
          onClick={phase === "read" ? onBack : () => setPhase("read")}
          className={cn("-ml-1 inline-flex min-h-12 items-center gap-1.5 rounded-lg px-1 text-[14px] font-semibold text-[var(--level-ink)]", RING)}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {phase === "read" ? "Все уроки" : "К уроку"}
        </button>
        {phase === "quiz" ? (
          <span className="text-[14px] font-semibold text-muted-foreground">
            Вопрос {at + 1} из {quiz.length}
          </span>
        ) : null}
      </div>

      {phase === "read" ? (
        <article>
          <h3 className="ig-display text-[22px] font-bold leading-tight">{lesson.title}</h3>
          {passed ? (
            <p className="mt-2 inline-flex items-center gap-1.5 text-[14px] font-semibold text-success">
              <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
              {passed.total > 0 ? `Урок пройден, верно ${passed.correct} из ${passed.total}` : "Урок пройден"}
            </p>
          ) : null}
          {lesson.videoUrl ? (
            <div className="mt-4">
              <VideoBox url={lesson.videoUrl} title={lesson.title} />
            </div>
          ) : null}
          {lesson.body.trim() ? <InternText text={lesson.body} className="mt-3 text-[16px] leading-7" /> : null}
          {passed && quiz.length ? (
            <button type="button" onClick={start} className={cn("mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[14px] font-semibold text-[var(--level-ink)] underline underline-offset-4", RING)}>
              <RotateCcw className="h-4 w-4" aria-hidden />
              Пройти тест ещё раз
            </button>
          ) : null}
        </article>
      ) : null}

      {phase === "quiz" && q ? (
        <motion.div key={at} initial={reduced ? false : { opacity: 0, x: 28 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.25 }}>
          <div className="flex gap-1.5" aria-hidden>
            {quiz.map((_, i) => (
              <span key={i} className={cn("h-2 flex-1 rounded-full transition-colors", i < at ? "bg-[#ffc234]" : i === at ? "bg-[var(--level)]" : "bg-[#e3e0f3]")} />
            ))}
          </div>
          <fieldset className="mt-5">
            <legend className="ig-display text-[21px] font-bold leading-snug">{q.q}</legend>
            <div className="mt-5 flex flex-col gap-3">
              {q.options.map((o, i) => (
                <label
                  key={i}
                  className={cn(
                    "flex min-h-[60px] cursor-pointer items-center gap-3.5 rounded-2xl border-2 px-3.5 py-3 text-[16px] font-medium leading-snug transition-[transform,background-color,border-color,box-shadow] motion-reduce:transition-none",
                    "has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#221f3d]",
                    chosen === i
                      ? "border-[#221f3d] bg-[var(--level-tint)] shadow-[0_4px_0_#221f3d]"
                      : "border-[#c9c4e6] bg-white hover:border-[#221f3d]"
                  )}
                >
                  <input
                    type="radio"
                    name={`lesson-${lesson.id}-${at}`}
                    className="sr-only"
                    checked={chosen === i}
                    onChange={() => setAnswers((cur) => cur.map((a, k) => (k === at ? i : a)))}
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "ig-display flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[#221f3d] text-[14px] font-bold",
                      chosen === i ? "bg-[var(--level)] text-white" : "bg-white text-[#221f3d]"
                    )}
                  >
                    {LETTERS[i] ?? i + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{o}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {at > 0 ? (
            <button type="button" onClick={() => setAt(at - 1)} className={cn("mt-3 inline-flex min-h-11 items-center rounded-lg text-[14px] font-semibold text-[var(--level-ink)] underline underline-offset-4", RING)}>
              Прошлый вопрос
            </button>
          ) : null}
        </motion.div>
      ) : null}

      {phase === "result" && result ? <QuizResult lesson={lesson} answers={answers} result={result} firstPass={!wasPassed.current} onAgain={start} /> : null}

      {error ? (
        <p className="mt-4 rounded-xl border-2 border-destructive/50 bg-destructive/[0.07] px-3.5 py-2.5 text-[14px] font-medium text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {foot(main)}
    </div>
  );
}

function QuizResult({ lesson, answers, result, firstPass, onAgain }: { lesson: InternLesson; answers: ReadonlyArray<number | null>; result: InternQuizResult; firstPass: boolean; onAgain: () => void }) {
  const total = lesson.quiz.length;
  const need = quizPassMark(total);
  return (
    <div>
      <div className={cn("ig-pop flex items-center gap-4 rounded-2xl border-2 border-[#221f3d] p-4", result.passed ? "bg-[#e1f6ee]" : "bg-[#fff3d1]")} role="status">
        <LeaderDial size={76} font={0.25} lit={result.passed}>
          {result.correct}/{total}
        </LeaderDial>
        <div className="min-w-0">
          <h3 className="ig-display text-[20px] font-bold leading-tight">{result.passed ? (result.correct === total ? "Без единой ошибки!" : "Урок пройден!") : "Ещё одна попытка"}</h3>
          <p className="mt-1 text-[14px] leading-5">
            {result.passed
              ? firstPass
                ? `Плюс ${XP.lesson + result.correct * XP.quizRight} очков опыта.`
                : "В зачёт идёт лучшая попытка."
              : `Верных ответов ${result.correct}, а нужно ${need === total ? `все ${need}` : `хотя бы ${need}`}. Прочитайте пояснения и пройдите тест снова.`}
          </p>
        </div>
      </div>
      <ol className="mt-4 flex flex-col gap-3">
        {lesson.quiz.map((q, i) => {
          const mine = answers[i];
          const right = result.right[i];
          const ok = mine === right;
          return (
            <li key={i} className="rounded-2xl border-2 border-[#c9c4e6] bg-white p-3.5">
              <p className="text-[15px] font-semibold leading-snug">{q.q}</p>
              <p className={cn("mt-2 flex items-start gap-2 text-[15px] leading-6", ok ? "text-success" : "text-destructive")}>
                {ok ? <Check className="mt-1 h-4 w-4 shrink-0" strokeWidth={3.2} aria-hidden /> : <X className="mt-1 h-4 w-4 shrink-0" strokeWidth={3.2} aria-hidden />}
                <span>
                  <span className="font-semibold">{ok ? "Верно: " : "Ваш ответ: "}</span>
                  {mine !== null ? q.options[mine] : "нет ответа"}
                </span>
              </p>
              {!ok && q.options[right] ? (
                <p className="mt-1 flex items-start gap-2 text-[15px] leading-6 text-success">
                  <Check className="mt-1 h-4 w-4 shrink-0" strokeWidth={3.2} aria-hidden />
                  <span>
                    <span className="font-semibold">Правильно: </span>
                    {q.options[right]}
                  </span>
                </p>
              ) : null}
              {result.why[i] ? (
                <p className="mt-2 flex items-start gap-2 rounded-xl bg-[#f7f6fd] px-3 py-2 text-[14px] leading-[1.45]">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[#a06a00]" aria-hidden />
                  {result.why[i]}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      {result.passed && result.correct < total ? (
        <button type="button" onClick={onAgain} className={cn("mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[14px] font-semibold text-[var(--level-ink)] underline underline-offset-4", RING)}>
          <RotateCcw className="h-4 w-4" aria-hidden />
          Пройти ещё раз
        </button>
      ) : null}
    </div>
  );
}
