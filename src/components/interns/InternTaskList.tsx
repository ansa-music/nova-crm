import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ArrowUpToLine, ChevronDown, Copy, ExternalLink, Loader2, MoreHorizontal, Pencil, Plus, Star, Trash2, Undo2 } from "lucide-react";
import { InternText, ScoreChip, ScorePicker, TextWindow } from "@/components/interns/InternParts";
import { TaskSheet, type TaskDraft } from "@/components/interns/TaskSheet";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import {
  INTERN_STAGES,
  addInternTask,
  deleteInternTask,
  durationLabel,
  editInternTask,
  gradeInternTask,
  internLabel,
  moveInternTaskFirst,
  openTaskOf,
  queuedTasksOf,
  regradeInternTask,
  reopenInternTask,
  returnInternTask,
  saveInternTemplate,
  stageForNewTask,
  stageLabel,
  taskTitle,
  type Intern,
  type InternTask,
  type InternTemplate,
} from "@/services/internService";
import type { WorkspaceMember } from "@/types";
import { confirmDialog, promptDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { personLabel } from "@/utils/peopleDesks";

/**
 * Задания одного стажёра одним списком: что сейчас, что ждёт очереди, что уже
 * сделано. Добавить можно в любой момент; у КАЖДОГО задания — «Изменить»,
 * «Выдать ещё раз», «Удалить» (13.12.2026: «ответственный должен делать всё
 * что угодно»).
 */

type SheetState = { kind: "new"; initial: TaskDraft; copyOf?: string } | { kind: "edit"; task: InternTask };

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export function InternTaskList({
  ws,
  intern,
  byUid,
  templates,
}: {
  ws: string;
  intern: Intern;
  byUid: Map<string, WorkspaceMember>;
  templates: InternTemplate[];
}) {
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [showAll, setShowAll] = useState(false);
  const open = openTaskOf(intern.tasks);
  const queued = queuedTasksOf(intern.tasks);
  const closed = intern.tasks.filter((t) => t.status === "graded" || t.status === "cancelled").reverse();
  const shownClosed = showAll ? closed : closed.slice(0, 3);
  const suggested = stageForNewTask(intern.tasks);
  const willQueue = Boolean(open) || queued.length > 0 || !intern.approvedAt;

  const rowProps = (t: InternTask) => ({
    ws,
    task: t,
    byUid,
    onEdit: () => setSheet({ kind: "edit", task: t }),
    onCopy: () =>
      setSheet({
        kind: "new",
        copyOf: t.id,
        initial: { stage: t.stage, title: "", scenario: t.scenario, instructions: t.instructions },
      }),
  });

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">Задания</h3>
        <Button
          size="sm"
          variant={open || queued.length || !intern.approvedAt ? "outline" : "default"}
          className="min-h-11 sm:min-h-9"
          onClick={() =>
            setSheet({ kind: "new", initial: { stage: suggested ?? INTERN_STAGES[0].key, title: "", scenario: "", instructions: "" } })
          }
        >
          <Plus className="h-4 w-4" />
          Добавить задание
        </Button>
      </div>

      {open ? (
        <TaskRow
          key={`${open.id}:${open.status}`}
          {...rowProps(open)}
          defaultOpen={open.status === "submitted"}
          review={open.status === "submitted" ? <ReviewForm ws={ws} intern={intern} task={open} hasNext={queued.length > 0} /> : null}
        />
      ) : null}

      {queued.length ? (
        <>
          <GroupLabel>
            {open ? "Следом выдастся само" : intern.approvedAt ? "В очереди" : "Выдастся, когда подтвердите вход"}
          </GroupLabel>
          {queued.map((t, i) => (
            <TaskRow key={t.id} {...rowProps(t)} position={i + 1} canMoveFirst={i > 0} />
          ))}
        </>
      ) : null}

      {closed.length ? (
        <>
          <GroupLabel>Сделано</GroupLabel>
          {shownClosed.map((t) => (
            <TaskRow key={t.id} {...rowProps(t)} hasOpen={Boolean(open)} />
          ))}
          {closed.length > shownClosed.length ? (
            <button
              type="button"
              className="min-h-11 self-start text-sm font-medium text-primary hover:underline sm:min-h-9"
              onClick={() => setShowAll(true)}
            >
              Показать ещё {closed.length - shownClosed.length}
            </button>
          ) : null}
        </>
      ) : null}

      {!intern.tasks.length ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">
          {intern.approvedAt
            ? "Заданий пока нет."
            : "Можно добавить заранее — стажёр увидит первое задание, как только вы подтвердите вход."}
        </p>
      ) : null}

      {sheet?.kind === "new" ? (
        <TaskSheet
          key={sheet.copyOf ?? "new"}
          title={`Новое задание · ${internLabel(intern)}`}
          description={willQueue ? "Встанет в очередь и выдастся само." : "Стажёр увидит его сразу."}
          draftKey={`${ws}:give:${intern.id}:${sheet.copyOf ?? ""}`}
          initial={sheet.initial}
          templates={sheet.copyOf ? [] : templates}
          tasks={intern.tasks}
          suggested={suggested}
          saveLabel={willQueue ? "Добавить в очередь" : "Выдать задание"}
          canSaveToLibrary={!sheet.copyOf}
          onSave={async (d, { toLibrary }) => {
            const status = await addInternTask(ws, intern.id, d.stage, d.scenario, d.instructions);
            toast.success(status === "queued" ? "Добавлено в очередь" : `${internLabel(intern)}: задание выдано`);
            if (toLibrary) {
              try {
                await saveInternTemplate(ws, {
                  id: null,
                  stage: d.stage,
                  title: taskTitle(d.scenario) || "Задание",
                  scenario: d.scenario,
                  instructions: d.instructions,
                });
              } catch (e) {
                // Задание уже выдано — форму не держим, иначе его выдали бы второй раз.
                toast.error(`В готовые задания не сохранилось: ${errorText(e, "ошибка")}`);
              }
            }
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "edit" ? (
        <TaskSheet
          key={sheet.task.id}
          title="Изменить задание"
          description={sheet.task.status === "active" ? "Стажёр сразу увидит новый текст." : undefined}
          draftKey={`${ws}:task:${sheet.task.id}`}
          initial={{ stage: sheet.task.stage, title: "", scenario: sheet.task.scenario, instructions: sheet.task.instructions }}
          tasks={intern.tasks}
          saveLabel="Сохранить"
          onSave={async (d) => {
            await editInternTask(ws, sheet.task.id, d.stage, d.scenario, d.instructions);
            toast.success("Задание изменено");
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </section>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <p className="mt-1 px-1 text-[12px] font-medium text-muted-foreground">{children}</p>;
}

function statusLine(t: InternTask, byUid: Map<string, WorkspaceMember>): string {
  if (t.status === "submitted") return `сдано ${t.submittedAt ? timeAgo(t.submittedAt) : ""}`;
  if (t.status === "active") {
    const since = durationLabel(Date.now() - (t.returnedAt ?? t.issuedAt));
    return t.returns ? `на доработке ${since}` : `в работе ${since}`;
  }
  if (t.status === "cancelled") return "отменено";
  if (t.status === "queued") return "ждёт очереди";
  return [
    t.gradedAt ? formatDate(t.gradedAt, "d MMM") : "",
    t.submittedAt ? `за ${durationLabel(t.submittedAt - t.issuedAt)}` : "",
    t.returns ? `доработок: ${t.returns}` : "",
    t.gradedBy ? personLabel(byUid.get(t.gradedBy)) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function TaskRow({
  ws,
  task,
  byUid,
  onEdit,
  onCopy,
  review = null,
  position,
  canMoveFirst = false,
  hasOpen = false,
  defaultOpen = false,
}: {
  ws: string;
  task: InternTask;
  byUid: Map<string, WorkspaceMember>;
  onEdit: () => void;
  onCopy: () => void;
  review?: ReactNode;
  position?: number;
  canMoveFirst?: boolean;
  hasOpen?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [showText, setShowText] = useState(!review);
  const [regrading, setRegrading] = useState(false);
  const [busy, setBusy] = useState(false);
  const graded = task.status === "graded";
  const cancelled = task.status === "cancelled";

  async function run(fn: () => Promise<void>, done: string, fallback: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error(errorText(e, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirmDialog({
      title: "Удалить задание?",
      description: `«${taskTitle(task.scenario, 60) || stageLabel(task.stage)}» пропадёт и у вас, и у стажёра${
        task.score !== null ? " вместе с оценкой" : ""
      }. Вернуть нельзя.`,
      confirmLabel: "Удалить",
      destructive: true,
    });
    if (ok) await run(() => deleteInternTask(ws, task.id), "Задание удалено", "Не удалось удалить");
  }

  async function reopen() {
    const note = await promptDialog({
      title: "Вернуть задание в работу",
      description: "Оценка снимется, стажёр увидит ваш комментарий над заданием.",
      label: "Что переделать",
      multiline: true,
      maxLength: 4000,
      confirmLabel: "Вернуть",
      validate: (v) => (v.trim() ? null : "Напишите, что переделать"),
    });
    if (note !== null) await run(() => reopenInternTask(ws, task.id, note), "Задание снова в работе", "Не удалось вернуть");
  }

  return (
    <article className={cn("rounded-lg border bg-background", review ? "border-warning/50" : "border-border", busy && "opacity-60")} aria-busy={busy}>
      <div className="flex items-center gap-1 pr-1">
        <button
          type="button"
          className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-left"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {graded && task.score !== null ? (
            <ScoreChip score={task.score} className="h-7 min-w-7" />
          ) : position ? (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-[12px] text-muted-foreground">
              {position}
            </span>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm font-medium", cancelled && "text-muted-foreground line-through")}>
              {taskTitle(task.scenario) || stageLabel(task.stage)}
            </span>
            <span className="block truncate text-[12px] text-muted-foreground">
              {stageLabel(task.stage)} · {statusLine(task, byUid)}
            </span>
          </span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Что сделать с заданием" disabled={busy}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canMoveFirst ? (
              <DropdownMenuItem
                onSelect={() => void run(() => moveInternTaskFirst(ws, task.id), "Теперь это следующее задание", "Не удалось переставить")}
              >
                <ArrowUpToLine className="h-4 w-4" />
                Выдать следующим
              </DropdownMenuItem>
            ) : null}
            {graded ? (
              <DropdownMenuItem
                onSelect={() => {
                  setOpen(true);
                  setRegrading(true);
                }}
              >
                <Star className="h-4 w-4" />
                Изменить оценку
              </DropdownMenuItem>
            ) : null}
            {graded ? (
              <DropdownMenuItem disabled={hasOpen} onSelect={() => void reopen()}>
                <Undo2 className="h-4 w-4" />
                {hasOpen ? "Вернуть в работу — после текущего" : "Вернуть в работу"}
              </DropdownMenuItem>
            ) : null}
            {!cancelled ? (
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil className="h-4 w-4" />
                Изменить
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={onCopy}>
              <Copy className="h-4 w-4" />
              Выдать ещё раз
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void remove()}>
              <Trash2 className="h-4 w-4" />
              Удалить
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {open ? (
        <div className="flex flex-col gap-3 border-t border-border px-3 py-3">
          {review}
          {!review && task.submitLink ? <WorkLink href={task.submitLink} /> : null}
          {task.review ? (
            <Labeled label="Ваш комментарий">
              <InternText text={task.review} />
            </Labeled>
          ) : null}
          {regrading ? <RegradeForm ws={ws} task={task} onDone={() => setRegrading(false)} /> : null}
          {task.returnNote && task.status === "active" ? (
            <Labeled label="Вы вернули на доработку">
              <InternText text={task.returnNote} />
            </Labeled>
          ) : null}
          {showText ? (
            <TextWindow>
              <InternText text={task.scenario} />
              {task.instructions ? (
                <div className="mt-3 border-t border-border pt-2">
                  <Labeled label="Подсказка">
                    <InternText text={task.instructions} />
                  </Labeled>
                </div>
              ) : null}
            </TextWindow>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {!showText ? (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setShowText(true)}>
                Показать задание
              </Button>
            ) : null}
            {!cancelled ? (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={onEdit}>
                <Pencil className="h-3.5 w-3.5" />
                Изменить
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 text-destructive hover:text-destructive sm:min-h-9"
              disabled={busy}
              onClick={() => void remove()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Удалить
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-0.5 text-[12px] font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function WorkLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 max-w-full items-center gap-2 self-start rounded-lg border border-primary/30 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15 sm:min-h-10"
    >
      <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
      <span className="shrink-0">Открыть работу</span>
      <span className="min-w-0 truncate text-[12px] font-normal opacity-80">{href.replace(/^https?:\/\//, "")}</span>
    </a>
  );
}

/** Проверка: оценка 1–10 или «на доработку» — комментарий в одном и том же поле. */
function ReviewForm({ ws, intern, task, hasNext }: { ws: string; intern: Intern; task: InternTask; hasNext: boolean }) {
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState<"grade" | "return" | null>(null);

  async function grade() {
    if (score === null) {
      setHint("Сначала выберите оценку от 1 до 10.");
      return;
    }
    setBusy("grade");
    try {
      await gradeInternTask(ws, task.id, score, note);
      toast.success(`${internLabel(intern)}: ${score} из 10${hasNext ? " · следующее задание выдано" : ""}`);
    } catch (e) {
      toast.error(errorText(e, "Не удалось поставить оценку"));
    } finally {
      setBusy(null);
    }
  }

  async function giveBack() {
    if (!note.trim()) {
      setHint("Напишите в комментарии, что исправить, — стажёр увидит это над заданием.");
      return;
    }
    setBusy("return");
    try {
      await returnInternTask(ws, task.id, note);
      toast.success("Вернули на доработку");
    } catch (e) {
      toast.error(errorText(e, "Не удалось вернуть"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {task.submitLink ? (
        <WorkLink href={task.submitLink} />
      ) : (
        <p className="text-sm text-muted-foreground">Ссылку на работу стажёр не оставил.</p>
      )}
      {task.submitNote ? (
        <Labeled label="Стажёр пишет">
          <InternText text={task.submitNote} />
        </Labeled>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">Оценка</p>
        <ScorePicker
          value={score}
          onChange={(n) => {
            setScore(n);
            setHint(null);
          }}
        />
      </div>
      <Textarea
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          setHint(null);
        }}
        placeholder="Комментарий стажёру: что хорошо, что исправить"
        aria-label="Комментарий стажёру"
        rows={3}
        maxLength={4000}
      />
      {hint ? (
        <p role="alert" className="text-[13px] font-medium text-warning">
          {hint}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" disabled={busy !== null} onClick={() => void grade()}>
          {busy === "grade" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Star className="h-4 w-4" aria-hidden />}
          {score === null ? "Поставить оценку" : `Поставить ${score} из 10`}
        </Button>
        <Button variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => void giveBack()}>
          {busy === "return" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Undo2 className="h-4 w-4" aria-hidden />}
          На доработку
        </Button>
      </div>
    </div>
  );
}

function RegradeForm({ ws, task, onDone }: { ws: string; task: InternTask; onDone: () => void }) {
  const [score, setScore] = useState<number>(task.score ?? 10);
  const [review, setReview] = useState(task.review ?? "");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await regradeInternTask(ws, task.id, score, review);
      toast.success(`Оценка изменена: ${score} из 10`);
      onDone();
    } catch (e) {
      toast.error(errorText(e, "Не удалось изменить оценку"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3">
      <p className="text-sm font-medium">Новая оценка</p>
      <ScorePicker value={score} onChange={setScore} />
      <Textarea
        value={review}
        onChange={(e) => setReview(e.target.value)}
        rows={2}
        maxLength={4000}
        placeholder="Комментарий стажёру"
        aria-label="Комментарий стажёру"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Сохранить
        </Button>
        <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-9" disabled={busy} onClick={onDone}>
          Отмена
        </Button>
      </div>
    </div>
  );
}
