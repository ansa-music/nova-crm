import { useMemo, useState, type RefObject } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, CircleHelp, Clapperboard, MoreHorizontal, Plus, UserCog } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { GrokPickerShell } from "@/components/grok/GrokPeoplePicker";
import type { DemoState } from "@/components/interns/InternPreview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/useMediaQuery";
import type { InternStaffData } from "@/services/internService";
import { roleLabel, type WorkspaceMember } from "@/types";
import { cn } from "@/utils/cn";
import { personLabel } from "@/utils/peopleDesks";

/**
 * Шапка пульта — одна строка: где я (люди или программа), кто ведёт стажёров,
 * как это работает, посмотреть игру, добавить человека. На телефоне редкое
 * уходит в «⋯».
 */

export type DeskView = "people" | "program";

/** Выдуманные состояния — посмотреть игру, даже если стажёров ещё нет. */
const DEMO_STATES: ReadonlyArray<{ key: DemoState; label: string; text: string }> = [
  { key: "start", label: "Начало", text: "Стажёр вошёл, заданий ещё нет" },
  { key: "level", label: "Идёт уровень", text: "Задание выдано, часть сцен снята" },
  { key: "review", label: "Работа на проверке", text: "Ролик сдан и ждёт оценки" },
  { key: "done", label: "Всё пройдено", text: "Четыре уровня позади, решать вам" },
];

const quiet = "text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11";

function DemoItems({ onDemo }: { onDemo: (state: DemoState) => void }) {
  return (
    <>
      {DEMO_STATES.map((s) => (
        <DropdownMenuItem key={s.key} className="flex-col items-start gap-0 py-2" onSelect={() => onDemo(s.key)}>
          <span className="font-medium">{s.label}</span>
          <span className="text-[12px] text-muted-foreground">{s.text}</span>
        </DropdownMenuItem>
      ))}
    </>
  );
}

/** Подпись ответственного и то, с чем он не в порядке: не назначен или ушёл из компании. */
function mentorOf(data: InternStaffData, mentor: WorkspaceMember | null, meUid: string): { name: string | null; problem: string | null } {
  if (!data.mentorUid) return { name: null, problem: "Назначить ответственного" };
  if (data.mentorUid === meUid) return { name: "вы", problem: null };
  return mentor ? { name: personLabel(mentor), problem: null } : { name: null, problem: "Ответственный ушёл из компании" };
}

