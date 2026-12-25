import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Loader2, LogOut } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import { AppBootScreen } from "@/components/common/AppBootScreen";
import { AppDialogHost } from "@/components/common/AppDialogHost";
import { LoginForm } from "@/components/auth/LoginForm";
import type { GameShellProps } from "@/components/interns/game/GameShell";
import { GameButton, useGameTheme } from "@/components/interns/game/GameUi";
import { HeroFace } from "@/components/interns/game/HeroFace";
import { WorldStage } from "@/components/interns/game/WorldStage";
import type { WorldState } from "@/components/interns/game/world/types";
import { signOutUser, wasGoogleRedirectPending } from "@/firebase/auth";
import { useInternAppUpdate } from "@/hooks/useInternAppUpdate";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { fetchInternGameMe, type InternGameMe } from "@/services/internGameService";
import { fetchInternMe, joinIntern, normalizeInternCode, openTaskOf, stageLabel, type InternSeat } from "@/services/internService";
import { addOwnWorkspaceId } from "@/services/authService";
import { useAuthStore } from "@/store/authStore";
import { useBootstrapStore } from "@/store/bootstrapStore";
import { cn } from "@/utils/cn";
import { INTERN_CODE_KEY as CODE_KEY, clearInternDevice, markInternDevice } from "@/utils/internDevice";
import { HERO_COLORS, HERO_KINDS, WORLD_NODES, type InternHero, type WorldNode } from "@/utils/internGame";

/**
 * Кабинет стажёра — `/intern` (раздел «Стажёры», с 25.12.2026 — игра).
 *
 * Отдельный вход: стажёр НЕ участник компании, рабочий сайт ему не виден и
 * правилами базы закрыт. Страница вне каркаса приложения — ни меню, ни
 * подписок Firestore, только функции `intern_*` в Supabase, — и ни одной
 * ссылки в остальной сайт, пока человека не взяли в команду.
 *
 * Здесь вход, код приглашения и опрос базы; сама игра — `GameShell`.
 */

const RELOADED_KEY = "nova:intern-reloaded";
/** Не приехал файл оформления. Второй раз сборщик его не просит: повтор открыл бы игру без стилей, поможет только новая страница. */
let styleLost = false;

/** Перезагрузить страницу можно раз в минуту: иначе при поломке она крутилась бы по кругу. */
function reloadOnce(): boolean {
  try {
    if (!navigator.onLine || Date.now() - Number(window.sessionStorage.getItem(RELOADED_KEY) ?? 0) < 60_000) return false;
    window.sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * Сама игра приезжает отдельным файлом. Не приехал — повторяем; не вышло снова —
 * скорее всего, сайт обновили и старого файла на хостинге уже нет: берём новую страницу.
 */
async function loadShell(): Promise<ComponentType<GameShellProps>> {
  let error: unknown = null;
  for (const pause of [0, 1500]) {
    if (styleLost) break;
    if (pause) await new Promise((ok) => window.setTimeout(ok, pause));
    try {
      return (await import("@/components/interns/game/GameShell")).GameShell;
    } catch (e) {
      error = e;
      styleLost = /preload CSS/i.test(String(e));
    }
  }
  // Страница уже уходит — до новой держим экран загрузки.
  if (reloadOnce()) return new Promise(() => undefined);
  throw error;
}

function useGameShell() {
  const [Shell, setShell] = useState<ComponentType<GameShellProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    loadShell().then(
      (S) => setShell(() => S),
      () => setFailed(true)
    );
  }, []);
  // Сразу, а не после ответа базы: файл и задания едут одновременно.
  useEffect(load, [load]);
  return { Shell, failed, load };
}

/** Код, с которым человек начал вход прямо здесь. */
const LOGIN_CODE_KEY = "nova:intern-login-code";
const POLL_MS = 30_000;
/** Функций игры в базе нет — переспрашиваем редко: они появятся только с выкладкой. */
const MISSING_RETRY_MS = 10 * 60_000;
const CODE_LENGTH = 8;

/** Перфорация подгоняется под ширину ленты: иначе у правого края отверстие режется углом. */
const FILM_FIT = { backgroundRepeat: "round no-repeat" };

