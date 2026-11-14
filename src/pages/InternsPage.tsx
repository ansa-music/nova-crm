import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  Archive,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  GraduationCap,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  UserCog,
  X,
} from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { GrokPickerShell } from "@/components/grok/GrokPeoplePicker";
import { InternText, ScoreChip, ScorePicker, StagePicker, StageTrack } from "@/components/interns/InternParts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { useUrlState } from "@/hooks/useUrlState";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  INTERN_STAGES,
  INTERN_STATE_LABEL,
  addIntern,
  approveIntern,
  deleteIntern,
  deleteInternTask,
  editInternTask,
  internLabel,
  promoteIntern,
  regradeInternTask,
  reopenInternTask,
  deleteInternTemplate,
  saveInternStageNote,
  saveInternTemplate,
  averageScore,
  cancelInternTask,
  durationLabel,
  giveInternTask,
  gradeInternTask,
  internInviteLink,
  internInviteText,
  internStateOf,
  manageIntern,
  nextStage,
  openTaskOf,
  returnInternTask,
  saveInternGeneral,
  setInternMentor,
  sortInterns,
  stageLabel,
  useInternStaff,
  type Intern,
  type InternStaffData,
  type InternStage,
  type InternState,
  type InternTask,
  type InternTemplate,
} from "@/services/internService";
import { copyText } from "@/services/promptService";
import { confirmDialog, promptDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { personLabel } from "@/utils/peopleDesks";
import { roleLabel, type WorkspaceMember } from "@/types";

/**
 * «Стажёры» (14.11.2026) — страница ответственного за стажёров и Owner.
 *
 * Одна карточка на стажёра и не больше одной главной кнопки на карточке —
 * та, что нужна сейчас: «Проверить» (сдал работу), «Выдать задание» (ждёт),
 * «Приглашение» (ещё не вошёл). Сверху — кто ждёт ответственного; ниже —
 * остальные. Вторая вкладка — общие инструкции для всех стажёров.
 *
 * Данные — `useInternStaff` (Supabase, функции `intern_*`), Firestore не
 * читается вовсе. `?i=<id>` (ссылка из уведомления) раскрывает стажёра.
 */

type Tab = "list" | "library" | "general";

const STATE_TONE: Record<InternState, string> = {
  confirm: "border-warning/40 bg-warning/[0.12] text-warning",
  promoted: "border-success/40 bg-success/[0.12] text-success",
  review: "border-warning/40 bg-warning/[0.12] text-warning",
  waiting: "border-primary/40 bg-primary/[0.10] text-primary",
  invited: "border-border text-muted-foreground",
  returned: "border-border text-foreground",
  working: "border-border text-foreground",
  done: "border-success/40 bg-success/[0.12] text-success",
  archived: "border-border text-muted-foreground",
};

export default function InternsPage() {
  const { activeWorkspaceId, members } = useWorkspace();
  const { profile } = useAuth();
  const ws = activeWorkspaceId ?? "";
  const snap = useInternStaff(activeWorkspaceId);
  const data = snap.data;
  const [tab, setTab] = useUrlState<Tab>("v", "list", { values: ["list", "library", "general"] });
  const [searchParams, setSearchParams] = useSearchParams();
  const focusId = searchParams.get("i");
  const [openId, setOpenId] = useState<string | null>(focusId);
  const [adding, setAdding] = useState(false);
  const [mentorPicker, setMentorPicker] = useState(false);
  const [showArchive, setShowArchive] = useState(false);

  // Пришли по уведомлению — раскрыть этого стажёра (прокручивает к нему сама
  // карточка, когда появится).
  useEffect(() => {
    if (!focusId) return;
    setOpenId(focusId);
    if (tab !== "list") setTab("list");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  function toggle(id: string) {
    setOpenId((cur) => (cur === id ? null : id));
    if (focusId) {
      const next = new URLSearchParams(searchParams);
      next.delete("i");
      setSearchParams(next, { replace: true });
    }
  }

  const byUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const active = useMemo(() => sortInterns((data?.interns ?? []).filter((i) => !i.archived)), [data]);
  const archived = useMemo(() => (data?.interns ?? []).filter((i) => i.archived), [data]);
  // «Подставить прошлый текст» — последнее выданное задание каждого этапа.
  const lastByStage = useMemo(() => {
    const map = new Map<InternStage, InternTask>();
    for (const intern of data?.interns ?? []) {
      for (const t of intern.tasks) {
        const prev = map.get(t.stage);
        if (!prev || t.issuedAt > prev.issuedAt) map.set(t.stage, t);
      }
    }
    return map;
  }, [data]);

  const header = (
    <PageHeader
      className="mb-0"
      eyebrow="Команда"
      title="Стажёры"
      description="Задания по очереди: Эконом → База → Премка → Ультима. Стажёр жмёт «Я закончил» — вам приходит уведомление, вы ставите оценку от 1 до 10."
      actions={
        data && tab === "list" ? (
          <Button size="sm" className="min-h-11 sm:min-h-9" onClick={() => setAdding(true)} disabled={adding}>
            <Plus className="h-4 w-4" />
            Стажёр
          </Button>
        ) : null
      }
    />
  );

  if (snap.status === "idle" || (snap.status === "loading" && !data)) {
    return (
      <Shell>
        {header}
        <Skeleton className="h-12 rounded-lg" />
        <Skeleton className="h-28 rounded-lg" />
        <Skeleton className="h-28 rounded-lg" />
      </Shell>
    );
  }

  if (!data) {
    return (
      <Shell>
        {header}
        {snap.status === "missing" ? (
          <Alert tone="warning" title="Раздел ещё не включён в базе">
            Нужен свежий SQL (`20261055_interns.sql`) — деплой накатывает его сам. Если деплой прошёл, обновите страницу.
          </Alert>
        ) : snap.status === "denied" ? (
          <Alert tone="info" title="Раздел ведут ответственный за стажёров и Owner">
            Если вас назначили ответственным, обновите страницу.
          </Alert>
        ) : (
          <Alert tone="error" title="Не удалось загрузить стажёров">
            Проверьте сеть и обновите страницу.
          </Alert>
        )}
      </Shell>
    );
  }

  const mentor = data.mentorUid ? byUid.get(data.mentorUid) ?? null : null;

  return (
    <Shell>
      {header}

      <MentorBar data={data} mentor={mentor} meUid={profile?.uid ?? ""} onPick={() => setMentorPicker(true)} />
      <MentorGuide startOpen={data.interns.length === 0} />

      <div className="flex flex-wrap gap-1.5" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "list"} className={pageChipClass(tab === "list")} onClick={() => setTab("list")}>
          Стажёры · {active.length}
        </button>
        <button type="button" role="tab" aria-selected={tab === "library"} className={pageChipClass(tab === "library")} onClick={() => setTab("library")}>
          Задания · {data.templates.length}
        </button>
        <button type="button" role="tab" aria-selected={tab === "general"} className={pageChipClass(tab === "general")} onClick={() => setTab("general")}>
          Общие инструкции
        </button>
      </div>

      {tab === "general" ? (
        <GeneralEditor ws={ws} data={data} />
      ) : tab === "library" ? (
        <LibraryTab ws={ws} data={data} />
      ) : (
        <>
          <Summary interns={active} />
          <PortalLine />
          {adding ? (
            <AddInternForm
              ws={ws}
              onDone={(intern) => {
                setAdding(false);
                if (intern) setOpenId(intern.id);
              }}
            />
          ) : null}

          {active.length === 0 && !adding ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center">
              <GraduationCap className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
              <p className="mt-2 font-medium">Стажёров пока нет</p>
              <p className="mt-1 text-sm text-muted-foreground">Нажмите «+ Стажёр», впишите имя и отправьте ему приглашение.</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {active.map((intern) => (
              <InternCard
                key={intern.id}
                ws={ws}
                intern={intern}
                open={openId === intern.id}
                focused={focusId === intern.id}
                onToggle={() => toggle(intern.id)}
                byUid={byUid}
                lastByStage={lastByStage}
                templates={data.templates}
              />
            ))}
          </div>

          {archived.length ? (
            <section className="mt-2">
              <button
                type="button"
                className="flex items-center gap-1 px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
                onClick={() => setShowArchive((v) => !v)}
                aria-expanded={showArchive}
              >
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showArchive && "rotate-180")} aria-hidden />
                Архив · {archived.length}
              </button>
              {showArchive ? (
                <div className="mt-1.5 flex flex-col gap-1.5">
                  {archived.map((intern) => (
                    <ArchivedRow key={intern.id} ws={ws} intern={intern} />
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      )}

      {mentorPicker ? (
        <MentorPicker
          members={members}
          initial={data.mentorUid}
          transferring={!data.isOwner}
          onClose={() => setMentorPicker(false)}
          onSave={async (uid) => {
            await setInternMentor(ws, uid);
          }}
        />
      ) : null}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-3 p-4 sm:p-8">{children}</div>;
}

// ---------------------------------------------------------------------
// Ответственный.
// ---------------------------------------------------------------------

const GUIDE_SEEN_KEY = "nova:interns-guide-seen";

/** «Как это работает» для ответственного: путь стажёра в 6 шагов. */
function MentorGuide({ startOpen }: { startOpen: boolean }) {
  const [open, setOpen] = useState(() => {
    try {
      return startOpen || window.localStorage.getItem(GUIDE_SEEN_KEY) !== "1";
    } catch {
      return startOpen;
    }
  });
  const toggle = () => {
    setOpen((v) => {
      if (v) {
        try {
          window.localStorage.setItem(GUIDE_SEEN_KEY, "1");
        } catch {
          /* не страшно */
        }
      }
      return !v;
    });
  };
  const steps: Array<{ title: string; text: string }> = [
    { title: "«+ Стажёр»", text: "Впишите имя — появится карточка с кодом приглашения." },
    { title: "Отправьте приглашение", text: "«Скопировать приглашение» → в Telegram или WhatsApp. Стажёр откроет ссылку и войдёт." },
    { title: "Подтвердите и дайте ник", text: "Придёт уведомление. В карточке — «Подтвердить и дать ник». Без этого задания не выдаются." },
    { title: "Выдайте задание", text: "«Выдать задание»: этап уже выбран по очереди, сценарий — одной кнопкой из библиотеки." },
    { title: "Проверьте", text: "Стажёр жмёт «Я закончил» → уведомление → «Проверить»: оценка 1–10 или «На доработку»." },
    { title: "Возьмите в команду", text: "Все этапы пройдены и всё хорошо — «Взять в команду»: роль «Технарь», заказы, свой стол." },
  ];
  return (
    <section className="rounded-xl border border-primary/25 bg-gradient-to-br from-primary/[0.07] to-card">
      <button type="button" className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left" onClick={toggle} aria-expanded={open}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <GraduationCap className="h-4 w-4" aria-hidden />
        </span>
        <span className="flex-1 text-sm font-semibold">Как это работает — 6 шагов</span>
        <span className="flex items-center gap-1 text-[12px] font-medium text-primary">
          {open ? "Скрыть" : "Открыть"}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open ? (
        <ol className="grid gap-1.5 border-t border-primary/15 px-3 pb-3 pt-2.5 sm:grid-cols-2">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-2.5 rounded-lg bg-background/60 p-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[12px] font-semibold text-primary-foreground">
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold">{s.title}</span>
                <span className="block text-[12px] leading-5 text-muted-foreground">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function MentorBar({
  data,
  mentor,
  meUid,
  onPick,
}: {
  data: InternStaffData;
  mentor: WorkspaceMember | null;
  meUid: string;
  onPick: () => void;
}) {
  if (!data.mentorUid) {
    return data.isOwner ? (
      <Alert
        tone="warning"
        title="Ответственный за стажёров не назначен"
        action={
          <Button size="sm" onClick={onPick}>
            <UserCog className="h-4 w-4" />
            Назначить
          </Button>
        }
      >
        Пока уведомления «стажёр закончил» приходят вам.
      </Alert>
    ) : null;
  }
  const name = mentor ? personLabel(mentor) : "участник вне компании";
  return (
    <div className="flex min-h-11 items-center gap-2.5 rounded-lg border border-border px-3 py-1.5">
      <MemberAvatar id={data.mentorUid} name={mentor?.name || name} photoURL={mentor?.photoURL} className="h-7 w-7" />
      <div className="min-w-0 flex-1 text-sm">
        <span className="text-muted-foreground">Ответственный: </span>
        <span className="font-medium">{data.mentorUid === meUid ? `${name} (вы)` : name}</span>
        {!mentor ? <span className="ml-1 text-warning">— уже не в компании, назначьте другого</span> : null}
      </div>
      {data.isOwner || data.isMentor ? (
        <Button variant="ghost" size="sm" onClick={onPick}>
          {data.isOwner ? "Сменить" : "Передать"}
        </Button>
      ) : null}
    </div>
  );
}

function MentorPicker({
  members,
  initial,
  transferring = false,
  onClose,
  onSave,
}: {
  members: WorkspaceMember[];
  initial: string | null;
  /** Роль передаёт сам ответственный (не Owner) — после этого раздел для него закроется. */
  transferring?: boolean;
  onClose: () => void;
  onSave: (uid: string | null) => Promise<void>;
}) {
  const candidates = useMemo(
    () =>
      members
        .filter((m) => m.uid && m.status !== "invited")
        .sort((a, b) => personLabel(a).localeCompare(personLabel(b), "ru")),
    [members]
  );
  const [pick, setPick] = useState<string | null>(initial);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const q = query.trim().toLowerCase();
  const shown = q
    ? candidates.filter((m) => `${personLabel(m)} ${m.name} ${m.email}`.toLowerCase().includes(q))
    : candidates;
  return (
    <GrokPickerShell
      icon={<UserCog className="h-4 w-4 text-primary" />}
      title="Ответственный за стажёров"
      description={
        transferring
          ? "Передайте стажёров другому участнику. После этого раздел «Стажёры» для вас закроется, а Owner получит уведомление."
          : "Один человек: выдаёт задания, проверяет и ставит оценки. Ему приходят уведомления «стажёр закончил». Роль у него не меняется."
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="ml-auto">
            Отмена
          </Button>
          <Button
            disabled={busy || pick === initial}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(pick);
                toast.success(pick ? "Ответственный назначен" : "Ответственный снят");
                onClose();
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Не удалось сохранить");
              } finally {
                setBusy(false);
              }
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      {/* Один человек — список с одним выбором (общий пикер — множественный, с «выбрать всех»). */}
      <div className="flex flex-col gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Имя, ник или почта" aria-label="Поиск" />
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
                  "flex min-h-11 items-center gap-2.5 rounded-lg border px-2.5 text-left transition-colors",
                  on ? "border-primary/50 bg-primary/[0.10]" : "border-transparent hover:bg-accent"
                )}
              >
                <MemberAvatar id={m.uid} name={m.name || personLabel(m)} photoURL={m.photoURL} className="h-7 w-7" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{personLabel(m)}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{roleLabel(m.role)}</span>
                {on ? <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : null}
              </button>
            );
          })}
          {shown.length === 0 ? <p className="px-1 py-2 text-sm text-muted-foreground">Никого не нашли.</p> : null}
        </div>
        {initial ? (
          <button type="button" className="self-start px-1 text-[12px] text-destructive hover:underline" onClick={() => setPick(null)}>
            Снять ответственного
          </button>
        ) : null}
      </div>
    </GrokPickerShell>
  );
}

// ---------------------------------------------------------------------
// Сводка и адрес кабинета.
// ---------------------------------------------------------------------

function Summary({ interns }: { interns: Intern[] }) {
  const counts = { review: 0, waiting: 0, working: 0, invited: 0 };
  const scores: number[] = [];
  for (const intern of interns) {
    const s = internStateOf(intern);
    if (s === "review" || s === "confirm") counts.review++;
    else if (s === "waiting") counts.waiting++;
    else if (s === "working" || s === "returned") counts.working++;
    else if (s === "invited") counts.invited++;
    for (const t of intern.tasks) if (t.status === "graded" && t.score !== null) scores.push(t.score);
  }
  if (!interns.length) return null;
  const avg = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
  const cells: Array<{ label: string; value: string; tone?: string }> = [
    { label: "Ждут вас", value: String(counts.review), tone: counts.review ? "text-warning" : undefined },
    { label: "Ждут задание", value: String(counts.waiting), tone: counts.waiting ? "text-primary" : undefined },
    { label: "В работе", value: String(counts.working) },
    { label: "Средний балл", value: avg === null ? "—" : String(avg) },
  ];
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
      {cells.map((c) => (
        <div key={c.label} className="rounded-lg border border-border px-3 py-2">
          <div className={cn("font-mono text-xl font-semibold tabular-nums", c.tone)}>{c.value}</div>
          <div className="text-[11px] text-muted-foreground">{c.label}</div>
        </div>
      ))}
    </div>
  );
}

function PortalLine() {
  const url = `${window.location.origin}/intern`;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[12px] text-muted-foreground">
      <span>Вход для стажёров:</span>
      <span className="font-mono text-foreground">{url.replace(/^https?:\/\//, "")}</span>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-primary hover:underline"
        onClick={async () => {
          if (await copyText(url)) toast.success("Адрес скопирован");
        }}
      >
        <Copy className="h-3 w-3" aria-hidden />
        копировать
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------
// Новый стажёр.
// ---------------------------------------------------------------------

function AddInternForm({ ws, onDone }: { ws: string; onDone: (intern: Intern | null) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const intern = await addIntern(ws, name);
      toast.success(`${intern.name}: стажёр добавлен — отправьте ему приглашение`);
      onDone(intern);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось добавить стажёра");
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-primary/[0.04] p-3 sm:flex-row sm:items-center"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone(null);
      }}
    >
      <Input
        ref={inputRef}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Имя стажёра"
        maxLength={80}
        className="min-h-11 sm:min-h-9 sm:flex-1"
        aria-label="Имя стажёра"
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={!name.trim() || busy} className="min-h-11 flex-1 sm:min-h-9 sm:flex-none">
          Добавить
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)} className="min-h-11 sm:min-h-9" aria-label="Отмена">
          <X className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------
// Карточка стажёра.
// ---------------------------------------------------------------------

function stateMeta(intern: Intern, state: InternState): string {
  const open = openTaskOf(intern.tasks);
  const now = Date.now();
  if (state === "review" && open?.submittedAt) {
    return `сдал ${timeAgo(open.submittedAt)} · сделал за ${durationLabel(open.submittedAt - (open.returnedAt ?? open.issuedAt))}`;
  }
  if ((state === "working" || state === "returned") && open) {
    return `${stageLabel(open.stage)} · ${durationLabel(now - (open.returnedAt ?? open.issuedAt))}`;
  }
  if (state === "invited") return `добавлен ${timeAgo(intern.createdAt)}`;
  if (state === "confirm") return `вошёл ${intern.joinedAt ? timeAgo(intern.joinedAt) : ""} · ${intern.accountEmail ?? intern.accountName ?? "аккаунт"}`;
  if (intern.lastSeenAt) return `был в сети ${timeAgo(intern.lastSeenAt)}`;
  return "";
}

function InternCard({
  ws,
  intern,
  open,
  focused,
  onToggle,
  byUid,
  lastByStage,
  templates,
}: {
  ws: string;
  intern: Intern;
  open: boolean;
  /** Пришли по ссылке из уведомления (`?i=`) — прокрутить к карточке. */
  focused: boolean;
  onToggle: () => void;
  byUid: Map<string, WorkspaceMember>;
  lastByStage: Map<InternStage, InternTask>;
  templates: InternTemplate[];
}) {
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    const raf = window.requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: "start" }));
    return () => window.cancelAnimationFrame(raf);
  }, [focused]);
  const state = internStateOf(intern);
  const task = openTaskOf(intern.tasks);
  const avg = averageScore(intern.tasks);
  const meta = stateMeta(intern, state);
  const primary =
    state === "confirm"
      ? "Подтвердить и дать ник"
      : state === "review"
        ? "Проверить"
        : state === "waiting" || state === "done"
          ? "Выдать задание"
          : state === "invited"
            ? "Приглашение"
            : null;

  return (
    <article
      ref={cardRef}
      id={`intern-${intern.id}`}
      className={cn(
        "scroll-mt-20 rounded-xl border bg-card transition-colors",
        state === "review" || state === "confirm" ? "border-warning/50" : open ? "border-primary/40" : "border-border"
      )}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className="flex cursor-pointer flex-col gap-2 rounded-xl p-3 outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <div className="flex items-center gap-2.5">
          <MemberAvatar id={intern.id} name={intern.name} className="h-9 w-9" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate font-medium">{internLabel(intern)}</span>
              {intern.nick && intern.nick !== intern.name ? (
                <span className="truncate text-[12px] text-muted-foreground">{intern.name}</span>
              ) : null}
              <span className={cn("inline-flex h-6 items-center rounded-md border px-1.5 text-[11px] font-medium", STATE_TONE[state])}>
                {INTERN_STATE_LABEL[state]}
              </span>
            </div>
            {meta ? <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{meta}</p> : null}
          </div>
          {avg !== null ? (
            <div className="flex shrink-0 flex-col items-end">
              <span className="font-mono text-base font-semibold tabular-nums">{avg}</span>
              <span className="text-[10px] text-muted-foreground">ср. балл</span>
            </div>
          ) : null}
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </div>
        <StageTrack tasks={intern.tasks} size="sm" />
        {primary && !open ? (
          <Button
            size="sm"
            variant={state === "invited" ? "outline" : "default"}
            className="min-h-11 self-start sm:min-h-9"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          >
            {primary}
          </Button>
        ) : null}
      </div>

      {open ? (
        <div className="flex flex-col gap-3 border-t border-border p-3">
          {state === "invited" ? <InviteBox intern={intern} /> : null}
          {state === "confirm" ? <ApproveForm ws={ws} intern={intern} /> : null}
          {task ? <TaskView ws={ws} task={task} tasks={intern.tasks} /> : null}
          {state === "review" && task ? <ReviewForm ws={ws} intern={intern} task={task} /> : null}
          {(state === "working" || state === "returned") && task ? (
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
              <span>Стажёр работает. Как закончит — придёт уведомление.</span>
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-muted-foreground"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: "Отменить задание?",
                    description: "Задание пропадёт у стажёра, в истории останется «отменено». Можно сразу выдать другое.",
                    confirmLabel: "Отменить задание",
                    destructive: true,
                  });
                  if (!ok) return;
                  try {
                    await cancelInternTask(ws, task.id);
                    toast.success("Задание отменено");
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "Не удалось отменить");
                  }
                }}
              >
                Отменить задание
              </Button>
            </div>
          ) : null}
          {(state === "waiting" || state === "done") ? <GiveForm ws={ws} intern={intern} lastByStage={lastByStage} templates={templates} /> : null}
          <History ws={ws} intern={intern} byUid={byUid} />
          {intern.approvedAt && state !== "confirm" ? <PromoteBox ws={ws} intern={intern} /> : null}
          <ManageRow ws={ws} intern={intern} />
        </div>
      ) : null}
    </article>
  );
}

