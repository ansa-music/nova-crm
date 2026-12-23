import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  Archive,
  Check,
  ChevronDown,
  Copy,
  GraduationCap,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserCog,
  X,
} from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { GrokPickerShell } from "@/components/grok/GrokPeoplePicker";
import { InternLibrary } from "@/components/interns/InternLibrary";
import { StageTrack } from "@/components/interns/InternParts";
import { InternTaskList } from "@/components/interns/InternTaskList";
import { LongTextEditor } from "@/components/interns/TaskSheet";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useUrlState } from "@/hooks/useUrlState";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  INTERN_STATE_LABEL,
  addIntern,
  approveIntern,
  deleteIntern,
  internLabel,
  promoteIntern,
  averageScore,
  durationLabel,
  internInviteLink,
  internInviteText,
  internStateOf,
  manageIntern,
  nextStage,
  openTaskOf,
  saveInternGeneral,
  setInternMentor,
  sortInterns,
  stageLabel,
  useInternStaff,
  type Intern,
  type InternStaffData,
  type InternState,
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
  const [filter, setFilter] = useState<Filter>("all");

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
  const header = (
    <PageHeader
      className="mb-0"
      eyebrow="Команда"
      title="Стажёры"
      description="Даёте задания, проверяете, ставите оценку — лучших берёте в команду."
      actions={
        data && tab === "list" ? (
          <Button size="sm" className="min-h-11 sm:min-h-9" onClick={() => setAdding(true)} disabled={adding}>
            <Plus className="h-4 w-4" />
            Новый стажёр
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

  // Раскрытый стажёр из списка не пропадает: проверили работу — он уже не «ждёт
  // вас», но карточка должна остаться под рукой.
  const shown = active.filter((i) => matchesFilter(i, filter) || i.id === openId);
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
          Готовые задания · {data.templates.length}
        </button>
        <button type="button" role="tab" aria-selected={tab === "general"} className={pageChipClass(tab === "general")} onClick={() => setTab("general")}>
          Правила для всех
        </button>
      </div>

      {tab === "general" ? (
        <section className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            Это видит каждый стажёр в своём кабинете: порядок работы, куда сдавать, полезные ссылки.
            {data.generalUpdatedAt ? ` Обновлено ${formatDate(data.generalUpdatedAt, "d MMM, HH:mm")}.` : ""}
          </p>
          <LongTextEditor
            draftKey={`${ws}:general`}
            text={data.general}
            label="Правила для всех стажёров"
            placeholder={"Например:\n1. Рабочий день — с 10:00 до 18:00.\n2. Готовую работу загружайте на Google Диск.\n3. Вопросы — ответственному в Telegram."}
            maxLength={50000}
            onSave={async (value) => {
              await saveInternGeneral(ws, value);
              toast.success("Правила сохранены");
            }}
          />
        </section>
      ) : tab === "library" ? (
        <InternLibrary ws={ws} data={data} />
      ) : (
        <>
          <Summary interns={active} filter={filter} onFilter={setFilter} />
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
              <p className="mt-1 text-sm text-muted-foreground">Нажмите «Новый стажёр», впишите имя и отправьте ему ссылку.</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {shown.map((intern) => (
              <InternCard
                key={intern.id}
                ws={ws}
                intern={intern}
                open={openId === intern.id}
                focused={focusId === intern.id}
                onToggle={() => toggle(intern.id)}
                byUid={byUid}
                templates={data.templates}
              />
            ))}
          </div>

          {active.length > 0 && shown.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">Здесь никого нет.</p>
          ) : null}
          {active.length ? <PortalLine /> : null}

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
      return startOpen && window.localStorage.getItem(GUIDE_SEEN_KEY) !== "1";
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
    { title: "Добавьте стажёра", text: "Впишите имя и отправьте ему ссылку в Telegram или WhatsApp." },
    { title: "Подтвердите вход", text: "Стажёр вошёл — придёт уведомление. Дайте ему ник." },
    { title: "Дайте задания", text: "Можно сразу несколько: следующее выдастся само, когда вы оцените прошлое." },
    { title: "Проверьте работу", text: "Стажёр нажал «Я закончил» — поставьте оценку или верните на доработку." },
    { title: "Возьмите в команду", text: "Стажёр станет технарём, его стол создастся сразу сам." },
  ];
  return (
    <section className="rounded-lg border border-border bg-card">
      <button type="button" className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left" onClick={toggle} aria-expanded={open}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <GraduationCap className="h-4 w-4" aria-hidden />
        </span>
        <span className="flex-1 text-sm font-semibold">Как это работает</span>
        <span className="flex items-center gap-1 text-[12px] font-medium text-primary">
          {open ? "Скрыть" : "Открыть"}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open ? (
        <ol className="grid gap-1.5 border-t border-border px-3 pb-3 pt-2.5 sm:grid-cols-2">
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

type Filter = "all" | "you" | "waiting" | "working";

/** Кого показывает плитка: «ждут вас», «нужно задание», «работают». */
function matchesFilter(intern: Intern, filter: Filter): boolean {
  if (filter === "all") return true;
  const s = internStateOf(intern);
  if (filter === "you") return s === "review" || s === "confirm" || s === "done";
  if (filter === "waiting") return s === "waiting";
  return s === "working" || s === "returned";
}

function Summary({ interns, filter, onFilter }: { interns: Intern[]; filter: Filter; onFilter: (f: Filter) => void }) {
  if (!interns.length) return null;
  const cells: Array<{ key: Filter; label: string; tone?: string }> = [
    { key: "you", label: "Ждут вас", tone: "text-warning" },
    { key: "waiting", label: "Нужно задание", tone: "text-primary" },
    { key: "working", label: "Работают" },
  ];
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Показать">
      {cells.map((c) => {
        const count = interns.filter((i) => matchesFilter(i, c.key)).length;
        const on = filter === c.key;
        return (
          <button
            key={c.key}
            type="button"
            aria-pressed={on}
            onClick={() => onFilter(on ? "all" : c.key)}
            className={cn(
              "min-h-14 rounded-lg border px-3 py-2 text-left transition-colors",
              on ? "border-primary/40 bg-primary/12" : "border-border bg-card hover:bg-accent"
            )}
          >
            <span className={cn("block font-mono text-xl font-semibold tabular-nums leading-tight", count ? c.tone : "text-muted-foreground")}>{count}</span>
            <span className="block text-[12px] leading-tight text-muted-foreground">{c.label}</span>
          </button>
        );
      })}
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
    if (busy) return;
    if (!name.trim()) {
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const intern = await addIntern(ws, name);
      toast.success(`${intern.name}: стажёр добавлен — отправьте ему приглашение`);
      onDone(intern);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось добавить стажёра");
    } finally {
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
        if (e.key !== "Escape") return;
        e.preventDefault();
        onDone(null);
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
        <Button type="submit" disabled={busy} className="min-h-11 flex-1 sm:min-h-9 sm:flex-none">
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
  templates,
}: {
  ws: string;
  intern: Intern;
  open: boolean;
  /** Пришли по ссылке из уведомления (`?i=`) — прокрутить к карточке. */
  focused: boolean;
  onToggle: () => void;
  byUid: Map<string, WorkspaceMember>;
  templates: InternTemplate[];
}) {
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    const raf = window.requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: "start" }));
    return () => window.cancelAnimationFrame(raf);
  }, [focused]);
  const state = internStateOf(intern);
  const avg = averageScore(intern.tasks);
  const meta = stateMeta(intern, state);
  const primary =
    state === "confirm"
      ? "Подтвердить вход"
      : state === "review"
        ? "Проверить"
        : state === "waiting"
          ? "Дать задание"
          : state === "done"
            ? "Взять в команду"
            : state === "invited"
              ? "Отправить приглашение"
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
          <InternTaskList ws={ws} intern={intern} byUid={byUid} templates={templates} />
          {intern.approvedAt ? <PromoteBox ws={ws} intern={intern} /> : null}
          <ManageRow ws={ws} intern={intern} />
        </div>
      ) : null}
    </article>
  );
}

