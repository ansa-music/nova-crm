import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsUp,
  Clock,
  Coffee,
  ExternalLink,
  GripVertical,
  ListOrdered,
  Moon,
  MoreHorizontal,
  Plus,
  Save,
  Send,
  SkipForward,
  Sun,
  Undo2,
  UserCog,
  X,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { OsQueueIssueSheet, type IssueResult, type QueueCandidate } from "@/components/osQueue/OsQueueIssueSheet";
import { OsQueueReceived } from "@/components/osQueue/OsQueueReceived";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/useAuth";
import { useFinOnly } from "@/hooks/useCurrentPeriodKey";
import { useUrlState } from "@/hooks/useUrlState";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  SHIFT_LABEL,
  almatyMidnight,
  almatyTodayStr,
  cancelQueueIssue,
  currentShift,
  errorCode,
  fetchOsQueue,
  issueFromQueue,
  issueLine,
  minutesLabel,
  osQueueApi,
  parseTimeLabel,
  shiftWindowStart,
  useOsQueue,
  type OsQueueIssue,
  type OsQueueMember,
  type OsQueuePayload,
  type OsQueueShift,
  type OsQueueState,
} from "@/services/osQueueService";
import { memberHasRole, type WorkspaceMember } from "@/types";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { deskFromLocation, deskNavState, deskRowHref } from "@/utils/deskLinks";
import { displayNameOf, myDisplayName } from "@/utils/displayName";
import { formatCount } from "@/utils/format";
import { paymentMethodsOf } from "@/utils/payment";

function timeOf(ms: number | null): string {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Almaty" });
}

/** Тикает раз в `ms` — для «отменить ещё N с» и смены смены по часам. */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

/** Тост с «Вернуть» один на всю очередь: прошлую правку после новой уже не вернуть. */
const UNDO_TOAST_ID = "osq-undo";
const UNDO_MS = 8000;

interface RunExtra {
  /** Что вернуть на экран, если база отказала (перетаскивание показано заранее). */
  revert?: OsQueueState;
  /** Обратная правка — кнопка «Вернуть» в тосте. */
  undo?: () => Promise<OsQueueState>;
}

interface MemberStats {
  today: number;
  shift: number;
  last: number | null;
}

/**
 * «Очередь ОС» (просьба владельца 12.12.2026): ОС получают заказы на свой
 * стол по очереди. Дневная и ночная смены, крупный «следующий», быстрое
 * управление порядком (перетаскивание и кнопки ↑↓), выдача вставкой текста
 * заказа, журнал выдач с отменой последней в течение 3 минут.
 *
 * Видят только ОС, Тимлид, Тимлид+ и Owner (пункт меню и база). Выдают и
 * правят Тимлиды, Owner и ответственные; сами ОС видят очередь со своей
 * позицией и ставят себе «отошёл / на месте».
 *
 * Столы ведутся по таблице ОС — строки на стол нет: свои полученные заказы ОС
 * видит карточками и вписывает в таблицу сам.
 */
