import { useState } from "react";
import { Lock, Pencil, Star } from "lucide-react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { FilmStrip, levelVars, lvBg, lvBorder, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { GiveList, TOUCH, scenesLabel, taskName, willQueue, type TaskActions } from "@/components/interns/desk/TaskLists";
import { countSections } from "@/components/interns/InternParts";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { internStateOf, nextStage, queuedTasksOf, stageForNewTask, stageLabel, type Intern, type InternTask } from "@/services/internService";
import { cn } from "@/utils/cn";
import { levelsOf, type InternGameData, type InternLevel } from "@/utils/internGame";

/**
 * Четыре уровня игры — и главный способ ею управлять: нажали на уровень —
 * выбрали готовое задание или написали своё, и уровень у стажёра открылся.
 */

export function LevelStars({ value, className }: { value: number; className?: string }) {
  return (
    <span role="img" aria-label={`Звёзд: ${value} из 3`} className={cn("inline-flex shrink-0 gap-px", className)}>
      {[1, 2, 3].map((n) => (
        <Star
          key={n}
          aria-hidden
          className={cn("h-3.5 w-3.5", n <= value ? "fill-[#E9A100] text-[#E9A100] dark:fill-[#F5B01F] dark:text-[#F5B01F]" : "text-muted-foreground/50")}
        />
      ))}
    </span>
  );
}

export interface SceneProgress {
  /** Номера снятых сцен, с единицы. */
  done: ReadonlySet<number>;
  total: number;
  /** Когда стажёр отметил последнюю. */
  at: number | null;
}

/** Сцены задания и что из них снято. null — сцен нет, «одним куском». Без игры — сцены есть, а отметок не знаем (`at` = null). */
export function sceneProgress(task: InternTask, game: InternGameData | null): SceneProgress | null {
  const total = countSections(task.scenario);
  if (total < 2) return null;
  const shots = game?.shots[task.id];
  return { done: new Set((shots?.scenes ?? []).filter((n) => n >= 1 && n <= total)), total, at: shots?.at ?? null };
}

export function LevelRail({ intern, game, actions }: { intern: Intern; game: InternGameData | null; actions: TaskActions }) {
  const [open, setOpen] = useState<string | null>(null);
  const queued = queuedTasksOf(intern.tasks);
  const next = internStateOf(intern) === "waiting" ? (stageForNewTask(intern.tasks) ?? nextStage(intern.tasks)) : null;
  return (
    <ol className="grid grid-cols-4 gap-1.5 sm:gap-2" aria-label="Уровни стажёра">
      {levelsOf(intern.tasks).map((level) => (
        <li key={level.stage} className="min-w-0" style={levelVars(level.stage)}>
          <LevelCell
            intern={intern}
            level={level}
            planned={queued.find((t) => t.stage === level.stage) ?? null}
            next={next === level.stage}
            game={game}
            actions={actions}
            open={open === level.stage}
            onOpen={(v) => setOpen(v ? level.stage : null)}
          />
        </li>
      ))}
    </ol>
  );
}

