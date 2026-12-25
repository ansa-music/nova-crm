import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Copy, Loader2, Pencil, RotateCcw, Undo2, UserPlus } from "lucide-react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { FilmStrip, levelVars, lvText } from "@/components/interns/desk/DeskUi";
import { LevelStars, sceneProgress } from "@/components/interns/desk/LevelRail";
import { ReviewPanel, type Verdict } from "@/components/interns/desk/ReviewPanel";
import { GiveList, Quote, TOUCH, TaskMenu, TaskText, TextToggle, WorkLink, errorText, isOnScreen, taskName, type TaskActions } from "@/components/interns/desk/TaskLists";
import { InternText } from "@/components/interns/InternParts";
import { copyText } from "@/components/interns/game/taskText";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  approveIntern,
  averageScore,
  durationLabel,
  internInviteLink,
  internInviteText,
  internLabel,
  internStateOf,
  manageIntern,
  nextStage,
  openTaskOf,
  stageForNewTask,
  stageLabel,
  type Intern,
  type InternTask,
} from "@/services/internService";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { gradeXp, starsOf, type InternGameData } from "@/utils/internGame";

/** «Сейчас» — одно главное дело со стажёром, по его состоянию. */

export interface NowPanelProps {
  intern: Intern;
  game: InternGameData | null;
  actions: TaskActions;
  nextWaiting: Intern | null;
  verdict: Verdict | null;
  /** null — итог устарел. */
  onVerdict: (v: Verdict | null) => void;
  promoting: boolean;
  onPromote: () => void;
  /** «Новый код» — вошёл не тот человек. */
  onReset: () => void;
}

/** Первая строка уже стоит заголовком — второй раз её не показываем. */
function afterTitle(task: InternTask): string {
  const [first, ...rest] = task.scenario.trim().split("\n");
  return first.trim() === taskName(task) ? rest.join("\n").trim() : task.scenario;
}

/** Итог верен, пока в базе то же самое: оценку могли сменить, работу — вернуть или сдать заново. */
function verdictHolds(v: Verdict, tasks: readonly InternTask[]): boolean {
  const task = tasks.find((t) => t.id === v.taskId);
  if (!task) return false;
  // Оценка уже в базе, а свежий список ещё едет.
  if (task.status === "submitted") return task.submittedAt === v.submittedAt;
  return v.kind === "graded" ? task.status === "graded" && task.score === v.score : task.status === "active" && task.returns === v.returns + 1;
}

