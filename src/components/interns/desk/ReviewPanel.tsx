import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, ExternalLink, Loader2, Play, Undo2 } from "lucide-react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { lvBg } from "@/components/interns/desk/DeskUi";
import { LevelStars } from "@/components/interns/desk/LevelRail";
import { Quote, TaskText, TextToggle, WorkLink, errorText, isOnScreen } from "@/components/interns/desk/TaskLists";
import { InternText, ScorePicker } from "@/components/interns/InternParts";
import { readDraft, writeDraft } from "@/components/interns/drafts";
import { lessonVideo, type LessonVideo } from "@/components/interns/game/taskText";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { gradeInternTask, internLabel, refreshInternStaff, returnInternTask, type InternTask } from "@/services/internService";
import { cn } from "@/utils/cn";
import { gradeXp, starsOf } from "@/utils/internGame";

/** Проверка сданной работы: ролик, оценка и комментарий на одном экране. */

/** Чем закончилась проверка — итог остаётся на экране, пока не ушли к другому стажёру. */
export interface Verdict {
  taskId: string;
  submittedAt: number | null;
  kind: "graded" | "returned";
  score: number;
  returns: number;
}

/** По ссылке на Диск не узнать, вертикальный ли ролик, — подскажет само задание. */
function isPortrait(video: LessonVideo, scenario: string): boolean {
  return video.portrait || (/9\s*[:×x]\s*16|вертикальн/i.test(scenario) && !/16\s*[:×x]\s*9|горизонтальн/i.test(scenario));
}

/** Вертикальный ролик и оценка рядом; на большом экране место отдаём ролику. */
const SIDE_BY_SIDE = "sm:grid sm:grid-cols-[minmax(0,15.5rem)_minmax(0,1fr)] sm:gap-x-5 2xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]";

const PHRASES = ["Ровный монтаж", "Свет живой", "Добавьте крупный план", "Герой меняется между сценами", "Звук тише"] as const;

/** Фраза дописывается отдельным предложением; повторное нажатие её убирает. */
function togglePhrase(note: string, phrase: string): string {
  if (note.includes(phrase)) {
    return note
      .replace(new RegExp(`[ \\t]*${phrase}\\.?`), "")
      .replace(/^\s+/, "");
  }
  const text = note.trimEnd();
  if (!text) return `${phrase}. `;
  return `${text}${/[.!?…:;,)»]$/.test(text) ? "" : "."} ${phrase}. `;
}

interface ReviewDraft {
  score: number | null;
  note: string;
}

function initialDraft(key: string): ReviewDraft {
  const saved = readDraft<Partial<ReviewDraft>>(key);
  const score = saved?.score;
  return {
    score: typeof score === "number" && score >= 1 && score <= 10 ? score : null,
    note: typeof saved?.note === "string" ? saved.note : "",
  };
}

