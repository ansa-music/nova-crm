import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  Clock,
  GraduationCap,
  HelpCircle,
  Link2,
  Loader2,
  LogOut,
  PartyPopper,
  Send,
  Sparkles,
  Star,
  Undo2,
  UserCheck,
  X,
} from "lucide-react";
import { AppBootScreen } from "@/components/common/AppBootScreen";
import { AppDialogHost } from "@/components/common/AppDialogHost";
import { LoginForm } from "@/components/auth/LoginForm";
import { InternText, JourneyMap, ScoreChip, TextWindow, countSections } from "@/components/interns/InternParts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { signOutUser, wasGoogleRedirectPending } from "@/firebase/auth";
import { AuthLayout } from "@/layouts/AuthLayout";
import {
  INTERN_STAGES,
  averageScore,
  fetchInternMe,
  joinIntern,
  nextStage,
  normalizeInternCode,
  openTaskOf,
  stageLabel,
  submitInternTask,
  type InternSeat,
  type InternTask,
} from "@/services/internService";
import { addOwnWorkspaceId } from "@/services/authService";
import { useAuthStore } from "@/store/authStore";
import { useBootstrapStore } from "@/store/bootstrapStore";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { pluralRu } from "@/utils/format";
import { clearInternDevice, markInternDevice } from "@/utils/internDevice";

/**
 * Кабинет стажёра — `/intern` (14.11.2026, раздел «Стажёры»).
 *
 * Отдельный вход: стажёр НЕ участник компании, рабочий сайт (столы, заказы,
 * клиенты, Telegram) ему не виден и правилами базы закрыт. Страница вне
 * каркаса приложения: ни меню, ни подписок Firestore, только функции
 * `intern_me / intern_join / intern_submit` в Supabase.
 *
 * Сделано «для чайника» (просьба: «стажёры обычно трудно понимают»): сверху
 * крупно «Что делать сейчас», под ним путь этапов, задание — три шага с
 * номерами и галочками (сценарий со сценами → промпты → ссылка),
 * подсказка «Как это работает» при первом входе и по кнопке «?». Новое
 * задание и оценка приходят сами (перечитка раз в 30 с на видимой вкладке).
 */

const POLL_MS = 30_000;
const CODE_KEY = "nova:intern-code";
const HELP_SEEN_KEY = "nova:intern-help-seen";

const LOGIN_COPY = {
  login: "Кабинет стажёра",
  loginHint: "Здесь будут ваши задания, сценарии, промпты и оценки.",
  signup: "Аккаунт стажёра",
  signupHint: "Создайте аккаунт, чтобы открыть кабинет стажёра.",
};

type MeState =
  | { kind: "loading" }
  | { kind: "ok"; seats: InternSeat[] }
  | { kind: "missing" }
  | { kind: "error"; message: string };

function readStoredCode(): string {
  try {
    return window.sessionStorage.getItem(CODE_KEY) ?? "";
  } catch {
    return "";
  }
}

function storeCode(code: string | null) {
  try {
    if (code) window.sessionStorage.setItem(CODE_KEY, code);
    else window.sessionStorage.removeItem(CODE_KEY);
  } catch {
    /* приватный режим */
  }
}

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string) {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    /* не страшно */
  }
}

export default function InternPortalPage() {
  const authResolved = useBootstrapStore((s) => s.authResolved);
  const user = useAuthStore((s) => s.firebaseUser);
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCode = normalizeInternCode(searchParams.get("code") ?? "");

  // Код из ссылки переживает вход (редирект Google) — в sessionStorage.
  useEffect(() => {
    if (urlCode) storeCode(urlCode);
  }, [urlCode]);

  useEffect(() => {
    document.title = "Кабинет стажёра";
  }, []);

  if (!authResolved || (!user && wasGoogleRedirectPending())) return <AppBootScreen phase="auth" />;

  if (!user) {
    const code = urlCode || readStoredCode();
    return (
      <AuthLayout>
        <div className="mb-6 rounded-lg border border-border bg-muted/30 p-3">
          <p className="mb-2 text-sm font-semibold">Как начать — 3 шага</p>
          <ol className="flex flex-col gap-1.5 text-sm">
            <MiniStep n={1}>Войдите через Google (или почту) — кнопка ниже.</MiniStep>
            <MiniStep n={2}>
              {code ? (
                <>
                  Код приглашения <span className="font-mono font-semibold tracking-[0.15em]">{code}</span> подставится сам.
                </>
              ) : (
                "Введите код приглашения от ответственного."
              )}
            </MiniStep>
            <MiniStep n={3}>Ответственный подтвердит вас — и появится первое задание.</MiniStep>
          </ol>
        </div>
        <LoginForm copy={LOGIN_COPY} />
        <p className="mt-6 text-center text-[12px] text-muted-foreground">Нет приглашения? Попросите ссылку у ответственного за стажёров.</p>
      </AuthLayout>
    );
  }

  return (
    <SignedIn
      uid={user.uid}
      email={user.email ?? ""}
      pendingCode={urlCode || readStoredCode()}
      clearCode={() => {
        storeCode(null);
        if (searchParams.has("code")) {
          const next = new URLSearchParams(searchParams);
          next.delete("code");
          setSearchParams(next, { replace: true });
        }
      }}
    />
  );
}

