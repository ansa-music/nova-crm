import { useEffect, useRef, useState, type ReactNode } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  GripVertical,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Star,
  Trash2,
  Undo2,
} from "lucide-react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { PaneTitle, levelVars, lvText } from "@/components/interns/desk/DeskUi";
import { InternText, ScoreChip, ScorePicker, StagePicker, TextWindow, countSections } from "@/components/interns/InternParts";
import { readDraft, writeDraft } from "@/components/interns/drafts";
import { safeHref } from "@/components/interns/game/taskText";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { orderInternTasks } from "@/services/internDeskService";
import {
  INTERN_STAGES,
  addInternTask,
  averageScore,
  deleteInternTask,
  durationLabel,
  internLabel,
  moveInternTaskFirst,
  openTaskOf,
  queuedTasksOf,
  refreshInternStaff,
  regradeInternTask,
  reopenInternTask,
  stageForNewTask,
  stageLabel,
  taskTitle,
  type Intern,
  type InternStage,
  type InternTask,
  type InternTemplate,
} from "@/services/internService";
import { confirmDialog, promptDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate } from "@/utils/date";
import { formatCount } from "@/utils/format";
import { personLabel } from "@/utils/peopleDesks";

/** Списки заданий стажёра: готовые к выдаче, очередь и сделанное — и общие для них мелочи. */

const SCENES = ["сцена", "сцены", "сцен"] as const;
/** Строка-кнопка: фокус виден, палец не промахивается. */
const ROW_BUTTON = "rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export const TOUCH = "min-h-11 sm:min-h-9 [@media(pointer:coarse)]:min-h-11";

export const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Видна ли ещё форма: пока база отвечала, могли уйти к другому стажёру или на другую вкладку. */
export const isOnScreen = (el: Element | null) => Boolean(el?.getClientRects().length);

/** «8 сцен»; один раздел — это просто текст, не сцены. */
export function scenesLabel(scenario: string): string {
  const n = countSections(scenario);
  return n > 1 ? formatCount(n, SCENES) : "без сцен";
}

export function taskName(task: Pick<InternTask, "scenario" | "stage">, max?: number): string {
  return taskTitle(task.scenario, max) || stageLabel(task.stage);
}

/** Новое задание сразу к стажёру не попадёт: впереди открытое, очередь или неподтверждённый вход. */
export function willQueue(intern: Intern): boolean {
  return !intern.approvedAt || Boolean(openTaskOf(intern.tasks)) || queuedTasksOf(intern.tasks).length > 0;
}

export function Quote({ label, children, tone }: { label: string; children: ReactNode; tone?: "warning" }) {
  return (
    <div className={cn("rounded-lg px-3 py-2.5", tone === "warning" ? "bg-warning/10" : "bg-muted/50")}>
      <p className="mb-0.5 text-[12px] font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

export function TaskText({ task }: { task: Pick<InternTask, "scenario" | "instructions"> }) {
  return (
    <TextWindow>
      <InternText text={task.scenario} />
      {task.instructions ? (
        <div className="mt-3 border-t border-border pt-2">
          <p className="mb-0.5 text-[12px] font-medium text-muted-foreground">Подсказка</p>
          <InternText text={task.instructions} />
        </div>
      ) : null}
    </TextWindow>
  );
}

/** Ролик — в новой вкладке. Ссылку пишет стажёр: не http(s) — показываем текстом, а не кнопкой. */
export function WorkLink({ link, children }: { link: string; children: ReactNode }) {
  const href = safeHref(link);
  if (!href) return <p className="break-all text-[13px] text-muted-foreground">Вместо ссылки: {link}</p>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md text-[13px] font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        TOUCH
      )}
    >
      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">{children}</span>
    </a>
  );
}

// ---------------------------------------------------------------------
// Действия над одним заданием.
// ---------------------------------------------------------------------

