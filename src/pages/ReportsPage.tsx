import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { Download, HardHat, Trophy, UserRound } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { formatMoneyCompact, ordersWord } from "@/components/overview/OverviewParts";
import { ScoreMeter } from "@/components/technicians/ScoreRating";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentPeriodKey, usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import { useDeskLoadHistoryState, useDeskLoads, useOrderRatingTotals } from "@/hooks/useDeskLoads";
import { useFinOsStats } from "@/hooks/useFinOsStats";
import { usePermissions } from "@/hooks/usePermissions";
import { useUrlState } from "@/hooks/useUrlState";
import { useWorkspace } from "@/hooks/useWorkspace";
import { currentLoadTabId } from "@/services/monthTabService";
import { fetchOsDeskMonthStats, type OsDeskMonthStats } from "@/services/osDeskStatsService";
import { buildOsAbs, sortOsAbs, type OsAbsRow } from "@/utils/absStats";
import { cn } from "@/utils/cn";
import { DEFAULT_STATUS_OPTIONS } from "@/utils/columnOptions";
import { downloadCsv } from "@/utils/csv";
import { formatCurrency, formatNumber, maskAmount } from "@/utils/format";
import { teamTotals, bonusForPlace, buildOverview, rankByDone, type OverviewTechnician } from "@/utils/overviewStats";
import { osPayOf, techBonusesOf } from "@/utils/payment";
import { isFinPeriod, periodLabel, periodNoun, periodRange, periodShortLabel, recentPeriodKeys } from "@/utils/periods";
import { personLabel } from "@/utils/peopleDesks";
import { effectiveTechLoadKinds } from "@/utils/techLoad";
import { formatScore } from "@/types/orderRating";
import type { DeskLoad, DeskLoadArchive, StatusOption, WorkspacePage } from "@/types";

const NO_OPTIONS: StatusOption[] = [];
const PERIODS_SHOWN = 12;
const VIEWS = ["techs", "os"] as const;
type View = (typeof VIEWS)[number];
/** Апсейлы ОС не прочитались: «—» и 0 читались бы как «апсейлов не было». */
const UNREAD = "не прочиталось";

/**
 * «Отчёты» — итоги прошлых периодов (просьба Nurba 26.09.2026: «оставить
 * отчёт-страницу за прошлые месяцы: какой технарь сколько сделал кассу, ОС
 * сколько выполнил»). Только агрегаты, которые читают все участники: архив
 * счётчиков столов (`deskLoadHistory` / `desk_load_history`), итоги оценок
 * заказов и сводки столов ОС за диапазон периода. Строки столов технарей
 * здесь не читаются никогда. Текущий период — по живым счётчикам, как
 * «Дашборд» и «ABS».
 */
