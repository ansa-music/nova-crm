import { Component, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ArrowLeft, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import type { PreviewTarget } from "@/components/interns/InternPreview";
import { ScoreChip } from "@/components/interns/InternParts";
import { DeskContext, type DeskContextValue, type EditorRequest } from "@/components/interns/desk/deskContext";
import { DeskHeader, HowDialog, HowSteps, MentorPicker, type DeskView } from "@/components/interns/desk/DeskHeader";
import { levelVars, lvText } from "@/components/interns/desk/DeskUi";
import { InternWork } from "@/components/interns/desk/InternWork";
import { AddInternForm, PersonList, deskOrder, waitsForYou } from "@/components/interns/desk/PersonList";
import { ProgramView } from "@/components/interns/desk/ProgramView";
import { TaskEditor } from "@/components/interns/desk/TaskEditor";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/useAuth";
import { useIsTablet } from "@/hooks/useMediaQuery";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useInternTalks } from "@/services/internDeskService";
import { useInternGameStaff, type InternGameStaff } from "@/services/internGameService";
import {
  deleteIntern,
  internLabel,
  manageIntern,
  refreshInternStaff,
  setInternMentor,
  stageLabel,
  taskTitle,
  useInternStaff,
  type Intern,
  type InternStaffData,
  type LoadStatus,
} from "@/services/internService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate } from "@/utils/date";
import { LESSON_STAGES, type InternLessonStage } from "@/utils/internGame";

/**
 * Пульт ответственного за стажёров (25.12.2026): слева люди, справа — один
 * человек целиком; «Программа» — чем наполнены уровни. Страница держит данные,
 * адрес и окна, сами панели берут их из `useDesk()`.
 *
 * Адрес: `?i=` — стажёр (сюда ведут уведомления), `?v=program&s=` — программа.
 * Прежние `?v=lessons|library|general` открывают программу.
 */

// Игра с 3D-миром тяжёлая — приезжает, только когда нажали «Посмотреть».
const InternPreview = lazy(() => import("@/components/interns/InternPreview"));

/** Место под правую колонку: 1360 минус узкое меню сайта. */
const WIDE_FROM = 1296;
/** Столько ждём игру и переписку, чтобы строки не дёрнулись; дольше — показываем без них. */
const EXTRAS_WAIT_MS = 1_200;
const GAME_HINT_KEY = "nova:interns-game-hint-seen";
const LESSONS_HINT_KEY = "nova:interns-lessons-hint-seen";

const STAGE_KEYS = new Set<string>(LESSON_STAGES.map((s) => s.key));

function readView(params: URLSearchParams): { view: DeskView; stage: InternLessonStage | null } {
  const v = params.get("v");
  const s = params.get("s");
  const stage = s && STAGE_KEYS.has(s) ? (s as InternLessonStage) : null;
  if (v === "general") return { view: "program", stage: "start" };
  if (v === "library") return { view: "program", stage: stage ?? "econom" };
  return { view: v === "program" || v === "lessons" ? "program" : "people", stage };
}

/** Игра не догрузилась или упала — закрываем просмотр, а пульт остаётся. */
class PreviewGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn("[interns] просмотр игры не открылся", error);
    toast.error("Игра не открылась. Обновите страницу и попробуйте ещё раз.");
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Текст заданий и отметки «снято» — два разных чтения. Сменился текст (сцены
 * переставили с другого компьютера) — прежние номера показывают уже не на те
 * сцены: перечитываем отметки сразу, а до ответа их не показываем.
 */