/** Подтвердить вход и дать ник — без этого задания не выдаются. */
function ApproveForm({ ws, intern }: { ws: string; intern: Intern }) {
  const [nick, setNick] = useState(intern.nick ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/[0.05] p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!nick.trim() || busy) return;
        setBusy(true);
        try {
          await approveIntern(ws, intern.id, nick);
          toast.success(`Вход подтверждён: ${nick.trim()}`);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось подтвердить");
          setBusy(false);
        }
      }}
    >
      <p className="text-sm">
        По приглашению вошёл аккаунт <span className="font-medium">{intern.accountEmail ?? intern.accountName ?? "без почты"}</span>.
        Если это {intern.name} — дайте ник и подтвердите. Не тот человек — «⋯ → Новый код».
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={nick}
          onChange={(e) => setNick(e.target.value)}
          placeholder="Ник стажёра (с ним его потом возьмут в команду)"
          maxLength={32}
          className="min-h-11 sm:min-h-9 sm:flex-1"
          aria-label="Ник стажёра"
        />
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={!nick.trim() || busy}>
          <Check className="h-4 w-4" />
          Подтвердить вход
        </Button>
      </div>
    </form>
  );
}

/** «Взять в команду»: участник компании, роль «Технарь», ник стажёра. */
function PromoteBox({ ws, intern }: { ws: string; intern: Intern }) {
  const [busy, setBusy] = useState(false);
  const label = internLabel(intern);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-success/30 bg-success/[0.05] px-3 py-2">
      <p className="min-w-0 flex-1 text-[12px] text-muted-foreground">
        Всё хорошо? Возьмите стажёра в команду: он станет «Технарём» с ником «{label}», откроет свой стол и получит доступ к заказам.
      </p>
      <Button
        variant="outline"
        size="sm"
        className="min-h-11 border-success/40 text-success sm:min-h-9"
        disabled={busy}
        onClick={async () => {
          const ok = await confirmDialog({
            title: `Взять ${label} в команду?`,
            description:
              `Стажёр станет участником компании: роль «Технарь», ник «${label}», доступ к заказам. Свой стол он откроет сам кнопкой «Новый стол». Стажировка закроется (открытое задание отменится), запись уйдёт в архив с пометкой «В команде».`,
            confirmLabel: "Взять в команду",
          });
          if (!ok) return;
          setBusy(true);
          try {
            const res = await promoteIntern(ws, intern.id);
            toast.success(`${res.nickLabel ?? label} теперь в команде — роль «Технарь»`);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Не удалось взять в команду");
            setBusy(false);
          }
        }}
      >
        <UserCog className="h-4 w-4" />
        Взять в команду
      </Button>
    </div>
  );
}

