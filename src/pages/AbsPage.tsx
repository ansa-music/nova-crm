import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Eye, EyeOff, FileChartColumn, FileSpreadsheet, Gift, HardHat, Settings2, Target, TrendingUp, Trophy, UserRound } from "lucide-react";
import { toast } from "sonner";
import { AbsSheetSetupDialog } from "@/components/abs/AbsSheetSetupDialog";
import { AbsSheetView } from "@/components/abs/AbsSheetView";
import { GrossRating } from "@/components/abs/GrossRating";
import { PlaceMark } from "@/components/abs/PlaceMark";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { BonusChip, formatMoneyCompact, ordersWord, Panel, StatTile } from "@/components/overview/OverviewParts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAmountsHidden } from "@/hooks/useAmountsHidden";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentPeriodKey, usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import { useDeskLoads, useOwnerDeskRecount } from "@/hooks/useDeskLoads";
import { useFinOsStats } from "@/hooks/useFinOsStats";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useAbsSheet } from "@/services/absSheetService";
import type { GrossKind } from "@/services/finGrossService";
import { updateAbsSheetOnly } from "@/services/workspaceService";
import { currentLoadTabId } from "@/services/monthTabService";
import { fetchOsDeskMonthStats, type OsDeskMonthStats } from "@/services/osDeskStatsService";
import { buildOsAbs, sortOsAbs, type OsAbsRow } from "@/utils/absStats";
import { cn } from "@/utils/cn";
import { firestoreErrorText } from "@/utils/dbError";
import { DEFAULT_STATUS_OPTIONS } from "@/utils/columnOptions";
import { formatCurrency, formatNumber } from "@/utils/format";
import { teamTotals, bonusForPlace, buildOverview, rankByDone, type OverviewTechnician } from "@/utils/overviewStats";
import { osPayOf, techBonusesOf } from "@/utils/payment";
import { isFinPeriod, periodLabel, periodNoun, periodRange } from "@/utils/periods";
import { personLabel } from "@/utils/peopleDesks";
import { effectiveTechLoadKinds } from "@/utils/techLoad";
import { useTerms } from "@/config/siteTerms";
import { WeeklyScoreChip } from "@/components/technicians/WeeklyScore";
import { publicWeeklyResults, useWeeklyRating, weeklyScoreOf, type WeeklyResults } from "@/services/weeklyRatingService";
import type { StatusOption } from "@/types";

const NO_OPTIONS: StatusOption[] = [];
type View = "tech" | "os" | "sheet" | "gross";

/**
 * «ABS система» (просьба Nurba 23.09.2026) — зарплатные рейтинги месяца.
 *
 * Технари: касса «Готово» решает место и премию (топ-3), рядом — грязная
 * касса (все заказы месяца) и «Ждём оплату» — деньги, которые ещё не пришли.
 * ОС: KPI — доля заказов в «Готово», топ по апсейлам, процент от апсейла
 * после комиссии, доп. оклад лучшему по KPI и фикс за пороги KPI.
 * Суммы и проценты задаёт Owner в «Настройки → Касса».
 *
 * «Таблица» (17.10.2026): живая копия листов Google-таблицы фин. отчёта —
 * services/absSheetService.ts. Вкладка видна Owner (подключить) и всем, кому
 * Owner открыл таблицу; при «Скрыть суммы» — только руководству. С 18.10.2026
 * ABS открывается на ней (адрес без `?v`), рейтинги — `?v=tech` / `?v=os`; кому
 * таблица не открыта — на «Технарях», как раньше.
 *
 * «Только таблица» (`workspace.absSheetOnly`, переключатель Owner в шапке,
 * 18.10.2026): у всех одна таблица, вкладки и кнопки рейтингов скрыты, цифры
 * столов для рейтингов не читаются.
 *
 * «Рейтинг» (`?v=gross`, 28.12.2026) — места по грязной кассе из Google-таблицы
 * ОС (GrossRating.tsx); есть и при «Только таблица», и до января, и после.
 * Переключателя «Дашборд / Оценки» здесь больше нет: это раздел меню «Таблица».
 */