const LOGIN_COPY = {
  login: "Вход на съёмки",
  loginHint: "Здесь ваши уроки, задания и оценки.",
  signup: "Аккаунт стажёра",
  signupHint: "Создайте аккаунт, чтобы начать первый уровень.",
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

function storeCode(code: string | null, key = CODE_KEY) {
  try {
    if (code) window.sessionStorage.setItem(key, code);
    else window.sessionStorage.removeItem(key);
  } catch {
    /* приватный режим */
  }
}

/**
 * Входил ли человек ради этого кода. Уже вошедшего ссылка сама в стажёры не
 * записывает: пока место стажёра действует, сайт ему закрыт, — пусть нажмёт кнопку.
 */
function cameForCode(code: string): boolean {
  try {
    return window.sessionStorage.getItem(LOGIN_CODE_KEY) === code;
  } catch {
    return false;
  }
}

export default function InternPortalPage() {
  useGameTheme();
  useInternAppUpdate();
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

  if (!user) return <LoginScene code={urlCode || readStoredCode()} />;

  return (
    <SignedIn
      uid={user.uid}
      email={user.email ?? ""}
      pendingCode={urlCode || readStoredCode()}
      clearCode={() => {
        storeCode(null);
        storeCode(null, LOGIN_CODE_KEY);
        if (searchParams.has("code")) {
          const next = new URLSearchParams(searchParams);
          next.delete("code");
          setSearchParams(next, { replace: true });
        }
      }}
    />
  );
}

// ---------------------------------------------------------------------
// Экраны до игры: мир на фоне, лист картона поверх.
// ---------------------------------------------------------------------

const TOUR_MS = 8000;

/** Пока человек входит, герой бежит по всей киноленте, и съёмочный день проходит за минуту. */
function useTour(): WorldState {
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") setAt((n) => n + 1);
    }, TOUR_MS);
    return () => window.clearInterval(t);
  }, [reduced]);
  return useMemo(() => {
    const last = WORLD_NODES.length - 1;
    // Туда и обратно: прыжок с премьеры на старт выглядел бы обрывом плёнки.
    const k = at % (last * 2);
    const heroAt: WorldNode = WORLD_NODES[k <= last ? k : last * 2 - k];
    return { nodes: WORLD_NODES.map((key) => ({ key, status: key === "start" || key === "final" ? ("open" as const) : ("done" as const), stars: 0 as const })), heroAt, hero: { kind: "robot", color: "red" }, focus: null, trophies: [] };
  }, [at]);
}

function Scene({ children, wide = false, onExit }: { children: ReactNode; wide?: boolean; onExit?: () => void }) {
  const mobile = useIsMobile();
  const state = useTour();
  const worldRef = useRef(null);
  // На телефоне мир виден над листом: лист кода ниже листа входа, и острова тогда крупнее.
  const [sheet, setSheet] = useState(() => Math.round(window.innerHeight * 0.62));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSheet(Math.round(Math.min(el.offsetHeight, window.innerHeight * 0.66)));
    const ro = new ResizeObserver(read);
    ro.observe(el);
    window.addEventListener("resize", read);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", read);
    };
  }, []);
  const insets = useMemo(() => (mobile ? { top: onExit ? 56 : 8, right: 0, bottom: sheet, left: 0 } : { top: 24, right: 520, bottom: 24, left: 0 }), [mobile, onExit, sheet]);
  return (
    <div className="ig-root relative min-h-[100dvh] w-full">
      <WorldStage state={state} insets={insets} paused={false} onPick={() => undefined} worldRef={worldRef} defer inert className="fixed [&_[data-node=final]]:hidden max-md:[&_[data-node]]:hidden" />
      {onExit ? (
        <button
          type="button"
          onClick={onExit}
          className="fixed right-3 top-[max(env(safe-area-inset-top),0.75rem)] z-20 inline-flex h-11 items-center gap-2 rounded-[14px] border-2 border-[color:var(--game-ink)] bg-white px-3 text-[13.5px] font-semibold shadow-[0_3px_0_rgb(34_31_61/0.9)] active:translate-y-[2px] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[color:var(--game-ink)] md:left-5 md:right-auto md:top-5"
        >
          <LogOut className="h-5 w-5" aria-hidden />
          Выйти
        </button>
      ) : null}
      <main className="relative z-10 flex min-h-[100dvh] flex-col justify-end pt-[34dvh] md:justify-center md:py-8 md:pl-[calc(100vw-520px)] md:pr-10 md:pt-8">
        <div ref={box} className={cn("ig-panel w-full rounded-b-none border-b-0 px-5 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-6 shadow-none md:rounded-b-[22px] md:border-b-2 md:p-8 md:shadow-[0_6px_0_rgb(34_31_61/0.9)]", wide && "md:p-9")}>{children}</div>
      </main>
    </div>
  );
}

