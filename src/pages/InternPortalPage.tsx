import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { CheckCircle2, ChevronDown, Clock, GraduationCap, Loader2, LogOut, Send } from "lucide-react";
import { AppBootScreen } from "@/components/common/AppBootScreen";
import { AppDialogHost } from "@/components/common/AppDialogHost";
import { LoginForm } from "@/components/auth/LoginForm";
import { InternText, ScoreChip, StageTrack } from "@/components/interns/InternParts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { signOutUser, wasGoogleRedirectPending } from "@/firebase/auth";
import { AuthLayout } from "@/layouts/AuthLayout";
import {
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
import { useAuthStore } from "@/store/authStore";
import { useBootstrapStore } from "@/store/bootstrapStore";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { clearInternDevice, markInternDevice } from "@/utils/internDevice";
import { addOwnWorkspaceId } from "@/services/authService";

/**
 * Кабинет стажёра — `/intern` (14.11.2026, раздел «Стажёры»).
 *
 * Отдельный вход: стажёр НЕ участник компании, рабочий сайт (столы, заказы,
 * клиенты, Telegram) ему не виден и правилами базы закрыт. Страница вне
 * каркаса приложения: ни меню, ни подписок Firestore, только функции
 * `intern_me / intern_join / intern_submit` в Supabase.
 *
 * Одна главная кнопка: «Я закончил — отправить на проверку». Новое задание и
 * оценка приходят сами (перечитка раз в 30 с на видимой вкладке и при возврате
 * на неё).
 */

const POLL_MS = 30_000;
const CODE_KEY = "nova:intern-code";
const GENERAL_OPEN_KEY = "nova:intern-general-open";

const LOGIN_COPY = {
  login: "Кабинет стажёра",
  loginHint: "Войдите своим аккаунтом — задания, сценарии, инструкции и оценки будут здесь.",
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
        {code ? (
          <div className="mb-6 rounded-md border border-primary/30 bg-primary/[0.06] px-3 py-2 text-sm">
            Код приглашения <span className="font-mono font-semibold tracking-[0.15em]">{code}</span> подставится сам после входа.
          </div>
        ) : null}
        <LoginForm copy={LOGIN_COPY} />
        <p className="mt-6 text-center text-[12px] text-muted-foreground">
          Нет приглашения? Попросите ссылку у ответственного за стажёров.
        </p>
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

function SignedIn({ uid, email, pendingCode, clearCode }: { uid: string; email: string; pendingCode: string; clearCode: () => void }) {
  const [me, setMe] = useState<MeState>({ kind: "loading" });
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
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

  return (
    <div className="min-h-[100dvh] bg-background">
      <AppDialogHost />
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-2.5">
          <GraduationCap className="h-5 w-5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">Кабинет стажёра{seat?.workspaceName ? ` · ${seat.workspaceName}` : ""}</p>
            <p className="truncate text-[11px] text-muted-foreground">{seat ? seat.nick || seat.name : email}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void signOutUser()}
            aria-label="Выйти"
            className="text-muted-foreground"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Выйти</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex max-w-2xl flex-col gap-3 px-4 py-4 pb-16">
        {me.kind === "loading" || joining ? (
          <>
            <Skeleton className="h-8 rounded-lg" />
            <Skeleton className="h-48 rounded-xl" />
            <Skeleton className="h-16 rounded-xl" />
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
            {seat.approved ? (
              <Cabinet seat={seat} onChanged={load} />
            ) : (
              <>
                <section className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/[0.06] p-4">
                  <Clock className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
                  <div>
                    <p className="font-semibold">Ждём подтверждения ответственного</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Ответственный проверит, что это вы, и даст вам ник. После этого здесь появится первое задание — страница обновится
                      сама. Пока можно прочитать общие инструкции.
                    </p>
                  </div>
                </section>
                <GeneralBlock text={seat.general} updatedAt={seat.generalUpdatedAt} />
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/** Стажёра взяли в команду — один шаг до рабочего кабинета. */
function PromotedBox({ uid, seat }: { uid: string; seat: InternSeat }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto mt-6 flex w-full max-w-sm flex-col gap-3 rounded-xl border border-success/40 bg-card p-5">
      <CheckCircle2 className="h-8 w-8 text-success" aria-hidden />
      <div>
        <h1 className="text-lg font-semibold">Вас взяли в команду!</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Стажировка пройдена. Теперь вы «Технарь»{seat.nick ? ` с ником «${seat.nick}»` : ""}
          {seat.workspaceName ? ` в ${seat.workspaceName}` : ""}: вам открыты заказы. В рабочем кабинете нажмите «Новый стол» — это ваш
          рабочий стол.
        </p>
      </div>
      <Button
        className="min-h-11"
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
        Открыть рабочий кабинет
      </Button>
    </div>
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
    <div className="mx-auto mt-6 flex w-full max-w-sm flex-col gap-3 rounded-xl border border-border bg-card p-5">
      <GraduationCap className="h-8 w-8 text-primary" aria-hidden />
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
          className="min-h-11 text-center font-mono text-lg tracking-[0.2em]"
          aria-label="Код приглашения"
        />
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button type="submit" className="min-h-11" disabled={clean.length !== 8 || busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Войти в кабинет
        </Button>
      </form>
      <p className="text-[12px] text-muted-foreground">Вы вошли как {email || "без почты"}. Не тот аккаунт — нажмите «Выйти» вверху.</p>
    </div>
  );
}

function Cabinet({ seat, onChanged }: { seat: InternSeat; onChanged: () => Promise<void> }) {
  const open = openTaskOf(seat.tasks);
  const graded = useMemo(() => seat.tasks.filter((t) => t.status === "graded"), [seat.tasks]);
  const lastGraded = graded[graded.length - 1] ?? null;
  const avg = averageScore(seat.tasks);
  const allDone = nextStage(seat.tasks) === null;

  return (
    <>
      <StageTrack tasks={seat.tasks} />

      {open?.status === "active" ? (
        <ActiveTask seat={seat} task={open} onChanged={onChanged} />
      ) : open?.status === "submitted" ? (
        <section className="flex flex-col gap-3 rounded-xl border border-success/40 bg-success/[0.06] p-4">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden />
            <div>
              <p className="font-semibold">«{stageLabel(open.stage)}» отправлено на проверку</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {open.submittedAt ? `${formatDate(open.submittedAt, "d MMM, HH:mm")}. ` : ""}Ответственный получил уведомление — оценка появится здесь.
              </p>
            </div>
          </div>
          <TaskBody task={open} collapsible />
        </section>
      ) : (
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          {lastGraded && lastGraded.score !== null ? (
            <div className="flex items-start gap-3">
              <ScoreChip score={lastGraded.score} className="h-10 min-w-10 text-lg" />
              <div className="min-w-0">
                <p className="font-semibold">
                  Оценка за «{stageLabel(lastGraded.stage)}»: {lastGraded.score} из 10
                </p>
                {lastGraded.review ? <InternText text={lastGraded.review} className="mt-1 text-muted-foreground" /> : null}
              </div>
            </div>
          ) : null}
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Clock className="h-4 w-4 shrink-0" aria-hidden />
            {allDone && lastGraded
              ? `Все этапы пройдены${avg !== null ? `, средний балл ${avg}` : ""}. Если будет ещё задание — оно появится здесь.`
              : lastGraded
                ? "Ждите следующее задание — оно появится здесь само."
                : "Ждите первое задание — оно появится здесь само. Пока прочитайте общие инструкции ниже."}
          </div>
        </section>
      )}

      <GeneralBlock text={seat.general} updatedAt={seat.generalUpdatedAt} />
      <HistoryBlock tasks={graded} />
    </>
  );
}

function TaskBody({ task, collapsible = false }: { task: InternTask; collapsible?: boolean }) {
  const [open, setOpen] = useState(!collapsible);
  const body = (
    <div className="flex flex-col gap-3">
      <div>
        <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Сценарий</p>
        <InternText text={task.scenario} />
      </div>
      {task.instructions ? (
        <div>
          <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Инструкция</p>
          <InternText text={task.instructions} />
        </div>
      ) : null}
    </div>
  );
  if (!collapsible) return body;
  return (
    <div>
      <button
        type="button"
        className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} aria-hidden />
        Задание
      </button>
      {open ? <div className="mt-2">{body}</div> : null}
    </div>
  );
}

function ActiveTask({ seat, task, onChanged }: { seat: InternSeat; task: InternTask; onChanged: () => Promise<void> }) {
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const linkBad = link.trim() !== "" && !/^https?:\/\/\S+$/i.test(link.trim());

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-primary/40 bg-card p-4">
      <div>
        <p className="eyebrow text-primary">Ваше задание</p>
        <h1 className="mt-0.5 text-xl font-semibold">{stageLabel(task.stage)}</h1>
        <p className="mt-0.5 text-[12px] text-muted-foreground">
          Выдано {formatDate(task.issuedAt, "d MMM, HH:mm")} · {timeAgo(task.issuedAt)}
        </p>
      </div>

      {task.returnNote ? (
        <Alert tone="warning" title="Вернули на доработку">
          <InternText text={task.returnNote} className="text-foreground" />
        </Alert>
      ) : null}

      <TaskBody task={task} />

      <StageNote stage={task.stage} text={seat.stageNotes[task.stage]} />

      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <Input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Ссылка на работу — необязательно"
          inputMode="url"
          maxLength={1000}
          className="min-h-11"
          aria-label="Ссылка на готовую работу"
        />
        {linkBad ? <p className="text-[12px] text-destructive">Ссылка должна начинаться с https://</p> : null}
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Комментарий ответственному — необязательно"
          rows={2}
          maxLength={4000}
          aria-label="Комментарий"
        />
        <Button
          size="lg"
          className="min-h-12 w-full"
          disabled={busy || linkBad}
          onClick={async () => {
            const ok = await confirmDialog({
              title: "Отправить на проверку?",
              description: `«${stageLabel(task.stage)}» уйдёт ответственному, ему придёт уведомление. После отправки изменить нельзя.`,
              confirmLabel: "Да, я закончил",
            });
            if (!ok) return;
            setBusy(true);
            try {
              await submitInternTask(seat.workspaceId, task.id, link, note);
              toast.success("Отправлено! Ждите оценку.");
              await onChanged();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Не удалось отправить");
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Я закончил — отправить на проверку
        </Button>
      </div>
    </section>
  );
}

/** Инструкция этапа (памятка, промпты) — под заданием, раскрывается по нажатию. */
function StageNote({ stage, text }: { stage: InternTask["stage"]; text: string }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-medium"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        <span className="flex-1">Инструкция и промпты этапа «{stageLabel(stage)}»</span>
      </button>
      {open ? (
        <div className="max-h-[70vh] overflow-y-auto border-t border-border px-3 py-3">
          <InternText text={text} />
        </div>
      ) : null}
    </div>
  );
}

function GeneralBlock({ text, updatedAt }: { text: string; updatedAt: number | null }) {
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(GENERAL_OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  if (!text.trim()) return null;
  return (
    <section className="rounded-xl border border-border bg-card">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => {
            try {
              window.localStorage.setItem(GENERAL_OPEN_KEY, v ? "0" : "1");
            } catch {
              /* не страшно */
            }
            return !v;
          });
        }}
      >
        <span className="flex-1 font-medium">Общие инструкции</span>
        {updatedAt ? <span className="text-[11px] text-muted-foreground">обновлено {formatDate(updatedAt, "d MMM")}</span> : null}
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div className="border-t border-border px-4 py-3">
          <InternText text={text} />
        </div>
      ) : null}
    </section>
  );
}

function HistoryBlock({ tasks }: { tasks: InternTask[] }) {
  if (!tasks.length) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="px-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Мои оценки</h2>
      {[...tasks].reverse().map((t) => (
        <div key={t.id} className="flex items-start gap-2.5 rounded-lg border border-border px-3 py-2">
          {t.score !== null ? <ScoreChip score={t.score} /> : null}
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