function useMarksInStep(data: InternStaffData | null, game: InternGameStaff | null, refresh: () => Promise<void>): InternGameStaff | null {
  const texts = useMemo(() => new Map((data?.interns ?? []).flatMap((i) => i.tasks.map((t) => [t.id, t.scenario] as const))), [data]);
  /** Тексты, при которых отметки прочитаны. */
  const [read, setRead] = useState<ReadonlyMap<string, string>>(texts);
  const behind = [...texts].flatMap(([id, text]) => ((read.get(id) ?? text) === text ? [] : [id])).join();
  useEffect(() => {
    if (!behind) {
      setRead(texts);
      return;
    }
    let gone = false;
    void refresh().then(() => {
      if (!gone) setRead(texts);
    });
    return () => {
      gone = true;
    };
  }, [behind, texts, refresh]);
  return useMemo(() => {
    if (!game || !behind) return game;
    const stale = new Set(behind.split(","));
    const interns = Object.entries(game.interns).map(([id, g]) => [id, { ...g, shots: Object.fromEntries(Object.entries(g.shots).filter(([task]) => !stale.has(task))) }] as const);
    return { ...game, interns: Object.fromEntries(interns) };
  }, [game, behind]);
}

/** Подсказка, которую закрывают насовсем (на этом устройстве). */
function useHint(key: string): [open: boolean, close: () => void] {
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(key) !== "1";
    } catch {
      return true;
    }
  });
  const close = () => {
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      /* не страшно */
    }
    setOpen(false);
  };
  return [open, close];
}

export default function DeskPage() {
  const { activeWorkspaceId } = useWorkspace();
  // Другая компания — другой пульт: выбор, фильтры и открытые окна не переносим.
  return <Desk key={activeWorkspaceId ?? ""} ws={activeWorkspaceId ?? ""} />;
}