export default function AbsPage() {
  const t = useTerms();
  const { activeWorkspace, activeWorkspaceId, members, pages, osDesks } = useWorkspace();
  const permissions = usePermissions();
  const { profile } = useAuth();
  const uid = profile?.uid ?? "";
  const monthKey = useCurrentPeriodKey();
  const periods = usePeriodSettings();
  const finOnly = isFinPeriod(monthKey, periods);
  const range = useMemo(() => periodRange(monthKey, periods), [monthKey, periods]);
  const [params, setParams] = useSearchParams();
  const rawView = params.get("v");
  const enabled = permissions.isResolved;
  const amountsHidden = useAmountsHidden();
  const isOwner = permissions.actsAsOwner;
  const sheetOnly = Boolean(activeWorkspace?.absSheetOnly);
  const [sheetOnlyBusy, setSheetOnlyBusy] = useState(false);
  // Читаем таблицу всегда (не только на её вкладке): по ответу решается, есть ли
  // вкладка и куда открывать ABS. Опрос раз в 20 с — второй вызов ниже, только
  // пока она на экране.
  const sheet = useAbsSheet(activeWorkspaceId, enabled && !amountsHidden, false);
  const sheetChip = !amountsHidden && (isOwner || (sheet.connected && sheet.allowed));
  // Ответа ещё нет — держим «Таблицу» (скелет), чтобы ABS не прыгал с рейтинга на неё.
  const sheetPending = sheet.status === "idle" || sheet.status === "loading";
  const sheetDefault = !amountsHidden && (sheetPending || (sheetChip && (!isOwner || sheet.status !== "missing")));
  const view: View = rawView === "gross"
    ? "gross"
    : sheetOnly
    ? "sheet"
    : rawView === "os" ? "os" : rawView === "tech" ? "tech" : rawView === "sheet" || sheetDefault ? "sheet" : "tech";
  useAbsSheet(activeWorkspaceId, enabled && !amountsHidden && view === "sheet", true);
  const [sheetSetup, setSheetSetup] = useState(false);
  // Кто сам только ОС — сначала рейтинг ОС.
  const pureOs = permissions.roles.length > 0 && permissions.roles.every((role) => role === "os");
  const grossKind: GrossKind = params.get("k") === "os" || (params.get("k") !== "tech" && pureOs) ? "os" : "tech";
  const onDesks = view === "tech" || view === "os";

  const { loads, failed, synced } = useDeskLoads(activeWorkspaceId, enabled && !sheetOnly);
  // Оценка недели (анонимная, средний балл прошлой недели) — рядом с местом в ABS.
  const weeklyResults = publicWeeklyResults(useWeeklyRating(activeWorkspaceId, enabled && !sheetOnly));
  useOwnerDeskRecount(enabled ? loads : null, synced);

  const statusOptions = activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS;
  const kinds = useMemo(() => effectiveTechLoadKinds(activeWorkspace), [activeWorkspace]);
  const bonuses = useMemo(() => techBonusesOf(activeWorkspace), [activeWorkspace]);
  const osPay = useMemo(() => osPayOf(activeWorkspace), [activeWorkspace]);
  // finOnly — в зависимостях: с ним у тех же столов меняется «вкладка» счётчиков.
  const currentTabOf = useMemo(() => (desk: Parameters<typeof currentLoadTabId>[0]) => currentLoadTabId(desk, monthKey), [monthKey, finOnly]);

  const overview = useMemo(
    () =>
      buildOverview({
        members,
        pages,
        loads: loads ?? [],
        ratingTotals: [],
        monthKey,
        statusOptions,
        kinds,
        responsibleOptions: activeWorkspace?.responsibleOptions ?? NO_OPTIONS,
        currentTabOf,
        today: range.dayTo,
        days: range.days,
      }),
    [members, pages, loads, monthKey, statusOptions, kinds, activeWorkspace, currentTabOf, range]
  );
  const techRanked = useMemo(() => rankByDone(overview.technicians, finOnly), [overview, finOnly]);

  // Апсейл ОС — со столов ОС (их читают все участники): сводка за месяц, кэш 5 минут.
  const [osStats, setOsStats] = useState<Record<string, OsDeskMonthStats | "error">>({});
  const [statsAttempt, setStatsAttempt] = useState(0);
  const retryUpsell = () => {
    // Неудачные — снова «…»; удачные чтения в кэше, заново они базу не трогают.
    setOsStats((prev) => Object.fromEntries(Object.entries(prev).filter(([, s]) => s !== "error")));
    setStatsAttempt((n) => n + 1);
  };
  // Месяц ведут по Google-таблице — сводки всех ОС считает база, строк столов ОС не читаем.
  const finStats = useFinOsStats(activeWorkspaceId, monthKey, finOnly && view === "os");
  const osDeskKey = osDesks.map((d) => d.id).join(",");
  useEffect(() => {
    if (!activeWorkspaceId || view !== "os" || finOnly) return;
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
  }, [activeWorkspaceId, osDeskKey, view, range, statsAttempt, finOnly]);

  const osRows = useMemo(
    () =>
      sortOsAbs(
        buildOsAbs({
          members,
          pages,
          loads: loads ?? [],
          monthKey,
          currentTabOf,
          statusOptions,
          kinds,
          settings: osPay,
          upsellNetOf: (id) => {
            if (finOnly) return finStats.byUid.get(id)?.upsellSum ?? null;
            const s = osStats[id];
            return s && s !== "error" ? (s.upsellNetSum ?? s.upsellSum) : null;
          },
          upsellGrossOf: (id) => {
            if (finOnly) return finStats.byUid.get(id)?.upsellSum ?? null;
            const s = osStats[id];
            return s && s !== "error" ? s.upsellSum : null;
          },
        })
      ),
    [members, pages, loads, monthKey, currentTabOf, statusOptions, kinds, osPay, osStats, finOnly, finStats.byUid]
  );
  const upsellFailed = useMemo(
    () => new Set(osRows.filter((r) => (finOnly ? finStats.status === "error" : osStats[r.member.uid] === "error")).map((r) => r.member.uid)),
    [osRows, osStats, finOnly, finStats.status]
  );

  const monthName = periodLabel(monthKey, periods);
  const noun = periodNoun(monthKey);
  const setView = (v: View) => setParams(v === "sheet" ? {} : { v }, { replace: true });

  const toggleSheetOnly = async () => {
    if (!activeWorkspaceId || sheetOnlyBusy) return;
    const next = !sheetOnly;
    setSheetOnlyBusy(true);
    try {
      await updateAbsSheetOnly(activeWorkspaceId, next);
      if (next && onDesks) setParams({}, { replace: true });
      toast.success(next ? "ABS: только таблица — у всех" : "Рейтинги ABS снова видны");
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось переключить"));
    } finally {
      setSheetOnlyBusy(false);
    }
  };
  const sheetOnlyButton = isOwner ? (
    <button
      type="button"
      onClick={() => void toggleSheetOnly()}
      disabled={sheetOnlyBusy}
      aria-pressed={sheetOnly}
      title={sheetOnly ? "Вернуть вкладки «Премии технарей» и «KPI ОС» и кнопки рейтингов" : "Скрыть у всех вкладки «Премии технарей» и «KPI ОС» и кнопки рейтингов — оставить только таблицу"}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border px-3 text-sm disabled:opacity-60 sm:min-h-9",
        sheetOnly ? "border-primary/40 bg-primary/12 text-primary hover:bg-primary/20" : "border-border hover:bg-accent"
      )}
      data-abs-sheet-only
    >
      {sheetOnly ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
      {sheetOnly ? "Показать рейтинги" : "Только таблица"}
    </button>
  ) : null;

  if (!permissions.isResolved || (onDesks && loads === null && !failed)) {
    return (
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-5 sm:p-8">
          <Skeleton className="h-8 w-60" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-5 sm:p-8">
      <PageHeader
        className="mb-0"
        eyebrow={view === "gross" ? "ABS" : `ABS · ${monthName}`}
        title={t("abs", "one")}
        description={
          view === "gross"
            ? "Кто на каком месте по грязной кассе — цифры из Google-таблицы, обновляются сами."
            : sheetOnly
            ? "Фин. отчёт из Google-таблицы — обновляется сам, через секунды после правки."
            : `Касса и доплаты за ${noun}: технари — по «Готово», ОС — по KPI и апсейлам. Суммы и проценты задаёт Owner.`
        }
        actions={
          sheetOnly ? (
            sheetOnlyButton
          ) : (
            <>
              {sheetOnlyButton}
              <Link
                to="/reports"
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-accent sm:min-h-9"
              >
                <FileChartColumn className="h-4 w-4" />
                Прошлые периоды
              </Link>
              {isOwner ? (
                <Link
                  to="/settings?tab=cashbox"
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-accent sm:min-h-9"
                >
                  <Settings2 className="h-4 w-4" />
                  Настроить
                </Link>
              ) : null}
            </>
          )
        }
        filters={
          sheetOnly && amountsHidden ? undefined : (
            <>
              {sheetChip && (
                <button type="button" className={pageChipClass(view === "sheet")} onClick={() => setView("sheet")} data-abs-sheet-chip>
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Таблица
                </button>
              )}
              {!amountsHidden && (
                <button type="button" className={pageChipClass(view === "gross")} onClick={() => setView("gross")} data-abs-gross-chip>
                  <Trophy className="h-3.5 w-3.5" />
                  Рейтинг
                </button>
              )}
              {!sheetOnly && (
                <>
                  <button type="button" className={pageChipClass(view === "tech")} onClick={() => setView("tech")}>
                    <HardHat className="h-3.5 w-3.5" />
                    Премии технарей
                  </button>
                  <button type="button" className={pageChipClass(view === "os")} onClick={() => setView("os")}>
                    <UserRound className="h-3.5 w-3.5" />
                    KPI ОС
                  </button>
                </>
              )}
            </>
          )
        }
      />

      {failed && onDesks && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Не удалось загрузить цифры столов. Обновите страницу.
        </p>
      )}

      {view === "os" && upsellFailed.size > 0 && (
        <Alert
          tone="warning"
          title="Апсейлы части ОС не прочитались — доплаты занижены"
          action={
            <Button size="sm" variant="outline" onClick={finOnly ? () => void finStats.reload() : retryUpsell}>
              Повторить
            </Button>
          }
        >
          У этих ОС ниже — «не прочиталось», в общих цифрах их апсейлов нет.
        </Alert>
      )}

      {view === "gross" ? (
        amountsHidden ? (
          <EmptyState bordered icon={<Trophy />} title="Суммы скрыты" description="Owner скрыл суммы — рейтинг по кассе видит только руководство." />
        ) : (
          <GrossRating
            workspaceId={activeWorkspaceId}
            members={members}
            uid={uid}
            isLead={permissions.canManageUsers}
            kind={grossKind}
            onKind={(k) => setParams({ v: "gross", k }, { replace: true })}
          />
        )
      ) : view === "sheet" ? (
        amountsHidden ? (
          <EmptyState bordered icon={<FileSpreadsheet />} title="Суммы скрыты" description="Owner скрыл суммы — таблица фин. отчёта видна только руководству." />
        ) : (
          <AbsSheetView
            workspaceId={activeWorkspaceId ?? ""}
            state={sheet}
            isOwner={isOwner}
            isLead={permissions.canManageUsers}
            onSetup={() => setSheetSetup(true)}
          />
        )
      ) : finOnly && loads === null ? null : view === "tech" ? (
        <TechSection ranked={techRanked} bonuses={bonuses} myUid={uid} noun={noun} weekly={weeklyResults} fin={finOnly} />
      ) : (
        <OsSection
          rows={osRows}
          settings={osPay}
          myUid={uid}
          noun={noun}
          weekly={weeklyResults}
          loadingUpsell={finOnly ? finStats.status === "loading" : osDesks.some((d) => d.responsibleUserId && !osStats[d.responsibleUserId])}
          upsellFailed={upsellFailed}
          fin={finOnly}
          amountsHidden={amountsHidden}
          counted={!finOnly || overview.technicians.some((t) => t.counted)}
        />
      )}

      {isOwner && activeWorkspaceId && (
        <AbsSheetSetupDialog workspaceId={activeWorkspaceId} open={sheetSetup} onOpenChange={setSheetSetup} />
      )}
    </div>
  );
}