export function NowPanel({ intern, game, actions, nextWaiting, verdict, onVerdict, promoting, onPromote, onReset }: NowPanelProps) {
  const { data } = useDesk();
  const state = internStateOf(intern);
  const task = openTaskOf(intern.tasks);
  const holds = verdict !== null && verdictHolds(verdict, intern.tasks);
  // Пока список едет, вторую форму оценки не показываем.
  const settling = holds && state === "review" && verdict.taskId === task?.id;
  useEffect(() => {
    if (verdict && !holds) onVerdict(null);
  }, [verdict, holds, onVerdict]);
  // Выдали новый код — вход отвязан, а задание осталось: без приглашения стажёр к нему не вернётся.
  const cutOff = !intern.uid && (state === "working" || state === "returned" || state === "review");

  let body: ReactNode;
  if (settling) body = <p className="text-sm text-muted-foreground">Обновляю задания…</p>;
  else if (state === "review" && task) {
    body = (
      <Card
        task={task}
        title="Проверьте работу"
        meta={reviewMeta(task)}
        menu={
          <TaskMenu task={task} actions={actions}>
            <DropdownMenuItem onSelect={() => actions.edit(task)}>
              <Pencil className="h-4 w-4" />
              Изменить задание
            </DropdownMenuItem>
          </TaskMenu>
        }
      >
        <ReviewPanel key={`${task.id}:${task.submittedAt}`} task={task} onVerdict={onVerdict} />
      </Card>
    );
  } else if ((state === "working" || state === "returned") && task) {
    body = <Working task={task} game={game} actions={actions} />;
  } else if (state === "waiting") {
    const stage = stageForNewTask(intern.tasks) ?? nextStage(intern.tasks) ?? "econom";
    body = (
      <Card title="Нужно задание">
        <p className="-mt-2 text-sm leading-6 text-muted-foreground" style={levelVars(stage)}>
          Следующий уровень — <span className={cn("font-semibold", lvText)}>{stageLabel(stage)}</span>, другой можно открыть выше.
          {data.templates.some((t) => t.stage === stage) ? " Нажмите на название, чтобы посмотреть и поправить текст перед выдачей." : ""}
        </p>
        <GiveList intern={intern} stage={stage} primary />
      </Card>
    );
  } else if (state === "invited") body = <Invite intern={intern} />;
  else if (state === "confirm") body = <Approve intern={intern} onReset={onReset} />;
  else if (state === "done") {
    const avg = averageScore(intern.tasks);
    body = (
      <Card title="Все уровни пройдены">
        <p className="-mt-2 text-sm leading-6 text-muted-foreground">
          {avg !== null ? `Средняя оценка ${String(avg).replace(".", ",")}. ` : ""}Возьмите в команду — стажёр станет технарём, стол создастся сразу. Или дайте ещё задание:
          нажмите на уровень выше.
        </p>
        <Button className="min-h-11 self-start" disabled={promoting} onClick={onPromote}>
          {promoting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />}
          Взять в команду
        </Button>
      </Card>
    );
  } else if (state === "promoted") {
    body = (
      <Card title="В команде">
        <p className="-mt-2 text-sm leading-6 text-muted-foreground">
          {intern.promotedAt ? `С ${formatDate(intern.promotedAt, "d MMMM")}. ` : ""}Стажировка закончена, здесь осталась её история.
        </p>
      </Card>
    );
  } else body = <Archived intern={intern} />;

  return (
    <div className="flex flex-col gap-3">
      {holds ? <VerdictStrip verdict={verdict} next={nextWaiting} withGame={game !== null} main={state !== "waiting" && state !== "done" && !cutOff} /> : null}
      {cutOff ? <Invite intern={intern} again main={state !== "review"} /> : null}
      {body}
    </div>
  );
}

function Card({
  title,
  meta,
  task,
  menu,
  children,
}: {
  title: string;
  meta?: string;
  task?: InternTask;
  menu?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={`Сейчас: ${title}`} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5" style={task ? levelVars(task.stage) : undefined}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h3 className="text-lg font-semibold leading-6">{title}</h3>
            {meta ? <span className="text-[13px] text-muted-foreground">{meta}</span> : null}
          </div>
          {task ? (
            <p className="mt-1 line-clamp-2 break-words text-sm leading-5">
              <span className={cn("font-semibold", lvText)}>{stageLabel(task.stage)}</span>
              <span className="ml-2">{taskName(task, 120)}</span>
            </p>
          ) : null}
        </div>
        {menu ? <div className="-mr-2 -mt-1.5">{menu}</div> : null}
      </div>
      {children}
    </section>
  );
}

function reviewMeta(task: InternTask): string {
  if (!task.submittedAt) return "";
  return `сдано ${timeAgo(task.submittedAt)}, работа заняла ${durationLabel(task.submittedAt - (task.returnedAt ?? task.issuedAt))}`;
}

// ---------------------------------------------------------------------
// Итог проверки.
// ---------------------------------------------------------------------