function MiniStep({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">{n}</span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

function SignedIn({ uid, email, pendingCode, clearCode }: { uid: string; email: string; pendingCode: string; clearCode: () => void }) {
  const [me, setMe] = useState<MeState>({ kind: "loading" });
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [helpOpen, setHelpOpen] = useState(() => !readFlag(HELP_SEEN_KEY));
  const triedCodeRef = useRef<string | null>(null);
  const knownTaskRef = useRef<string | null | undefined>(undefined);

  const load = useCallback(async () => {
    const res = await fetchInternMe();
    if (res.kind === "ok") {
      setMe(res);
      if (res.seats.some((s) => !s.archived)) markInternDevice();
    } else if (res.kind === "missing") {
      setMe(res);
    } else {
      setMe((prev) => (prev.kind === "ok" ? prev : res));
    }
  }, []);

  const join = useCallback(
    async (code: string) => {
      setJoining(true);
      setJoinError(null);
      try {
        const res = await joinIntern(code);
        if (res.ok) {
          clearCode();
          await load();
          toast.success("Готово — вы в кабинете стажёра");
        } else {
          setJoinError(res.message);
        }
      } finally {
        setJoining(false);
      }
    },
    [clearCode, load]
  );

  // Первое чтение + код из ссылки (один раз на код).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (pendingCode && triedCodeRef.current !== pendingCode) {
        triedCodeRef.current = pendingCode;
        await join(pendingCode);
      }
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  // Новое задание и оценка — сами: опрос на видимой вкладке и при возврате.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const timer = window.setInterval(() => {
      if (visible()) void load();
    }, POLL_MS);
    const onBack = () => {
      if (visible()) void load();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [load]);

  const seats = me.kind === "ok" ? me.seats : [];
  const activeSeats = seats.filter((s) => !s.archived);
  const [seatId, setSeatId] = useState<string | null>(null);
  const seat = activeSeats.find((s) => s.internId === seatId) ?? activeSeats[0] ?? null;

  // Пришло новое задание (или вернули на доработку) — сказать.
  const openTask = seat ? openTaskOf(seat.tasks) : null;
  const taskSignal = openTask ? `${openTask.id}:${openTask.status}:${openTask.returns}` : null;
  useEffect(() => {
    if (me.kind !== "ok") return;
    const prev = knownTaskRef.current;
    knownTaskRef.current = taskSignal;
    if (prev === undefined || prev === taskSignal || !openTask || openTask.status !== "active") return;
    toast.success(openTask.returns > 0 && prev?.startsWith(openTask.id) ? "Задание вернули на доработку" : `Новое задание: ${stageLabel(openTask.stage)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskSignal, me.kind]);
  useEffect(() => {
    document.title = openTask?.status === "active" ? `● ${stageLabel(openTask.stage)} — Кабинет стажёра` : "Кабинет стажёра";
  }, [openTask?.status, openTask?.stage]);

  const closeHelp = () => {
    writeFlag(HELP_SEEN_KEY);
    setHelpOpen(false);
  };

  return (
    <div className="min-h-[100dvh] bg-background">
      <AppDialogHost />
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <GraduationCap className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">Кабинет стажёра{seat?.workspaceName ? ` · ${seat.workspaceName}` : ""}</p>
            <p className="truncate text-[11px] text-muted-foreground">{seat ? seat.nick || seat.name : email}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setHelpOpen((v) => !v)} aria-label="Как это работает" className="text-muted-foreground">
            <HelpCircle className="h-4 w-4" />
            <span className="hidden sm:inline">Как это работает</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void signOutUser()} aria-label="Выйти" className="text-muted-foreground">
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Выйти</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex max-w-2xl flex-col gap-3 px-4 py-4 pb-28">
        {helpOpen && me.kind === "ok" && seats.length > 0 ? <HowItWorks onClose={closeHelp} /> : null}

        {me.kind === "loading" || joining ? (
          <>
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-48 rounded-xl" />
          </>
        ) : me.kind === "missing" ? (
          <Alert tone="warning" title="Кабинет стажёров ещё не включён">
            Попросите ответственного обновить сайт и зайдите позже.
          </Alert>
        ) : me.kind === "error" ? (
          <Alert
            tone="error"
            title="Не удалось открыть кабинет"
            action={
              <Button size="sm" variant="outline" onClick={() => void load()}>
                Повторить
              </Button>
            }
          >
            {me.message}
          </Alert>
        ) : !seat && seats.some((s) => s.promoted) ? (
          <PromotedBox uid={uid} seat={seats.find((s) => s.promoted)!} />
        ) : !seat ? (
          <JoinBox
            email={email}
            archivedName={seats.find((s) => s.archived)?.workspaceName ?? (seats.length ? "" : null)}
            error={joinError}
            busy={joining}
            initialCode={pendingCode}
            onJoin={(code) => void join(code)}
          />
        ) : (
          <>
            {activeSeats.length > 1 ? (
              <div className="flex flex-wrap gap-1.5">
                {activeSeats.map((s) => (
                  <button
                    key={s.internId}
                    type="button"
                    onClick={() => setSeatId(s.internId)}
                    className={cn(
                      "chip inline-flex h-8 items-center rounded-md border px-2.5 text-[12px] font-medium",
                      s.internId === seat.internId ? "border-primary/30 bg-primary/[0.12] text-primary" : "border-border text-muted-foreground"
                    )}
                  >
                    {s.workspaceName || "Компания"}
                  </button>
                ))}
              </div>
            ) : null}
            <Cabinet seat={seat} onChanged={load} />
          </>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------
// «Как это работает» — при первом входе и по кнопке «?».
// ---------------------------------------------------------------------

function HowItWorks({ onClose }: { onClose: () => void }) {
  const stages = INTERN_STAGES.map((s) => s.label).join(" → ");
  const items: Array<{ icon: ReactNode; title: string; text: string }> = [
    { icon: <UserCheck className="h-4 w-4" />, title: "Подтверждение", text: "Ответственный проверяет, что это вы, и даёт вам ник." },
    { icon: <BookOpen className="h-4 w-4" />, title: "Задание", text: "Приходит сюда само: что снять и готовые промпты." },
    { icon: <Clapperboard className="h-4 w-4" />, title: "Работа", text: "Делаете ролик, отмечаете готовые сцены, вставляете ссылку и жмёте «Я закончил»." },
    { icon: <Star className="h-4 w-4" />, title: "Оценка", text: "Ответственный ставит от 1 до 10 или просит доработать." },
  ];
  return (
    <section className="relative rounded-xl border border-border bg-card p-4">
      <button
        type="button"
        onClick={onClose}
        className="absolute right-1 top-1 inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
        aria-label="Закрыть"
      >
        <X className="h-4 w-4" />
      </button>
      <p className="pr-8 text-base font-semibold">Как это работает</p>
      <p className="mt-0.5 text-[13px] text-muted-foreground">
        Этапы идут по очереди: {stages}. Прошли все — вас берут в команду.
      </p>
      <ol className="mt-3 grid gap-2 sm:grid-cols-2">
        {items.map((item, i) => (
          <li key={item.title} className="flex gap-2.5 rounded-lg border border-border/70 bg-background/60 p-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">{item.icon}</span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">
                {i + 1}. {item.title}
              </span>
              <span className="block text-[13px] leading-5 text-muted-foreground">{item.text}</span>
            </span>
          </li>
        ))}
      </ol>
      <Button size="sm" className="mt-3 min-h-10" onClick={onClose}>
        Понятно
      </Button>
    </section>
  );
}

// ---------------------------------------------------------------------
// Кабинет.
// ---------------------------------------------------------------------

type Tone = "primary" | "warning" | "success" | "muted";

const TONE_BOX: Record<Tone, string> = {
  primary: "border-primary/40 bg-primary/[0.06]",
  warning: "border-warning/50 bg-warning/[0.06]",
  success: "border-success/40 bg-success/[0.06]",
  muted: "border-border bg-card",
};

const TONE_ICON: Record<Tone, string> = {
  primary: "bg-primary text-primary-foreground",
  warning: "bg-warning text-white",
  success: "bg-success text-white",
  muted: "bg-muted text-muted-foreground",
};

/** Крупная карточка «Что делать сейчас» — одно предложение, без догадок. */
function NowCard({ tone, icon, kicker, title, text, children }: { tone: Tone; icon: ReactNode; kicker: string; title: string; text?: ReactNode; children?: ReactNode }) {
  return (
    <section className={cn("rounded-2xl border p-4", TONE_BOX[tone])}>
      <div className="flex items-start gap-3">
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", TONE_ICON[tone])}>{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{kicker}</p>
          <h1 className="mt-0.5 text-lg font-semibold leading-snug">{title}</h1>
          {text ? <div className="mt-1 text-sm leading-6 text-muted-foreground">{text}</div> : null}
        </div>
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </section>
  );
}

function Cabinet({ seat, onChanged }: { seat: InternSeat; onChanged: () => Promise<void> }) {
  const open = openTaskOf(seat.tasks);
  const graded = seat.tasks.filter((t) => t.status === "graded");
  const lastGraded = graded[graded.length - 1] ?? null;
  const avg = averageScore(seat.tasks);
  const allDone = nextStage(seat.tasks) === null;
  const stageIndex = open ? INTERN_STAGES.findIndex((s) => s.key === open.stage) + 1 : 0;

  let now: ReactNode;
  if (!seat.approved) {
    now = (
      <NowCard
        tone="warning"
        icon={<Clock className="h-5 w-5" />}
        kicker="Сейчас"
        title="Ждём, пока ответственный подтвердит вас"
        text="Он проверит, что это вы, и даст вам ник. Потом здесь само появится первое задание — страницу обновлять не нужно."
      >
        <ol className="flex flex-col gap-1.5 text-sm">
          <ProgressRow done label="Вы вошли по приглашению" />
          <ProgressRow current label="Ответственный подтверждает и даёт ник" />
          <ProgressRow label="Первое задание" />
        </ol>
      </NowCard>
    );
  } else if (open?.status === "active") {
    now = open.returnNote ? (
      <NowCard
        tone="warning"
        icon={<Undo2 className="h-5 w-5" />}
        kicker={`Этап ${stageIndex} из ${INTERN_STAGES.length} · «${stageLabel(open.stage)}»`}
        title="Нужно доработать задание"
        text={
          <>
            <span className="font-medium text-foreground">Ответственный пишет:</span>
            <InternText text={open.returnNote} className="mt-1 max-h-[30dvh] overflow-y-auto rounded-lg border border-warning/30 bg-background/60 px-3 py-2 text-foreground" />
            <span className="mt-1 block">Исправьте ролик, вставьте новую ссылку и нажмите «Я закончил».</span>
          </>
        }
      />
    ) : (
      <NowCard
        tone="primary"
        icon={<Clapperboard className="h-5 w-5" />}
        kicker={`Этап ${stageIndex} из ${INTERN_STAGES.length} · выдано ${timeAgo(open.issuedAt)}`}
        title={`Ваше задание: «${stageLabel(open.stage)}»`}
        text={
          seat.queued > 0
            ? `Идите по шагам ниже. Дальше вас ждёт ещё ${seat.queued} ${pluralRu(seat.queued, ["задание", "задания", "заданий"])}.`
            : "Идите по шагам ниже. Закончите — нажмите «Я закончил» внизу экрана."
        }
      />
    );
  } else if (open?.status === "submitted") {
    now = (
      <NowCard
        tone="success"
        icon={<CheckCircle2 className="h-5 w-5" />}
        kicker={`Отправлено ${open.submittedAt ? timeAgo(open.submittedAt) : ""}`}
        title="Готово! Ждём оценку"
        text="Ответственный получил уведомление и проверит работу. Оценка появится здесь сама."
      />
    );
  } else if (allDone && lastGraded) {
    now = (
      <NowCard
        tone="success"
        icon={<PartyPopper className="h-5 w-5" />}
        kicker="Все этапы пройдены"
        title={avg !== null ? `Средний балл — ${avg}` : "Стажировка пройдена"}
        text="Отличная работа! Ответственный решит, брать ли вас в команду. Если будет ещё задание — оно появится здесь."
      />
    );
  } else if (lastGraded && lastGraded.score !== null) {
    now = (
      <NowCard
        tone="success"
        icon={<Star className="h-5 w-5" />}
        kicker={`Оценка за «${stageLabel(lastGraded.stage)}»`}
        title={`${lastGraded.score} из 10 — ${scoreWords(lastGraded.score)}`}
        text={
          <>
            {lastGraded.review ? <InternText text={lastGraded.review} className="mb-1 text-foreground" /> : null}
            Ждите следующее задание — оно появится здесь само.
          </>
        }
      />
    );
  } else {
    now = (
      <NowCard
        tone="muted"
        icon={<Clock className="h-5 w-5" />}
        kicker="Сейчас"
        title="Ждём первое задание"
        text="Ответственный уже подтвердил вас. Задание появится здесь само. Пока откройте «Памятку» внизу и прочитайте её."
      />
    );
  }

  return (
    <>
      {now}
      {seat.approved ? (
        <section className="rounded-xl border border-border bg-card px-2 pb-1 pt-3">
          <JourneyMap tasks={seat.tasks} />
        </section>
      ) : null}
      {open?.status === "active" ? <TaskSteps key={`${open.id}:${open.returns}`} seat={seat} task={open} onChanged={onChanged} /> : null}
      {open?.status === "submitted" ? <SubmittedTask task={open} /> : null}
      <GuideBlock text={seat.general} updatedAt={seat.generalUpdatedAt} defaultOpen={!seat.approved || !open} />
      <HistoryBlock tasks={graded} />
    </>
  );
}

/** Оценка словами: число без слов новички читают как приговор. */
function scoreWords(score: number): string {
  if (score >= 9) return "отлично!";
  if (score >= 7) return "хорошая работа";
  if (score >= 5) return "неплохо, есть куда расти";
  return "разберите ошибки и попробуйте ещё";
}

function ProgressRow({ label, done = false, current = false }: { label: string; done?: boolean; current?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <span
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
          done ? "border-success bg-success text-white" : current ? "border-warning bg-warning/20" : "border-border"
        )}
      >
        {done ? <Check className="h-3 w-3" aria-hidden /> : current ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warning" /> : null}
      </span>
      <span className={cn(done ? "text-foreground" : current ? "font-medium text-foreground" : "text-muted-foreground")}>{label}</span>
    </li>
  );
}

// ---------------------------------------------------------------------
// Задание по шагам.
// ---------------------------------------------------------------------

function stepAnchor(n: number) {
  return `intern-step-${n}`;
}

/** Один шаг: номер (или галочка), заголовок, подсказка, раскрываемое тело. */
function StepCard({
  n,
  icon,
  title,
  hint,
  done,
  open,
  onToggle,
  children,
  highlight = false,
}: {
  n: number;
  icon: ReactNode;
  title: string;
  hint?: string;
  done: boolean;
  open?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
  highlight?: boolean;
}) {
  const anchorId = stepAnchor(n);
  const collapsible = Boolean(onToggle);
  const head = (
    <>
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold",
          done ? "border-success bg-success text-white" : highlight ? "border-primary bg-primary text-primary-foreground" : "border-primary/40 text-primary"
        )}
      >
        {done ? <Check className="h-4 w-4" aria-hidden /> : n}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5 text-[15px] font-semibold">
          <span className="text-muted-foreground">{icon}</span>
          {title}
        </span>
        {hint ? <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground">{hint}</span> : null}
      </span>
      {collapsible ? (
        <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-primary">
          {open ? "Скрыть" : "Открыть"}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      ) : null}
    </>
  );
  return (
    <li id={anchorId} className={cn("scroll-mt-16 rounded-xl border bg-card", highlight ? "border-primary/50" : "border-border")}>
      {collapsible ? (
        <button type="button" className="flex w-full items-start gap-3 p-3" onClick={onToggle} aria-expanded={open}>
          {head}
        </button>
      ) : (
        <div className="flex items-start gap-3 p-3">{head}</div>
      )}
      {children && (!collapsible || open) ? <div className="border-t border-border px-3 pb-3 pt-3">{children}</div> : null}
    </li>
  );
}

/** Что стажёр уже сделал по заданию: переживает перезагрузку и закрытую вкладку. */
interface TaskProgress {
  link: string;
  note: string;
  scenes: number[];
  read: boolean;
}

function progressKey(task: InternTask) {
  return `nova:intern-progress:${task.id}`;
}

function readProgress(task: InternTask): TaskProgress {
  const empty: TaskProgress = { link: "", note: "", scenes: [], read: false };
  try {
    const raw = window.localStorage.getItem(progressKey(task));
    const v = raw ? (JSON.parse(raw) as Partial<TaskProgress>) : null;
    if (!v) return empty;
    return {
      link: typeof v.link === "string" ? v.link : "",
      note: typeof v.note === "string" ? v.note : "",
      scenes: Array.isArray(v.scenes) ? v.scenes.filter((n): n is number => typeof n === "number") : [],
      read: v.read === true,
    };
  } catch {
    return empty;
  }
}

function writeProgress(task: InternTask, value: TaskProgress | null) {
  try {
    if (value) window.localStorage.setItem(progressKey(task), JSON.stringify(value));
    else window.localStorage.removeItem(progressKey(task));
  } catch {
    /* приватный режим — работаем без памяти */
  }
}

/**
 * Три шага вместо пяти (13.12.2026): что снять → промпты → сдать работу. У
 * каждой сцены — «Отметить», сверху видно, сколько готово; ссылка и
 * комментарий не теряются при перезагрузке.
 */
function TaskSteps({ seat, task, onChanged }: { seat: InternSeat; task: InternTask; onChanged: () => Promise<void> }) {
  // Ни один шаг не раскрыт сам: раскрытый сценарий на 24 сцены закрывал весь
  // экран, и стажёр не находил остальные шаги и кнопку.
  const [openStep, setOpenStep] = useState<"read" | "prompts" | null>(null);
  const [progress, setProgress] = useState<TaskProgress>(() => readProgress(task));
  const [busy, setBusy] = useState(false);
  const [linkHelp, setLinkHelp] = useState(false);
  const [nudged, setNudged] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const patch = (p: Partial<TaskProgress>) => setProgress((cur) => ({ ...cur, ...p }));
  useEffect(() => writeProgress(task, progress), [progress, task]);

  // «drive.google.com/…» без https:// — вставляют часто; дописываем сами.
  const typed = progress.link.trim();
  const link = typed && !/^[a-z]+:\/\//i.test(typed) && /^[^\s/]+\.[^\s]+$/.test(typed) ? `https://${typed}` : typed;
  const linkOk = /^https?:\/\/\S+$/i.test(link);
  const linkBad = link !== "" && !linkOk;
  const stageNote = seat.stageNotes[task.stage]?.trim() ?? "";
  const scenes = countSections(task.scenario);
  const doneScenes = new Set(progress.scenes);
  const doneCount = Math.min(doneScenes.size, scenes);
  const submitStep = stageNote ? 3 : 2;

  function toggle(step: "read" | "prompts", n: number) {
    const opening = openStep !== step;
    setOpenStep(opening ? step : null);
    // Раскрыли — шапку шага наверх, чтобы окошко с текстом было целиком на экране.
    if (opening) {
      window.requestAnimationFrame(() => document.getElementById(stepAnchor(n))?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
    if (step === "read" && !progress.read) patch({ read: true });
  }

  async function submit() {
    const left = scenes - doneCount;
    const ok = await confirmDialog({
      title: "Отправить работу на проверку?",
      description: [
        "Ответственный получит уведомление.",
        linkOk ? "" : "Ссылки нет — он не увидит ролик. Лучше вставить её.",
        doneCount > 0 && left > 0 ? `Не отмечено сцен: ${left}.` : "",
        "После отправки изменить нельзя.",
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: "Да, отправить",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await submitInternTask(seat.workspaceId, task.id, link, progress.note);
      writeProgress(task, null);
      toast.success("Отправлено! Ждите оценку.");
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось отправить");
    } finally {
      setBusy(false);
    }
  }

  /** Кнопка внизу: нет ссылки — сначала показать поле ссылки (второе нажатие отправит и без неё). */
  function finish() {
    if (linkBad || (!linkOk && !nudged)) {
      setNudged(true);
      const input = linkRef.current;
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => input?.focus({ preventScroll: true }), 400);
      return;
    }
    void submit();
  }

  return (
    <section className="flex flex-col gap-2">
      {scenes > 1 ? (
        <div className="flex items-center gap-3 px-1">
          <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-success transition-[width] duration-300" style={{ width: `${(doneCount / scenes) * 100}%` }} />
          </div>
          <span className="shrink-0 text-[13px] text-muted-foreground">
            Готово сцен: <span className="font-mono font-medium text-foreground">{doneCount}</span> из {scenes}
          </span>
        </div>
      ) : null}
      <ol className="flex flex-col gap-2">
        <StepCard
          n={1}
          icon={<BookOpen className="h-4 w-4" />}
          title="Прочитайте задание и сделайте ролик"
          hint={
            scenes
              ? `${scenes} ${pluralRu(scenes, ["сцена", "сцены", "сцен"])}. Сделали сцену — нажмите «Отметить».`
              : "Здесь написано, что должно быть в ролике."
          }
          done={scenes > 1 ? doneCount >= scenes : progress.read}
          open={openStep === "read"}
          onToggle={() => toggle("read", 1)}
          highlight={!progress.read}
        >
          <TextWindow tall>
            {task.instructions ? (
              <div className="mb-3 rounded-lg border border-primary/30 bg-primary/[0.05] px-3 py-2">
                <p className="mb-1 text-[13px] font-semibold text-primary">Обратите внимание</p>
                <InternText text={task.instructions} />
              </div>
            ) : null}
            <InternText
              text={task.scenario}
              checks={
                scenes > 1
                  ? {
                      done: doneScenes,
                      onToggle: (i) =>
                        setProgress((cur) => ({
                          ...cur,
                          scenes: cur.scenes.includes(i) ? cur.scenes.filter((x) => x !== i) : [...cur.scenes, i],
                        })),
                    }
                  : undefined
              }
            />
          </TextWindow>
          <CollapseLink onClick={() => toggle("read", 1)} />
        </StepCard>

        {stageNote ? (
          <StepCard
            n={2}
            icon={<Sparkles className="h-4 w-4" />}
            title="Возьмите готовые промпты"
            hint="«Копировать» — и вставьте в генератор."
            done={false}
            open={openStep === "prompts"}
            onToggle={() => toggle("prompts", 2)}
          >
            <TextWindow tall>
              <InternText text={stageNote} />
            </TextWindow>
            <CollapseLink onClick={() => toggle("prompts", 2)} />
          </StepCard>
        ) : null}

        <StepCard
          n={submitStep}
          icon={<Link2 className="h-4 w-4" />}
          title="Вставьте ссылку на готовый ролик"
          hint="По ней ответственный посмотрит вашу работу."
          done={linkOk}
          highlight={nudged && !linkOk}
        >
          <div className="flex flex-col gap-2">
            <Input
              ref={linkRef}
              value={progress.link}
              onChange={(e) => patch({ link: e.target.value })}
              placeholder="https://drive.google.com/…"
              inputMode="url"
              maxLength={1000}
              className="min-h-11"
              aria-label="Ссылка на готовый ролик"
            />
            {linkBad ? <p className="text-[13px] text-destructive">Это не похоже на ссылку. Скопируйте её целиком.</p> : null}
            {nudged && !linkOk && !linkBad ? (
              <p className="rounded-md bg-warning/15 px-2.5 py-1.5 text-[13px] font-medium">
                Вставьте ссылку и снова нажмите «Я закончил». Ссылки нет — просто нажмите ещё раз.
              </p>
            ) : null}
            <button
              type="button"
              className="min-h-9 self-start text-[13px] font-medium text-primary hover:underline"
              onClick={() => setLinkHelp((v) => !v)}
              aria-expanded={linkHelp}
            >
              {linkHelp ? "Скрыть подсказку" : "Как получить ссылку?"}
            </button>
            {linkHelp ? (
              <ol className="flex flex-col gap-1 rounded-lg bg-muted/40 p-3 text-[13px]">
                <MiniStep n={1}>Загрузите ролик на Google Диск.</MiniStep>
                <MiniStep n={2}>Нажмите на файл правой кнопкой → «Поделиться».</MiniStep>
                <MiniStep n={3}>Выберите «Все, у кого есть ссылка».</MiniStep>
                <MiniStep n={4}>Нажмите «Копировать ссылку» и вставьте её сюда.</MiniStep>
              </ol>
            ) : null}
            <Textarea
              value={progress.note}
              onChange={(e) => patch({ note: e.target.value })}
              placeholder="Комментарий: что получилось, что было трудно (необязательно)"
              rows={2}
              maxLength={4000}
              aria-label="Комментарий ответственному"
            />
          </div>
        </StepCard>
      </ol>

      {/* Главная кнопка — всегда на экране, сколько бы текста ни было выше. */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto max-w-2xl px-4 py-2.5">
          <Button size="lg" className="min-h-12 w-full text-base" disabled={busy} onClick={finish}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {busy ? "Отправляю…" : "Я закончил"}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** «Свернуть» под окошком текста — закрыть шаг, не возвращаясь к его шапке. */
function CollapseLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="mt-2 flex min-h-9 items-center gap-1 text-[13px] font-medium text-primary hover:underline" onClick={onClick}>
      <ChevronDown className="h-4 w-4 rotate-180" aria-hidden />
      Свернуть
    </button>
  );
}

function SubmittedTask({ task }: { task: InternTask }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border border-border bg-card">
      <button type="button" className="flex w-full items-center gap-2 px-3 py-3 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden />
        <span className="flex-1 text-sm font-medium">Отправленное задание «{stageLabel(task.stage)}»</span>
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div className="flex flex-col gap-2 border-t border-border px-3 py-3">
          {task.submitLink ? (
            <a href={task.submitLink} target="_blank" rel="noopener noreferrer" className="break-all text-sm text-primary underline underline-offset-2">
              {task.submitLink}
            </a>
          ) : null}
          <TextWindow>
            <InternText text={task.scenario} />
          </TextWindow>
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------
// Памятка, оценки, вход по коду, «взяли в команду».
// ---------------------------------------------------------------------

function GuideBlock({ text, updatedAt, defaultOpen }: { text: string; updatedAt: number | null; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  if (!text.trim()) return null;
  return (
    <section className="rounded-xl border border-border bg-card">
      <button type="button" className="flex w-full items-center gap-3 px-3 py-3 text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <BookOpen className="h-4 w-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">Памятка и правила</span>
          <span className="block text-[13px] text-muted-foreground">
            Как устроена стажировка и как писать промпты{updatedAt ? ` · обновлено ${formatDate(updatedAt, "d MMM")}` : ""}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-primary">
          {open ? "Скрыть" : "Открыть"}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open ? (
        <div className="border-t border-border px-3 py-3">
          <TextWindow tall>
            <InternText text={text} />
          </TextWindow>
          <CollapseLink onClick={() => setOpen(false)} />
        </div>
      ) : null}
    </section>
  );
}

function HistoryBlock({ tasks }: { tasks: InternTask[] }) {
  if (!tasks.length) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="px-1 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">Мои оценки</h2>
      {[...tasks].reverse().map((t) => (
        <div key={t.id} className="flex items-start gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5">
          {t.score !== null ? <ScoreChip score={t.score} className="h-8 min-w-8 text-sm" /> : null}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {stageLabel(t.stage)}
              <span className="ml-2 text-[12px] font-normal text-muted-foreground">{t.gradedAt ? formatDate(t.gradedAt, "d MMM") : ""}</span>
            </p>
            {t.review ? <InternText text={t.review} className="text-[13px] text-muted-foreground" /> : null}
          </div>
        </div>
      ))}
    </section>
  );
}

/** Стажёра взяли в команду — один шаг до рабочего кабинета. */
function PromotedBox({ uid, seat }: { uid: string; seat: InternSeat }) {
  const [busy, setBusy] = useState(false);
  return (
    <NowCard
      tone="success"
      icon={<PartyPopper className="h-5 w-5" />}
      kicker="Стажировка пройдена"
      title="Вас взяли в команду!"
      text={
        <>
          Теперь вы «Технарь»{seat.nick ? ` с ником «${seat.nick}»` : ""}
          {seat.workspaceName ? ` в ${seat.workspaceName}` : ""}. Ваш стол уже создан — заказы будут приходить прямо в него.
        </>
      }
    >
      <Button
        size="lg"
        className="min-h-12 w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await addOwnWorkspaceId(uid, seat.workspaceId);
            clearInternDevice();
            window.location.assign("/");
          } catch {
            toast.error("Не удалось открыть рабочий кабинет — попробуйте ещё раз");
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Открыть мой стол
      </Button>
    </NowCard>
  );
}

function JoinBox({
  email,
  archivedName,
  error,
  busy,
  initialCode,
  onJoin,
}: {
  email: string;
  /** null — записей нет вовсе; строка — была стажировка, её закрыли. */
  archivedName: string | null;
  error: string | null;
  busy: boolean;
  initialCode: string;
  onJoin: (code: string) => void;
}) {
  const [code, setCode] = useState(initialCode);
  const clean = normalizeInternCode(code);
  return (
    <div className="mx-auto mt-4 flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-border bg-card p-5">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
        <GraduationCap className="h-5 w-5" aria-hidden />
      </span>
      {archivedName !== null ? (
        <Alert tone="info" title="Стажировка закрыта">
          Ответственный убрал вас из стажёров{archivedName ? ` (${archivedName})` : ""}. Если это ошибка — попросите новое приглашение.
        </Alert>
      ) : null}
      <div>
        <h1 className="text-lg font-semibold">Введите код приглашения</h1>
        <p className="mt-1 text-sm text-muted-foreground">8 букв и цифр — их присылает ответственный за стажёров вместе со ссылкой.</p>
      </div>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (clean.length === 8 && !busy) onJoin(clean);
        }}
      >
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Например, K7MP2QXA"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={20}
          className="min-h-12 text-center font-mono text-lg tracking-[0.2em]"
          aria-label="Код приглашения"
        />
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button type="submit" size="lg" className="min-h-12" disabled={clean.length !== 8 || busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Войти в кабинет
        </Button>
      </form>
      <p className="text-[12px] text-muted-foreground">Вы вошли как {email || "без почты"}. Не тот аккаунт — нажмите «Выйти» вверху.</p>
    </div>
  );
}