function LoginScene({ code }: { code: string }) {
  useEffect(() => {
    if (code) storeCode(code, LOGIN_CODE_KEY);
  }, [code]);
  const steps = [
    "Войдите через Google или почту",
    code ? (
      <>
        Код <span className="whitespace-nowrap font-mono font-bold tracking-[0.08em]">{code}</span> подставится сам
      </>
    ) : (
      "Введите код, который вам прислали"
    ),
    "Вас подтвердят — и откроется первый уровень",
  ];
  return (
    <Scene wide>
      <ol className="ig-film mb-6 grid grid-cols-3 gap-1.5" style={FILM_FIT} aria-label="Как начать">
        {steps.map((text, i) => (
          <li key={i} className="flex min-w-0 flex-col gap-1 rounded-md bg-white px-2 py-2 text-[12.5px] leading-[1.3] text-[color:var(--game-ink)] sm:px-2.5">
            <span className="ig-display text-[1.05rem] font-bold leading-none text-[hsl(351_70%_44%)]" aria-hidden>
              {i + 1}
            </span>
            <span className="[overflow-wrap:anywhere]">{text}</span>
          </li>
        ))}
      </ol>
      <div className="[&_.display]:![font-family:var(--game-display)] [&_.display]:!text-[1.5rem] [&_.display]:!font-bold [&_.display]:!tracking-[-0.02em] [&_.eyebrow]:![font-family:var(--game-text)] [&_.eyebrow]:!text-[13.5px] [&_.eyebrow]:!font-medium [&_.eyebrow]:!normal-case [&_.eyebrow]:!tracking-normal [&_input]:!h-12 [&_input]:!rounded-xl [&_button[class*='w-full']]:!h-12 [&_button[class*='w-full']]:!rounded-xl [&_button[class*='w-full']]:!text-[15px] [&_button[class*='w-full']]:!font-semibold">
        <LoginForm copy={LOGIN_COPY} />
      </div>
      <p className="mt-5 text-center text-[13px] leading-snug text-muted-foreground">Нет приглашения? Попросите ссылку у ответственного за стажёров.</p>
    </Scene>
  );
}

// ---------------------------------------------------------------------
// Вошёл: опрос базы и что показать.
// ---------------------------------------------------------------------

