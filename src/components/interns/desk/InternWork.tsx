import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Archive, ArrowLeft, Award, Copy, Eye, KeyRound, Loader2, MoreHorizontal, Pencil, RotateCcw, Trash2, UserPlus } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { AwardDialog } from "@/components/interns/AwardDialog";
import { useDesk } from "@/components/interns/desk/deskContext";
import { InternSide, ProgressPane } from "@/components/interns/desk/InternSide";
import { LevelRail } from "@/components/interns/desk/LevelRail";
import { NowPanel } from "@/components/interns/desk/NowPanel";
import type { Verdict } from "@/components/interns/desk/ReviewPanel";
import { TalkPanel } from "@/components/interns/desk/TalkPanel";
import { DoneList, QueueList, TOUCH, errorText, useTaskActions } from "@/components/interns/desk/TaskLists";
import { HeroBadge } from "@/components/interns/desk/HeroBadge";
import { copyText } from "@/components/interns/game/taskText";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePermissions } from "@/hooks/usePermissions";
import { EMPTY_GAME } from "@/services/internGameService";
import {
  approveIntern,
  deleteIntern,
  internInviteText,
  internLabel,
  internStateOf,
  manageIntern,
  openTaskOf,
  promoteIntern,
  queuedTasksOf,
  type Intern,
  type InternManageAction,
} from "@/services/internService";
import { confirmDialog, promptDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { timeAgo } from "@/utils/date";
import { rankOf, xpOf, type InternGameData } from "@/utils/internGame";

/**
 * Работа с одним стажёром: шапка, уровни, «Сейчас», очередь и сделанное.
 * Справа (или вкладками, когда узко) — переписка и прогресс.
 */

export interface InternWorkProps {
  intern: Intern;
  /** Есть место под правую колонку. */
  wide: boolean;
  /** Телефон: назад к списку. */
  onBack: (() => void) | null;
  /** Следующий, кто ждёт ответственного, — кроме этого. */
  nextWaiting: Intern | null;
  /** Открылся сам, первым в списке: пока человек ничего не тронул, вопросы не отмечаем прочитанными. */
  glance?: boolean;
  /** Запись удалена — показывать здесь больше некого. */
  onDeleted?: () => void;
}

export function InternWork(props: InternWorkProps) {
  // Другой стажёр — чистый экран: итог проверки, раскрытые строки и прокрутка — не его.
  return <Work key={props.intern.id} {...props} />;
}

type Tab = "tasks" | "talk" | "progress";

function Work({ intern, wide, onBack, nextWaiting, glance = false, onDeleted }: InternWorkProps) {
  const { ws, game: staffGame, talks, refreshGame } = useDesk();
  const [tab, setTab] = useState<Tab>("tasks");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [awarding, setAwarding] = useState(false);
  const actions = useTaskActions(intern);
  const manage = useManage(intern, onDeleted);
  const tabsId = useId();

  const state = internStateOf(intern);
  const closed = state === "archived" || state === "promoted";
  // Переписываться и играть стажёр может только после подтверждения входа.
  const joined = Boolean(intern.approvedAt);
  const game = staffGame && joined ? (staffGame.interns[intern.id] ?? EMPTY_GAME) : null;
  const talk = talks !== null && joined;
  const unread = talks?.[intern.id]?.unread ?? 0;
  const side = wide && (talk || game !== null);

  const tabs: Array<{ key: Tab; label: string; badge?: number }> = [
    { key: "tasks", label: "Задания" },
    ...(talk ? [{ key: "talk" as const, label: "Переписка", badge: unread }] : []),
    ...(game ? [{ key: "progress" as const, label: "Прогресс" }] : []),
  ];
  const withTabs = !side && tabs.length > 1;
  const shown: Tab = withTabs && tabs.some((t) => t.key === tab) ? tab : "tasks";

  const onAward = () => setAwarding(true);
  const queued = queuedTasksOf(intern.tasks).length;
  const showQueue = !closed && (Boolean(openTaskOf(intern.tasks)) || queued > 0 || !joined);

  const tasks = (
    <div
      data-desk-scroll
      hidden={shown !== "tasks"}
      {...(withTabs ? { role: "tabpanel", id: `${tabsId}-tasks`, "aria-labelledby": `${tabsId}-tab-tasks` } : {})}
      className="scrollbar-thin min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <div className="flex max-w-[60rem] flex-col gap-6 px-4 py-4 sm:px-5 sm:py-5 2xl:max-w-[76rem]">
        {closed ? null : <LevelRail intern={intern} game={game} actions={actions} />}
        <NowPanel
          intern={intern}
          game={game}
          actions={actions}
          nextWaiting={nextWaiting}
          verdict={verdict}
          onVerdict={setVerdict}
          promoting={manage.promoting}
          onPromote={() => void manage.promote()}
          onReset={() => void manage.reset()}
        />
        {showQueue ? <QueueList intern={intern} actions={actions} /> : null}
        <DoneList intern={intern} actions={actions} />
        {joined && !closed && state !== "done" ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4">
            <p className="min-w-0 flex-1 basis-60 text-[13px] leading-5 text-muted-foreground">В команду можно взять и раньше: стажёр станет технарём, стол создастся сразу.</p>
            <Button variant="outline" size="sm" className={TOUCH} disabled={manage.promoting} onClick={() => void manage.promote()}>
              {manage.promoting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />}
              Взять в команду
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <Header intern={intern} game={game} onBack={onBack} onAward={onAward} manage={manage} closed={closed} />
      {withTabs ? <TabBar id={tabsId} tabs={tabs} value={shown} onChange={setTab} /> : null}
      <div className={cn("min-h-0 flex-1", side ? "grid grid-cols-[minmax(0,1fr)_20rem] grid-rows-[minmax(0,1fr)]" : "flex flex-col")}>
        {tasks}
        {side ? <InternSide intern={intern} talk={talk} glance={glance} game={game} onAward={onAward} /> : null}
        {!side && shown === "talk" ? (
          // Монтируем, только когда вкладка открыта: на экране — значит прочитано.
          <Panel id={tabsId} tab="talk" className="flex flex-col">
            <TalkPanel intern={intern} className="min-h-0 flex-1" />
          </Panel>
        ) : null}
        {!side && shown === "progress" && game ? (
          <Panel id={tabsId} tab="progress" className="scrollbar-thin overflow-y-auto overscroll-contain">
            <div className="max-w-[34rem] px-4 py-5 sm:px-5">
              <ProgressPane intern={intern} game={game} onAward={onAward} />
            </div>
          </Panel>
        ) : null}
      </div>
      {awarding ? <AwardDialog ws={ws} internId={intern.id} name={internLabel(intern)} onGiven={refreshGame} onClose={() => setAwarding(false)} /> : null}
    </div>
  );
}

function Panel({ id, tab, className, children }: { id: string; tab: Tab; className?: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${id}-${tab}`} aria-labelledby={`${id}-tab-${tab}`} className={cn("min-h-0 min-w-0 flex-1", className)}>
      {children}
    </div>
  );
}

function TabBar({ id, tabs, value, onChange }: { id: string; tabs: Array<{ key: Tab; label: string; badge?: number }>; value: Tab; onChange: (t: Tab) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.findIndex((t) => t.key === value) + step + tabs.length) % tabs.length];
    onChange(next.key);
    box.current?.querySelector<HTMLElement>(`[data-tab="${next.key}"]`)?.focus();
  };
  return (
    <div ref={box} role="tablist" aria-label="Разделы стажёра" onKeyDown={onKeyDown} className="flex shrink-0 gap-1 border-b border-border px-2 sm:px-3">
      {tabs.map((t) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            data-tab={t.key}
            id={`${id}-tab-${t.key}`}
            aria-selected={on}
            aria-controls={`${id}-${t.key}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={cn(
              "-mb-px flex min-h-11 items-center gap-2 border-b-2 px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:flex-1 max-sm:justify-center",
              on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
            {t.badge ? (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground">
                {t.badge}
                <span className="sr-only"> непрочитанных</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------
// Шапка.
// ---------------------------------------------------------------------

const JUST_NOW_MS = 2 * 60_000;

function Header({
  intern,
  game,
  onBack,
  onAward,
  manage,
  closed,
}: {
  intern: Intern;
  game: InternGameData | null;
  onBack: (() => void) | null;
  onAward: () => void;
  manage: Manage;
  closed: boolean;
}) {
  const { openPreview } = useDesk();
  const label = internLabel(intern);
  const xp = game ? xpOf(intern.tasks, game).total : 0;
  const seen = intern.lastSeenAt ? (Date.now() - intern.lastSeenAt < JUST_NOW_MS ? "сейчас в сети" : `в сети ${timeAgo(intern.lastSeenAt)}`) : "";
  const facts = [game ? `${rankOf(xp).title}, ${xp} опыта` : "", intern.uid ? seen : "ещё не в кабинете"].filter(Boolean);
  const account = intern.accountEmail ?? intern.accountName;
  const preview = () => openPreview({ kind: "intern", internId: intern.id });
  return (
    <header className="flex min-h-[3.75rem] shrink-0 items-center gap-2.5 border-b border-border px-3 py-2 sm:px-5">
      {onBack ? (
        <Button variant="ghost" size="icon" className="-ml-1.5 shrink-0" aria-label="К списку стажёров" onClick={onBack}>
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Button>
      ) : null}
      {game?.hero ? <HeroBadge hero={game.hero} size={40} /> : <MemberAvatar id={intern.id} name={intern.name} className="h-10 w-10 shrink-0" />}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-semibold leading-6">
          {label}
          {intern.nick && intern.nick !== intern.name ? <span className="ml-2 text-[13px] font-normal text-muted-foreground">{intern.name}</span> : null}
        </h2>
        <p className="truncate text-[12px] leading-4 text-muted-foreground">{facts.join(" · ")}</p>
      </div>
      {game && !closed ? (
        <div className="hidden shrink-0 gap-2 sm:flex">
          <Button variant="outline" size="sm" className="min-h-9 [@media(pointer:coarse)]:min-h-11" onClick={onAward}>
            <Award className="h-4 w-4" aria-hidden />
            Наградить
          </Button>
          <Button variant="outline" size="sm" className="min-h-9 [@media(pointer:coarse)]:min-h-11" onClick={preview}>
            <Eye className="h-4 w-4" aria-hidden />
            Глазами стажёра
          </Button>
        </div>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="-mr-1.5 shrink-0" aria-label={`Ещё действия: ${label}`} disabled={manage.busy}>
            {manage.busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MoreHorizontal className="h-5 w-5" aria-hidden />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={12} className="w-64 [@media(pointer:coarse)]:[&_[role=menuitem]]:min-h-11">
          <DropdownMenuLabel className="break-all text-[12px] font-normal text-muted-foreground">{intern.uid ? `Аккаунт: ${account ?? "привязан"}` : `Код: ${intern.code}`}</DropdownMenuLabel>
          {game && !closed ? (
            <>
              <DropdownMenuItem className="sm:hidden" onSelect={onAward}>
                <Award className="h-4 w-4" />
                Наградить
              </DropdownMenuItem>
              <DropdownMenuItem className="sm:hidden" onSelect={preview}>
                <Eye className="h-4 w-4" />
                Глазами стажёра
              </DropdownMenuItem>
            </>
          ) : null}
          {intern.approvedAt && !closed ? (
            <DropdownMenuItem disabled={manage.promoting} onSelect={() => void manage.promote()}>
              <UserPlus className="h-4 w-4" />
              Взять в команду
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => void manage.rename()}>
            <Pencil className="h-4 w-4" />
            Переименовать
          </DropdownMenuItem>
          {intern.approvedAt && !closed ? (
            <DropdownMenuItem onSelect={() => void manage.changeNick()}>
              <Pencil className="h-4 w-4" />
              Сменить ник
            </DropdownMenuItem>
          ) : null}
          {closed ? null : (
            <>
              <DropdownMenuItem onSelect={() => void manage.copyInvite()}>
                <Copy className="h-4 w-4" />
                Скопировать приглашение
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void manage.reset()}>
                <KeyRound className="h-4 w-4" />
                Новый код
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          {closed ? (
            intern.promotedAt ? null : (
              <DropdownMenuItem onSelect={() => void manage.restore()}>
                <RotateCcw className="h-4 w-4" />
                Вернуть из архива
              </DropdownMenuItem>
            )
          ) : (
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void manage.archive()}>
              <Archive className="h-4 w-4" />В архив
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void manage.remove()}>
            <Trash2 className="h-4 w-4" />
            Удалить совсем
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}

// ---------------------------------------------------------------------
// Действия над самим стажёром.
// ---------------------------------------------------------------------

type Manage = ReturnType<typeof useManage>;

function useManage(intern: Intern, onDeleted?: () => void) {
  const { ws } = useDesk();
  const navigate = useNavigate();
  const { role, seesAllDesks } = usePermissions();
  const [busy, setBusy] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const label = internLabel(intern);
  const latest = useRef(intern);
  latest.current = intern;

  async function run(fn: () => Promise<void>, done: string, fallback: string): Promise<boolean> {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(errorText(e, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const act = (action: InternManageAction, done: string, value?: string) => run(() => manageIntern(ws, intern.id, action, value), done, "Не удалось изменить стажёра");

  return {
    busy,
    promoting,
    rename: async () => {
      const name = (await promptDialog({ title: "Имя стажёра", defaultValue: intern.name, maxLength: 80, confirmLabel: "Сохранить" }))?.trim();
      if (name && name !== intern.name) await act("rename", "Имя изменено", name);
    },
    changeNick: async () => {
      const nick = (await promptDialog({ title: "Ник стажёра", defaultValue: intern.nick ?? "", maxLength: 32, confirmLabel: "Сохранить" }))?.trim();
      if (nick && nick !== intern.nick) await run(() => approveIntern(ws, intern.id, nick), "Ник изменён", "Не удалось сменить ник");
    },
    copyInvite: async () => {
      if (await copyText(internInviteText(intern.name, intern.code))) toast.success("Приглашение скопировано");
      else toast.error("Не удалось скопировать");
    },
    reset: async () => {
      const ok = await confirmDialog({
        title: "Выдать новый код?",
        description:
          "Старый код перестанет работать, аккаунт стажёра отвяжется — понадобится войти заново по новому коду. История заданий сохранится. Нужно, если вошли не тем аккаунтом. Новое приглашение скопируется само.",
        confirmLabel: "Новый код",
      });
      if (!ok) return;
      setBusy(true);
      try {
        await manageIntern(ws, intern.id, "reset");
        // Свежий список с новым кодом обычно уже приехал. Нет — приглашение возьмут с карточки «Сейчас».
        const { name, code } = latest.current;
        const copied = code !== intern.code && (await copyText(internInviteText(name, code)));
        toast.success(copied ? "Новый код готов, приглашение скопировано. Отправьте его стажёру" : "Новый код готов. Отправьте приглашение заново");
      } catch (e) {
        toast.error(errorText(e, "Не удалось выдать новый код"));
      } finally {
        setBusy(false);
      }
    },
    archive: async () => {
      const ok = await confirmDialog({
        title: `В архив: ${intern.name}?`,
        description: "Кабинет стажёра закроется, открытое задание отменится. Вернуть можно из «Архива» в списке стажёров.",
        confirmLabel: "В архив",
        destructive: true,
      });
      if (ok) await act("archive", "Стажёр в архиве");
    },
    restore: () => act("restore", `${label} снова в стажёрах`),
    remove: async () => {
      const ok = await confirmDialog({
        title: `Удалить ${label} совсем?`,
        description:
          "Навсегда пропадут его задания и оценки, переписка, награды и пройденные уроки, кабинет закроется. Отменить нельзя." +
          (intern.promotedAt ? " Участником компании он останется — это удаляет только запись стажировки." : " Если нужно просто убрать из списка — выберите «В архив»."),
        confirmLabel: "Удалить навсегда",
        destructive: true,
      });
      if (ok && (await run(() => deleteIntern(ws, intern.id), "Стажёр удалён", "Не удалось удалить"))) onDeleted?.();
    },
    promote: async () => {
      if (promoting) return;
      const ok = await confirmDialog({
        title: `${label}: взять в команду?`,
        description: "Станет технарём, увидит заказы и сразу получит свой стол. Стажировка закроется, задания в очереди снимутся.",
        confirmLabel: "Взять в команду",
      });
      if (!ok) return;
      setPromoting(true);
      try {
        const res = await promoteIntern(ws, intern.id);
        const { deskId } = res;
        toast.success(`${res.nickLabel ?? label} в команде${deskId ? ", стол создан" : ""}`, {
          duration: 10_000,
          // Стол открывают те, кому он виден; ответственный-технарь — только свой.
          action: deskId && (role === "owner" || seesAllDesks) ? { label: "Открыть стол", onClick: () => navigate(`/page/${deskId}`) } : undefined,
        });
      } catch (e) {
        toast.error(errorText(e, "Не удалось взять в команду"));
      } finally {
        setPromoting(false);
      }
    },
  };
}