export default function ReportsPage() {
  const { activeWorkspace, activeWorkspaceId, members, allPages, osDesks } = useWorkspace();
  const permissions = usePermissions();
  const { profile } = useAuth();
  const uid = profile?.uid ?? "";
  const currentKey = useCurrentPeriodKey();
  const periods = usePeriodSettings();
  const keys = useMemo(() => recentPeriodKeys(currentKey, PERIODS_SHOWN, periods), [currentKey, periods]);
  const [rawPeriod, setRawPeriod] = useUrlState<string>("p", currentKey);
  const selected = keys.includes(rawPeriod) ? rawPeriod : currentKey;
  const [view, setView] = useUrlState<View>("v", "techs", { values: VIEWS });
  const enabled = permissions.isResolved;
  const isCurrent = selected === currentKey;
  // Выбранный период вели по Google-таблице — и текущий, и уже закрытый.
  const fin = isFinPeriod(selected, periods);
  const range = useMemo(() => periodRange(selected, periods), [selected, periods]);

  const { loads, failed: loadsFailed } = useDeskLoads(activeWorkspaceId, enabled && isCurrent);
  const { history, status: archiveStatus, retry: retryArchive } = useDeskLoadHistoryState(activeWorkspaceId, keys[0], enabled);
  const { totals: ratingTotals } = useOrderRatingTotals(activeWorkspaceId, selected, enabled && view === "techs");

  // Столы — все, включая неактуальные: стол, ушедший в архив в октябре, в
  // сентябре работал. Столы ОС в кассу технарей не идут.
  const pages = useMemo(() => allPages.filter((p) => !p.osDesk), [allPages]);
  const statusOptions = activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS;
  const kinds = useMemo(() => effectiveTechLoadKinds(activeWorkspace), [activeWorkspace]);
  const bonuses = useMemo(() => techBonusesOf(activeWorkspace), [activeWorkspace]);
  const osPay = useMemo(() => osPayOf(activeWorkspace), [activeWorkspace]);

  // Счётчики выбранного периода: живые — у текущего, архив — у прошлых
  // (последняя запись каждого стола за период).
  const periodLoads = useMemo<DeskLoad[]>(() => {
    if (isCurrent) return loads ?? [];
    const latest = new Map<string, DeskLoadArchive>();
    for (const doc of history) {
      if (doc.monthKey !== selected) continue;
      const prev = latest.get(doc.pageId);
      if (!prev || (doc.updatedAt ?? 0) > (prev.updatedAt ?? 0)) latest.set(doc.pageId, doc);
    }
    return [...latest.values()];
  }, [isCurrent, loads, history, selected]);
  const archiveTabs = useMemo(() => new Map(periodLoads.map((l) => [l.pageId, l.subPageId])), [periodLoads]);
  const currentTabOf = useCallback(
    (desk: WorkspacePage) => (isCurrent ? currentLoadTabId(desk, selected) : (archiveTabs.get(desk.id) ?? null)),
    [isCurrent, selected, archiveTabs, fin]
  );

  const overview = useMemo(
    () =>
      buildOverview({
        members,
        pages,
        loads: periodLoads,
        ratingTotals: ratingTotals ?? [],
        monthKey: selected,
        statusOptions,
        kinds,
        responsibleOptions: activeWorkspace?.responsibleOptions ?? NO_OPTIONS,
        currentTabOf,
        today: range.dayTo,
        days: range.days,
      }),
    [members, pages, periodLoads, ratingTotals, selected, statusOptions, kinds, activeWorkspace, currentTabOf, range]
  );
  const techRanked = useMemo(() => rankByDone(overview.technicians, fin), [overview, fin]);

  // Апсейлы ОС — сводки столов ОС за диапазон периода (кэш 15 мин на диапазон).
  const [osStats, setOsStats] = useState<Record<string, OsDeskMonthStats | "error">>({});
  // «Повторить»: удачные чтения в кэше, заново читаются только неудачные столы.
  const [statsAttempt, setStatsAttempt] = useState(0);
  // Период вели по Google-таблице — сводки ОС считает база, строк столов ОС за него нет.
  const finStats = useFinOsStats(activeWorkspaceId, selected, enabled && fin && view === "os");
  const osDeskKey = osDesks.map((d) => d.id).join(",");
  useEffect(() => {
    setOsStats({});
    if (!activeWorkspaceId || view !== "os" || fin) return;
    let cancelled = false;
    for (const desk of osDesks) {
      if (!permissions.canAccessPage(desk) || !desk.responsibleUserId) continue;
      const owner = desk.responsibleUserId;
      void fetchOsDeskMonthStats(activeWorkspaceId, desk, { range })
        .then((s) => !cancelled && setOsStats((prev) => ({ ...prev, [owner]: s })))
        .catch(() => !cancelled && setOsStats((prev) => ({ ...prev, [owner]: "error" })));
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceId, osDeskKey, view, range, statsAttempt, fin]);

  const osRows = useMemo(
    () =>
      sortOsAbs(
        buildOsAbs({
          members,
          pages,
          loads: periodLoads,
          monthKey: selected,
          currentTabOf,
          statusOptions,
          kinds,
          settings: osPay,
          upsellNetOf: (id) => {
            if (fin) return finStats.byUid.get(id)?.upsellSum ?? null;
            const s = osStats[id];
            return s && s !== "error" ? (s.upsellNetSum ?? s.upsellSum) : null;
          },
          upsellGrossOf: (id) => {
            if (fin) return finStats.byUid.get(id)?.upsellSum ?? null;
            const s = osStats[id];
            return s && s !== "error" ? s.upsellSum : null;
          },
        })
      ),
    [members, pages, periodLoads, selected, currentTabOf, statusOptions, kinds, osPay, osStats, fin, finStats.byUid]
  );
  const upsellFailed = useMemo(
    () => new Set(osRows.filter((r) => (fin ? finStats.status === "error" : osStats[r.member.uid] === "error")).map((r) => r.member.uid)),
    [osRows, osStats, fin, finStats.status]
  );

  const label = periodLabel(selected, periods);
  const noun = periodNoun(selected);
  // Живые счётчики текущего периода лежат рядом с прошлым месяцем: в финский
  // период есть ли данные, говорит только «вкладка» самого периода.
  const counted = fin ? periodLoads.some((l) => l.src === "fin" && l.monthKey === selected) : periodLoads.length > 0;
  // «Счётчиков нет» — только когда чтение удалось: пока грузится или не
  // прочиталось, это было бы неправдой.
  const waiting = !isCurrent && archiveStatus === "loading";
  const unread = isCurrent ? loadsFailed : archiveStatus === "failed";
  const loadingUpsell = fin ? finStats.status === "loading" : osDesks.some((d) => d.responsibleUserId && !osStats[d.responsibleUserId]);

  const exportCsv = () => {
    // «Скрыть суммы»: в файле те же «•••», что на экране. Пустое остаётся пустым.
    const sum = (value: number) => maskAmount(String(value));
    const file = `otchet-${selected}-${view}.csv`;
    if (view === "techs") {
      downloadCsv(
        file,
        ["Место", "Технарь", "Заказов", "Готово, шт.", "Касса «Готово»", "Общая сумма", "Ждём оплату", "Оценка", "Оценено", "Премия"],
        techRanked.map((t, i) => [
          fin && !t.counted ? "" : String(i + 1),
          personLabel(t.member),
          t.counted ? String(t.summary.total) : "",
          t.counted ? String(t.summary.done) : "",
          t.counted ? sum(t.doneTotal) : "",
          t.counted ? sum(t.grandTotal) : "",
          t.counted ? sum(t.paymentTotal) : "",
          t.ratingAvg !== null ? formatScore(t.ratingAvg) : "",
          String(t.ratingCount),
          sum(bonusForPlace(bonuses, i, t.doneTotal)),
        ])
      );
    } else {
      downloadCsv(
        file,
        ["ОС", "Заказов", "Готово", "KPI, %", fin ? "Апсейл" : "Апсейл после комиссии", "% от апсейла", "Порог KPI", "Топ-1 KPI", "Итого доплат"],
        osRows.map((r) => {
          const failed = upsellFailed.has(r.member.uid);
          return [
            personLabel(r.member),
            String(r.summary.total),
            String(r.done),
            r.kpiPct === null ? "" : String(r.kpiPct),
            failed ? UNREAD : r.upsellNet === null ? "" : sum(r.upsellNet),
            failed ? UNREAD : fin && r.upsellNet === null ? "" : sum(r.upsellPay),
            r.tier ? sum(r.tier.amount) : "",
            sum(r.kpiTopPay),
            failed ? UNREAD : sum(r.totalPay),
          ];
        })
      );
    }
  };

  if (!permissions.isResolved || (isCurrent && loads === null && !loadsFailed)) {
    return (
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-5 sm:p-8">
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-5 sm:p-8">
      <PageHeader
        className="mb-0"
        eyebrow={`Отчёты · ${label}`}
        title="Отчёты за периоды"
        description="Касса и «Готово» технарей, KPI и апсейлы ОС — по каждому периоду. Прошлые периоды берутся из архива счётчиков, текущий — вживую."
        actions={
          <Button variant="outline" className="min-h-11 gap-1.5 sm:min-h-9" onClick={exportCsv} disabled={!counted || (view === "techs" ? techRanked.length === 0 : osRows.length === 0)}>
            <Download className="h-4 w-4" /> Скачать CSV
          </Button>
        }
        filters={
          <>
            <button type="button" className={pageChipClass(view === "techs")} onClick={() => setView("techs")}>
              <HardHat className="h-3.5 w-3.5" />
              Технари
            </button>
            <button type="button" className={pageChipClass(view === "os")} onClick={() => setView("os")}>
              <UserRound className="h-3.5 w-3.5" />
              ОС
            </button>
          </>
        }
      />

      {/* Периоды — новые слева; текущий помечен «идёт». */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Период">
        {[...keys].reverse().map((key) => {
          const on = key === selected;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={on}
              className={cn(pageChipClass(on), "shrink-0 whitespace-nowrap")}
              onClick={() => setRawPeriod(key)}
            >
              {periodShortLabel(key, periods)}
              {key === currentKey ? <span className="ml-1 text-[10px] text-muted-foreground">идёт</span> : null}
            </button>
          );
        })}
      </div>

      {loadsFailed && isCurrent && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Не удалось загрузить цифры столов. Обновите страницу.
        </p>
      )}

      {unread && !isCurrent && (
        <Alert
          tone="error"
          title="Архив счётчиков не прочитался"
          action={
            <Button size="sm" variant="outline" onClick={retryArchive}>
              Повторить
            </Button>
          }
        >
          Есть ли цифры за этот период — пока неизвестно.
        </Alert>
      )}

      {counted && view === "os" && upsellFailed.size > 0 && (
        <Alert
          tone="warning"
          title="Апсейлы части ОС не прочитались — доплаты занижены"
          action={
            <Button size="sm" variant="outline" onClick={() => (fin ? void finStats.reload() : setStatsAttempt((n) => n + 1))}>
              Повторить
            </Button>
          }
        >
          В строках этих ОС — «{UNREAD}», в «Итого» их апсейлов нет.
        </Alert>
      )}

      {waiting ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : unread && !counted ? null : !counted ? (
        <EmptyState
          eyebrow={label}
          title={fin ? "Нет данных за этот период" : isCurrent ? "Счётчиков за этот период ещё нет" : "За этот период счётчики не архивированы"}
          description={
            fin
              ? "Цифры берутся из Google-таблицы. Они появятся, когда в ней будут листы этого месяца и в строках — технари."
              : isCurrent
                ? "Стол публикует счётчики, пока открыта его вкладка периода; Owner пересчитывает столы на «Технарях»."
                : "Архив пишется, когда стол впервые публикует следующий период. Периоды до появления счётчиков в отчёт не попадают."
          }
          bordered
        />
      ) : view === "techs" ? (
        <TechTable ranked={techRanked} bonuses={bonuses} myUid={uid} noun={noun} fin={fin} />
      ) : (
        <OsTable rows={osRows} settings={osPay} myUid={uid} noun={noun} loadingUpsell={loadingUpsell} upsellFailed={upsellFailed} fin={fin} />
      )}

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>Премии и проценты — по текущим настройкам «Касса» и «ABS».</span>
        {fin ? <span>Цифры этого периода — из Google-таблицы: заказы, где вписан технарь.</span> : null}
        <Link to="/abs" className="inline-flex items-center gap-1 hover:text-foreground">
          <Trophy className="h-3 w-3" /> ABS этого {periodNoun(currentKey) === "месяц" ? "месяца" : "периода"} →
        </Link>
      </p>
    </div>
  );
}

const th = "px-2 py-2 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground";
const thNum = cn(th, "text-right");
const td = "px-2 py-2 align-middle";
const tdNum = cn(td, "text-right font-mono text-[12.5px] tabular-nums");

// На телефоне таблицу листают вбок: имя стоит у левого края, иначе не видно, чьи
// это цифры. Фон у липкой клетки непрозрачный и того же тона, что у строки, —
// иначе цифры просвечивают сквозь имя. Черты строк — на клетках (border-separate):
// общие черты collapse остаются под липкой клеткой.
const TABLE =
  "w-full border-separate border-spacing-0 text-sm [&_tbody>tr+tr>td]:border-t [&_tbody>tr+tr>td]:border-border/60 [&_tfoot_td]:border-t [&_tfoot_td]:border-border [&_thead_th]:border-b [&_thead_th]:border-border";
const NAME_CELL = "sticky left-0 z-[1] w-[9rem] max-w-[9rem] sm:w-auto sm:max-w-none";
const tinted = (tone: string): CSSProperties => ({ background: `linear-gradient(${tone}, ${tone}), hsl(var(--card))` });
const HEAD_BG = tinted("hsl(var(--muted) / 0.4)");
const FOOT_BG = tinted("hsl(var(--muted) / 0.3)");
const ME_BG = tinted("hsl(var(--primary) / 0.06)");
const ROW_BG: CSSProperties = { background: "hsl(var(--card))" };

function money(value: number) {
  return <span title={formatCurrency(value)}>{formatMoneyCompact(value)}</span>;
}

function TechTable({
  ranked,
  bonuses,
  myUid,
  noun,
  fin,
}: {
  ranked: OverviewTechnician[];
  bonuses: number[];
  myUid: string;
  noun: string;
  /** Период вели по Google-таблице: без цифр места нет. */
  fin: boolean;
}) {
  if (ranked.length === 0) {
    return <EmptyState eyebrow="Технари" title="Нет технарей со столами" description="В отчёт попадают технари, у которых есть столы." bordered />;
  }
  const counted = ranked.filter((t) => t.counted);
  const totals = {
    ...teamTotals(counted),
    done: counted.reduce((n, t) => n + t.summary.done, 0),
    paymentTotal: counted.reduce((n, t) => n + t.paymentTotal, 0),
    bonus: ranked.slice(0, 3).reduce((n, t, i) => n + bonusForPlace(bonuses, i, t.doneTotal), 0),
  };
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className={cn(TABLE, "min-w-[760px]")}>
        <thead className="bg-muted/40">
          <tr>
            <th className={cn(th, "w-10")}>#</th>
            <th className={cn(th, NAME_CELL)} style={HEAD_BG}>Технарь</th>
            <th className={thNum}>Заказов</th>
            <th className={thNum}>Готово, шт.</th>
            <th className={thNum}>Касса «Готово»</th>
            <th className={thNum}>Общая сумма</th>
            <th className={thNum}>Ждём оплату</th>
            <th className={th}>Оценка</th>
            <th className={thNum}>Премия</th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((t, i) => {
            const me = t.member.uid === myUid;
            const bonus = bonusForPlace(bonuses, i, t.doneTotal);
            return (
              <tr key={t.member.uid} className={cn(me && "bg-primary/[0.06]")}>
                <td className={cn(td, "text-muted-foreground tabular-nums")}>{fin && !t.counted ? "—" : i + 1}</td>
                <td className={cn(td, NAME_CELL)} style={me ? ME_BG : ROW_BG}>
                  <span className="flex min-w-0 items-center gap-2">
                    <MemberAvatar id={t.member.uid} name={t.member.name} nickname={t.member.nickname} photoURL={t.member.photoURL} className="h-6 w-6 shrink-0" />
                    <span className="truncate font-medium">{personLabel(t.member)}</span>
                    {me ? <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">вы</span> : null}
                  </span>
                </td>
                {t.counted ? (
                  <>
                    <td className={tdNum}>{formatNumber(t.summary.total)}</td>
                    <td className={tdNum}>{formatNumber(t.summary.done)}</td>
                    <td className={cn(tdNum, "font-semibold text-foreground")}>{money(t.doneTotal)}</td>
                    <td className={cn(tdNum, "text-muted-foreground")}>{money(t.grandTotal)}</td>
                    <td className={cn(tdNum, t.paymentTotal > 0 ? "text-success" : "text-muted-foreground")}>{money(t.paymentTotal)}</td>
                  </>
                ) : (
                  <td className={cn(td, "text-xs text-muted-foreground")} colSpan={5}>
                    нет данных за {noun}
                  </td>
                )}
                <td className={td}>
                  <ScoreMeter average={t.ratingAvg} count={t.ratingCount} size="sm" />
                </td>
                <td className={cn(tdNum, bonus > 0 ? "text-success" : "text-muted-foreground")}>{bonus > 0 ? money(bonus) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="bg-muted/30 font-medium">
          <tr>
            <td className={td} />
            <td className={cn(td, NAME_CELL)} style={FOOT_BG}>
              Итого · {counted.length} из {ranked.length}
            </td>
            <td className={tdNum}>{formatNumber(totals.orders)}</td>
            <td className={tdNum}>{formatNumber(totals.done)}</td>
            <td className={cn(tdNum, "font-semibold")}>{money(totals.doneTotal)}</td>
            <td className={tdNum}>{money(totals.grandTotal)}</td>
            <td className={tdNum}>{money(totals.paymentTotal)}</td>
            <td className={td} />
            <td className={tdNum}>{money(totals.bonus)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function OsTable({
  rows,
  settings,
  myUid,
  noun,
  loadingUpsell,
  upsellFailed,
  fin,
}: {
  rows: OsAbsRow[];
  settings: ReturnType<typeof osPayOf>;
  myUid: string;
  noun: string;
  loadingUpsell: boolean;
  /** ОС, чей стол не прочитался: апсейл неизвестен, а не ноль. */
  upsellFailed: ReadonlySet<string>;
  /** Период вели по Google-таблице: апсейл — как вписан, комиссии в таблице нет. */
  fin: boolean;
}) {
  if (rows.length === 0) {
    return <EmptyState eyebrow="ОС" title="Нет ОС с ником" description="KPI считается по нику ОС в заказах: закрепите ник ОС на «Команде»." bordered />;
  }
  const totals = {
    orders: rows.reduce((n, r) => n + r.summary.total, 0),
    done: rows.reduce((n, r) => n + r.done, 0),
    upsell: rows.reduce((n, r) => n + (r.upsellNet ?? 0), 0),
    upsellPay: rows.reduce((n, r) => n + r.upsellPay, 0),
    pay: rows.reduce((n, r) => n + r.totalPay, 0),
  };
  // Сводки апсейлов этого ОС в таблице нет — «нет данных», а не «0 ₸».
  const noUpsell = (r: OsAbsRow) => fin && r.upsellNet === null && !loadingUpsell;
  const upsellKnown = !rows.every(noUpsell);
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className={cn(TABLE, "min-w-[820px]")}>
        <thead className="bg-muted/40">
          <tr>
            <th className={cn(th, NAME_CELL)} style={HEAD_BG}>ОС</th>
            <th className={thNum}>Заказов</th>
            <th className={thNum}>Готово</th>
            <th className={thNum}>KPI</th>
            <th className={thNum}>{fin ? "Апсейл" : "Апсейл (после комиссии)"}</th>
            <th className={thNum}>{settings.upsellPct}% от апсейла</th>
            <th className={thNum}>Порог KPI</th>
            <th className={thNum}>Топ-1 KPI</th>
            <th className={thNum}>Итого доплат</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const me = r.member.uid === myUid;
            const failed = upsellFailed.has(r.member.uid);
            return (
              <tr key={r.member.uid} className={cn(me && "bg-primary/[0.06]")}>
                <td className={cn(td, NAME_CELL)} style={me ? ME_BG : ROW_BG}>
                  <span className="flex min-w-0 items-center gap-2">
                    <MemberAvatar id={r.member.uid} name={r.member.name} nickname={r.member.nickname} photoURL={r.member.photoURL} className="h-6 w-6 shrink-0" />
                    <span className="truncate font-medium">{personLabel(r.member)}</span>
                    {me ? <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">вы</span> : null}
                    {r.kpiPlace && r.kpiPlace <= 3 ? <span className="hidden shrink-0 text-[10px] text-muted-foreground sm:inline">#{r.kpiPlace} KPI</span> : null}
                  </span>
                </td>
                <td className={tdNum}>{formatNumber(r.summary.total)}</td>
                <td className={tdNum}>{formatNumber(r.done)}</td>
                <td className={cn(tdNum, "font-semibold")} title={!r.kpiEligible && r.summary.total > 0 ? `для KPI нужно от ${settings.kpiMinOrders} ${ordersWord(settings.kpiMinOrders)}` : undefined}>
                  {r.kpiPct === null ? "—" : `${r.kpiPct}%`}
                </td>
                <td className={tdNum} title={r.upsellGross !== null ? `вписано ${formatCurrency(r.upsellGross)}` : undefined}>
                  {failed ? <span className="whitespace-nowrap text-destructive">{UNREAD}</span> : noUpsell(r) ? <span className="whitespace-nowrap font-sans text-xs text-muted-foreground">нет данных</span> : r.upsellNet === null ? (loadingUpsell ? "…" : "—") : money(r.upsellNet)}
                </td>
                <td className={tdNum}>{failed || noUpsell(r) ? "—" : money(r.upsellPay)}</td>
                <td className={tdNum}>{r.tier ? money(r.tier.amount) : "—"}</td>
                <td className={tdNum}>{r.kpiTopPay > 0 ? money(r.kpiTopPay) : "—"}</td>
                <td className={cn(tdNum, "font-semibold text-success")}>
                  {money(r.totalPay)}
                  {failed ? <span className="block text-[10px] font-normal text-destructive">без апсейла</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="bg-muted/30 font-medium">
          <tr>
            <td className={cn(td, NAME_CELL)} style={FOOT_BG}>
              Итого за {noun}
            </td>
            <td className={tdNum}>{formatNumber(totals.orders)}</td>
            <td className={tdNum}>{formatNumber(totals.done)}</td>
            <td className={tdNum}>{totals.orders ? `${Math.round((totals.done / totals.orders) * 100)}%` : "—"}</td>
            <td className={tdNum}>{upsellKnown ? money(totals.upsell) : "—"}</td>
            <td className={tdNum}>{upsellKnown ? money(totals.upsellPay) : "—"}</td>
            <td className={td} colSpan={2} />
            <td className={cn(tdNum, "font-semibold")}>{money(totals.pay)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