/** `value: null` — данных нет: прочерк, а не ноль. */
function Money({ label, value, strong, tone }: { label: string; value: number | null; strong?: boolean; tone?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={cn("tabular-nums", strong ? "text-base font-semibold" : "text-sm", tone)}
        title={value === null ? undefined : formatCurrency(value)}
      >
        {value === null ? "—" : formatMoneyCompact(value)}
      </p>
    </div>
  );
}

/** Цифр из Google-таблицы за этот месяц нет ни у кого. */
function NoFinData({ noun }: { noun: string }) {
  return (
    <EmptyState
      eyebrow="ABS"
      title={`Нет данных за ${noun}`}
      description="Цифры берутся из Google-таблицы. Они появятся, когда в ней будут листы этого месяца и в строках — технари."
    />
  );
}

function TechSection({
  ranked,
  bonuses,
  myUid,
  noun,
  weekly,
  fin,
}: {
  ranked: OverviewTechnician[];
  bonuses: number[];
  myUid: string;
  noun: string;
  weekly: WeeklyResults | null;
  /** Месяц ведут по Google-таблице: у кого цифр нет, пишем «нет данных», а не нули. */
  fin: boolean;
}) {
  const { doneTotal: done, grandTotal: dirty } = teamTotals(ranked);
  const waiting = ranked.reduce((n, t) => n + t.paymentTotal, 0);
  const bonusSum = ranked.slice(0, 3).reduce((n, t, i) => n + bonusForPlace(bonuses, i, t.doneTotal), 0);
  if (ranked.length === 0) {
    return <EmptyState eyebrow="ABS" title="Пока нет технарей со столами" description="Рейтинг появится, когда у технарей будут столы с заказами этого месяца." />;
  }
  if (fin && ranked.every((t) => !t.counted)) return <NoFinData noun={noun} />;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile accent label="Касса «Готово»" value={formatMoneyCompact(done)} title={formatCurrency(done)} sub="по ней места и премии" />
        <StatTile label="Грязная касса" value={formatMoneyCompact(dirty)} title={formatCurrency(dirty)} sub={`все заказы за ${noun}`} />
        <StatTile label="Ждём оплату" value={formatMoneyCompact(waiting)} title={formatCurrency(waiting)} sub="ещё не пришло" />
        <StatTile label="Премии топ-3" value={formatMoneyCompact(bonusSum)} title={formatCurrency(bonusSum)} sub={bonuses.map((b) => formatMoneyCompact(b)).join(" / ")} />
      </div>
      <Panel eyebrow="Рейтинг кассы" title="Технари — по сумме «Готово»">
        <ol className="flex flex-col gap-2">
          {ranked.map((tech, i) => {
            const bonus = bonusForPlace(bonuses, i, tech.doneTotal);
            const me = tech.member.uid === myUid;
            const noData = fin && !tech.counted;
            return (
              <li
                key={tech.member.uid}
                className={cn(
                  "grid gap-x-3 gap-y-2 rounded-xl border border-border/60 px-3 py-2.5 [grid-template-columns:auto_minmax(0,1fr)] sm:[grid-template-columns:auto_minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_7.5rem]",
                  me && "border-primary/40 bg-primary/[0.06]",
                  i < 3 && tech.doneTotal > 0 && !me && "bg-card/60"
                )}
              >
                <PlaceMark place={noData ? null : i + 1} />
                <div className="flex min-w-0 items-center gap-2.5">
                  <MemberAvatar id={tech.member.uid} name={tech.member.name} nickname={tech.member.nickname} photoURL={tech.member.photoURL} className="h-8 w-8 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {personLabel(tech.member)}
                      {me ? <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">вы</span> : null}
                    </p>
                    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>
                        {noData
                          ? `нет данных за ${noun}`
                          : `${formatNumber(tech.summary.total)} ${ordersWord(tech.summary.total)} · готово ${formatNumber(tech.summary.done)}`}
                      </span>
                      <WeeklyScoreChip score={weeklyScoreOf(weekly, "os_tech", tech.member.uid)} who="tech" label="нед." />
                    </p>
                  </div>
                </div>
                <div className="col-span-2 grid grid-cols-3 gap-2 sm:contents">
                  <Money label="Готово" value={noData ? null : tech.doneTotal} strong />
                  <Money label="Грязная" value={noData ? null : tech.grandTotal} tone="text-muted-foreground" />
                  <Money label="Ждём оплату" value={noData ? null : tech.paymentTotal} tone={tech.paymentTotal > 0 ? "text-success" : "text-muted-foreground"} />
                </div>
                <div className="col-span-2 flex items-center sm:col-span-1 sm:justify-end">
                  {bonus > 0 ? <BonusChip amount={bonus} className="text-[11px]" /> : null}
                </div>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-[11px] text-muted-foreground">
          Место считается только по «Готово». Грязная касса — все заказы месяца с суммой, «Ждём оплату» — заказы в этом статусе.
          {fin ? " Цифры — из Google-таблицы, по заказам, где вписан технарь." : ""}
        </p>
      </Panel>
    </>
  );
}

function kpiTone(pct: number | null) {
  if (pct === null) return "bg-muted";
  if (pct >= 75) return "bg-success";
  if (pct >= 50) return "bg-primary";
  if (pct >= 25) return "bg-warning";
  return "bg-destructive";
}

function OsSection({
  rows,
  settings,
  myUid,
  noun,
  loadingUpsell,
  upsellFailed,
  weekly,
  fin,
  amountsHidden,
  counted,
}: {
  rows: OsAbsRow[];
  settings: ReturnType<typeof osPayOf>;
  myUid: string;
  noun: string;
  loadingUpsell: boolean;
  /** ОС, чей стол не прочитался: апсейл неизвестен, а не ноль. */
  upsellFailed: ReadonlySet<string>;
  weekly: WeeklyResults | null;
  /** Месяц ведут по Google-таблице: апсейл — как вписан, комиссии в таблице нет. */
  fin: boolean;
  /** «Скрыть суммы»: апсейлов из таблицы база не отдаёт — топа по ним нет. */
  amountsHidden: boolean;
  /** Заказы месяца посчитаны; false — «нет данных», а не 0 из 0. */
  counted: boolean;
}) {
  if (rows.length === 0) {
    return <EmptyState eyebrow="ABS" title="Пока нет ОС с ником" description="KPI считается по нику ОС в заказах: закрепите ник ОС на «Команде»." />;
  }
  const orders = rows.reduce((n, r) => n + r.summary.total, 0);
  const done = rows.reduce((n, r) => n + r.done, 0);
  const upsell = rows.reduce((n, r) => n + (r.upsellNet ?? 0), 0);
  const pay = rows.reduce((n, r) => n + r.totalPay, 0);
  const byKpi = rows.filter((r) => r.kpiPlace).sort((a, b) => (a.kpiPlace ?? 0) - (b.kpiPlace ?? 0)).slice(0, 3);
  const byUpsell = rows.filter((r) => r.upsellPlace).sort((a, b) => (a.upsellPlace ?? 0) - (b.upsellPlace ?? 0)).slice(0, 3);
  if (fin && !counted && !loadingUpsell && rows.every((r) => r.upsellNet === null) && upsellFailed.size === 0) return <NoFinData noun={noun} />;
  // В таблице нет сводки апсейлов этого ОС — «нет данных», а не «0 ₸».
  const upsellKnown = !fin || rows.some((r) => r.upsellNet !== null);
  const upsellTitle = fin ? "Апсейл" : "Апсейл после комиссии";
  const tiersText = settings.kpiTiers.length
    ? settings.kpiTiers.map((t) => `от ${t.minPct}% → ${formatMoneyCompact(t.amount)}`).join(" · ")
    : "пороги не заданы";

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile accent label="KPI всех ОС" value={orders ? `${Math.round((done / orders) * 100)}%` : "—"} meter={orders ? done / orders : null} sub={counted ? `${formatNumber(done)} из ${formatNumber(orders)} в «Готово»` : "нет данных"} />
        <StatTile
          label={upsellTitle}
          value={loadingUpsell && !upsell ? "…" : upsellKnown ? formatMoneyCompact(upsell) : "—"}
          title={upsellKnown ? formatCurrency(upsell) : undefined}
          sub={upsellKnown ? `${settings.upsellPct}% идёт ОС в зарплату` : "нет данных"}
        />
        <StatTile
          label="Заказов ОС"
          value={counted ? formatNumber(orders) : "—"}
          sub={!counted ? "нет данных" : fin ? `за ${noun}, где вписан технарь` : `за ${noun}, по столам технарей`}
        />
        <StatTile
          label="Доплаты ОС"
          value={(counted && upsellKnown) || pay > 0 ? formatMoneyCompact(pay) : "—"}
          title={formatCurrency(pay)}
          sub={!counted ? "без KPI — нет данных" : upsellKnown ? "% апсейла + KPI" : "без апсейла — нет данных"}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel eyebrow="Топ" title="По KPI — доля «Готово»">
          {byKpi.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              {counted ? `Ни у кого ещё нет ${settings.kpiMinOrders} заказов за ${noun}.` : "Нет данных."}
            </p>
          ) : (
            <ol className="flex flex-col gap-2">
              {byKpi.map((r) => (
                <li key={r.member.uid} className="flex min-w-0 items-center gap-2.5">
                  <PlaceMark place={r.kpiPlace} />
                  <MemberAvatar id={r.member.uid} name={r.member.name} nickname={r.member.nickname} photoURL={r.member.photoURL} className="h-7 w-7 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-sm">{personLabel(r.member)}</span>
                  <span className="font-mono text-sm font-semibold tabular-nums">{r.kpiPct}%</span>
                  {r.kpiTopPay > 0 ? <BonusChip amount={r.kpiTopPay} /> : null}
                </li>
              ))}
            </ol>
          )}
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Target className="h-3.5 w-3.5 shrink-0" />
            {settings.kpiTopBonus > 0 ? `1-е место — доп. оклад ${formatCurrency(settings.kpiTopBonus)}` : "Доп. оклад за 1-е место не задан"} · в топе — от{" "}
            {settings.kpiMinOrders} заказов
          </p>
        </Panel>
        <Panel eyebrow="Топ" title="По апсейлам">
          {byUpsell.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">{loadingUpsell ? "Считаю апсейлы…" : upsellFailed.size > 0 ? "Апсейлы не прочитались." : !upsellKnown ? "Нет данных." : fin && amountsHidden ? "Суммы скрыты." : `Апсейлов за ${noun} пока нет.`}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {byUpsell.map((r) => (
                <li key={r.member.uid} className="flex min-w-0 items-center gap-2.5">
                  <PlaceMark place={r.upsellPlace} />
                  <MemberAvatar id={r.member.uid} name={r.member.name} nickname={r.member.nickname} photoURL={r.member.photoURL} className="h-7 w-7 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-sm">{personLabel(r.member)}</span>
                  <span className="text-sm font-semibold tabular-nums" title={formatCurrency(r.upsellNet ?? 0)}>
                    {formatMoneyCompact(r.upsellNet ?? 0)}
                  </span>
                  {r.upsellPay > 0 ? <BonusChip amount={r.upsellPay} /> : null}
                </li>
              ))}
            </ol>
          )}
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <TrendingUp className="h-3.5 w-3.5 shrink-0" />
            {settings.upsellPct}% от каждого апсейла{fin ? "" : " после комиссии способа оплаты"} — в зарплату ОС
          </p>
        </Panel>
      </div>

      <Panel eyebrow="KPI и зарплата" title={`Все ОС за ${noun}`}>
        <ul className="flex flex-col gap-2">
          {rows.map((r) => {
            const me = r.member.uid === myUid;
            const s = r.summary;
            const failed = upsellFailed.has(r.member.uid);
            return (
              <li key={r.member.uid} className={cn("flex flex-col gap-2 rounded-xl border border-border/60 px-3 py-2.5", me && "border-primary/40 bg-primary/[0.06]")}>
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <PlaceMark place={r.kpiPlace} />
                  <MemberAvatar id={r.member.uid} name={r.member.name} nickname={r.member.nickname} photoURL={r.member.photoURL} className="h-8 w-8 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {personLabel(r.member)}
                      {me ? <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">вы</span> : null}
                    </p>
                    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>
                        {counted ? `${formatNumber(s.total)} ${ordersWord(s.total)}` : "заказы: нет данных"}
                        {!r.kpiEligible && s.total > 0 ? ` · для KPI нужно от ${settings.kpiMinOrders}` : ""}
                      </span>
                      <WeeklyScoreChip score={weeklyScoreOf(weekly, "tech_os", r.member.uid)} who="os" label="нед." />
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-lg font-semibold leading-none tabular-nums">{r.kpiPct === null ? "—" : `${r.kpiPct}%`}</p>
                    <p className="text-[10px] text-muted-foreground">KPI</p>
                  </div>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted/60" aria-hidden>
                  <div className={cn("h-full rounded-full transition-[width] duration-500", kpiTone(r.kpiPct))} style={{ width: `${r.kpiPct ?? 0}%` }} />
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <Count label="Готово" n={r.done} tone="border-success/40 text-success" />
                  <Count label="В работе" n={s.busy} tone="border-primary/40 text-primary" />
                  <Count label="Ждём оплату" n={s.payment} tone="border-warning/40 text-warning" />
                  <Count label="Переделка" n={s.rework} />
                  <Count label="Заморозка" n={s.freeze} />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/50 pt-2 text-xs">
                  <span className="text-muted-foreground">
                    Апсейл{" "}
                    {failed ? (
                      <span className="font-medium text-destructive">не прочиталось</span>
                    ) : fin && r.upsellNet === null && !loadingUpsell ? (
                      "— нет данных"
                    ) : (
                      <>
                        <span className="font-medium text-foreground tabular-nums" title={r.upsellGross !== null ? `вписано ${formatCurrency(r.upsellGross)}` : undefined}>
                          {r.upsellNet === null ? (loadingUpsell ? "…" : "—") : formatCurrency(r.upsellNet)}
                        </span>{" "}
                        → {settings.upsellPct}% = <span className="font-medium text-foreground tabular-nums">{formatCurrency(r.upsellPay)}</span>
                      </>
                    )}
                  </span>
                  {r.tier ? (
                    <span className="text-muted-foreground">
                      KPI от {r.tier.minPct}% → <span className="font-medium text-foreground">{formatCurrency(r.tier.amount)}</span>
                    </span>
                  ) : null}
                  {r.kpiTopPay > 0 ? (
                    <span className="text-muted-foreground">
                      топ-1 KPI → <span className="font-medium text-foreground">{formatCurrency(r.kpiTopPay)}</span>
                    </span>
                  ) : null}
                  <span className="ml-auto inline-flex items-center gap-1.5 font-medium">
                    <Gift className="h-3.5 w-3.5 text-success" />
                    доплаты <span className="tabular-nums text-success">{formatCurrency(r.totalPay)}</span>
                    {failed ? <span className="font-normal text-destructive">без апсейла</span> : null}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-[11px] text-muted-foreground">
          KPI = заказы в «Готово» / все заказы ОС за {noun}{" "}
          {fin ? "(из Google-таблицы, где вписаны и ОС, и технарь)" : "(по столам технарей, по нику ОС)"}. Пороги: {tiersText}.
        </p>
      </Panel>
    </>
  );
}

function Count({ label, n, tone }: { label: string; n: number; tone?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5", n === 0 && "opacity-50", tone)}>
      {label} <span className="font-semibold tabular-nums">{n}</span>
    </span>
  );
}