function Desk({ ws }: { ws: string }) {
  const { members } = useWorkspace();
  const { profile } = useAuth();
  const snap = useInternStaff(ws || null);
  const game = useInternGameStaff(ws || null);
  const talks = useInternTalks(ws || null);
  const data = snap.data;
  const talksData = talks.talks;
  const refreshGame = game.refresh;
  const gameData = useMarksInStep(data, game.data, refreshGame);

  // Игру и переписку ждём недолго: без них порядок строк тут же поменялся бы.
  const extrasLoading = game.status === "loading" || talks.status === "loading";
  const [waited, setWaited] = useState(false);
  const loaded = data !== null;
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => setWaited(true), EXTRAS_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [loaded]);
  const ready = loaded && (waited || !extrasLoading);

  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const urlId = params.get("i");
  const { view, stage: urlStage } = readView(params);
  const single = useIsTablet();

  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // Меряем место, а не окно: с закреплённым широким меню на 1440 третья колонка уже не влезает.
    const measure = () => setWide(el.clientWidth >= WIDE_FROM);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // --- люди ---
  const byUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const active = useMemo(() => deskOrder((data?.interns ?? []).filter((i) => !i.archived), talksData), [data, talksData]);
  const archived = useMemo(
    () => (data?.interns ?? []).filter((i) => i.archived).sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [data]
  );
  // Первый в списке открыт сам. Помним его: оценили — он уехал вниз, а на экране остаётся.
  const [stickyId, setStickyId] = useState<string | null>(null);
  const autoId = single ? null : ((active.some((i) => i.id === stickyId) ? stickyId : active[0]?.id) ?? null);
  if (ready && !urlId && autoId !== stickyId && !single) setStickyId(autoId);
  const selectedId = urlId ?? autoId;
  const selected = data?.interns.find((i) => i.id === selectedId) ?? null;
  const nextWaiting = active.find((i) => i.id !== selectedId && waitsForYou(i, talksData)) ?? null;
  // Первого открыли мы, а не человек: пока он ничего здесь не тронул, вопросы не считаем прочитанными.
  const [touchedId, setTouchedId] = useState<string | null>(null);
  const glance = !urlId && touchedId !== selectedId;
  const touch = () => {
    if (glance) setTouchedId(selectedId);
  };

  // --- адрес ---
  const lastStage = useRef<InternLessonStage>("start");
  const stage = urlStage ?? lastStage.current;
  useEffect(() => {
    if (view === "program") lastStage.current = stage;
  }, [view, stage]);

  const onDetail = view === "people" && Boolean(urlId);
  const live = useRef({ single, view, onDetail, setParams, state: location.state as unknown });
  live.current = { single, view, onDetail, setParams, state: location.state as unknown };

  const patch = useCallback((change: Record<string, string | null>, opts: { push?: boolean; fromList?: boolean } = {}) => {
    const { state } = live.current;
    live.current.setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(change)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: !opts.push, state: { ...(state && typeof state === "object" ? state : {}), ...(opts.fromList === undefined ? {} : { fromInternList: opts.fromList }) } }
    );
  }, []);

  // На телефоне стажёр — отдельный экран: «Назад» телефона возвращает к списку.
  const openIntern = useCallback(
    (id: string) => {
      const push = live.current.single && !live.current.onDetail;
      // Открыли из «Программы» — шаг назад вёл бы в неё, а кнопка обещает список.
      patch({ i: id, v: null, s: null }, push ? { push, fromList: live.current.view === "people" } : {});
    },
    [patch]
  );
  const openProgram = useCallback(
    (next: InternLessonStage) => patch({ v: "program", s: next }, { push: live.current.single && live.current.onDetail }),
    [patch]
  );
  const backToList = useCallback(() => {
    const state = live.current.state as { fromInternList?: boolean } | null;
    if (state?.fromInternList) navigate(-1);
    else patch({ i: null });
  }, [navigate, patch]);
  /** Запись удалили — на её месте не «такого стажёра нет», а список. */
  const leave = () => (single ? backToList() : patch({ i: null }));
  const showView = (next: DeskView) =>
    patch(next === "program" ? { v: "program", s: stage } : { v: null, s: null, ...(single ? { i: null } : {}) });

  // --- окна ---
  const [adding, setAdding] = useState(false);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [mentorPicker, setMentorPicker] = useState(false);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [editor, setEditor] = useState<{ n: number; request: EditorRequest } | null>(null);
  const openEditor = useCallback((request: EditorRequest) => setEditor((cur) => ({ n: (cur?.n ?? 0) + 1, request })), []);

  const gameButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const openPreview = useCallback((target: PreviewTarget) => {
    // Пункт меню к закрытию просмотра уже исчез — фокус вернём на саму кнопку меню.
    openerRef.current = target.kind === "demo" ? gameButtonRef.current : (document.activeElement as HTMLElement | null);
    setPreview(target);
  }, []);
  const closePreview = useCallback(() => {
    setPreview(null);
    window.requestAnimationFrame(() => openerRef.current?.focus({ preventScroll: true }));
  }, []);

  // Телефон: открылся стажёр — фокус переходит на его экран, иначе он остался бы на спрятанной строке.
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (single && onDetail) detailRef.current?.focus({ preventScroll: true });
  }, [single, onDetail, urlId]);

  const refreshTalks = talks.refresh;
  const desk = useMemo<DeskContextValue | null>(
    () =>
      data
        ? { ws, data, game: gameData, talks: talksData, byUid, refreshGame, refreshTalks, openPreview, openEditor, openIntern, openProgram }
        : null,
    [ws, data, gameData, talksData, byUid, refreshGame, refreshTalks, openPreview, openEditor, openIntern, openProgram]
  );

  const gameReady = game.status === "ready";
  const closed = !data && snap.status !== "idle" && snap.status !== "loading";
  const nobody = active.length === 0;
  const [lessonsHint, closeLessonsHint] = useHint(`${LESSONS_HINT_KEY}:${ws}`);
  const [gameHint, closeGameHint] = useHint(GAME_HINT_KEY);
  const onAdded = (intern: Intern) => {
    setAdding(false);
    setAddedId(intern.id);
    openIntern(intern.id);
  };

  const header = (
    <DeskHeader
      view={view}
      onView={showView}
      data={ready ? data : null}
      closed={closed}
      people={active.length}
      mentor={data?.mentorUid ? (byUid.get(data.mentorUid) ?? null) : null}
      meUid={profile?.uid ?? ""}
      gameReady={gameReady}
      menuRef={gameButtonRef}
      onMentor={() => setMentorPicker(true)}
      onHelp={() => setHelp(true)}
      onDemo={(state) => openPreview({ kind: "demo", state })}
      adding={adding}
      onAdd={
        view === "people" && !nobody
          ? () => {
              setAdding(true);
              rootRef.current?.querySelector<HTMLInputElement>("[data-new-intern]")?.focus();
            }
          : null
      }
    />
  );

  let body: ReactNode;
  if (!ready || !desk) {
    body = closed ? <Closed ws={ws} status={snap.status} /> : single && onDetail ? <PaneSkeleton /> : <DeskSkeleton single={single} />;
  } else if (view === "program") {
    body = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ProgramView stage={stage} onStage={(next) => patch({ v: "program", s: next })} />
      </div>
    );
  } else {
    const welcome = <Welcome ws={ws} game={gameReady} onAdded={onAdded} />;
    const showList = single || !nobody || archived.length > 0;
    body = (
      <div className="flex min-h-0 flex-1">
        {showList ? (
          <PersonList
            interns={active}
            archived={archived}
            selectedId={selectedId}
            onSelect={openIntern}
            follow={!single}
            hidden={single && onDetail}
            top={
              adding && !nobody ? (
                <AddInternForm ws={ws} onAdded={onAdded} onCancel={() => setAdding(false)} className="shrink-0 border-b border-border bg-muted/40 p-3" />
              ) : null
            }
            empty={single ? welcome : null}
            hint={
              !gameReady || nobody ? null : gameData?.lessons.length === 0 && lessonsHint ? (
                <Hint label="Уроков пока нет" action="Посмотреть готовые" onAction={() => openProgram("start")} onClose={closeLessonsHint}>
                  Уроков пока нет<span className="max-sm:hidden"> — стажёры начнут сразу с заданий. Есть готовые, о роликах по сценам.</span>
                </Hint>
              ) : gameHint ? (
                <Hint
                  label="Стажировка стала игрой"
                  action="Посмотреть"
                  onAction={() => {
                    closeGameHint();
                    openPreview({ kind: "demo", state: "level" });
                  }}
                  onClose={closeGameHint}
                >
                  Теперь это игра<span className="max-sm:hidden">. Ваше задание открывает стажёру уровень с уроками, ваша оценка даёт звёзды и опыт.</span>
                </Hint>
              ) : null
            }
            className={single ? "w-full" : "w-[300px] shrink-0 border-r border-border min-[1360px]:w-80"}
          />
        ) : null}
        {single && !onDetail ? null : (
          <section
            ref={detailRef}
            tabIndex={-1}
            aria-label={selected ? internLabel(selected) : "Стажёр"}
            onPointerDownCapture={touch}
            onFocusCapture={touch}
            onWheelCapture={touch}
            className="flex min-h-0 min-w-0 flex-1 flex-col outline-none focus-visible:shadow-none"
          >
            {selected && !selected.archived ? (
              <InternWork
                key={selected.id}
                intern={selected}
                wide={wide && !single}
                onBack={single ? backToList : null}
                nextWaiting={nextWaiting}
                glance={glance}
                onDeleted={leave}
              />
            ) : selected ? (
              <ArchivedPane key={selected.id} ws={ws} intern={selected} onBack={single ? backToList : null} onDeleted={leave} />
            ) : urlId && urlId === addedId ? (
              // Только что добавлен, а список ещё едет.
              <PaneSkeleton />
            ) : urlId ? (
              <Gone onBack={backToList} />
            ) : (
              <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">{welcome}</div>
            )}
          </section>
        )}
      </div>
    );
  }

  const page = (
    <div ref={rootRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {single && onDetail && !closed ? null : header}
      {body}
      {help ? <HowDialog game={gameReady} onClose={() => setHelp(false)} /> : null}
      {data && mentorPicker ? (
        <MentorPicker
          members={members}
          initial={data.mentorUid}
          transferring={!data.isOwner}
          onClose={() => setMentorPicker(false)}
          onSave={(uid) => setInternMentor(ws, uid)}
        />
      ) : null}
      {desk && editor ? <TaskEditor key={editor.n} request={editor.request} onClose={() => setEditor(null)} /> : null}
      {data && preview ? (
        <PreviewGuard onFail={closePreview}>
          <Suspense
            fallback={
              <div role="status" className="fixed inset-0 z-[190] flex flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none" aria-hidden />
                Открываю игру…
              </div>
            }
          >
            <InternPreview target={preview} staff={data} game={gameData} onClose={closePreview} />
          </Suspense>
        </PreviewGuard>
      ) : null}
    </div>
  );
  // Провайдер стоит и без данных: иначе корень пересоздался бы, а с ним и замер ширины.
  return <DeskContext.Provider value={desk}>{page}</DeskContext.Provider>;
}