/** Подтвердить вход и дать ник. Ник сразу предложен по имени — чаще всего остаётся одно нажатие. */
function ApproveForm({ ws, intern }: { ws: string; intern: Intern }) {
  const [nick, setNick] = useState(intern.nick ?? intern.name.slice(0, 32));
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-warning/40 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (!nick.trim()) {
          setHint("Впишите ник — под ним стажёр будет в команде.");
          return;
        }
        setBusy(true);
        setHint(null);
        try {
          await approveIntern(ws, intern.id, nick);
          toast.success(`Вход подтверждён: ${nick.trim()}`);
        } catch (err) {
          setHint(err instanceof Error ? err.message : "Не удалось подтвердить");
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-sm">
        Вошёл аккаунт <span className="break-all font-medium">{intern.accountEmail ?? intern.accountName ?? "без почты"}</span>. Это {intern.name}? Дайте ник
        и подтвердите.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={nick}
          onChange={(e) => {
            setNick(e.target.value);
            setHint(null);
          }}
          placeholder="Ник стажёра"
          maxLength={32}
          className="min-h-11 sm:flex-1"
          aria-label="Ник стажёра"
        />
        <Button type="submit" className="min-h-11" disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
          Подтвердить вход
        </Button>
      </div>
      {hint ? (
        <p role="alert" className="text-[13px] font-medium text-warning">
          {hint}
        </p>
      ) : null}
      <p className="text-[12px] text-muted-foreground">Не тот человек — внизу карточки «⋯ → Новый код».</p>
    </form>
  );
}