export function ReviewPanel({ task, onVerdict }: { task: InternTask; onVerdict: (v: Verdict) => void }) {
  const { ws, data, game, openIntern } = useDesk();
  const draftKey = `${ws}:review:${task.id}`;
  const [draft, setDraft] = useState<ReviewDraft>(() => initialDraft(draftKey));
  const [hint, setHint] = useState<"score" | "note" | null>(null);
  const [busy, setBusy] = useState<"grade" | "return" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const lock = useRef(false);
  const id = useId();
  const { score, note } = draft;

  useEffect(() => {
    if (!lock.current) writeDraft(draftKey, score !== null || note.trim() ? { score, note } : null);
  }, [draftKey, score, note]);

  const pick = (n: number) => {
    setDraft((d) => ({ ...d, score: n }));
    setHint((h) => (h === "score" ? null : h));
  };

  // Цифры ставят оценку, пока человек ничего не печатает и поверх экрана ничего не открыто.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !/^[0-9]$/.test(e.key)) return;
      const box = boxRef.current;
      if (!box || box.getClientRects().length === 0 || box.closest("[inert]")) return;
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest("input, textarea, select, [contenteditable='true'], iframe")) return;
      if (document.querySelector("[role='dialog'][data-state='open'], [role='alertdialog'], [role='menu'][data-state='open']")) return;
      e.preventDefault();
      pick(e.key === "0" ? 10 : Number(e.key));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function finish(kind: "grade" | "return") {
    if (lock.current) return;
    if (kind === "grade" && score === null) {
      setHint("score");
      scoreRef.current?.scrollIntoView({ block: "nearest" });
      scoreRef.current?.querySelector("button")?.focus({ preventScroll: true });
      return;
    }
    if (kind === "return" && !note.trim()) {
      setHint("note");
      noteRef.current?.focus({ preventScroll: true });
      // Подсказка встаёт под полем: на телефоне без прокрутки её закрывает нижняя полоса.
      window.requestAnimationFrame(() => noteRef.current?.scrollIntoView({ block: "center" }));
      return;
    }
    lock.current = true;
    setBusy(kind);
    setError(null);
    setHint(null);
    try {
      if (kind === "grade") await gradeInternTask(ws, task.id, score ?? 0, note.trim());
      else await returnInternTask(ws, task.id, note.trim());
      writeDraft(draftKey, null);
      onVerdict({
        taskId: task.id,
        submittedAt: task.submittedAt,
        kind: kind === "grade" ? "graded" : "returned",
        score: score ?? 0,
        returns: task.returns,
      });
    } catch (e) {
      lock.current = false;
      const text = errorText(e, kind === "grade" ? "Не удалось поставить оценку." : "Не удалось вернуть на доработку.");
      setError(text);
      const who = data.interns.find((i) => i.id === task.internId);
      // Нажали и ушли к другому стажёру — в форме отказ уже никто не увидит.
      if (!isOnScreen(boxRef.current)) {
        toast.error(`${who ? internLabel(who) : "Стажёр"}: ${kind === "grade" ? "оценка не сохранилась" : "работа не вернулась на доработку"}`, {
          description: text,
          action: { label: "Открыть", onClick: () => openIntern(task.internId) },
        });
      }
      void refreshInternStaff(ws);
    } finally {
      setBusy(null);
    }
  }

  const video = lessonVideo(task.submitLink);
  const portrait = Boolean(video?.embed) && video !== null && isPortrait(video, task.scenario);

  return (
    <div ref={boxRef} className="flex flex-col gap-4">
      {task.returns > 0 && task.returnNote ? (
        <Quote label="Вы просили исправить">
          <InternText text={task.returnNote} />
        </Quote>
      ) : null}

      {/* Запас прокрутки — чтобы то, к чему перешли с клавиатуры, не пряталось под полосой решения. */}
      <div className={cn("flex flex-col gap-4 [&_:is(button,textarea,a)]:scroll-mb-24", portrait && cn(SIDE_BY_SIDE, "sm:items-start"))}>
        <div className="flex min-w-0 flex-col gap-1">
          {video?.embed ? <Player video={video} portrait={portrait} /> : null}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-0">
            {task.submitLink ? (
              video && !video.embed ? (
                <Button asChild variant="outline" className="min-h-11 max-w-full">
                  <a href={video.href} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="truncate">Открыть ролик на {video.site}</span>
                  </a>
                </Button>
              ) : (
                <WorkLink link={task.submitLink}>Открыть на {video?.site === "YouTube" ? "YouTube" : "Google Диске"}</WorkLink>
              )
            ) : (
              <p className="text-sm text-muted-foreground">Ссылки на ролик нет — спросите в переписке или верните на доработку.</p>
            )}
            <TextToggle open={showText} onToggle={() => setShowText((v) => !v)} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {showText ? <TaskText task={task} /> : null}
          {task.submitNote ? (
            <Quote label="Стажёр пишет">
              <InternText text={task.submitNote} />
            </Quote>
          ) : null}

          <div className="flex flex-col gap-2">
            <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-sm font-medium">Оценка</p>
              {score === null ? (
                <span className="hidden text-[12px] text-muted-foreground [@media(hover:hover)]:inline">можно цифрами на клавиатуре, 0 — десять</span>
              ) : game ? (
                <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <LevelStars value={starsOf(score)} />
                  стажёр получит {gradeXp({ score, returns: task.returns })} опыта
                </span>
              ) : null}
            </div>
            {/* Рядом с роликом десять в ряд — это 25 px на кнопку: ставим в два ряда. */}
            <div ref={scoreRef} className={cn("scroll-mb-24", portrait && "sm:[&_[role=radiogroup]]:grid-cols-5")}>
              <ScorePicker value={score} onChange={pick} />
            </div>
            {hint === "score" ? (
              <p role="alert" className="text-[13px] font-medium text-warning">
                Выберите оценку от 1 до 10.
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Textarea
              ref={noteRef}
              value={note}
              onChange={(e) => {
                const value = e.target.value;
                setDraft((d) => ({ ...d, note: value }));
                setHint((h) => (h === "note" ? null : h));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void finish("grade");
                }
              }}
              placeholder="Комментарий стажёру: что хорошо, что исправить"
              aria-label="Комментарий стажёру"
              aria-invalid={hint === "note"}
              aria-describedby={hint === "note" ? `${id}-note` : undefined}
              rows={3}
              maxLength={4000}
              className={cn(hint === "note" && "border-warning")}
            />
            {hint === "note" ? (
              <p id={`${id}-note`} role="alert" className="text-[13px] font-medium text-warning">
                Напишите, что исправить, — стажёр увидит это над заданием.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Быстрые фразы">
              {PHRASES.map((p) => {
                const on = note.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setDraft((d) => ({ ...d, note: togglePhrase(d.note, p).slice(0, 4000) }));
                      setHint((h) => (h === "note" ? null : h));
                    }}
                    className={cn(
                      "min-h-8 rounded-full border px-3 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3.5 [@media(pointer:coarse)]:text-[13px]",
                      on ? "border-foreground/30 bg-accent text-foreground" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Решение всегда под рукой: с вертикальным роликом и запиской карточка выше экрана. */}
      <div
        className={cn(
          "sticky bottom-0 z-[5] -mx-4 -mb-4 rounded-b-xl border-t border-border bg-card px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5",
          portrait && SIDE_BY_SIDE
        )}
      >
        <div className={cn("flex min-w-0 flex-col gap-3", portrait && "sm:col-start-2")}>
          {error ? (
            <Alert tone="error" title="Не сохранилось">
              {error} Оценка и комментарий на месте — нажмите ещё раз.
            </Alert>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11 min-w-0 flex-1 sm:flex-none" disabled={busy !== null} onClick={() => void finish("grade")}>
              {busy === "grade" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
              {score === null ? "Принять" : `Принять · ${score} из 10`}
            </Button>
            <Button variant="outline" className="min-h-11 min-w-0 flex-1 sm:flex-none" disabled={busy !== null} onClick={() => void finish("return")}>
              {busy === "return" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Undo2 className="h-4 w-4" aria-hidden />}
              На доработку
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Плеер грузится по нажатию. Точных пропорций не знаем — поля по краям дорисует он сам. */
function Player({ video, portrait }: { video: LessonVideo; portrait: boolean }) {
  const [on, setOn] = useState(false);
  return (
    <div className={cn("relative w-full overflow-hidden rounded-lg bg-black", portrait ? cn("aspect-[9/16] sm:max-h-[max(20rem,60vh)]", on ? "max-h-[56vh]" : "max-h-[40vh]") : "h-[clamp(12.5rem,36vh,24rem)]")}>
      {on ? (
        <iframe
          src={video.embed ?? undefined}
          title="Ролик стажёра"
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
          className="group absolute inset-0 flex flex-col items-center justify-center gap-3 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
        >
          <Perforation className="top-2" />
          <Perforation className="bottom-2" />
          <span className={cn("flex h-16 w-16 items-center justify-center rounded-full text-white transition-transform group-hover:scale-105 motion-reduce:transition-none dark:text-black", lvBg)}>
            <Play className="ml-1 h-7 w-7 fill-current" aria-hidden />
          </span>
          <span className="text-sm font-medium">Смотреть ролик</span>
        </button>
      )}
    </div>
  );
}

/** Край киноплёнки на заставке ролика. */
function Perforation({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={cn("absolute inset-x-2 h-2.5 opacity-25", className)}
      style={{ backgroundImage: "linear-gradient(90deg, #fff 0 12px, transparent 12px 24px)", backgroundSize: "24px 100%" }}
    />
  );
}