// ---------------------------------------------------------------------
// Когда работать ещё не с чем.
// ---------------------------------------------------------------------

function PaneSkeleton() {
  return (
    <div role="status" aria-label="Загружаю" className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <Skeleton className="h-12 w-12 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
      </div>
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

function DeskSkeleton({ single }: { single: boolean }) {
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className={cn("flex flex-col gap-4 p-4", single ? "w-full" : "w-[300px] shrink-0 border-r border-border min-[1360px]:w-80")}>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        ))}
      </div>
      {single ? null : <PaneSkeleton />}
    </div>
  );
}

/** Раздел не открылся: нет таблиц в базе, нет права или нет сети. */
function Closed({ ws, status }: { ws: string; status: LoadStatus }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    await refreshInternStaff(ws);
    setBusy(false);
  };
  return (
    <div className="mx-auto w-full max-w-xl p-4 sm:pt-12">
      {status === "missing" ? (
        <Alert tone="warning" title="Раздел ещё не включён в базе">
          Он включится сам после обновления сайта. Если сайт только что обновили, перезагрузите страницу.
        </Alert>
      ) : status === "denied" ? (
        <Alert tone="info" title="Стажёров ведут ответственный и Owner">
          Вас только что назначили? Обновите страницу.
        </Alert>
      ) : (
        <Alert
          tone="error"
          title="Не удалось загрузить стажёров"
          action={
            <Button size="sm" variant="outline" aria-disabled={busy} onClick={() => void retry()} className="[@media(pointer:coarse)]:min-h-11">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Повторить
            </Button>
          }
        >
          Проверьте интернет.
        </Alert>
      )}
    </div>
  );
}