/** «Взять в команду»: участник компании, роль «Технарь», ник стажёра, стол — сразу. */
function PromoteBox({ ws, intern }: { ws: string; intern: Intern }) {
  const navigate = useNavigate();
  const { role, seesAllDesks } = usePermissions();
  const [busy, setBusy] = useState(false);
  const label = internLabel(intern);
  const ready = nextStage(intern.tasks) === null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
      <p className="min-w-0 flex-1 basis-52 text-[13px] text-muted-foreground">
        {ready ? "Все этапы пройдены. " : ""}Станет технарём, стол создастся сразу.
      </p>
      <Button
        variant={ready ? "default" : "outline"}
        size="sm"
        className="min-h-11 sm:min-h-9"
        disabled={busy}
        onClick={async () => {
          const ok = await confirmDialog({
            title: `${label}: взять в команду?`,
            description: `Станет технарём, увидит заказы и сразу получит свой стол. Стажировка закроется, задания в очереди снимутся.`,
            confirmLabel: "Взять в команду",
          });
          if (!ok) return;
          setBusy(true);
          try {
            const res = await promoteIntern(ws, intern.id);
            const deskId = res.deskId;
            toast.success(`${res.nickLabel ?? label} в команде${deskId ? ", стол создан" : ""}`, {
              duration: 10_000,
              // Стол открывают те, кому он виден; ответственный-технарь — только свой.
              action: deskId && (role === "owner" || seesAllDesks) ? { label: "Открыть стол", onClick: () => navigate(`/page/${deskId}`) } : undefined,
            });
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Не удалось взять в команду");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <UserCog className="h-4 w-4" aria-hidden />}
        Взять в команду
      </Button>
    </div>
  );
}

function InviteBox({ intern }: { intern: Intern }) {
  const link = internInviteLink(intern.code);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
      <p className="text-sm">
        Отправьте ссылку стажёру. Он войдёт и увидит только свой кабинет — рабочий сайт ему закрыт.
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