function LevelCell({
  intern,
  level,
  planned,
  next,
  game,
  actions,
  open,
  onOpen,
}: {
  intern: Intern;
  level: InternLevel;
  planned: InternTask | null;
  /** Стажёр ждёт задание, и по порядку — этого уровня: только его и выделяем. */
  next: boolean;
  game: InternGameData | null;
  actions: TaskActions;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const name = stageLabel(level.stage);
  const { status, task } = level;
  const live = status === "active" || status === "returned" || status === "review";
  const scenes = live && task ? sceneProgress(task, game) : null;
  const locked = status === "locked";
  const queues = willQueue(intern);

  const free = locked && !planned;
  const state = locked
    ? planned
      ? "в очереди"
      : queues
        ? "Добавить"
        : "Выдать"
    : status === "returned"
      ? "доработка"
      : scenes && game
        ? `${scenes.done.size} из ${scenes.total}`
        : "идёт";
  const spoken = locked
    ? planned
      ? "в очереди"
      : `закрыт, ${queues ? "поставить задание в очередь" : "выдать задание"}`
    : status === "done"
      ? `пройден, оценка ${level.score} из 10`
      : status === "active"
        ? scenes && game
          ? `идёт, снято ${scenes.done.size} из ${scenes.total}`
          : "идёт"
        : status === "returned"
          ? "на доработке"
          : "на проверке";

  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${name}: ${spoken}`}
          className={cn(
            "flex h-full min-h-[4.25rem] w-full min-w-0 flex-col justify-between gap-1.5 rounded-lg border px-2 py-2 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3",
            live ? cn(lvSoft, lvBorder) : locked && !planned ? "border-dashed border-border" : "border-border bg-card"
          )}
        >
          <span className="flex w-full items-center justify-between gap-1">
            <span className={cn("truncate text-[13px] font-semibold sm:text-sm", locked && !planned ? "text-muted-foreground" : lvText)}>{name}</span>
            {locked && !planned ? <Lock className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground sm:block" aria-hidden /> : null}
            {status === "done" ? <span className="hidden shrink-0 text-sm font-semibold tabular-nums sm:inline">{level.score}</span> : null}
          </span>
          <span className="flex w-full flex-col gap-1.5">
            {status === "done" ? (
              // На телефоне оценке рядом с названием тесно — она стоит у звёзд.
              <span className="flex items-center justify-between gap-1">
                <LevelStars value={level.stars} className="h-3.5 sm:h-4" />
                <span className="text-[13px] font-semibold leading-none tabular-nums sm:hidden">{level.score}</span>
              </span>
            ) : (
              <span className={cn("truncate text-[11.5px] leading-4 sm:text-[12px]", next ? cn("font-medium", lvText) : "text-muted-foreground")}>
                {status === "active" && scenes && game ? <span className="hidden sm:inline">снято </span> : null}
                {/* На телефоне «на проверке» в четверть экрана не влезает. */}
                {status === "review" ? (
                  <>
                    <span className="sm:hidden">проверка</span>
                    <span className="hidden sm:inline">на проверке</span>
                  </>
                ) : free ? (
                  <span className="font-medium text-foreground/80">+ {state}</span>
                ) : (
                  state
                )}
              </span>
            )}
            {status === "done" ? (
              <span aria-hidden className={cn("h-1 w-full rounded-[2px]", lvBg)} />
            ) : scenes && game && status !== "review" ? (
              // Сцен много — кадры узкие, между ними волосок, иначе одни промежутки.
              <span aria-hidden>
                <FilmStrip node={level.stage} total={scenes.total} done={scenes.done} label="" className={cn("[&>span]:h-1", scenes.total > 14 && "gap-px")} />
              </span>
            ) : live ? (
              <span aria-hidden className={cn("h-1 w-full rounded-[2px]", lvBg)} />
            ) : (
              // Полосы нет, а место под неё есть — подписи всех четырёх стоят на одной линии.
              <span aria-hidden className="h-1" />
            )}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="w-[min(25rem,calc(100vw-1.5rem))] p-4" aria-label={`Уровень «${name}»`}>
        <LevelMenu intern={intern} level={level} planned={planned} game={game} actions={actions} onClose={() => onOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function LevelMenu({
  intern,
  level,
  planned,
  game,
  actions,
  onClose,
}: {
  intern: Intern;
  level: InternLevel;
  planned: InternTask | null;
  game: InternGameData | null;
  actions: TaskActions;
  onClose: () => void;
}) {
  const { game: staffGame } = useDesk();
  const name = stageLabel(level.stage);
  const task = level.status === "done" ? null : (level.task ?? planned);
  const locked = level.status === "locked" && !planned;
  const lessons = staffGame?.lessons.filter((l) => l.stage === level.stage && l.published).length ?? 0;
  const scenes = task ? sceneProgress(task, game) : null;

  const when = !intern.approvedAt
    ? "Откроется, когда вы подтвердите вход."
    : willQueue(intern)
      ? "Откроется сам, когда вы оцените текущее задание."
      : `Откроется у стажёра сразу${lessons ? ", вместе с уроками уровня" : ""}.`;

  return (
    <div className="flex flex-col gap-3" style={levelVars(level.stage)}>
      <div>
        <h3 className="text-[15px] font-semibold leading-5">
          {locked ? `${name}: какое задание?` : <span className={lvText}>{name}</span>}
          {level.status === "done" ? <span className="ml-2 font-normal text-muted-foreground">пройден, {level.score} из 10</span> : null}
        </h3>
        {locked ? <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{when}</p> : null}
      </div>
      {task ? (
        <div className={cn("flex items-center gap-3 rounded-lg border px-3 py-2", lvSoft, lvBorder)}>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{taskName(task)}</p>
            <p className="text-[12px] text-muted-foreground">
              {task.status === "queued"
                ? `В очереди, ${scenesLabel(task.scenario)}`
                : task.status === "submitted"
                  ? "На проверке — оцените ниже на экране"
                  : scenes && game
                    ? `Снято ${scenes.done.size} из ${scenes.total}`
                    : "В работе"}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className={cn("shrink-0 bg-background", TOUCH)}
            onClick={() => {
              onClose();
              actions.edit(task);
            }}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden />
            Изменить
          </Button>
        </div>
      ) : null}
      {!locked ? (
        <p className="text-[13px] leading-5 text-muted-foreground">
          {level.status === "done" ? "Можно дать ещё одно задание этого уровня — в зачёт пойдёт последняя оценка." : "Ещё задания этого уровня:"}
        </p>
      ) : null}
      <GiveList intern={intern} stage={level.stage} primary={locked} onDone={onClose} />
    </div>
  );
}