export default function OsQueuePage() {
  const { activeWorkspaceId, activeWorkspace, members } = useWorkspace();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const uid = profile?.uid ?? "";
  const ws = activeWorkspaceId ?? "";
  const q = useOsQueue(activeWorkspaceId);
  const data = q.data;
  const finOnly = useFinOnly();
  const now = useNow(15_000);
  const dayStart = data?.settings.dayStart ?? 540;
  const nightStart = data?.settings.nightStart ?? 1260;
  const liveShift = currentShift(now, dayStart, nightStart);
  const [shiftParam, setShiftParam] = useUrlState<"auto" | OsQueueShift>("s", "auto", { values: ["auto", "day", "night"] });
  const shift: OsQueueShift = shiftParam === "auto" ? liveShift : shiftParam;
  const [issueOpen, setIssueOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [journalScope, setJournalScope] = useState<"shift" | "today">("shift");

  const byUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const nameOf = useCallback(
    (u: string, fallback = "") => {
      const m = byUid.get(u);
      return m ? displayNameOf(m) : fallback || "—";
    },
    [byUid]
  );
  const senderName = useMemo(() => myDisplayName(profile, members), [profile, members]);
  const methods = useMemo(() => paymentMethodsOf(activeWorkspace), [activeWorkspace]);

  const canManage = Boolean(data?.canManage);
  const shiftMembers = useMemo(() => (data?.members ?? []).filter((m) => m.shift === shift).sort((a, b) => a.pos - b.pos), [data, shift]);
  const nextUid = data?.next[shift] ?? null;
  const responsibles = data?.responsibles ?? [];

  // Статистика: сегодня (с полуночи по Алматы) и за текущее окно смены.
  const stats = useMemo(() => {
    const map = new Map<string, MemberStats>();
    if (!data) return map;
    const midnight = almatyMidnight(now);
    const windowStart = { day: shiftWindowStart("day", now, dayStart, nightStart), night: shiftWindowStart("night", now, dayStart, nightStart) };
    for (const it of data.issues) {
      if (it.status === "cancelled") continue;
      const s = map.get(it.recipientUid) ?? { today: 0, shift: 0, last: null };
      if (it.issuedAt >= midnight) s.today += 1;
      if (it.issuedAt >= windowStart[it.shift]) s.shift += 1;
      if (!s.last || it.issuedAt > s.last) s.last = it.issuedAt;
      map.set(it.recipientUid, s);
    }
    return map;
  }, [data, now, dayStart, nightStart]);

  // ОС workspace (для «добавить в смену» и ответственных).
  const osPeople = useMemo(
    () =>
      members
        .filter((m) => m.status === "active" && memberHasRole(m, "os"))
        .sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b), "ru")),
    [members]
  );
  const inQueue = useMemo(() => new Map((data?.members ?? []).map((m) => [m.uid, m])), [data]);
  const addable = osPeople.filter((m) => inQueue.get(m.uid)?.shift !== shift);

  const me = inQueue.get(uid) ?? null;
  const myPlace = me && me.shift === shift ? shiftMembers.findIndex((m) => m.uid === uid) + 1 : 0;

  // «Вернуть» в тосте живёт дольше рендера: пока он висит, могли сменить workspace.
  const wsRef = useRef(ws);
  wsRef.current = ws;

  /**
   * Вернуть прошлую правку. Сама база версию при перестановке не сверяет,
   * поэтому сначала читаем очередь: после правки её кто-то менял или выдали
   * заказ — старый порядок затёр бы чужое, такое не возвращаем.
   */
  const undoEdit = async (rev: number, restore: () => Promise<OsQueueState>) => {
    if (wsRef.current !== ws) return;
    setBusyKey("undo");
    try {
      const fresh = await fetchOsQueue(ws);
      if (wsRef.current !== ws) return;
      if (fresh.settings.rev !== rev) {
        q.apply(fresh);
        toast.info("Очередь уже изменилась", { description: "Вернуть нельзя — поправьте порядок вручную." });
        return;
      }
      const state = await restore();
      if (wsRef.current === ws) q.apply(state);
      toast.success("Очередь снова как была");
    } catch (error) {
      q.refresh();
      toast.error(error instanceof Error ? error.message : "Не удалось вернуть");
    } finally {
      setBusyKey(null);
    }
  };

  const run = async (key: string, fn: () => Promise<OsQueueState>, ok?: string, extra: RunExtra = {}) => {
    if (!ws) return;
    const { revert, undo } = extra;
    const revBefore = data?.settings.rev ?? null;
    setBusyKey(key);
    try {
      const state = await fn();
      q.apply(state);
      if (ok && undo) {
        // Версия выросла больше чем на одну — между делом очередь правил кто-то
        // ещё, и «как было» у нас на экране уже не то. Тогда без «Вернуть».
        const rev = state.settings.rev;
        const canUndo = revBefore !== null && rev === revBefore + 1;
        toast.success(ok, {
          id: UNDO_TOAST_ID,
          duration: UNDO_MS,
          // Явно и при отсутствии: тост с тем же id унаследовал бы прошлую кнопку.
          action: canUndo ? { label: "Вернуть", onClick: () => void undoEdit(rev, undo) } : undefined,
        });
      } else if (ok) toast.success(ok);
    } catch (error) {
      if (revert) q.apply(revert);
      if (revert || errorCode(error) === "NV409") q.refresh();
      toast.error(error instanceof Error ? error.message : "Не получилось");
    } finally {
      setBusyKey(null);
    }
  };

  const onSkip = () => {
    const ids = shiftMembers.map((m) => m.uid);
    void run("skip", () => osQueueApi.skip(ws, shift, data?.settings.rev ?? null), `${nextUid ? nameOf(nextUid) : "Следующий"} — в конец очереди`, {
      undo: () => osQueueApi.reorder(ws, shift, ids),
    });
  };

  const onRemove = (m: OsQueueMember) => {
    const ids = shiftMembers.map((x) => x.uid);
    void run(`rm:${m.uid}`, () => osQueueApi.remove(ws, m.uid), `${nameOf(m.uid)} убран(а) из очереди`, {
      // База ставит вернувшегося в конец и без паузы — возвращаем и то и другое.
      undo: async () => {
        await osQueueApi.add(ws, m.uid, shift);
        if (m.paused) await osQueueApi.setPaused(ws, m.uid, true);
        return osQueueApi.reorder(ws, shift, ids);
      },
    });
  };

  const openDeskRow = (desk: NonNullable<OsQueueIssue["desk"]>) =>
    navigate(deskRowHref(desk.page, desk.tab || null, desk.row), {
      state: deskNavState({ ...deskFromLocation(location), label: "Очередь ОС" }),
    });

  const onIssue = async (payload: OsQueuePayload, recipientUid: string): Promise<IssueResult> => {
    if (!data || !ws) return "error";
    try {
      const { issue, state } = await issueFromQueue({
        workspaceId: ws,
        shift,
        recipientUid,
        recipientName: nameOf(recipientUid),
        rev: data.settings.rev,
        payload,
        issuer: { uid, name: senderName },
      });
      q.apply(state);
      toast.success(`${issueLine(issue.summary)} → ${nameOf(recipientUid)}`, {
        description: finOnly
          ? "ОС получит все данные и впишет заказ в таблицу. Отменить можно 3 минуты — в журнале внизу."
          : "Заказ ляжет на стол ОС сам. Отменить можно 3 минуты — в журнале внизу.",
      });
      return "ok";
    } catch (error) {
      if (errorCode(error) === "NV409") {
        q.refresh();
        return "conflict";
      }
      toast.error(error instanceof Error ? error.message : "Не удалось выдать");
      return "error";
    }
  };

  const onCancel = async (issue: OsQueueIssue) => {
    const ok = await confirmDialog({
      title: "Отменить выдачу?",
      description: issue.desk
        ? `Очередь вернётся как была. Строка уже на столе у ${nameOf(issue.recipientUid, issue.recipientName)} — её база не удаляет: откройте и удалите, если заказ не его.`
        : finOnly
          ? `Очередь вернётся как была. ${nameOf(issue.recipientUid, issue.recipientName)} увидит отмену; если заказ уже вписан в таблицу ОС, строку надо убрать там.`
          : `Очередь вернётся как была, заказ на стол ${nameOf(issue.recipientUid, issue.recipientName)} не ляжет.`,
      confirmLabel: "Отменить выдачу",
    });
    if (!ok) return;
    setBusyKey(`cancel:${issue.id}`);
    try {
      const res = await cancelQueueIssue({ workspaceId: ws, issue, sender: { uid, name: senderName } });
      q.apply(res.state);
      const desk = res.issue.desk;
      toast.success("Выдача отменена", {
        description: desk ? "Строка осталась на столе ОС — удалите её вручную." : undefined,
        action: desk ? { label: "Открыть строку", onClick: () => openDeskRow(desk) } : undefined,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось отменить");
      q.refresh();
    } finally {
      setBusyKey(null);
    }
  };

  // Перетаскивание.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!data || !e.over || e.active.id === e.over.id) return;
    const ids = shiftMembers.map((m) => m.uid);
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    if (from < 0 || to < 0) return;
    const next = arrayMove(ids, from, to);
    // Сразу на экран, потом в базу. «Следующий» — вместе с порядком (первый без
    // паузы и с ролью ОС, как считает база), иначе карточка называла бы прежнего.
    const order = new Map(next.map((u, i) => [u, i + 1]));
    const ready = new Set(shiftMembers.filter((m) => !m.paused && m.eligible).map((m) => m.uid));
    q.apply({
      ...data,
      members: data.members.map((m) => (m.shift === shift && order.has(m.uid) ? { ...m, pos: order.get(m.uid)! } : m)),
      next: { ...data.next, [shift]: next.find((u) => ready.has(u)) ?? null },
    });
    void run("reorder", () => osQueueApi.reorder(ws, shift, next), "Порядок изменён", {
      revert: data,
      undo: () => osQueueApi.reorder(ws, shift, ids),
    });
  };

  const candidates: QueueCandidate[] = shiftMembers
    .filter((m) => m.eligible)
    .map((m) => ({ uid: m.uid, name: nameOf(m.uid), photoURL: byUid.get(m.uid)?.photoURL ?? null, paused: m.paused }));

  // Журнал.
  const journal = useMemo(() => {
    const list = data?.issues ?? [];
    if (journalScope === "today") {
      const midnight = almatyMidnight(now);
      return list.filter((i) => i.issuedAt >= midnight);
    }
    const start = shiftWindowStart(shift, now, dayStart, nightStart);
    return list.filter((i) => i.shift === shift && i.issuedAt >= start);
  }, [data, journalScope, shift, now, dayStart, nightStart]);
  const lastLiveId = useMemo(() => {
    const live = (data?.issues ?? []).filter((i) => i.shift === shift && i.status !== "cancelled");
    return live.length ? live.reduce((a, b) => (b.issuedAt > a.issuedAt ? b : a)).id : null;
  }, [data, shift]);
  // Мои заказы, у которых строки на столе нет и не будет: их вписывают в таблицу ОС.
  const received = useMemo(
    () => (data?.issues ?? []).filter((i) => i.recipientUid === uid && i.payload && !i.desk && (i.status === "delivered" || (finOnly && i.status === "pending"))),
    [data, uid, finOnly]
  );
  // Часы базы против часов телефона — для «ещё N с».
  const clockSkew = data ? data.now - Date.now() : 0;

  const loading = q.loading && !data;
  // Очередь не прочиталась: «в смене пока никого» было бы неправдой.
  const unread = !loading && !data && Boolean(q.error);
  const nextMember = nextUid ? byUid.get(nextUid) ?? null : null;
  const nextStats = nextUid ? stats.get(nextUid) : undefined;

  if (q.available === false) {
    return (
      <Shell>
        <Alert tone="info">«Очередь ОС» ещё не включена в базе — Owner вставит SQL, и раздел заработает.</Alert>
      </Shell>
    );
  }
  if (q.denied) {
    return (
      <Shell>
        <EmptyState bordered icon={<ListOrdered aria-hidden />} title="Раздел только для ОС и руководства" description="Очередь ОС видят ОС, Тимлиды и Owner." />
      </Shell>
    );
  }

  return (
    <Shell
      actions={
        canManage ? (
          <button
            type="button"
            onClick={() => setIssueOpen(true)}
            disabled={!data}
            className="osq-cta flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-[15px] font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Send className="h-5 w-5" aria-hidden />
            Выдать заказ
          </button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        {/* Смена. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="osq-shifts flex rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Смена">
            {(["day", "night"] as const).map((s) => {
              const on = s === shift;
              const Icon = s === "day" ? Sun : Moon;
              return (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setShiftParam(s === liveShift ? "auto" : s)}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-lg px-3 text-[14px] transition-colors",
                    on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden />
                  {SHIFT_LABEL[s]}
                  <span className={cn("hidden font-mono text-[11px] tabular-nums sm:inline", on ? "opacity-90" : "opacity-70")}>
                    {s === "day" ? `${minutesLabel(dayStart)}–${minutesLabel(nightStart)}` : `${minutesLabel(nightStart)}–${minutesLabel(dayStart)}`}
                  </span>
                  {s === liveShift && <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase", on ? "bg-primary-foreground/20" : "bg-[hsl(var(--success)/0.15)] text-[hsl(var(--success))]")}>сейчас</span>}
                </button>
              );
            })}
          </div>
          {shift !== liveShift && (
            <span className="text-[12px] text-muted-foreground">Вы смотрите не текущую смену — выдача пойдёт по ней.</span>
          )}
          {canManage && (
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              aria-expanded={settingsOpen}
              className="ml-auto flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-accent sm:min-h-9"
            >
              <UserCog className="h-4 w-4" aria-hidden />
              Смены и ответственные
            </button>
          )}
        </div>

        {unread && (
          <Alert
            tone="error"
            title="Не удалось загрузить очередь"
            action={
              <Button size="sm" variant="outline" onClick={q.refresh}>
                Повторить
              </Button>
            }
          >
            {q.error}
          </Alert>
        )}

        {settingsOpen && canManage && data && (
          <SettingsPanel
            data={data}
            osPeople={osPeople}
            nameOf={nameOf}
            busy={busyKey}
            onBounds={(d, n) => void run("bounds", () => osQueueApi.setBounds(ws, d, n), "Границы смен сохранены")}
            onResponsible={(u, on) => void run(`resp:${u}`, () => osQueueApi.setResponsible(ws, u, on))}
          />
        )}

        {loading ? (
          <LoadingSkeleton />
        ) : unread ? null : (
          <>
            {/* Следующий — крупно. */}
            <section className="osq-next relative overflow-hidden rounded-2xl border border-primary/40 bg-card p-4 sm:p-5" aria-label="Следующий по очереди" aria-live="polite">
              <p className="eyebrow">Следующий · {SHIFT_LABEL[shift].toLowerCase()} смена</p>
              {nextUid ? (
                <div className="mt-2 flex flex-wrap items-center gap-3 sm:gap-4">
                  <MemberAvatar id={nextUid} name={nextMember?.name} photoURL={nextMember?.photoURL} className="h-14 w-14 sm:h-16 sm:w-16" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[22px] font-semibold leading-tight text-foreground sm:text-[26px]">
                      {nameOf(nextUid)}
                      {nextUid === uid && <span className="ml-2 align-middle rounded-md bg-primary/15 px-1.5 py-0.5 text-[12px] font-medium text-primary">это вы</span>}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      {nextStats ? `Сегодня ${nextStats.today} · за смену ${nextStats.shift}` : "Сегодня ещё не получал(а)"}
                      {nextStats?.last ? ` · последний в ${timeOf(nextStats.last)}` : ""}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex w-full gap-2 sm:w-auto">
                      <button
                        type="button"
                        onClick={() => setIssueOpen(true)}
                        className="osq-cta flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-medium text-primary-foreground hover:bg-primary/90 sm:flex-none"
                      >
                        <Send className="h-4 w-4" aria-hidden />
                        Выдать
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === "skip"}
                        onClick={onSkip}
                        className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-border px-4 text-[14px] text-foreground hover:bg-accent disabled:opacity-50"
                        title="Следующий уходит в конец без заказа"
                      >
                        <SkipForward className="h-4 w-4" aria-hidden />
                        Пропустить
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-[15px] text-foreground">
                  {shiftMembers.length === 0 ? "В смене пока никого." : "Все в смене на паузе."}
                  {canManage && shiftMembers.length === 0 && <span className="text-muted-foreground"> Добавьте ОС ниже — одним нажатием.</span>}
                </p>
              )}
            </section>

            {/* Своя позиция у ОС и «отошёл / на месте». */}
            {me && (
              <div className={cn("osq-me flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-3 py-2", me.paused && "osq-me-paused")}>
                <span className="text-[14px] text-foreground">
                  {me.shift !== shift
                    ? `Вы в ${SHIFT_LABEL[me.shift].toLowerCase()} смене`
                    : me.paused
                      ? "Вы на паузе — заказы идут мимо вас"
                      : myPlace === 1 && nextUid === uid
                        ? "Вы следующий"
                        : `Вы ${myPlace}-й в очереди`}
                </span>
                <button
                  type="button"
                  disabled={busyKey === "me"}
                  onClick={() => void run("me", () => osQueueApi.setPaused(ws, uid, !me.paused), me.paused ? "Вы снова в очереди" : "Пауза — заказы пойдут мимо вас")}
                  className="ml-auto flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-accent disabled:opacity-50 sm:min-h-9"
                >
                  {me.paused ? <Check className="h-4 w-4" aria-hidden /> : <Coffee className="h-4 w-4" aria-hidden />}
                  {me.paused ? "Я на месте" : "Я отошёл(а)"}
                </button>
              </div>
            )}

            {received.length > 0 && <OsQueueReceived workspaceId={ws} issues={received} methods={methods} osName={senderName} />}

            {/* Очередь смены. */}
            <section aria-label="Очередь">
              <header className="mb-2 flex items-baseline justify-between gap-3 px-1">
                <h2 className="text-[13px] font-medium text-foreground">
                  Очередь · {formatCount(shiftMembers.length, ["человек", "человека", "человек"])}
                </h2>
                {canManage && shiftMembers.length > 1 && <span className="text-[12px] text-muted-foreground">тяните за ⋮⋮ или ↑↓</span>}
              </header>
              {shiftMembers.length === 0 ? (
                <EmptyState
                  bordered
                  icon={<ListOrdered aria-hidden />}
                  title={`В ${shift === "day" ? "дневной" : "ночной"} смене никого`}
                  description={canManage ? "Добавьте ОС кнопками ниже или верните запомненный состав." : "Очередь ставят Тимлиды и ответственные."}
                />
              ) : (
                <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
                  <SortableContext items={shiftMembers.map((m) => m.uid)} strategy={verticalListSortingStrategy}>
                    <ol className="flex flex-col gap-2">
                      {shiftMembers.map((m, i) => (
                        <QueueRow
                          key={m.uid}
                          member={m}
                          index={i}
                          count={shiftMembers.length}
                          person={byUid.get(m.uid) ?? null}
                          name={nameOf(m.uid)}
                          isNext={m.uid === nextUid}
                          isMe={m.uid === uid}
                          stats={stats.get(m.uid)}
                          canManage={canManage}
                          busy={busyKey !== null && busyKey.endsWith(m.uid)}
                          otherShift={shift === "day" ? "night" : "day"}
                          onMove={(op) => void run(`move:${m.uid}`, () => osQueueApi.move(ws, m.uid, op))}
                          onPause={() => void run(`pause:${m.uid}`, () => osQueueApi.setPaused(ws, m.uid, !m.paused))}
                          onTransfer={() =>
                            void run(`tr:${m.uid}`, () => osQueueApi.add(ws, m.uid, shift === "day" ? "night" : "day"), `${nameOf(m.uid)} — в ${shift === "day" ? "ночную" : "дневную"} смену`)
                          }
                          onRemove={() => onRemove(m)}
                        />
                      ))}
                    </ol>
                  </SortableContext>
                </DndContext>
              )}
            </section>

            {/* Состав: добавить одним тапом, запомнить/вернуть, очистить. */}
            {canManage && data && (
              <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3" aria-label="Состав смены">
                <div>
                  <p className="eyebrow mb-2">Добавить в {shift === "day" ? "дневную" : "ночную"} смену</p>
                  {addable.length === 0 ? (
                    <p className="text-[13px] text-muted-foreground">Все ОС уже в этой смене.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {addable.map((m) => {
                        const other = inQueue.get(m.uid);
                        return (
                          <button
                            key={m.uid}
                            type="button"
                            disabled={busyKey === `add:${m.uid}`}
                            onClick={() => void run(`add:${m.uid}`, () => osQueueApi.add(ws, m.uid, shift))}
                            className="flex min-h-11 items-center gap-2 rounded-full border border-dashed border-border py-1 pl-1 pr-3 text-[13px] text-foreground hover:border-primary hover:bg-primary/5 disabled:opacity-50"
                          >
                            <MemberAvatar id={m.uid} name={m.name} photoURL={m.photoURL} className="h-8 w-8" />
                            <span className="max-w-[9rem] truncate">{displayNameOf(m)}</span>
                            {other && <span className="text-[11px] text-muted-foreground">из {other.shift === "day" ? "дневной" : "ночной"}</span>}
                            <Plus className="h-4 w-4 text-primary" aria-hidden />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                  <button
                    type="button"
                    disabled={shiftMembers.length === 0 || busyKey === "save"}
                    onClick={() => void run("save", () => osQueueApi.saveTemplate(ws, shift), "Состав смены запомнен")}
                    className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-accent disabled:opacity-50 sm:min-h-9"
                  >
                    <Save className="h-4 w-4" aria-hidden />
                    Запомнить состав
                  </button>
                  <button
                    type="button"
                    disabled={data.templates[shift].length === 0 || busyKey === "apply"}
                    onClick={async () => {
                      const ok = await confirmDialog({
                        title: "Вернуть запомненный состав?",
                        description: `Смена станет: ${data.templates[shift].map((u) => nameOf(u)).join(", ")}. Порядок — как запоминали.`,
                        confirmLabel: "Вернуть",
                      });
                      if (ok) void run("apply", () => osQueueApi.applyTemplate(ws, shift), "Состав вернули");
                    }}
                    className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-accent disabled:opacity-50 sm:min-h-9"
                  >
                    <Undo2 className="h-4 w-4" aria-hidden />
                    Вернуть состав{data.templates[shift].length ? ` (${data.templates[shift].length})` : ""}
                  </button>
                  <button
                    type="button"
                    disabled={shiftMembers.length === 0 || busyKey === "clear"}
                    onClick={async () => {
                      const ok = await confirmDialog({
                        title: "Очистить смену?",
                        description: "Все уйдут из этой смены. Журнал выдач не трогается. Запомненный состав можно будет вернуть.",
                        confirmLabel: "Очистить",
                      });
                      if (ok) void run("clear", () => osQueueApi.clear(ws, shift), "Смена очищена");
                    }}
                    className="ml-auto flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 sm:min-h-9"
                  >
                    <X className="h-4 w-4" aria-hidden />
                    Очистить смену
                  </button>
                </div>
              </section>
            )}

            {/* Журнал. */}
            <section aria-label="Журнал выдач">
              <header className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-[13px] font-medium text-foreground">Выдачи</h2>
                <div className="flex gap-1.5" role="group" aria-label="Период журнала">
                  <button type="button" aria-pressed={journalScope === "shift"} onClick={() => setJournalScope("shift")} className={pageChipClass(journalScope === "shift")}>
                    Эта смена
                  </button>
                  <button type="button" aria-pressed={journalScope === "today"} onClick={() => setJournalScope("today")} className={pageChipClass(journalScope === "today")}>
                    Сегодня
                  </button>
                </div>
              </header>
              {journal.length === 0 ? (
                <EmptyState bordered icon={<Clock aria-hidden />} title="Выдач пока нет" description={canManage ? "Нажмите «Выдать заказ» и вставьте текст заказа." : "Здесь появятся заказы, выданные по очереди."} />
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                  {journal.map((it) => (
                    <JournalRow
                      key={it.id}
                      issue={it}
                      recipientName={nameOf(it.recipientUid, it.recipientName)}
                      issuerName={nameOf(it.issuedBy, it.issuedByName)}
                      isMine={it.recipientUid === uid}
                      canCancel={canManage && it.id === lastLiveId && it.status !== "cancelled" && now + clockSkew < it.cancelUntil}
                      cancelBusy={busyKey === `cancel:${it.id}`}
                      canOpen={Boolean(it.desk) && (canManage || it.recipientUid === uid)}
                      finOnly={finOnly}
                      onCancel={() => void onCancel(it)}
                      onOpen={() => it.desk && openDeskRow(it.desk)}
                    />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      {canManage && data && (
        <OsQueueIssueSheet
          open={issueOpen}
          onOpenChange={setIssueOpen}
          shiftLabel={SHIFT_LABEL[shift]}
          candidates={candidates}
          nextUid={nextUid}
          methods={methods}
          today={almatyTodayStr(now)}
          finOnly={finOnly}
          onIssue={onIssue}
        />
      )}
    </Shell>
  );
}

function Shell({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="osq-page mx-auto w-full min-w-0 max-w-3xl p-4 sm:p-8">
      <PageHeader
        eyebrow="ОС"
        title="Очередь ОС"
        description="Кому следующий заказ: дневная и ночная смены, выдача вставкой текста."
        actions={actions}
      />
      {children}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Загрузка">
      <Skeleton className="h-28 w-full rounded-2xl" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-border p-3">
          <Skeleton className="h-6 w-6 rounded-md" />
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

function QueueRow({
  member,
  index,
  count,
  person,
  name,
  isNext,
  isMe,
  stats,
  canManage,
  busy,
  otherShift,
  onMove,
  onPause,
  onTransfer,
  onRemove,
}: {
  member: OsQueueMember;
  index: number;
  count: number;
  person: WorkspaceMember | null;
  name: string;
  isNext: boolean;
  isMe: boolean;
  stats: MemberStats | undefined;
  canManage: boolean;
  busy: boolean;
  otherShift: OsQueueShift;
  onMove: (op: "up" | "down" | "first" | "last") => void;
  onPause: () => void;
  onTransfer: () => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: member.uid, disabled: !canManage });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "osq-row relative flex items-center gap-2 rounded-xl border border-border bg-card p-2 sm:gap-3 sm:p-2.5",
        isNext && "osq-row-next",
        isMe && "osq-row-me",
        member.paused && "osq-row-paused",
        isDragging && "z-10 shadow-lg"
      )}
    >
      {canManage && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Перетащить ${name}`}
          className="osq-grip flex h-11 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden />
        </button>
      )}
      <span className={cn("w-6 shrink-0 text-center font-mono text-[14px] tabular-nums", isNext ? "font-bold text-primary" : "text-muted-foreground")} aria-label={`${index + 1}-й`}>
        {index + 1}
      </span>
      <MemberAvatar id={member.uid} name={person?.name ?? name} photoURL={person?.photoURL} className="h-10 w-10 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="truncate text-[15px] font-medium text-foreground">{name}</span>
          {isNext && <span className="rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">следующий</span>}
          {isMe && <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary">вы</span>}
          {member.paused && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">пауза</span>}
          {!member.eligible && <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[11px] text-destructive">нет роли ОС</span>}
        </div>
        <p className="text-[12px] text-muted-foreground">
          сегодня {stats?.today ?? 0} · смена {stats?.shift ?? 0}
          {stats?.last ? ` · последний ${timeOf(stats.last)}` : ""}
        </p>
      </div>
      {canManage && (
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="Выше"
            disabled={index === 0 || busy}
            onClick={() => onMove("up")}
            className="hidden h-11 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 sm:flex sm:h-9 sm:w-9"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Ниже"
            disabled={index === count - 1 || busy}
            onClick={() => onMove("down")}
            className="hidden h-11 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 sm:flex sm:h-9 sm:w-9"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Действия: ${name}`}
                className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground sm:h-9 sm:w-9"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!isNext && (
                <DropdownMenuItem onSelect={() => onMove("first")}>
                  <ChevronsUp className="mr-2 h-4 w-4" aria-hidden />
                  Поставить следующим
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={index === 0} onSelect={() => onMove("up")} className="sm:hidden">
                <ArrowUp className="mr-2 h-4 w-4" aria-hidden />
                Выше
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onSelect={() => onMove("down")} className="sm:hidden">
                <ArrowDown className="mr-2 h-4 w-4" aria-hidden />
                Ниже
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onSelect={() => onMove("last")}>
                <SkipForward className="mr-2 h-4 w-4" aria-hidden />
                В конец
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onPause}>
                {member.paused ? <Check className="mr-2 h-4 w-4" aria-hidden /> : <Coffee className="mr-2 h-4 w-4" aria-hidden />}
                {member.paused ? "Снять паузу" : "Пауза (отошёл)"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onTransfer}>
                {otherShift === "night" ? <Moon className="mr-2 h-4 w-4" aria-hidden /> : <Sun className="mr-2 h-4 w-4" aria-hidden />}
                В {otherShift === "night" ? "ночную" : "дневную"} смену
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onRemove} className="text-destructive focus:text-destructive">
                <X className="mr-2 h-4 w-4" aria-hidden />
                Убрать из очереди
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
  );
}

function JournalRow({
  issue,
  recipientName,
  issuerName,
  isMine,
  canCancel,
  cancelBusy,
  canOpen,
  finOnly,
  onCancel,
  onOpen,
}: {
  issue: OsQueueIssue;
  recipientName: string;
  issuerName: string;
  isMine: boolean;
  canCancel: boolean;
  cancelBusy: boolean;
  canOpen: boolean;
  /** Строки на стол не ложатся — ОС вписывает заказ в таблицу. */
  finOnly: boolean;
  onCancel: () => void;
  onOpen: () => void;
}) {
  const cancelled = issue.status === "cancelled";
  return (
    <li className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5", isMine && "osq-journal-me", cancelled && "opacity-60")}>
      <span className="w-11 shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">{timeOf(issue.issuedAt)}</span>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[14px] text-foreground", cancelled && "line-through")}>{issueLine(issue.summary)}</p>
        <p className="truncate text-[12px] text-muted-foreground">
          → {recipientName}
          {isMine ? " (вам)" : ""} · выдал(а) {issuerName}
          {issue.shift === "night" ? " · ночь" : ""}
        </p>
      </div>
      <span className="shrink-0">
        {cancelled ? (
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">отменена</span>
        ) : issue.status === "delivered" ? (
          <span className="inline-flex items-center gap-0.5 rounded-md bg-[hsl(var(--success)/0.12)] px-1.5 py-0.5 text-[11px] text-[hsl(var(--success))]">
            <Check className="h-3 w-3" aria-hidden /> {issue.desk ? "на столе" : "выдан"}
          </span>
        ) : (
          <span
            className="rounded-md bg-[hsl(var(--warning)/0.14)] px-1.5 py-0.5 text-[11px] text-foreground"
            title={finOnly ? "ОС увидит заказ, как только откроет Nova" : (issue.lastError ?? "Ляжет на стол, как только ОС будет в сети")}
          >
            {issue.lastError && !finOnly ? "не легла — повтор" : "ждёт ОС"}
          </span>
        )}
      </span>
      {(canOpen || canCancel) && (
        <span className="flex shrink-0 gap-1">
          {canOpen && (
            <button
              type="button"
              onClick={onOpen}
              aria-label="Открыть строку на столе"
              className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground sm:h-8 sm:w-8"
            >
              <ExternalLink className="h-4 w-4" />
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={cancelBusy}
              onClick={onCancel}
              className="flex min-h-11 items-center gap-1 rounded-lg border border-border px-2.5 text-[12px] text-foreground hover:bg-accent disabled:opacity-50 sm:min-h-8"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden />
              Отменить
            </button>
          )}
        </span>
      )}
    </li>
  );
}

function SettingsPanel({
  data,
  osPeople,
  nameOf,
  busy,
  onBounds,
  onResponsible,
}: {
  data: OsQueueState;
  osPeople: WorkspaceMember[];
  nameOf: (uid: string, fallback?: string) => string;
  busy: string | null;
  onBounds: (dayStart: number, nightStart: number) => void;
  onResponsible: (uid: string, on: boolean) => void;
}) {
  const [day, setDay] = useState(minutesLabel(data.settings.dayStart));
  const [night, setNight] = useState(minutesLabel(data.settings.nightStart));
  const d = parseTimeLabel(day);
  const n = parseTimeLabel(night);
  const bad = d === null || n === null || d === n;
  const changed = d !== data.settings.dayStart || n !== data.settings.nightStart;
  const resp = new Set(data.responsibles);
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-3 sm:p-4" aria-label="Смены и ответственные">
      <div>
        <p className="eyebrow mb-2">Границы смен (Алматы)</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Sun className="h-3.5 w-3.5" aria-hidden /> Дневная с
            </span>
            <input type="time" value={day} onChange={(e) => setDay(e.target.value)} className="h-11 rounded-lg border border-border bg-background px-3 text-[14px] text-foreground" />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Moon className="h-3.5 w-3.5" aria-hidden /> Ночная с
            </span>
            <input type="time" value={night} onChange={(e) => setNight(e.target.value)} className="h-11 rounded-lg border border-border bg-background px-3 text-[14px] text-foreground" />
          </label>
          <button
            type="button"
            disabled={bad || !changed || busy === "bounds"}
            onClick={() => d !== null && n !== null && onBounds(d, n)}
            className="flex min-h-11 items-center gap-1.5 rounded-lg bg-primary px-4 text-[13px] text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            Сохранить
          </button>
        </div>
        {bad && <p className="mt-1 text-[12px] text-destructive">Время — ЧЧ:ММ, начало дневной и ночной не должно совпадать.</p>}
      </div>
      <div>
        <p className="eyebrow mb-1">Ответственные</p>
        <p className="mb-2 text-[12px] text-muted-foreground">
          Выдают заказы и правят очередь вместе с Тимлидами и Owner. Назначают Owner и Тимлиды; ответственный — только ОС.
        </p>
        {data.canAssign ? (
          osPeople.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">В workspace нет ОС.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {osPeople.map((m) => {
                const on = resp.has(m.uid);
                return (
                  <button
                    key={m.uid}
                    type="button"
                    aria-pressed={on}
                    disabled={busy === `resp:${m.uid}`}
                    onClick={() => onResponsible(m.uid, !on)}
                    className={cn(
                      "flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-[13px] disabled:opacity-50",
                      on ? "border-primary bg-primary/12 text-foreground" : "border-border text-foreground hover:bg-accent"
                    )}
                  >
                    <MemberAvatar id={m.uid} name={m.name} photoURL={m.photoURL} className="h-8 w-8" />
                    <span className="max-w-[9rem] truncate">{displayNameOf(m)}</span>
                    {on && <Check className="h-4 w-4 text-primary" aria-hidden />}
                  </button>
                );
              })}
            </div>
          )
        ) : data.responsibles.length === 0 ? (
          <p className="text-[13px] text-foreground">Не назначены</p>
        ) : (
          <p className="text-[13px] text-foreground">{data.responsibles.map((u) => nameOf(u)).join(", ")}</p>
        )}
      </div>
    </section>
  );
}