export function useTaskActions(intern: Intern) {
  const { ws, openEditor } = useDesk();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<void>, done: string, fallback: string) {
    if (busyId) return;
    setBusyId(id);
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error(errorText(e, fallback));
      void refreshInternStaff(ws);
    } finally {
      setBusyId(null);
    }
  }

  return {
    busyId,
    edit: (task: InternTask, scene?: number) => openEditor({ kind: "task", intern, task, scene }),
    copy: (task: InternTask) =>
      openEditor({ kind: "give", intern, stage: task.stage, from: { scenario: task.scenario, instructions: task.instructions } }),
    first: (task: InternTask) =>
      run(task.id, () => moveInternTaskFirst(ws, task.id), "Теперь это следующее задание", "Не удалось переставить"),
    remove: async (task: InternTask) => {
      const next = task.status === "active" || task.status === "submitted" ? queuedTasksOf(intern.tasks)[0] : null;
      const ok = await confirmDialog({
        title: "Удалить задание?",
        description: `«${taskName(task, 60)}» пропадёт и у вас, и у стажёра${task.score !== null ? " вместе с оценкой" : ""}. Вернуть нельзя.${
          next ? " Сразу выдастся следующее из очереди." : ""
        }`,
        confirmLabel: "Удалить",
        destructive: true,
      });
      if (ok) await run(task.id, () => deleteInternTask(ws, task.id), "Задание удалено", "Не удалось удалить");
    },
    reopen: async (task: InternTask) => {
      const note = await promptDialog({
        title: "Вернуть задание в работу",
        description: "Оценка снимется, стажёр увидит ваш комментарий над заданием.",
        label: "Что переделать",
        multiline: true,
        maxLength: 4000,
        confirmLabel: "Вернуть",
        validate: (v) => (v.trim() ? null : "Напишите, что переделать"),
      });
      if (note !== null) await run(task.id, () => reopenInternTask(ws, task.id, note), "Задание снова в работе", "Не удалось вернуть");
    },
  };
}

export type TaskActions = ReturnType<typeof useTaskActions>;