function SignedIn({ uid, email, pendingCode, clearCode }: { uid: string; email: string; pendingCode: string; clearCode: () => void }) {
  const { Shell, failed: shellFailed, load: reloadShell } = useGameShell();
  const [me, setMe] = useState<MeState>({ kind: "loading" });
  const [game, setGame] = useState<InternGameMe | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const triedCodeRef = useRef<string | null>(null);
  const asked = useRef({ me: 0, meDone: 0, game: 0, gameDone: 0, missingAt: 0 });

  const loadMe = useCallback(async () => {
    const n = ++asked.current.me;
    const res = await fetchInternMe();
    const found = res.kind === "ok" ? res.seats : null;
    // Опрос, начатый до сдачи работы, мог ответить позже перечитки и вернуть задание «в работу».
    if (n < asked.current.meDone) return found;
    asked.current.meDone = n;
    if (res.kind === "ok") {
      setMe(res);
      if (res.seats.some((s) => !s.archived)) markInternDevice();
    } else if (res.kind === "missing") {
      setMe(res);
    } else {
      setMe((prev) => (prev.kind === "ok" ? prev : res));
    }
    return found;
  }, []);

  const loadGame = useCallback(async () => {
    if (asked.current.missingAt && Date.now() - asked.current.missingAt < MISSING_RETRY_MS) return;
    const n = ++asked.current.game;
    const res = await fetchInternGameMe();
    if (n < asked.current.gameDone) return;
    asked.current.gameDone = n;
    asked.current.missingAt = res.kind === "missing" ? Date.now() : 0;
    // Обрыв связи прошлые уроки и награды с экрана не убирает.
    setGame((prev) => (res.kind === "error" && prev && prev.kind !== "error" ? prev : res));
  }, []);

  const load = useCallback(async () => (await Promise.all([loadMe(), loadGame()]))[0], [loadGame, loadMe]);

  const refresh = useCallback(async () => void (await load()), [load]);

  const join = useCallback(
    async (code: string) => {
      setJoining(true);
      setJoinError(null);
      try {
        const res = await joinIntern(code);
        if (res.ok) {
          clearCode();
          await load();
          toast.success("Готово — вы на съёмочной площадке");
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
      if (pendingCode && triedCodeRef.current !== pendingCode && cameForCode(pendingCode)) {
        triedCodeRef.current = pendingCode;
        await join(pendingCode);
      }
      if (cancelled) return;
      const now = await load();
      // Уже стажёр: вторая компания ничего у него не закрывает — записываем сразу.
      if (!cancelled && pendingCode && triedCodeRef.current !== pendingCode && now?.some((s) => !s.archived)) {
        triedCodeRef.current = pendingCode;
        await join(pendingCode);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  // Новое задание и оценка — сами: опрос на видимой вкладке и при возврате.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    let last = 0;
    const tick = () => {
      // Возврат на вкладку — два события подряд, а опрос нужен один.
      if (!visible() || Date.now() - last < 700) return;
      last = Date.now();
      void load();
    };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [load]);

  const seats = me.kind === "ok" ? me.seats : [];
  const activeSeats = seats.filter((s) => !s.archived);
  const [seatId, setSeatId] = useState<string | null>(null);
  // Взяли в команду — место уже в архиве, но показать надо именно его.
  const seat = activeSeats.find((s) => s.internId === seatId) ?? activeSeats[0] ?? seats.find((s) => s.promoted) ?? null;

  // Что изменилось, показывает сама игра сценой; вкладка в фоне — точкой в заголовке.
  const openTask = seat ? openTaskOf(seat.tasks) : null;
  useEffect(() => {
    document.title = openTask?.status === "active" ? `● ${stageLabel(openTask.stage)} — Кабинет стажёра` : "Кабинет стажёра";
  }, [openTask?.status, openTask?.stage]);

  const exit = useCallback(() => void signOutUser(), []);
  const openDesk = useCallback(
    async (ws: string) => {
      try {
        await addOwnWorkspaceId(uid, ws);
        clearInternDevice();
        window.location.assign("/");
      } catch {
        toast.error("Не удалось открыть рабочий кабинет — попробуйте ещё раз");
      }
    },
    [uid]
  );

  const loader = <Loading />;
  let body: ReactNode;
  if (me.kind === "loading") body = loader;
  else if (me.kind === "missing")
    body = (
      <Scene onExit={exit}>
        <Note title="Съёмки ещё не начались">Кабинет стажёров пока не включён. Попросите ответственного обновить сайт и зайдите позже.</Note>
      </Scene>
    );
  else if (me.kind === "error")
    body = (
      <Scene onExit={exit}>
        <Note title="Съёмка на паузе">{me.message}</Note>
        <GameButton
          size="lg"
          className="mt-5 w-full"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            void load().finally(() => setRetrying(false));
          }}
        >
          {retrying ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}
          Повторить
        </GameButton>
      </Scene>
    );
  else if (!seat || (pendingCode && !activeSeats.length))
    body = (
      <Scene onExit={exit}>
        <JoinBox
          email={email}
          archivedName={seats.find((s) => s.archived)?.workspaceName ?? (seats.length ? "" : null)}
          error={joinError}
          busy={joining}
          initialCode={pendingCode}
          onJoin={(code) => void join(code)}
        />
      </Scene>
    );
  else if (shellFailed)
    body = (
      <Scene onExit={exit}>
        <Note title="Съёмка на паузе">Игра не загрузилась. Проверьте интернет и попробуйте ещё раз — всё, что вы сделали, сохранено.</Note>
        <GameButton size="lg" className="mt-5 w-full" onClick={() => (navigator.onLine ? window.location.reload() : reloadShell())}>
          Попробовать ещё раз
        </GameButton>
      </Scene>
    );
  else if (!Shell) body = loader;
  else
    body = (
      <Shell
        key={seat.internId}
        seat={seat}
        game={game?.kind === "ok" ? (game.seats.find((g) => g.internId === seat.internId) ?? null) : null}
        gameStatus={game?.kind ?? "loading"}
        onRefresh={refresh}
        onExit={exit}
        seats={activeSeats}
        onSeat={setSeatId}
        onOpenDesk={() => openDesk(seat.workspaceId)}
      />
    );

  return (
    <>
      <AppDialogHost />
      {body}
    </>
  );
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="alert">
      <h1 className="ig-display text-[1.5rem] font-bold leading-[1.2]">{title}</h1>
      <p className="mt-3 text-[15.5px] leading-[1.5] text-muted-foreground">{children}</p>
    </div>
  );
}

const LOADING_CAST: InternHero[] = HERO_KINDS.map((kind, i) => ({ kind, color: HERO_COLORS[i] }));

function Loading() {
  return (
    <div className="ig-root flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-[linear-gradient(180deg,#6E8FD9_0%,#A9C3F0_58%,#F6D9D3_100%)]" role="status">
      <div className="ig-film flex gap-1.5" style={FILM_FIT} aria-hidden>
        {LOADING_CAST.map((hero, i) => (
          <span key={hero.kind} className="flex h-16 w-16 animate-bounce items-center justify-center rounded-md bg-white motion-reduce:animate-none" style={{ animationDelay: `${i * 130}ms`, animationDuration: "1.1s" }}>
            <HeroFace hero={hero} size={48} />
          </span>
        ))}
      </div>
      <p className="ig-display text-[1.05rem] font-bold text-[color:var(--game-ink)]">Готовим площадку…</p>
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
  const [code, setCode] = useState(() => normalizeInternCode(initialCode).slice(0, CODE_LENGTH));
  const [invited] = useState(code.length === CODE_LENGTH && !error);
  const [focused, setFocused] = useState(false);
  const ready = code.length === CODE_LENGTH;
  const staff = useAuthStore((s) => Boolean(s.profile?.workspaceIds?.length));
  return (
    <>
      {staff ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-[hsl(246_45%_95%)] px-4 py-3 text-[14.5px] leading-[1.5]">
          <p>
            <span className="font-bold">Вы сотрудник.</span> Это вход для стажёров.
          </p>
          <Link to="/" className="inline-flex min-h-11 items-center font-bold text-[hsl(351_70%_40%)] underline underline-offset-4">
            Вернуться на сайт
          </Link>
        </div>
      ) : null}
      {archivedName !== null ? (
        <p className="mb-5 rounded-2xl bg-[hsl(246_45%_95%)] px-4 py-3 text-[14.5px] leading-[1.5]">
          <span className="font-bold">Стажировка закрыта.</span> Ответственный убрал вас из стажёров{archivedName ? ` (${archivedName})` : ""}. Если это ошибка — попросите новое приглашение.
        </p>
      ) : null}
      <h1 className="ig-display text-[1.5rem] font-bold leading-[1.2] sm:text-[1.75rem]">{invited ? "Вас приглашают на съёмки" : "Введите код приглашения"}</h1>
      <p className="mt-2 text-[15px] leading-[1.5] text-muted-foreground">{invited ? "Код уже подставлен. Нажмите «Войти в игру» — и ответственный увидит, что вы здесь." : "8 букв и цифр. Их присылает ответственный за стажёров вместе со ссылкой."}</p>
      <form
        className="mt-5 flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) onJoin(code);
        }}
      >
        {/* Код виден кадрами на плёнке, а печатают в обычное поле поверх них: вставка и клавиатура телефона — как всегда. */}
        <div className={cn("ig-film relative !px-2", focused && "outline outline-[3px] outline-offset-2 outline-[hsl(351_70%_48%)]")} style={FILM_FIT}>
          <div className="grid grid-cols-8 gap-1 sm:gap-1.5" aria-hidden>
            {Array.from({ length: CODE_LENGTH }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "flex h-12 items-center justify-center rounded-md font-mono text-[1.35rem] font-bold sm:h-14 sm:text-[1.55rem]",
                  code[i] ? "bg-white text-[color:var(--game-ink)]" : focused && i === code.length ? "bg-[color:var(--game-sun)]" : "bg-white/20"
                )}
              >
                {code[i] ?? ""}
              </span>
            ))}
          </div>
          <input
            value={code}
            onChange={(e) => setCode(normalizeInternCode(e.target.value).slice(0, CODE_LENGTH))}
            onFocus={(e) => {
              setFocused(true);
              const end = e.target.value.length;
              e.target.setSelectionRange(end, end);
            }}
            onBlur={() => setFocused(false)}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label="Код приглашения"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "intern-code-error" : undefined}
            className="absolute inset-0 h-full w-full cursor-text rounded-xl bg-transparent text-center font-mono text-lg text-transparent caret-transparent outline-none selection:bg-transparent"
          />
        </div>
        {error ? (
          <p id="intern-code-error" role="alert" className="text-[14.5px] font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        <GameButton type="submit" size="lg" disabled={!ready || busy}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}
          Войти в игру
        </GameButton>
      </form>
      <p className="mt-5 text-[13.5px] leading-snug text-muted-foreground">Вы вошли как {email || "без почты"}. Не тот аккаунт — нажмите «Выйти» вверху.</p>
    </>
  );
}