function VerdictStrip({ verdict, next, withGame, main }: { verdict: Verdict; next: Intern | null; withGame: boolean; main: boolean }) {
  const { openIntern } = useDesk();
  const ref = useRef<HTMLDivElement>(null);
  const graded = verdict.kind === "graded";
  // Форма оценки исчезла вместе с кнопкой — ведём глаз и фокус к итогу.
  useEffect(() => {
    const el = ref.current;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.closest("[data-desk-scroll]")?.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
    el?.focus({ preventScroll: true });
  }, [verdict]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border px-4 py-3 outline-none animate-in fade-in slide-in-from-top-1 duration-300 motion-reduce:animate-none",
        graded ? "border-success/40 bg-success/[0.08]" : "border-border bg-muted/50"
      )}
    >
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-semibold">
          {graded ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Undo2 className="h-4 w-4 text-muted-foreground" aria-hidden />}
          {graded ? `Принято: ${verdict.score} из 10` : "Вернули на доработку"}
          {graded && withGame ? <LevelStars value={starsOf(verdict.score)} /> : null}
          {graded && withGame ? <span className="tabular-nums text-success">+{gradeXp(verdict)} опыта</span> : null}
        </p>
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
          {graded ? "Стажёр уже видит оценку. Изменить её можно в «Сделано»." : "Стажёр увидит ваш комментарий над заданием."}
        </p>
      </div>
      {next ? (
        <Button variant={main ? "default" : "outline"} className="min-h-11 min-w-0 max-w-full" onClick={() => openIntern(next.id)}>
          <span className="truncate">Следующий ждёт: {internLabel(next)}</span>
        </Button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------
// Работает или на доработке.
// ---------------------------------------------------------------------

function Working({ task, game, actions }: { task: InternTask; game: InternGameData | null; actions: TaskActions }) {
  const [showText, setShowText] = useState(false);
  const scenes = sceneProgress(task, game);
  const returned = Boolean(task.returnNote);
  const since = durationLabel(Date.now() - (task.returnedAt ?? task.issuedAt));
  const current = scenes ? (Array.from({ length: scenes.total }, (_, i) => i + 1).find((n) => !scenes.done.has(n)) ?? null) : null;
  // Плёнка на телефоне едет вбок — открываем её на той сцене, до которой дошли.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const film = strip.current?.querySelector<HTMLElement>('[role="group"]');
    const frame = current ? film?.children[current - 1] : null;
    if (film && frame instanceof HTMLElement && film.scrollWidth > film.clientWidth) film.scrollLeft = frame.offsetLeft - film.offsetLeft - film.clientWidth / 2;
  }, [current]);
  const summary = scenes ? (game ? `Снято ${scenes.done.size} из ${scenes.total}` : `Сцен: ${scenes.total}`) : "";
  return (
    <Card title={returned ? "На доработке" : "В работе"} meta={returned ? `возвращено ${timeAgo(task.returnedAt ?? task.issuedAt)}` : `идёт ${since}`} task={task} menu={<TaskMenu task={task} actions={actions} />}>
      {returned && task.returnNote ? (
        <Quote label="Вы просили исправить">
          <InternText text={task.returnNote} />
          {task.submitLink ? <WorkLink link={task.submitLink}>Ролик, который вы вернули</WorkLink> : null}
        </Quote>
      ) : null}
      {scenes ? (
        <div ref={strip} className="flex flex-col gap-2">
          <p className="text-sm">
            <span className="font-medium">{summary}</span>
            {game && scenes.at && scenes.done.size ? <span className="ml-2 text-[13px] text-muted-foreground">последняя отметка {timeAgo(scenes.at)}</span> : null}
          </p>
          <FilmStrip
            node={task.stage}
            total={scenes.total}
            done={scenes.done}
            current={game ? current : null}
            onPick={(scene) => actions.edit(task, scene)}
            label={summary}
            // На телефоне 40 сцен заняли бы весь экран — плёнка едет вбок.
            className="max-sm:-mx-4 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-4 max-sm:py-1 [&>button]:shrink-0"
          />
          <p className="text-[12px] text-muted-foreground">Нажмите на сцену, чтобы изменить её.</p>
        </div>
      ) : showText ? null : (
        <p className="line-clamp-4 whitespace-pre-line break-words text-sm leading-6 text-muted-foreground">{afterTitle(task)}</p>
      )}
      {showText ? <TaskText task={task} /> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="outline" className={TOUCH} onClick={() => actions.edit(task)}>
          <Pencil className="h-4 w-4" aria-hidden />
          Изменить задание
        </Button>
        <TextToggle open={showText} onToggle={() => setShowText((v) => !v)} />
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------
// Приглашение, подтверждение, архив.
// ---------------------------------------------------------------------

function Invite({ intern, again = false, main = true }: { intern: Intern; /** Вход уже был, но код сменили. */ again?: boolean; main?: boolean }) {
  const link = internInviteLink(intern.code);
  async function copy(text: string, done: string) {
    if (await copyText(text)) toast.success(done);
    else toast.error("Не удалось скопировать — выделите ссылку вручную");
  }
  return (
    <Card title="Отправьте приглашение" meta={intern.createdAt && !again ? `стажёр добавлен ${timeAgo(intern.createdAt)}` : undefined}>
      <p className="-mt-2 text-sm leading-6 text-muted-foreground">
        {again
          ? "Прежний вход отключён. По новой ссылке откроется тот же кабинет, задания останутся на месте. Когда появится вход, вы подтвердите его здесь."
          : "По ссылке откроется только кабинет стажёра — рабочий сайт ему закрыт. Когда появится вход, вы подтвердите его здесь."}
      </p>
      <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <div>
          <dt className="text-[12px] text-muted-foreground">Код</dt>
          <dd className="select-all font-mono text-lg font-semibold tracking-widest">{intern.code}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[12px] text-muted-foreground">Ссылка</dt>
          <dd className="select-all break-all leading-7">{link.replace(/^https?:\/\//, "")}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={main ? "default" : "outline"}
          className="min-h-11 max-sm:w-full"
          onClick={() => void copy(internInviteText(intern.name, intern.code), "Приглашение скопировано — вставьте его стажёру")}
        >
          <Copy className="h-4 w-4" aria-hidden />
          Скопировать приглашение
        </Button>
        <Button variant="ghost" className="min-h-11 max-sm:w-full" onClick={() => void copy(link, "Ссылка скопирована")}>
          Только ссылку
        </Button>
      </div>
    </Card>
  );
}

/** Ник сразу предложен по имени — чаще всего остаётся одно нажатие. */
function Approve({ intern, onReset }: { intern: Intern; onReset: () => void }) {
  const { ws, openIntern } = useDesk();
  const [nick, setNick] = useState(intern.nick ?? intern.name.slice(0, 32));
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!nick.trim()) {
      setHint("Впишите ник — под ним стажёр будет в команде.");
      field.current?.focus();
      return;
    }
    setBusy(true);
    setHint(null);
    try {
      await approveIntern(ws, intern.id, nick.trim());
      toast.success(`Вход подтверждён: ${nick.trim()}`);
    } catch (err) {
      const text = errorText(err, "Не удалось подтвердить вход.");
      setHint(text);
      if (!isOnScreen(field.current)) {
        toast.error(`${intern.name}: вход не подтверждён`, { description: text, action: { label: "Открыть", onClick: () => openIntern(intern.id) } });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Подтвердите вход" meta={intern.joinedAt ? timeAgo(intern.joinedAt) : undefined}>
      <p className="-mt-2 text-sm leading-6">
        Вошёл аккаунт <span className="break-all font-semibold">{intern.accountEmail ?? intern.accountName ?? "без почты"}</span>. Если это {intern.name}, дайте ник и подтвердите.
      </p>
      <form className="flex flex-col gap-2" onSubmit={(e) => void submit(e)}>
        <label className="text-sm font-medium" htmlFor={`nick-${intern.id}`}>
          Ник
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            ref={field}
            id={`nick-${intern.id}`}
            value={nick}
            onChange={(e) => {
              setNick(e.target.value);
              setHint(null);
            }}
            maxLength={32}
            aria-invalid={Boolean(hint)}
            aria-describedby={hint ? `nick-${intern.id}-hint` : undefined}
            className={cn("min-h-11 sm:max-w-xs", hint && "border-warning")}
          />
          <Button type="submit" className="min-h-11" disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
            Подтвердить вход
          </Button>
        </div>
        {hint ? (
          <p id={`nick-${intern.id}-hint`} role="alert" className="text-[13px] font-medium text-warning">
            {hint}
          </p>
        ) : null}
      </form>
      <button
        type="button"
        onClick={onReset}
        className="min-h-11 self-start rounded-md text-[13px] font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 [@media(pointer:coarse)]:min-h-11"
      >
        Это другой человек — выдать новый код
      </button>
    </Card>
  );
}

function Archived({ intern }: { intern: Intern }) {
  const { ws } = useDesk();
  const [busy, setBusy] = useState(false);
  return (
    <Card title="В архиве">
      <p className="-mt-2 text-sm leading-6 text-muted-foreground">Кабинет стажёра закрыт, история заданий сохранена.</p>
      <Button
        variant="outline"
        className={cn("self-start", TOUCH)}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await manageIntern(ws, intern.id, "restore");
            toast.success(`${internLabel(intern)} снова в стажёрах`);
          } catch (e) {
            toast.error(errorText(e, "Не удалось вернуть"));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RotateCcw className="h-4 w-4" aria-hidden />}
        Вернуть из архива
      </Button>
    </Card>
  );
}