export function TaskMenu({ task, actions, children }: { task: InternTask; actions: TaskActions; children?: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 text-muted-foreground"
          aria-label={`Ещё: ${taskName(task, 40)}`}
          disabled={actions.busyId === task.id}
        >
          {actions.busyId === task.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MoreHorizontal className="h-4 w-4" aria-hidden />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} className="[@media(pointer:coarse)]:[&_[role=menuitem]]:min-h-11">
        {children}
        <DropdownMenuItem onSelect={() => actions.copy(task)}>
          <Copy className="h-4 w-4" />
          Выдать ещё раз
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void actions.remove(task)}>
          <Trash2 className="h-4 w-4" />
          Удалить
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------
// Готовые задания уровня: «Выдать» в одно нажатие.
// ---------------------------------------------------------------------

/** Выдача из готовых. Второе нажатие до свежего списка выдало бы задание дважды — не пускаем. */
function useGive(intern: Intern) {
  const { ws } = useDesk();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [givenId, setGivenId] = useState<string | null>(null);
  const lock = useRef(false);
  const tasksKey = intern.tasks.map((t) => t.id).join();
  const latest = useRef(tasksKey);
  latest.current = tasksKey;
  useEffect(() => setGivenId(null), [tasksKey]);

  async function give(t: InternTemplate): Promise<boolean> {
    if (lock.current || givenId) return false;
    lock.current = true;
    setBusyId(t.id);
    const before = latest.current;
    try {
      const status = await addInternTask(ws, intern.id, t.stage, t.scenario, t.instructions);
      toast.success(status === "queued" ? "Добавлено в очередь" : `${internLabel(intern)}: задание выдано`);
      // База ответила, а свежего списка ещё нет — кнопка ждёт его.
      if (latest.current === before) setGivenId(t.id);
      return true;
    } catch (e) {
      toast.error(errorText(e, "Не удалось выдать задание"));
      void refreshInternStaff(ws);
      return false;
    } finally {
      lock.current = false;
      setBusyId(null);
    }
  }
  return { give, busyId, givenId };
}

const SHOWN_TEMPLATES = 5;

export function GiveList({
  intern,
  stage,
  primary = false,
  onDone,
}: {
  intern: Intern;
  stage: InternStage;
  /** Главное дело экрана — первое подходящее задание получает залитую кнопку. */
  primary?: boolean;
  /** Задание выдано или открыт редактор — меню уровня пора закрыть. */
  onDone?: () => void;
}) {
  const { data, openEditor, openProgram } = useDesk();
  const { give, busyId, givenId } = useGive(intern);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [stage]);
  const had = new Set(intern.tasks.filter((t) => t.status !== "cancelled").map((t) => t.scenario.trim()));
  const was = (t: InternTemplate) => had.has(t.scenario.trim());
  const list = data.templates.filter((t) => t.stage === stage).sort((a, b) => Number(was(a)) - Number(was(b)));
  const shown = showAll ? list : list.slice(0, SHOWN_TEMPLATES);
  const verb = willQueue(intern) ? "В очередь" : "Выдать";
  const write = () => {
    onDone?.();
    openEditor({ kind: "give", intern, stage });
  };

  return (
    <div className="flex flex-col gap-2">
      {list.length ? (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {shown.map((t, i) => (
              <li key={t.id} className="flex items-center gap-3 py-1.5">
                <button
                  type="button"
                  title="Посмотреть и поправить перед выдачей"
                  className={cn(ROW_BUTTON, "group min-h-11 min-w-0 flex-1 py-1")}
                  onClick={() => {
                    onDone?.();
                    openEditor({ kind: "give", intern, stage, from: { scenario: t.scenario, instructions: t.instructions } });
                  }}
                >
                  <span className="line-clamp-2 break-words text-sm font-medium leading-5 underline-offset-4 group-hover:underline">
                    {t.title || taskName(t)}
                  </span>
                  <span className="block text-[12px] text-muted-foreground">
                    {scenesLabel(t.scenario)}
                    {was(t) ? ", уже было у стажёра" : ""}
                  </span>
                </button>
                <Button
                  size="sm"
                  variant={primary && i === 0 && !was(t) ? "default" : "outline"}
                  className={cn("min-w-[5.5rem] shrink-0", TOUCH)}
                  aria-label={`${verb}: ${t.title || taskName(t, 60)}`}
                  disabled={busyId !== null || givenId !== null}
                  onClick={async () => {
                    if (await give(t)) onDone?.();
                  }}
                >
                  {busyId === t.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {givenId === t.id ? "Выдано" : verb}
                </Button>
              </li>
            ))}
          </ul>
          {list.length > shown.length ? (
            <button type="button" className={cn(ROW_BUTTON, TOUCH, "self-start text-[13px] font-medium text-primary hover:underline")} onClick={() => setShowAll(true)}>
              Показать ещё {list.length - shown.length}
            </button>
          ) : null}
        </>
      ) : (
        <p className="py-1 text-sm text-muted-foreground">Готовых заданий для уровня «{stageLabel(stage)}» пока нет.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={primary && !list.length ? "default" : "outline"} className={TOUCH} onClick={write}>
          <Pencil className="h-3.5 w-3.5" aria-hidden />
          Написать своё
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={cn(TOUCH, "text-muted-foreground")}
          onClick={() => {
            onDone?.();
            openProgram(stage);
          }}
        >
          {list.length ? "Все задания уровня" : "Открыть «Программу»"}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Очередь.
// ---------------------------------------------------------------------

/**
 * Порядок очереди: на экране — сразу, в базу — по одному запросу за раз
 * (быстрые «выше, выше» иначе могли прийти вразнобой). Свой порядок держим,
 * пока не приедет список, прочитанный уже после записи.
 */
function useQueueOrder(intern: Intern) {
  const { ws } = useDesk();
  const server = queuedTasksOf(intern.tasks);
  const [local, setLocal] = useState<string[] | null>(null);
  const job = useRef<{ busy: boolean; next: string[] | null }>({ busy: false, next: null });
  const sameSet = local !== null && local.length === server.length && server.every((t) => local.includes(t.id));

  async function save(ids: string[]) {
    setLocal(ids);
    job.current.next = ids;
    if (job.current.busy) return;
    job.current.busy = true;
    try {
      while (job.current.next) {
        const cur: string[] = job.current.next;
        job.current.next = null;
        await orderInternTasks(ws, intern.id, cur);
        // Первое чтение могло начаться до записи, второе — точно после.
        await refreshInternStaff(ws);
        if (!job.current.next) await refreshInternStaff(ws);
      }
    } catch (e) {
      toast.error(errorText(e, "Не удалось переставить"));
      void refreshInternStaff(ws);
    } finally {
      job.current = { busy: false, next: null };
      setLocal(null);
    }
  }

  const byId = new Map(server.map((t) => [t.id, t]));
  const list = sameSet && local ? local.map((id) => byId.get(id)!) : server;
  return {
    list,
    move: (from: number, to: number) => {
      if (from === to || from < 0 || to < 0 || to >= list.length) return;
      void save(
        arrayMove(
          list.map((t) => t.id),
          from,
          to
        )
      );
    },
  };
}

/** «Добавить»: уровень и готовое — в одно нажатие, как с карточки уровня. */
function AddTask({ intern }: { intern: Intern }) {
  const { data } = useDesk();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<InternStage | null>(null);
  const at = (key: InternStage) => INTERN_STAGES.findIndex((s) => s.key === key);
  const next = stageForNewTask(intern.tasks) ?? openTaskOf(intern.tasks)?.stage ?? "econom";
  // Готовых для следующего уровня нет — начинаем с ближайшего, где они есть.
  const near = INTERN_STAGES.map((s) => s.key)
    .filter((key) => data.templates.some((t) => t.stage === key))
    .sort((a, b) => Math.abs(at(a) - at(next)) - Math.abs(at(b) - at(next)))[0];
  const stage = picked ?? near ?? next;
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) setPicked(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className={cn("shrink-0", TOUCH)}>
          <Plus className="h-4 w-4" aria-hidden />
          Добавить
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="flex w-[min(25rem,calc(100vw-1.5rem))] flex-col gap-3 p-4" aria-label="Добавить задание">
        <h3 className="text-[15px] font-semibold leading-5">Какое задание добавить?</h3>
        <StagePicker value={stage} onChange={setPicked} suggested={null} tasks={intern.tasks} />
        <GiveList intern={intern} stage={stage} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

export function QueueList({ intern, actions }: { intern: Intern; actions: TaskActions }) {
  const { talks } = useDesk();
  const { list, move } = useQueueOrder(intern);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const open = openTaskOf(intern.tasks);
  // Порядок приехал в базу одним файлом с перепиской: нет её — остаётся «Выдать следующим».
  const canOrder = talks !== null && list.length > 1;

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    const at = (id: string | number) => list.findIndex((t) => t.id === String(id));
    move(at(e.active.id), at(e.over.id));
  };

  return (
    <section aria-label="Очередь заданий" className="flex flex-col gap-1">
      <PaneTitle
        hint={list.length ? (open ? "выдастся само, когда оцените текущее" : intern.approvedAt ? null : "выдастся, когда подтвердите вход") : null}
        action={<AddTask intern={intern} />}
      >
        Дальше
      </PaneTitle>
      {list.length ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={onDragEnd}
          // С клавиатуры и диктором переставляют кнопками «Выше» и «Ниже» — у них свои подписи.
          accessibility={{ announcements: SILENT, screenReaderInstructions: { draggable: "" } }}
        >
          <SortableContext items={list.map((t) => t.id)} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col divide-y divide-border border-t border-border">
              {list.map((t, i) => (
                <QueueRow key={t.id} task={t} index={i} count={list.length} canOrder={canOrder} actions={actions} onMove={move} />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      ) : (
        <p className="text-[13px] leading-5 text-muted-foreground">
          {intern.approvedAt
            ? "Очередь пуста. Добавьте задание заранее — оно выдастся само, когда вы оцените текущее."
            : "Можно добавить задание заранее — стажёр увидит его, как только вы подтвердите вход."}
        </p>
      )}
    </section>
  );
}

const SILENT = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

function QueueRow({
  task,
  index,
  count,
  canOrder,
  actions,
  onMove,
}: {
  task: InternTask;
  index: number;
  count: number;
  canOrder: boolean;
  actions: TaskActions;
  onMove: (from: number, to: number) => void;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: !canOrder });
  const name = taskName(task);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("flex items-center gap-1 bg-background", isDragging && "relative z-10 shadow-lg", actions.busyId === task.id && "opacity-60")}
    >
      {canOrder ? (
        <span
          {...listeners}
          aria-hidden
          title="Перетащите, чтобы поменять порядок"
          className={cn(
            "-ml-1.5 flex h-11 w-7 shrink-0 touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:w-9",
            isDragging ? "cursor-grabbing" : "cursor-grab"
          )}
        >
          <GripVertical className="h-4 w-4" />
        </span>
      ) : null}
      <span className="w-5 shrink-0 text-center text-[13px] tabular-nums text-muted-foreground">{index + 1}</span>
      <button
        type="button"
        onClick={() => actions.edit(task)}
        title="Открыть и изменить"
        className={cn(ROW_BUTTON, "group min-h-[3.25rem] min-w-0 flex-1 px-1.5 py-1.5")}
      >
        <span className="block truncate text-sm font-medium underline-offset-4 group-hover:underline">{name}</span>
        <span className="block truncate text-[12px] text-muted-foreground" style={levelVars(task.stage)}>
          <span className={cn("font-medium", lvText)}>{stageLabel(task.stage)}</span>, {scenesLabel(task.scenario)}
        </span>
      </button>
      {canOrder ? (
        <span className="hidden shrink-0 sm:flex">
          {([-1, 1] as const).map((d) => {
            const off = index + d < 0 || index + d >= count;
            const Icon = d < 0 ? ArrowUp : ArrowDown;
            return (
              <Button
                key={d}
                variant="ghost"
                size="icon"
                className={cn("w-8 text-muted-foreground", off && "opacity-30 hover:bg-transparent")}
                aria-label={`${d < 0 ? "Выше" : "Ниже"}: ${name}`}
                // Не disabled: на краю списка фокус клавиатуры иначе пропадал бы.
                aria-disabled={off}
                onClick={() => onMove(index, index + d)}
              >
                <Icon className="h-4 w-4" aria-hidden />
              </Button>
            );
          })}
        </span>
      ) : null}
      <TaskMenu task={task} actions={actions}>
        {index > 0 ? (
          <DropdownMenuItem onSelect={() => (canOrder ? onMove(index, 0) : void actions.first(task))}>
            <ArrowUpToLine className="h-4 w-4" />
            Выдать следующим
          </DropdownMenuItem>
        ) : null}
        {canOrder && index > 0 ? (
          <DropdownMenuItem className="sm:hidden" onSelect={() => onMove(index, index - 1)}>
            <ArrowUp className="h-4 w-4" />
            Выше
          </DropdownMenuItem>
        ) : null}
        {canOrder && index < count - 1 ? (
          <DropdownMenuItem className="sm:hidden" onSelect={() => onMove(index, index + 1)}>
            <ArrowDown className="h-4 w-4" />
            Ниже
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => actions.edit(task)}>
          <Pencil className="h-4 w-4" />
          Изменить
        </DropdownMenuItem>
      </TaskMenu>
    </li>
  );
}

// ---------------------------------------------------------------------
// Сделано.
// ---------------------------------------------------------------------

const SHOWN_DONE = 4;

export function DoneList({ intern, actions }: { intern: Intern; actions: TaskActions }) {
  const [showAll, setShowAll] = useState(false);
  const closed = intern.tasks
    .filter((t) => t.status === "graded" || t.status === "cancelled")
    .sort((a, b) => (b.gradedAt ?? b.issuedAt) - (a.gradedAt ?? a.issuedAt));
  if (!closed.length) return null;
  const shown = showAll ? closed : closed.slice(0, SHOWN_DONE);
  const avg = averageScore(intern.tasks);
  return (
    <section aria-label="Сделанные задания" className="flex flex-col gap-1">
      <PaneTitle hint={avg !== null && closed.length > 1 ? `средняя оценка ${String(avg).replace(".", ",")}` : null}>Сделано</PaneTitle>
      <ul className="flex flex-col divide-y divide-border border-t border-border">
        {shown.map((t) => (
          <DoneRow key={t.id} task={t} hasOpen={Boolean(openTaskOf(intern.tasks))} actions={actions} />
        ))}
      </ul>
      {closed.length > shown.length ? (
        <button type="button" className={cn(ROW_BUTTON, TOUCH, "self-start text-[13px] font-medium text-primary hover:underline")} onClick={() => setShowAll(true)}>
          Показать ещё {closed.length - shown.length}
        </button>
      ) : null}
    </section>
  );
}

function DoneRow({ task, hasOpen, actions }: { task: InternTask; hasOpen: boolean; actions: TaskActions }) {
  const { byUid } = useDesk();
  const [open, setOpen] = useState(false);
  const [showText, setShowText] = useState(false);
  const [regrading, setRegrading] = useState(false);
  const graded = task.status === "graded";
  const facts = [
    task.submittedAt ? `Сделано за ${durationLabel(task.submittedAt - task.issuedAt)}` : "",
    task.returns ? `доработок: ${task.returns}` : "",
    task.gradedBy ? `оценка: ${personLabel(byUid.get(task.gradedBy))}` : "",
  ].filter(Boolean);

  return (
    <li className={cn(actions.busyId === task.id && "opacity-60")}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn(ROW_BUTTON, "flex min-h-[3.25rem] min-w-0 flex-1 items-center gap-3 py-2")}
        >
          {graded && task.score !== null ? (
            <ScoreChip score={task.score} className="h-7 min-w-8 shrink-0" />
          ) : (
            <span className="w-8 shrink-0 text-center text-muted-foreground" aria-hidden>
              —
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm font-medium", !graded && "text-muted-foreground line-through")}>{taskName(task)}</span>
            <span className="block truncate text-[12px] text-muted-foreground" style={levelVars(task.stage)}>
              <span className={cn("font-medium", lvText)}>{stageLabel(task.stage)}</span>
              {graded ? (task.gradedAt ? `, ${formatDate(task.gradedAt, "d MMM")}` : "") : ", отменено"}
              {!open && task.review ? ` — ${task.review.replace(/\s+/g, " ")}` : ""}
            </span>
          </span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
        </button>
        <TaskMenu task={task} actions={actions}>
          {graded ? (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setOpen(true);
                  setRegrading(true);
                }}
              >
                <Star className="h-4 w-4" />
                Изменить оценку
              </DropdownMenuItem>
              <DropdownMenuItem disabled={hasOpen} onSelect={() => void actions.reopen(task)}>
                <Undo2 className="h-4 w-4" />
                {hasOpen ? "Вернуть в работу — после текущего" : "Вернуть в работу"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => actions.edit(task)}>
                <Pencil className="h-4 w-4" />
                Изменить текст
              </DropdownMenuItem>
            </>
          ) : null}
        </TaskMenu>
      </div>
      {open ? (
        <div className="flex flex-col gap-3 pb-4 pl-11">
          {regrading ? <RegradeForm task={task} onDone={() => setRegrading(false)} /> : task.review ? <InternText text={task.review} /> : null}
          {facts.length ? <p className="text-[12px] text-muted-foreground">{facts.join(", ")}</p> : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {task.submitLink ? <WorkLink link={task.submitLink}>Открыть ролик</WorkLink> : null}
            <TextToggle open={showText} onToggle={() => setShowText((v) => !v)} />
          </div>
          {showText ? <TaskText task={task} /> : null}
        </div>
      ) : null}
    </li>
  );
}

export function TextToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={cn(ROW_BUTTON, TOUCH, "inline-flex items-center gap-1.5 text-[13px] font-medium text-primary underline-offset-4 hover:underline")}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden />
      {open ? "Скрыть задание" : "Посмотреть задание"}
    </button>
  );
}

function RegradeForm({ task, onDone }: { task: InternTask; onDone: () => void }) {
  const { ws, data, openIntern } = useDesk();
  const box = useRef<HTMLDivElement>(null);
  const draftKey = `${ws}:regrade:${task.id}`;
  const [score, setScore] = useState<number>(task.score ?? 10);
  const [review, setReview] = useState(() => readDraft<string>(draftKey) ?? task.review ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => writeDraft(draftKey, review !== (task.review ?? "") ? review : null), [draftKey, review, task.review]);

  const close = () => {
    writeDraft(draftKey, null);
    onDone();
  };

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await regradeInternTask(ws, task.id, score, review);
      toast.success(`Оценка изменена: ${score} из 10`);
      close();
    } catch (e) {
      const text = errorText(e, "Не удалось изменить оценку");
      setError(text);
      const who = data.interns.find((i) => i.id === task.internId);
      if (!isOnScreen(box.current)) {
        toast.error(`${who ? internLabel(who) : "Стажёр"}: оценка не изменилась`, {
          description: text,
          action: { label: "Открыть", onClick: () => openIntern(task.internId) },
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={box} className="flex flex-col gap-2">
      <ScorePicker value={score} onChange={setScore} />
      <Textarea
        value={review}
        onChange={(e) => setReview(e.target.value)}
        rows={2}
        maxLength={4000}
        placeholder="Комментарий стажёру"
        aria-label="Комментарий стажёру"
      />
      {error ? (
        <Alert tone="error" title="Не сохранилось">
          {error} Комментарий на месте — нажмите ещё раз.
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className={TOUCH} disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Сохранить оценку
        </Button>
        <Button size="sm" variant="ghost" className={TOUCH} disabled={busy} onClick={close}>
          Отмена
        </Button>
      </div>
    </div>
  );
}