/** Стажёров ещё нет: первое действие и весь путь целиком. */
function Welcome({ ws, game, onAdded }: { ws: string; game: boolean; onAdded: (intern: Intern) => void }) {
  return (
    <div className={cn("mx-auto flex w-full flex-col gap-6 px-2 py-6 sm:py-12", game ? "max-w-2xl" : "max-w-lg")}>
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="font-serif text-2xl font-light leading-8">Добавьте первого стажёра</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">Вы получите ссылку-приглашение, останется отправить её.</p>
        </div>
        <AddInternForm ws={ws} onAdded={onAdded} className="max-w-sm" />
      </div>
      <section aria-label="Как это пойдёт">
        <h3 className="mb-1 text-sm font-semibold">Как это пойдёт</h3>
        <HowSteps game={game} />
      </section>
    </div>
  );
}

/** Ссылка ведёт на того, кого уже удалили. */
function Gone({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="font-medium">Такого стажёра больше нет</p>
      <p className="text-sm text-muted-foreground">Запись удалили, вернуть её нельзя.</p>
      <Button variant="outline" onClick={onBack} className="[@media(pointer:coarse)]:min-h-11">
        К списку
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------
// Архив: посмотреть, вернуть, удалить.
// ---------------------------------------------------------------------

function ArchivedPane({ ws, intern, onBack, onDeleted }: { ws: string; intern: Intern; onBack: (() => void) | null; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const label = internLabel(intern);
  const graded = intern.tasks.filter((t) => t.status === "graded" && t.score !== null).sort((a, b) => (b.gradedAt ?? 0) - (a.gradedAt ?? 0));

  async function restore() {
    if (busy) return;
    setBusy(true);
    try {
      await manageIntern(ws, intern.id, "restore");
      toast.success(`${label}: снова среди стажёров`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось вернуть");
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    const ok = await confirmDialog({
      title: `Удалить запись «${label}»?`,
      description: intern.promotedAt
        ? "Пропадёт только запись стажировки с заданиями и оценками. Участником компании этот человек останется."
        : "Задания, оценки и переписка пропадут навсегда. Отменить нельзя.",
      confirmLabel: "Удалить навсегда",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteIntern(ws, intern.id);
      toast.success("Запись удалена");
      onDeleted();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось удалить");
      setBusy(false);
    }
  }

  return (
    <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
      {onBack ? (
        <div className="flex h-14 shrink-0 items-center border-b border-border px-2">
          <Button variant="ghost" onClick={onBack} className="min-h-11 px-2">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Назад
          </Button>
        </div>
      ) : null}
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 sm:py-10">
        <div>
          <h2 className="break-words font-serif text-2xl font-light leading-8">{label}</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {intern.promotedAt
              ? `В команде с ${formatDate(intern.promotedAt, "d MMMM yyyy")}. Стажировка закончена.`
              : "В архиве: кабинет закрыт, новые задания не приходят."}
          </p>
        </div>
        {graded.length ? (
          <ul aria-label="Оценки" className="divide-y divide-border border-y border-border">
            {graded.map((t) => (
              <li key={t.id} style={levelVars(t.stage)} className="flex min-h-11 items-center gap-3 py-2 text-sm">
                <span className={cn("w-16 shrink-0 text-[13px] font-medium", lvText)}>{stageLabel(t.stage)}</span>
                <span className="min-w-0 flex-1 truncate">{taskTitle(t.scenario) || "Задание"}</span>
                <ScoreChip score={t.score ?? 0} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Оценённых работ нет.</p>
        )}
        <div className="flex flex-wrap gap-2">
          {intern.promotedAt ? null : (
            <Button aria-disabled={busy} onClick={() => void restore()} className="[@media(pointer:coarse)]:min-h-11">
              <RotateCcw className="h-4 w-4" aria-hidden />
              Вернуть в стажёры
            </Button>
          )}
          <Button variant="ghost" aria-disabled={busy} onClick={() => void remove()} className="text-destructive hover:text-destructive [@media(pointer:coarse)]:min-h-11">
            <Trash2 className="h-4 w-4" aria-hidden />
            Удалить совсем
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Подсказка, приколотая под списком: одна за раз. На телефоне — одной строкой, место нужно стажёрам. */
function Hint({ label, action, onAction, onClose, children }: { label: string; action: string; onAction: () => void; onClose: () => void; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className="relative shrink-0 border-t border-border bg-primary/[0.06] py-1 pl-4 pr-12 max-sm:flex max-sm:items-center max-sm:gap-2 sm:pb-2 sm:pt-3"
    >
      <p className="min-w-0 text-[13px] leading-5 max-sm:flex-1 max-sm:truncate">{children}</p>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0 px-2 text-[13px] text-primary hover:text-primary sm:-ml-2 sm:mt-0.5 [@media(pointer:coarse)]:min-h-11"
        onClick={onAction}
      >
        {action}
      </Button>
      <Button variant="ghost" size="icon" aria-label="Скрыть подсказку" title="Скрыть" className="absolute right-1 top-1 text-muted-foreground" onClick={onClose}>
        <X className="h-4 w-4" aria-hidden />
      </Button>
    </section>
  );
}