export function DeskHeader({
  view,
  onView,
  data,
  closed,
  people,
  mentor,
  meUid,
  gameReady,
  menuRef,
  onMentor,
  onHelp,
  onDemo,
  adding,
  onAdd,
}: {
  view: DeskView;
  onView: (view: DeskView) => void;
  /** null — раздел ещё не открылся: стоит одно название. */
  data: InternStaffData | null;
  /** Раздел не откроется (нет базы, права, сети): на телефоне пустая полоса ни к чему. */
  closed: boolean;
  people: number;
  mentor: WorkspaceMember | null;
  meUid: string;
  gameReady: boolean;
  /** Кнопка, открывающая просмотр игры: сюда возвращается фокус. */
  menuRef: RefObject<HTMLButtonElement | null>;
  onMentor: () => void;
  onHelp: () => void;
  onDemo: (state: DemoState) => void;
  /** Форма «Новый стажёр» открыта. */
  adding: boolean;
  /** null — открыта «Программа»: место кнопки остаётся, чтобы соседние не ездили под курсором. */
  onAdd: (() => void) | null;
}) {
  const phone = useIsMobile();
  const who = data ? mentorOf(data, mentor, meUid) : null;
  const canPick = Boolean(data && (data.isOwner || data.isMentor));

  return (
    <header className={cn("flex min-h-14 shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 sm:px-4", closed && "max-md:hidden")}>
      {/* На телефоне название раздела уже стоит в верхней шапке сайта. */}
      <h1 className={cn("font-serif text-[22px] font-light leading-8 tracking-[-0.01em]", phone ? "sr-only" : "mr-2")}>Стажёры</h1>
      {data ? (
        <>
          <nav aria-label="Раздел пульта" className="flex shrink-0 rounded-lg border border-border p-0.5">
            {(["people", "program"] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-current={view === key ? "page" : undefined}
                onClick={() => onView(key)}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11",
                  view === key ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {key === "people" ? "Люди" : "Программа"}
                {key === "people" && people ? <span className="tabular-nums">{people}</span> : null}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex min-w-0 items-center gap-1">
            {phone ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button ref={menuRef} variant="ghost" size="icon" aria-label="Ещё" className="relative">
                    <MoreHorizontal className="h-5 w-5" aria-hidden />
                    {who?.problem ? <span aria-hidden className="absolute right-2 top-2 h-2 w-2 rounded-full bg-warning" /> : null}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" collisionPadding={12} className="w-72">
                  {canPick ? (
                    <DropdownMenuItem className="min-h-11" onSelect={onMentor}>
                      <UserCog className="h-4 w-4 shrink-0" aria-hidden />
                      <span className={cn("min-w-0 truncate", who?.problem && "font-medium text-warning")}>
                        {who?.problem ?? `Ответственный: ${who?.name ?? ""}`}
                      </span>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem className="min-h-11" onSelect={onHelp}>
                    <CircleHelp className="h-4 w-4 shrink-0" aria-hidden />
                    Как это работает
                  </DropdownMenuItem>
                  {gameReady ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">Посмотреть игру</DropdownMenuLabel>
                      <DemoItems onDemo={onDemo} />
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                {canPick ? (
                  <Button
                    variant="ghost"
                    onClick={onMentor}
                    title={who?.problem ? undefined : "Сменить ответственного"}
                    className={cn("min-w-0 shrink px-2.5 text-[13px] font-normal", who?.problem ? "font-medium text-warning hover:text-warning" : quiet)}
                  >
                    {who?.problem ? (
                      <span className="truncate">{who.problem}</span>
                    ) : (
                      <span className="flex min-w-0 items-center gap-1">
                        <UserCog className="h-4 w-4 shrink-0 lg:hidden" aria-hidden />
                        <span className="max-lg:sr-only">Ответственный:</span>
                        <span className="max-w-40 truncate font-medium text-foreground">{who?.name}</span>
                      </span>
                    )}
                    <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
                  </Button>
                ) : null}
                <Button variant="ghost" size="icon" onClick={onHelp} aria-label="Как это работает" title="Как это работает" className={quiet}>
                  <CircleHelp className="h-[18px] w-[18px]" aria-hidden />
                </Button>
                {gameReady ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button ref={menuRef} variant="ghost" className={cn("px-2.5 text-[13px]", quiet)}>
                        <Clapperboard className="h-4 w-4" aria-hidden />
                        Посмотреть игру
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" collisionPadding={12} className="w-64">
                      <DemoItems onDemo={onDemo} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </>
            )}
            {people ? (
              <Button
                variant="outline"
                size={phone ? "icon" : "default"}
                aria-label="Добавить стажёра"
                aria-pressed={adding}
                onClick={onAdd ?? undefined}
                className={cn(!phone && "ml-1 px-3 [@media(pointer:coarse)]:min-h-11", adding && "bg-accent", !onAdd && "invisible")}
              >
                <Plus className="h-4 w-4" aria-hidden />
                {phone ? null : "Стажёр"}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </header>
  );
}

// ---------------------------------------------------------------------
// «Как это работает».
// ---------------------------------------------------------------------

const STEPS: ReadonlyArray<{ title: string; text: string; sees: string }> = [
  {
    title: "Подготовьте уроки и задания",
    text: "Они лежат в «Программе» по уровням. Есть готовый набор уроков.",
    sees: "Проходит уроки уровня, потом снимает. Без уроков начинает сразу с задания.",
  },
  {
    title: "Добавьте стажёра",
    text: "Впишите имя и отправьте приглашение в Telegram или WhatsApp.",
    sees: "Входит по ссылке. Открыта только игра, рабочий сайт закрыт.",
  },
  {
    title: "Подтвердите вход",
    text: "Придёт уведомление. Проверьте, тот ли это человек, и дайте ник.",
    sees: "Выбирает героя и попадает на карту уровней.",
  },
  {
    title: "Выдайте задание",
    text: "Можно сразу несколько: следующее выдастся само после оценки.",
    sees: "Открывается уровень, его уроки и сцены.",
  },
  {
    title: "Проверьте работу",
    text: "Посмотрите ролик, поставьте оценку или верните на доработку.",
    sees: "Получает звёзды и опыт: чем выше балл, тем больше.",
  },
  {
    title: "Возьмите в команду",
    text: "Станет технарём, стол создастся сам.",
    sees: "Премьера с салютом, и открывается весь сайт.",
  },
];

/** Шаги ответственного, рядом — что в этот момент видит стажёр. Без игры уроков нет, и первого шага тоже. */
export function HowSteps({ game }: { game: boolean }) {
  const steps = game ? STEPS : STEPS.slice(1);
  return (
    <div className="text-sm">
      {game ? (
        <div aria-hidden className="hidden gap-6 pb-1 pl-9 text-[12px] text-muted-foreground sm:grid sm:grid-cols-2">
          <span>Что делаете вы</span>
          <span>Что видит стажёр</span>
        </div>
      ) : null}
      <ol className="divide-y divide-border">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3 py-2.5">
            <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/12 text-[12px] font-semibold tabular-nums text-primary">
              {i + 1}
            </span>
            <div className={cn("grid min-w-0 flex-1 gap-x-6 gap-y-1", game && "sm:grid-cols-2")}>
              <div>
                <p className="font-medium leading-6">{s.title}</p>
                <p className="text-[13px] leading-5 text-muted-foreground">{s.text}</p>
              </div>
              {game ? (
                <p className="text-[13px] leading-5 sm:pt-0.5">
                  <span className="text-muted-foreground sm:sr-only">Стажёр: </span>
                  {s.sees}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function HowDialog({ game, onClose }: { game: boolean; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn("max-h-[calc(100dvh-2rem)]", game ? "max-w-2xl" : "max-w-lg")}>
        <DialogHeader className="pr-8">
          <DialogTitle className="text-lg leading-6">Как это работает</DialogTitle>
          <DialogDescription>
            {game ? "Для стажёра это игра с уровнями. Открываете их и ставите оценки вы." : "Путь стажёра от приглашения до команды."}
          </DialogDescription>
        </DialogHeader>
        <HowSteps game={game} />
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------
// Кто ответственный.
// ---------------------------------------------------------------------

export function MentorPicker({
  members,
  initial,
  transferring,
  onClose,
  onSave,
}: {
  members: readonly WorkspaceMember[];
  initial: string | null;
  /** Роль передаёт сам ответственный (не Owner) — после этого раздел для него закроется. */
  transferring: boolean;
  onClose: () => void;
  onSave: (uid: string | null) => Promise<void>;
}) {
  const candidates = useMemo(
    () => members.filter((m) => m.uid && m.status !== "invited").sort((a, b) => personLabel(a).localeCompare(personLabel(b), "ru")),
    [members]
  );
  const [pick, setPick] = useState<string | null>(initial);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const q = query.trim().toLowerCase();
  const shown = q ? candidates.filter((m) => `${personLabel(m)} ${m.name} ${m.email}`.toLowerCase().includes(q)) : candidates;

  async function save() {
    if (busy) return;
    if (pick === initial) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await onSave(pick);
      toast.success(!pick ? "Ответственный снят" : transferring ? "Стажёры переданы" : "Ответственный назначен");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <GrokPickerShell
      icon={<UserCog className="h-4 w-4 text-primary" aria-hidden />}
      title={transferring ? "Передать стажёров" : "Ответственный за стажёров"}
      description={
        transferring
          ? "Выберите, кто поведёт их дальше. Раздел «Стажёры» для вас закроется, Owner получит уведомление."
          : initial
            ? "Выдаёт задания, проверяет, ставит оценки и получает уведомления. Роль в компании не меняется."
            : "Выдаёт задания, проверяет, ставит оценки. Пока никого нет, уведомления стажёров приходят вам."
      }
      onClose={onClose}
      footer={
        <>
          {initial ? (
            <Button
              variant="ghost"
              aria-pressed={pick === null}
              onClick={() => setPick(pick === null ? initial : null)}
              className={cn("-ml-2 px-2 text-[13px] [@media(pointer:coarse)]:min-h-11", pick === null ? "bg-destructive/10 text-destructive" : "text-muted-foreground")}
            >
              {transferring ? "Снять себя" : "Снять"}
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose} className="ml-auto [@media(pointer:coarse)]:min-h-11">
            Отмена
          </Button>
          <Button aria-disabled={busy} onClick={() => void save()} className="[@media(pointer:coarse)]:min-h-11">
            {transferring && pick && pick !== initial ? "Передать" : "Сохранить"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {candidates.length > 6 ? (
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Имя, ник или почта" aria-label="Найти человека" />
        ) : null}
        <div className="flex flex-col gap-1" role="radiogroup" aria-label="Ответственный">
          {shown.map((m) => {
            const on = pick === m.uid;
            return (
              <button
                key={m.uid}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setPick(m.uid)}
                className={cn(
                  "flex min-h-11 items-center gap-2.5 rounded-lg border px-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "border-primary/50 bg-primary/[0.10]" : "border-transparent hover:bg-accent"
                )}
              >
                <MemberAvatar id={m.uid} name={m.name || personLabel(m)} photoURL={m.photoURL} className="h-7 w-7" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{personLabel(m)}</span>
                <span className="shrink-0 text-[12px] text-muted-foreground">{roleLabel(m.role)}</span>
                {on ? <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : null}
              </button>
            );
          })}
          {shown.length === 0 ? <p className="px-1 py-2 text-sm text-muted-foreground">Никого не нашли.</p> : null}
        </div>
      </div>
    </GrokPickerShell>
  );
}