function InviteBox({ intern }: { intern: Intern }) {
  const link = internInviteLink(intern.code);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/[0.05] p-3">
      <p className="text-sm">
        Отправьте это приглашение стажёру (Telegram, WhatsApp): он откроет ссылку, войдёт своим аккаунтом и попадёт в свой кабинет.
        Рабочий сайт ему не виден.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md border border-border bg-background px-2 py-1 font-mono text-base font-semibold tracking-[0.2em]">
          {intern.code}
        </span>
        <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{link.replace(/^https?:\/\//, "")}</span>
      </div>
      <Button
        className="min-h-11 self-start sm:min-h-9"
        onClick={async () => {
          if (await copyText(internInviteText(intern.name, intern.code))) toast.success("Приглашение скопировано — вставьте его стажёру");
          else toast.error("Не удалось скопировать");
        }}
      >
        <Copy className="h-4 w-4" />
        Скопировать приглашение
      </Button>
    </div>
  );
}

function TaskView({ ws, task, tasks }: { ws: string; task: InternTask; tasks: InternTask[] }) {
  const [showTask, setShowTask] = useState(task.status !== "submitted");
  const [editing, setEditing] = useState(false);
  if (editing) return <TaskEditForm ws={ws} task={task} tasks={tasks} onDone={() => setEditing(false)} />;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setShowTask((v) => !v)}
          aria-expanded={showTask}
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showTask && "rotate-180")} aria-hidden />
          Задание «{stageLabel(task.stage)}» · выдано {formatDate(task.issuedAt, "d MMM, HH:mm")}
          {task.returns ? ` · доработок: ${task.returns}` : ""}
        </button>
        <button type="button" className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline" onClick={() => setEditing(true)}>
          <Pencil className="h-3 w-3" aria-hidden />
          Изменить задание
        </button>
      </div>
      {showTask ? (
        <div className="flex max-h-[50dvh] flex-col gap-2 overflow-y-auto rounded-lg bg-muted/40 p-3">
          <Labeled label="Сценарий">
            <InternText text={task.scenario} />
          </Labeled>
          {task.instructions ? (
            <Labeled label="Инструкция">
              <InternText text={task.instructions} />
            </Labeled>
          ) : null}
          {task.returnNote && task.status === "active" ? (
            <Labeled label="Вернули на доработку">
              <InternText text={task.returnNote} />
            </Labeled>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Правка выданного задания: этап, сценарий, инструкция — стажёр сразу видит новое. */
function TaskEditForm({ ws, task, tasks, onDone }: { ws: string; task: InternTask; tasks: InternTask[]; onDone: () => void }) {
  const [stage, setStage] = useState<InternStage>(task.stage);
  const [scenario, setScenario] = useState(task.scenario);
  const [instructions, setInstructions] = useState(task.instructions);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2.5 rounded-lg border border-primary/40 bg-primary/[0.04] p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!scenario.trim() || busy) return;
        setBusy(true);
        try {
          await editInternTask(ws, task.id, stage, scenario, instructions);
          toast.success("Задание изменено — стажёр уже видит новый текст");
          onDone();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось изменить");
          setBusy(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
    >
      <p className="text-sm font-medium">Изменить задание</p>
      <StagePicker value={stage} onChange={setStage} suggested={null} tasks={tasks} />
      <Textarea value={scenario} onChange={(e) => setScenario(e.target.value)} rows={8} maxLength={100000} aria-label="Сценарий" placeholder="Сценарий" />
      <Textarea
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
        rows={3}
        maxLength={50000}
        aria-label="Инструкция к заданию"
        placeholder="Инструкция к заданию (необязательно)"
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={!scenario.trim() || busy}>
          Сохранить
        </Button>
        <Button type="button" variant="ghost" className="min-h-11 sm:min-h-9" onClick={onDone}>
          Отмена
        </Button>
      </div>
    </form>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function ReviewForm({ ws, intern, task }: { ws: string; intern: Intern; task: InternTask }) {
  const [score, setScore] = useState<number | null>(null);
  const [review, setReview] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/[0.05] p-3">
      <div>
        <p className="font-medium">Работа сдана {task.submittedAt ? formatDate(task.submittedAt, "d MMM, HH:mm") : ""}</p>
        {task.submitLink ? (
          <a
            href={task.submitLink}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-flex max-w-full items-center gap-1 break-all text-sm text-primary underline underline-offset-2"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {task.submitLink}
          </a>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">Ссылку стажёр не оставил.</p>
        )}
        {task.submitNote ? <InternText text={task.submitNote} className="mt-1 text-muted-foreground" /> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">Оценка</p>
        <ScorePicker value={score} onChange={setScore} />
      </div>
      <Textarea
        value={review}
        onChange={(e) => setReview(e.target.value)}
        placeholder="Комментарий стажёру (необязательно)"
        rows={2}
        maxLength={4000}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-11 sm:min-h-9"
          disabled={score === null || busy}
          onClick={async () => {
            if (score === null) return;
            setBusy(true);
            try {
              await gradeInternTask(ws, task.id, score, review);
              toast.success(`${intern.name}: «${stageLabel(task.stage)}» — ${score} из 10`);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Не удалось поставить оценку");
              setBusy(false);
            }
          }}
        >
          Поставить оценку{score !== null ? ` ${score}` : ""}
        </Button>
        <Button
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={busy}
          onClick={async () => {
            const note = await promptDialog({
              title: "Вернуть на доработку",
              description: "Стажёр увидит этот комментарий над заданием и сдаст снова.",
              label: "Что исправить",
              multiline: true,
              maxLength: 4000,
              confirmLabel: "Вернуть",
              defaultValue: review,
              validate: (v) => (v.trim() ? null : "Напишите, что исправить"),
            });
            if (note === null) return;
            setBusy(true);
            try {
              await returnInternTask(ws, task.id, note);
              toast.success("Вернули на доработку");
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Не удалось вернуть");
              setBusy(false);
            }
          }}
        >
          <Undo2 className="h-4 w-4" />
          На доработку
        </Button>
      </div>
    </div>
  );
}

function GiveForm({
  ws,
  intern,
  lastByStage,
  templates,
}: {
  ws: string;
  intern: Intern;
  lastByStage: Map<InternStage, InternTask>;
  templates: InternTemplate[];
}) {
  const suggested = nextStage(intern.tasks);
  const [stage, setStage] = useState<InternStage>(suggested ?? INTERN_STAGES[0].key);
  const [scenario, setScenario] = useState("");
  const [instructions, setInstructions] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stageTemplates = templates.filter((t) => t.stage === stage);
  // Какие задания из библиотеки этот стажёр уже получал (по сценарию) — пометка «было».
  const givenScenarios = useMemo(() => new Set(intern.tasks.filter((t) => t.status !== "cancelled").map((t) => t.scenario)), [intern.tasks]);
  const last = lastByStage.get(stage);
  const canReuse = !stageTemplates.length && Boolean(last && (last.scenario !== scenario || last.instructions !== instructions));

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/[0.04] p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!scenario.trim() || busy) return;
        setBusy(true);
        try {
          await giveInternTask(ws, intern.id, stage, scenario, instructions);
          toast.success(`${intern.name}: задание «${stageLabel(stage)}» отправлено`);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось выдать задание");
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">
          {suggested ? (
            <>
              Следующий этап — <span className="text-primary">{stageLabel(suggested)}</span>
            </>
          ) : (
            "Все четыре этапа пройдены — можно дать ещё задание"
          )}
        </p>
        <StagePicker
          value={stage}
          onChange={(next) => {
            setStage(next);
            setPicked(null);
          }}
          suggested={suggested}
          tasks={intern.tasks}
        />
      </div>
      {stageTemplates.length ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] text-muted-foreground">Из библиотеки — нажмите, сценарий и инструкция подставятся:</p>
          <div className="flex flex-wrap gap-1.5">
            {stageTemplates.map((t) => {
              const on = picked === t.id;
              const was = givenScenarios.has(t.scenario);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setPicked(t.id);
                    setScenario(t.scenario);
                    setInstructions(t.instructions);
                  }}
                  className={cn(
                    "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg border px-2.5 text-left text-[13px] transition-colors",
                    on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"
                  )}
                >
                  <span className="truncate">{t.title}</span>
                  {was ? <span className={cn("shrink-0 text-[10px]", on ? "opacity-80" : "text-muted-foreground")}>было</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <Textarea
        value={scenario}
        onChange={(e) => setScenario(e.target.value)}
        placeholder="Сценарий: что нужно сделать (ссылки можно вставлять)"
        rows={5}
        maxLength={100000}
        aria-label="Сценарий"
      />
      <Textarea
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
        placeholder="Инструкция к этому заданию (необязательно)"
        rows={3}
        maxLength={50000}
        aria-label="Инструкция"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={!scenario.trim() || busy}>
          <Send className="h-4 w-4" />
          Отправить задание
        </Button>
        {canReuse && last ? (
          <button
            type="button"
            className="text-[12px] text-primary hover:underline"
            onClick={() => {
              setScenario(last.scenario);
              setInstructions(last.instructions);
            }}
          >
            Подставить прошлый текст «{stageLabel(stage)}»
          </button>
        ) : null}
      </div>
    </form>
  );
}

function History({ ws, intern, byUid }: { ws: string; intern: Intern; byUid: Map<string, WorkspaceMember> }) {
  const [open, setOpen] = useState(false);
  const [regrading, setRegrading] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const closed = intern.tasks.filter((t) => t.status === "graded" || t.status === "cancelled").reverse();
  const hasOpen = Boolean(openTaskOf(intern.tasks));
  if (!closed.length) return null;
  return (
    <div>
      <button
        type="button"
        className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} aria-hidden />
        История · {closed.length}
      </button>
      {open ? (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {closed.map((t) =>
            editing === t.id ? (
              <li key={t.id}>
                <TaskEditForm ws={ws} task={t} tasks={intern.tasks} onDone={() => setEditing(null)} />
              </li>
            ) : (
            <li key={t.id} className="rounded-lg border border-border p-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <HistoryActions
                  ws={ws}
                  task={t}
                  hasOpen={hasOpen}
                  onRegrade={() => setRegrading(t.id)}
                  onEdit={() => setEditing(t.id)}
                />
                {t.status === "graded" && t.score !== null ? <ScoreChip score={t.score} /> : null}
                <span className={cn("font-medium", t.status === "cancelled" && "text-muted-foreground line-through")}>{stageLabel(t.stage)}</span>
                <span className="text-[12px] text-muted-foreground">
                  {t.status === "cancelled"
                    ? "отменено"
                    : [
                        t.gradedAt ? formatDate(t.gradedAt, "d MMM") : "",
                        t.submittedAt ? `за ${durationLabel(t.submittedAt - t.issuedAt)}` : "",
                        t.returns ? `доработок: ${t.returns}` : "",
                        t.gradedBy ? personLabel(byUid.get(t.gradedBy)) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </span>
              </div>
              {t.review ? <InternText text={t.review} className="mt-1 text-muted-foreground" /> : null}
              {t.submitLink ? (
                <a href={t.submitLink} target="_blank" rel="noopener noreferrer" className="mt-1 block truncate text-[12px] text-primary underline underline-offset-2">
                  {t.submitLink}
                </a>
              ) : null}
              {regrading === t.id ? <RegradeForm ws={ws} task={t} onDone={() => setRegrading(null)} /> : null}
            </li>
            )
          )}
        </ul>
      ) : null}
    </div>
  );
}

/** ⋯ у записи истории: изменить оценку, вернуть в работу, изменить текст, удалить. */
function HistoryActions({
  ws,
  task,
  hasOpen,
  onRegrade,
  onEdit,
}: {
  ws: string;
  task: InternTask;
  hasOpen: boolean;
  onRegrade: () => void;
  onEdit: () => void;
}) {
  const graded = task.status === "graded";
  return (
    <span className="order-last ml-auto">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-7 px-2" aria-label="Действия с записью">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {graded ? (
            <DropdownMenuItem onSelect={onRegrade}>
              <Pencil className="h-4 w-4" />
              Изменить оценку
            </DropdownMenuItem>
          ) : null}
          {graded ? (
            <DropdownMenuItem
              disabled={hasOpen}
              onSelect={async () => {
                const note = await promptDialog({
                  title: "Вернуть задание в работу",
                  description: "Оценка снимется, задание снова станет активным. Стажёр увидит ваш комментарий над заданием.",
                  label: "Что переделать",
                  multiline: true,
                  maxLength: 4000,
                  confirmLabel: "Вернуть в работу",
                  validate: (v) => (v.trim() ? null : "Напишите, что переделать"),
                });
                if (note === null) return;
                try {
                  await reopenInternTask(ws, task.id, note);
                  toast.success("Задание снова в работе");
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Не удалось вернуть");
                }
              }}
            >
              <Undo2 className="h-4 w-4" />
              {hasOpen ? "Вернуть в работу (сначала закройте открытое)" : "Вернуть в работу"}
            </DropdownMenuItem>
          ) : null}
          {graded ? (
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil className="h-4 w-4" />
              Изменить текст задания
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={async () => {
              const ok = await confirmDialog({
                title: "Удалить запись из истории?",
                description: `«${stageLabel(task.stage)}»${task.score !== null ? `, оценка ${task.score}` : ""} пропадёт насовсем — и у вас, и у стажёра. Отменить нельзя.`,
                confirmLabel: "Удалить",
                destructive: true,
              });
              if (!ok) return;
              try {
                await deleteInternTask(ws, task.id);
                toast.success("Запись удалена");
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Не удалось удалить");
              }
            }}
          >
            <Trash2 className="h-4 w-4" />
            Удалить из истории
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** Изменить поставленную оценку и комментарий. */
function RegradeForm({ ws, task, onDone }: { ws: string; task: InternTask; onDone: () => void }) {
  const [score, setScore] = useState<number | null>(task.score);
  const [review, setReview] = useState(task.review ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/[0.04] p-2.5">
      <p className="text-[12px] font-medium">Новая оценка</p>
      <ScorePicker value={score} onChange={setScore} />
      <Textarea value={review} onChange={(e) => setReview(e.target.value)} rows={2} maxLength={4000} placeholder="Комментарий стажёру (необязательно)" />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={score === null || busy}
          onClick={async () => {
            if (score === null) return;
            setBusy(true);
            try {
              await regradeInternTask(ws, task.id, score, review);
              toast.success(`Оценка изменена: ${score} из 10`);
              onDone();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Не удалось изменить оценку");
              setBusy(false);
            }
          }}
        >
          Сохранить
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Отмена
        </Button>
      </div>
    </div>
  );
}

function ManageRow({ ws, intern }: { ws: string; intern: Intern }) {
  async function run(action: Parameters<typeof manageIntern>[2], value?: string, done?: string) {
    try {
      await manageIntern(ws, intern.id, action, value);
      if (done) toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-[12px] text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">
        {intern.uid ? `Аккаунт: ${intern.accountEmail ?? intern.accountName ?? "привязан"}` : `Код: ${intern.code}`}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label="Ещё действия">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={async () => {
              const name = await promptDialog({ title: "Имя стажёра", defaultValue: intern.name, maxLength: 80, confirmLabel: "Сохранить" });
              if (name && name.trim() && name.trim() !== intern.name) await run("rename", name, "Имя изменено");
            }}
          >
            <Pencil className="h-4 w-4" />
            Переименовать
          </DropdownMenuItem>
          {intern.approvedAt ? (
            <DropdownMenuItem
              onSelect={async () => {
                const nick = await promptDialog({ title: "Ник стажёра", defaultValue: intern.nick ?? "", maxLength: 32, confirmLabel: "Сохранить" });
                if (!nick || !nick.trim() || nick.trim() === intern.nick) return;
                try {
                  await approveIntern(ws, intern.id, nick);
                  toast.success("Ник изменён");
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Не удалось");
                }
              }}
            >
              <Pencil className="h-4 w-4" />
              Сменить ник
            </DropdownMenuItem>
          ) : null}
          {intern.uid ? (
            <DropdownMenuItem
              onSelect={async () => {
                if (await copyText(internInviteText(intern.name, intern.code))) toast.success("Приглашение скопировано");
              }}
            >
              <Copy className="h-4 w-4" />
              Скопировать приглашение
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={async () => {
              const ok = await confirmDialog({
                title: "Выдать новый код?",
                description:
                  "Старый код перестанет работать, аккаунт стажёра отвяжется — он войдёт заново по новому коду. История заданий сохранится. Нужно, если вошли не тем аккаунтом.",
                confirmLabel: "Новый код",
              });
              if (ok) await run("reset", undefined, "Новый код готов — отправьте приглашение заново");
            }}
          >
            <KeyRound className="h-4 w-4" />
            Новый код
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={async () => {
              const ok = await confirmDialog({
                title: `В архив: ${intern.name}?`,
                description: "Кабинет стажёра закроется, открытое задание отменится. Вернуть можно из «Архива» внизу страницы.",
                confirmLabel: "В архив",
                destructive: true,
              });
              if (ok) await run("archive", undefined, "Стажёр в архиве");
            }}
          >
            <Archive className="h-4 w-4" />
            В архив
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => void confirmDeleteIntern(ws, intern)}
          >
            <Trash2 className="h-4 w-4" />
            Удалить совсем
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Удалить стажёра навсегда — с подтверждением. */
async function confirmDeleteIntern(ws: string, intern: Intern) {
  const ok = await confirmDialog({
    title: `Удалить ${internLabel(intern)} совсем?`,
    description:
      "Стажёр, его задания и оценки пропадут навсегда, кабинет закроется. Отменить нельзя." +
      (intern.promotedAt ? " Участником компании он останется — это удаляет только запись стажировки." : " Если нужно просто убрать из списка — выберите «В архив»."),
    confirmLabel: "Удалить навсегда",
    destructive: true,
  });
  if (!ok) return;
  try {
    await deleteIntern(ws, intern.id);
    toast.success("Стажёр удалён");
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Не удалось удалить");
  }
}

function ArchivedRow({ ws, intern }: { ws: string; intern: Intern }) {
  const avg = averageScore(intern.tasks);
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-2">
      <MemberAvatar id={intern.id} name={intern.name} className="h-7 w-7 opacity-70" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-muted-foreground">
          {internLabel(intern)}
          {intern.promotedAt ? (
            <span className="ml-2 inline-flex h-5 items-center rounded border border-success/40 bg-success/[0.12] px-1.5 text-[10px] font-medium text-success">
              В команде
            </span>
          ) : null}
        </p>
        <StageTrack tasks={intern.tasks} size="sm" />
      </div>
      {avg !== null ? <span className="font-mono text-sm tabular-nums text-muted-foreground">{avg}</span> : null}
      {intern.promotedAt ? null : <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          try {
            await manageIntern(ws, intern.id, "restore");
            toast.success(`${intern.name} снова в стажёрах`);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Не удалось вернуть");
          }
        }}
      >
        <RotateCcw className="h-4 w-4" />
        Вернуть
      </Button>}
      <Button variant="ghost" size="sm" className="text-muted-foreground" aria-label="Удалить совсем" onClick={() => void confirmDeleteIntern(ws, intern)}>
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------
// Общие инструкции.
// ---------------------------------------------------------------------

function GeneralEditor({ ws, data }: { ws: string; data: InternStaffData }) {
  const [text, setText] = useState(data.general);
  const [busy, setBusy] = useState(false);
  const savedRef = useRef(data.general);
  // Чужая правка пришла, а у меня нет несохранённого — подхватить.
  useEffect(() => {
    if (text === savedRef.current) setText(data.general);
    savedRef.current = data.general;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.general]);
  const dirty = text !== data.general;

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-sm text-muted-foreground">
        Это видят ВСЕ стажёры над своим заданием: правила, порядок работы, куда сдавать, полезные ссылки.
      </p>
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={16}
        maxLength={50000}
        placeholder={"Например:\n1. Рабочий день — с 10:00 до 18:00.\n2. Готовую работу загружайте на Google Диск и вставляйте ссылку в «Я закончил».\n3. Вопросы — ответственному в Telegram."}
        aria-label="Общие инструкции"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="min-h-11 sm:min-h-9"
          disabled={!dirty || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await saveInternGeneral(ws, text);
              savedRef.current = text;
              toast.success("Инструкции сохранены — стажёры уже их видят");
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Не удалось сохранить");
            } finally {
              setBusy(false);
            }
          }}
        >
          Сохранить
        </Button>
        {dirty ? (
          <Button variant="ghost" size="sm" onClick={() => setText(data.general)}>
            Отменить правку
          </Button>
        ) : null}
        <span className="ml-auto text-[12px] text-muted-foreground">
          {data.generalUpdatedAt ? `Обновлено ${formatDate(data.generalUpdatedAt, "d MMM, HH:mm")}` : "Ещё не заполнено"}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Библиотека заданий и инструкции этапов.
// ---------------------------------------------------------------------

const STAGE_VALUES = INTERN_STAGES.map((s) => s.key);

function LibraryTab({ ws, data }: { ws: string; data: InternStaffData }) {
  const [stage, setStage] = useUrlState<InternStage>("s", INTERN_STAGES[0].key, { values: STAGE_VALUES });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const list = data.templates.filter((t) => t.stage === stage);

  return (
    <div className="flex flex-col gap-3">
      <p className="px-1 text-sm text-muted-foreground">
        Готовые задания по этапам — при выдаче их выбирают одним нажатием. Инструкцию этапа видят все стажёры на заданиях этого
        этапа (памятка, промпты).
      </p>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="tablist" aria-label="Этап">
        {INTERN_STAGES.map((s) => {
          const count = data.templates.filter((t) => t.stage === s.key).length;
          return (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={stage === s.key}
              className={cn(pageChipClass(stage === s.key), "justify-center")}
              onClick={() => {
                setStage(s.key);
                setEditing(null);
              }}
            >
              {s.label}
              {count ? <span className="opacity-70">· {count}</span> : null}
            </button>
          );
        })}
      </div>

      <StageNoteEditor key={stage} ws={ws} stage={stage} text={data.stageNotes[stage]} />

      <section className="flex flex-col gap-2">
        <div className="flex items-center gap-2 px-1">
          <h2 className="flex-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Задания «{stageLabel(stage)}» · {list.length}
          </h2>
          <Button size="sm" variant="outline" onClick={() => setEditing("new")} disabled={editing === "new"}>
            <Plus className="h-4 w-4" />
            Задание
          </Button>
        </div>
        {editing === "new" ? (
          <TemplateForm
            ws={ws}
            initial={{ id: null, stage, title: "", scenario: "", instructions: "" }}
            onDone={() => setEditing(null)}
          />
        ) : null}
        {list.map((t) =>
          editing === t.id ? (
            <TemplateForm key={t.id} ws={ws} initial={t} onDone={() => setEditing(null)} />
          ) : (
            <TemplateRow key={t.id} ws={ws} template={t} onEdit={() => setEditing(t.id)} />
          )
        )}
        {!list.length && editing !== "new" ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">
            Для «{stageLabel(stage)}» заданий пока нет. Нажмите «+ Задание» и вставьте сценарий.
          </p>
        ) : null}
      </section>
    </div>
  );
}

function StageNoteEditor({ ws, stage, text }: { ws: string; stage: InternStage; text: string }) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState(false);
  const filled = text.trim() !== "";

  if (editing) {
    return (
      <div className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-primary/[0.04] p-3">
        <p className="text-sm font-medium">Инструкция этапа «{stageLabel(stage)}»</p>
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={14}
          maxLength={100000}
          placeholder={"Памятка, порядок работы, промпты этого этапа.\nСтрока с «## » — заголовок. Промпт — между строками ```, у него будет кнопка «Копировать»."}
          aria-label={`Инструкция этапа ${stageLabel(stage)}`}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11 sm:min-h-9"
            disabled={busy || draft === text}
            onClick={async () => {
              setBusy(true);
              try {
                await saveInternStageNote(ws, stage, draft);
                toast.success(`Инструкция «${stageLabel(stage)}» сохранена`);
                setEditing(false);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Не удалось сохранить");
              } finally {
                setBusy(false);
              }
            }}
          >
            Сохранить
          </Button>
          <Button
            variant="ghost"
            className="min-h-11 sm:min-h-9"
            onClick={() => {
              setDraft(text);
              setEditing(false);
            }}
          >
            Отмена
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          disabled={!filled}
        >
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180", !filled && "opacity-0")}
            aria-hidden
          />
          <span className="truncate">Инструкция этапа «{stageLabel(stage)}»</span>
          <span className="shrink-0 text-[12px] font-normal text-muted-foreground">
            {filled ? `· ${text.length.toLocaleString("ru")} зн.` : "· не заполнена"}
          </span>
        </button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setDraft(text);
            setEditing(true);
          }}
        >
          <Pencil className="h-3.5 w-3.5" />
          {filled ? "Изменить" : "Заполнить"}
        </Button>
      </div>
      {open && filled ? (
        <div className="max-h-[60vh] overflow-y-auto border-t border-border px-3 py-3">
          <InternText text={text} />
        </div>
      ) : null}
    </div>
  );
}

function TemplateRow({ ws, template, onEdit }: { ws: string; template: InternTemplate; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const firstLine = template.scenario.split(/\r?\n/).find((l) => l.trim()) ?? "";
  return (
    <article className="rounded-xl border border-border bg-card">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{template.title}</span>
          <span className="block truncate text-[12px] text-muted-foreground">{firstLine.replace(/^#+\s*/, "")}</span>
        </span>
      </button>
      {open ? (
        <div className="flex flex-col gap-3 border-t border-border px-3 py-3">
          <div className="max-h-[50vh] overflow-y-auto rounded-lg bg-muted/40 p-3">
            <Labeled label="Сценарий">
              <InternText text={template.scenario} />
            </Labeled>
            {template.instructions ? (
              <div className="mt-3">
                <Labeled label="Инструкция к заданию">
                  <InternText text={template.instructions} />
                </Labeled>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={onEdit}>
              <Pencil className="h-3.5 w-3.5" />
              Изменить
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Удалить «${template.title}»?`,
                  description: "Задание пропадёт из библиотеки. Уже выданные стажёрам задания не изменятся.",
                  confirmLabel: "Удалить",
                  destructive: true,
                });
                if (!ok) return;
                try {
                  await deleteInternTemplate(ws, template.id);
                  toast.success("Задание удалено из библиотеки");
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Не удалось удалить");
                }
              }}
            >
              Удалить
            </Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function TemplateForm({
  ws,
  initial,
  onDone,
}: {
  ws: string;
  initial: { id: string | null; stage: InternStage; title: string; scenario: string; instructions: string };
  onDone: () => void;
}) {
  const [stage, setStage] = useState<InternStage>(initial.stage);
  const [title, setTitle] = useState(initial.title);
  const [scenario, setScenario] = useState(initial.scenario);
  const [instructions, setInstructions] = useState(initial.instructions);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="flex flex-col gap-2.5 rounded-xl border border-primary/40 bg-primary/[0.04] p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim() || !scenario.trim() || busy) return;
        setBusy(true);
        try {
          await saveInternTemplate(ws, { id: initial.id, stage, title, scenario, instructions });
          toast.success(initial.id ? "Задание сохранено" : `Задание добавлено в «${stageLabel(stage)}»`);
          onDone();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось сохранить");
          setBusy(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
    >
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Название, например «Задание 1 — Наша история (2:30)»"
        maxLength={200}
        className="min-h-11 sm:min-h-9"
        aria-label="Название задания"
      />
      <StagePicker value={stage} onChange={setStage} suggested={null} tasks={[]} />
      <Textarea
        value={scenario}
        onChange={(e) => setScenario(e.target.value)}
        placeholder="Сценарий (ссылки можно вставлять; строка с «## » — заголовок)"
        rows={10}
        maxLength={100000}
        aria-label="Сценарий"
      />
      <Textarea
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
        placeholder="Инструкция к этому заданию (необязательно)"
        rows={3}
        maxLength={50000}
        aria-label="Инструкция к заданию"
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={!title.trim() || !scenario.trim() || busy}>
          Сохранить
        </Button>
        <Button type="button" variant="ghost" className="min-h-11 sm:min-h-9" onClick={onDone}>
          Отмена
        </Button>
      </div>
    </form>
  );
}
