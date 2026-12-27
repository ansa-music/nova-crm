import { Link } from "react-router";
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/common/EmptyState";
import { PersonalDeskSection } from "@/components/dashboard/PersonalDeskSection";
import {
  BonusChip,
  BonusTop,
  DailyChart,
  DoneLeaderboard,
  formatMoneyCompact,
  LeadersRow,
  LoadChart,
  MonthlyChart,
  ordersWord,
  OsBars,
  RatingLeaderboard,
  StatTile,
  StatusBars,
  ratingsWord,
} from "@/components/overview/OverviewParts";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentPeriodKey, usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import {
  useDeskLoadHistory,
  useDeskLoads,
  useOrderRatingTotals,
  useOwnerDeskRecount,
} from "@/hooks/useDeskLoads";
import { MonthlyRatingTop, type MonthlyTopEntry } from "@/components/technicians/MonthlyRatingTop";
import { useMembersRefresh } from "@/hooks/useMembersRefresh";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { osNickLabel } from "@/services/memberService";
import { currentLoadTabId } from "@/services/monthTabService";
import { isFinPeriod, periodLabel, periodRange, periodShortLabel, previousPeriodKey, recentPeriodKeys } from "@/utils/periods";
import { DEFAULT_STATUS_OPTIONS } from "@/utils/columnOptions";
import { greetingByHour, greetingGlowShadow, hourInTimeZone, timeAgo, ymdPartsInTimeZone } from "@/utils/date";
import { formatCurrency, formatNumber } from "@/utils/format";
import {
  bonusForPlace,
  buildOverview,
  monthDoneRanking,
  monthlySeries,
  placeOf,
  rankByDone,
  rankByRating,
} from "@/utils/overviewStats";
import { PageHeader } from "@/components/common/PageHeader";
import { StatsModeSwitch } from "@/components/chat/ChatModeSwitch";
import { effectiveTechLoadKinds, techLoadKindForOption } from "@/utils/techLoad";
import { formatScore, type StatusOption } from "@/types";
import { techBonusesOf } from "@/utils/payment";
import { myDisplayName } from "@/utils/displayName";
import { useStudioMode } from "@/config/studio";

const NO_OPTIONS: StatusOption[] = [];
const NO_BONUSES: readonly number[] = [];
/** Столбцов в графике по периодам: 8 половин = 4 месяца, 8 целых месяцев — тоже влезают. */
const MONTHS_SHOWN = 8;

/**
 * «Дашборд» — one screen for every role. On top, what's yours: join
 * requests, your desk, today's orders, latest rows (PersonalDeskSection,
 * from the rows you may read). Below, the month for the whole workspace:
 * ratings by «Готово» and by ОС stars, KPIs, orders by day, load,
 * statuses, ОС and months — built only from aggregates every member may
 * read, so a Тимлид, an ОС or a Viewer sees the same numbers as the Owner.
 */
export default function DashboardPage() {
  const { activeWorkspace, activeWorkspaceId, members, pages } = useWorkspace();
  const permissions = usePermissions();
  const { profile } = useAuth();
  const monthKey = useCurrentPeriodKey();
  // Месяц ведут по Google-таблице: цифры столов считает база, у кого их нет — «нет данных».
  const periods = usePeriodSettings();
  const finOnly = isFinPeriod(monthKey, periods);
  const uid = profile?.uid ?? "";
  const enabled = permissions.isResolved;
  // «NOVA Studio»: без оценок ОС, премий, ABS и отчётов; «технари» — менеджеры.
  // Только вид — флаг с черновиком, перерисовка лишь при его смене.
  const studio = useStudioMode();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Список участников в браузере не живой — освежаем при открытии, но через
  // общий 5-минутный порог: иначе каждый возврат на дашборд перечитывал весь
  // список заново (~по чтению на участника, из дневной квоты Spark).
  useMembersRefresh(activeWorkspaceId, enabled, false);

  const monthKeys = useMemo(() => recentPeriodKeys(monthKey, MONTHS_SHOWN, periods), [monthKey, periods]);
  const { loads, failed: loadsFailed, synced: loadsSynced } = useDeskLoads(activeWorkspaceId, enabled);
  // В студии оценок нет (их ставят ОС) — их итоги и не читаем.
  const { totals: orderTotals, failed: ratingsFailed } = useOrderRatingTotals(activeWorkspaceId, monthKey, enabled && !studio);
  const history = useDeskLoadHistory(activeWorkspaceId, monthKeys[0], enabled);
  useOwnerDeskRecount(enabled ? loads : null, loadsSynced);

  // Рейтинг на дашборде — ТОЛЬКО за текущий месяц, как и всё остальное на
  // этом экране. Прошлый месяц не исчезает: он закреплён карточкой сверху,
  // иначе первого числа дашборд показывал бы «оценок нет» и выглядел как
  // поломка, а не как начало нового месяца.
  const prevMonthKey = previousPeriodKey(monthKey, periods);
  const previousTop = useMemo(() => {
    const ordersAcc = new Map<string, { sum: number; count: number }>();
    for (const t of orderTotals ?? []) {
      if (t.monthKey !== prevMonthKey) continue;
      const acc = ordersAcc.get(t.technicianUid) ?? { sum: 0, count: 0 };
      acc.sum += t.sum;
      acc.count += t.count;
      ordersAcc.set(t.technicianUid, acc);
    }
    return [...ordersAcc.entries()]
      .flatMap(([technicianUid, acc]): MonthlyTopEntry[] => {
        const member = members.find((m) => m.uid === technicianUid);
        if (!member || acc.count === 0) return [];
        return [{ member, average: acc.sum / acc.count, count: acc.count }];
      })
      .sort((a, b) => b.average - a.average || b.count - a.count)
      .slice(0, 3);
  }, [orderTotals, members, prevMonthKey]);

  const statusOptions = activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS;
  const responsibleOptions = activeWorkspace?.responsibleOptions ?? NO_OPTIONS;
  const kinds = useMemo(() => effectiveTechLoadKinds(activeWorkspace), [activeWorkspace]);
  const showPayment = useMemo(
    () => finOnly || statusOptions.some((o) => techLoadKindForOption(o, kinds) === "payment"),
    [statusOptions, kinds, finOnly]
  );

  const { day: today, month: monthIndex, year } = ymdPartsInTimeZone(now);
  const range = useMemo(() => periodRange(monthKey, periods), [monthKey, periods]);

  const overview = useMemo(
    () =>
      buildOverview({
        members,
        pages,
        loads: loads ?? [],
        ratingTotals: orderTotals ?? [],
        monthKey,
        statusOptions,
        kinds,
        responsibleOptions,
        currentTabOf: (desk) => currentLoadTabId(desk, monthKey),
        today,
        days: range.days,
      }),
    [members, pages, loads, orderTotals, monthKey, statusOptions, kinds, responsibleOptions, today, range, finOnly]
  );

  const byDone = useMemo(() => rankByDone(overview.technicians, finOnly), [overview, finOnly]);
  // Премии технарям за места по «Готово» (Owner задаёт в «Настройки → Касса»).
  // В студии премий нет вовсе: вкладки «Касса» там нет, а пустой список
  // `techBonusesOf` превратил бы в премии Nova по умолчанию.
  const bonuses = useMemo(() => (studio ? NO_BONUSES : techBonusesOf(activeWorkspace)), [activeWorkspace, studio]);
  // Итог прошлого месяца — по его архиву: первого числа премии не пропадают.
  const previousBonuses = useMemo(() => {
    const uids = new Set(overview.technicians.map((t) => t.member.uid));
    return monthDoneRanking({ history, monthKey: prevMonthKey, statusOptions, uids })
      .slice(0, 3)
      .flatMap((entry, index) => {
        const member = members.find((m) => m.uid === entry.uid);
        const bonus = bonusForPlace(bonuses, index, entry.doneTotal);
        return member && bonus > 0 ? [{ member, doneTotal: entry.doneTotal, bonus }] : [];
      });
  }, [overview, history, prevMonthKey, statusOptions, members, bonuses]);
  const byRating = useMemo(() => rankByRating(overview.technicians), [overview]);
  const unrated = useMemo(
    () => overview.technicians.filter((t) => t.desks.length > 0 && t.ratingCount === 0),
    [overview]
  );
  const byOrders = useMemo(
    () => overview.technicians.slice().sort((a, b) => b.summary.total - a.summary.total)[0] ?? null,
    [overview]
  );
  const months = useMemo(
    () =>
      monthlySeries({
        monthKeys,
        currentMonthKey: monthKey,
        history,
        currentTotals: {
          orders: overview.totals.orders,
          grandTotal: overview.totals.grandTotal,
          doneTotal: overview.totals.doneTotal,
        },
        deskIds: new Set(overview.technicians.flatMap((t) => t.desks.map((d) => d.id))),
        statusOptions,
      }),
    [monthKeys, monthKey, history, overview, statusOptions]
  );

  const myMember = members.find((m) => m.uid === uid) ?? null;
  const myOsValue = permissions.hasRole("os") ? myMember?.osNickValue ?? null : null;
  const myOsNick = myOsValue ? osNickLabel(myMember, responsibleOptions) : null;
  const myOsOrders = myOsValue ? overview.os.find((o) => o.osValue === myOsValue)?.count ?? 0 : 0;
  const myNumbers = overview.technicians.find((t) => t.member.uid === uid) ?? null;
  // Цифр нет — места тоже нет: среди одних нулей оно было бы случайным.
  const myDonePlace = finOnly && !myNumbers?.counted ? null : placeOf(byDone, uid);
  const myBonus = myDonePlace ? bonusForPlace(bonuses, myDonePlace - 1, byDone[myDonePlace - 1]?.doneTotal ?? 0) : 0;
  const myRatingPlace = studio ? null : placeOf(byRating, uid);
  const monthName = periodLabel(monthKey, periods);
  const monthGenitive = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, monthIndex, 1)))
    .replace(/^\d+\s/, "");

  if (!permissions.isResolved || (loads === null && !loadsFailed)) {
    return (
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-5 sm:p-8">
        <StatsModeSwitch />
        <Skeleton className="h-8 w-60" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      </div>
    );
  }

  const { totals } = overview;
  /** Не знаем, свободен ли: цифр нет и выданного заказа за ним тоже. */
  const noDataTechs = finOnly ? overview.technicians.filter((t) => t.desks.length > 0 && !t.counted && !t.busy).length : 0;
  /** Цифр нет ни у кого: вместо нулей — прочерки и «нет данных». */
  const noNumbers = finOnly && totals.techs > 0 && overview.technicians.every((t) => !t.counted);
  const shownOr = (value: string) => (noNumbers ? "—" : value);
  const doneShare = totals.grandTotal > 0 ? totals.doneTotal / totals.grandTotal : null;
  const hour = hourInTimeZone(now);
  const who = myDisplayName(profile, members);

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-5 sm:p-8">
      <StatsModeSwitch />
      <PageHeader
        className="mb-0"
        eyebrow={`Дашборд · ${monthName}`}
        title={`${greetingByHour(hour)}${who ? `, ${who}` : ""}`}
        titleStyle={{ textShadow: greetingGlowShadow(hour) }}
        description={
          studio
            ? "Сверху — твоё, ниже — вся команда за месяц: рейтинг, деньги и заказы."
            : "Сверху — твоё, ниже — все технари за месяц: рейтинги, деньги и заказы."
        }
        actions={
          totals.updatedAt > 0 ? (
            <p
              className="text-[11px] text-muted-foreground"
              title={
                finOnly
                  ? "Цифры берутся из Google-таблицы и обновляются после правок в ней"
                  : studio
                    ? "Цифры обновляются, когда менеджеры работают в своих столах"
                    : "Цифры обновляются, когда технари работают в своих столах"
              }
            >
              обновлено {timeAgo(totals.updatedAt)}
            </p>
          ) : undefined
        }
      />

      {loadsFailed && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Не удалось загрузить цифры столов. Обновите страницу.
        </p>
      )}
      {ratingsFailed && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Не удалось загрузить оценки. Обновите страницу.
        </p>
      )}

      <PersonalDeskSection
        fin={
          finOnly
            ? { counted: Boolean(myNumbers?.counted), grandTotal: myNumbers?.grandTotal ?? 0, doneTotal: myNumbers?.doneTotal ?? 0 }
            : null
        }
      />

      {(myDonePlace || myRatingPlace || myOsValue) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border border-primary/30 bg-primary/[0.06] px-4 py-2.5 text-sm">
          <span className="text-xs font-medium uppercase tracking-wide text-primary">Вы</span>
          {myDonePlace && (
            <span>
              <span className="font-semibold">#{myDonePlace}</span>
              <span className="text-muted-foreground"> из {byDone.length} по «Готово»</span>
              {myBonus > 0 ? (
                <span className="ml-1.5 inline-flex items-center gap-1 align-middle">
                  <span className="text-muted-foreground">— идёте на премию</span>
                  <BonusChip amount={myBonus} />
                </span>
              ) : null}
            </span>
          )}
          {myRatingPlace && (
            <span>
              <span className="font-semibold">#{myRatingPlace}</span>
              <span className="text-muted-foreground"> по оценкам</span>
            </span>
          )}
          {myOsValue && (
            <span>
              <span className="text-muted-foreground">ОС «{myOsNick}»: </span>
              <span className="font-semibold">
                {noNumbers ? "нет данных" : `${formatNumber(myOsOrders)} ${ordersWord(myOsOrders)}`}
              </span>
              <span className="text-muted-foreground"> в этом месяце</span>
            </span>
          )}
        </div>
      )}

      {overview.technicians.length === 0 ? (
        studio ? (
          <EmptyState
            eyebrow="Дашборд"
            title="Пока нет менеджеров"
            description="Здесь появятся рейтинг и графики, когда у менеджеров команды будут столы."
          />
        ) : (
          <EmptyState
            eyebrow="Дашборд"
            title="Пока нет технарей"
            description="Здесь появятся рейтинги и графики, когда у участников с ролью «Технарь» будут столы."
          />
        )
      ) : (
        <>
          {noNumbers && !loadsFailed && (
            <p className="rounded-xl border border-border bg-card/60 px-3 py-2 text-sm text-muted-foreground">
              Нет данных за этот месяц. Цифры берутся из Google-таблицы: появятся, когда в ней будут листы месяца и в строках — технари.
            </p>
          )}
          <div className={studio ? "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5" : "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"}>
            <StatTile
              accent
              label="Готово"
              value={shownOr(formatMoneyCompact(totals.doneTotal))}
              title={noNumbers ? undefined : formatCurrency(totals.doneTotal)}
              meter={doneShare}
              sub={noNumbers ? "нет данных" : doneShare !== null ? `${Math.round(doneShare * 100)}% от общей суммы` : "сумм пока нет"}
            />
            <StatTile
              label="Общая сумма"
              value={shownOr(formatMoneyCompact(totals.grandTotal))}
              title={noNumbers ? undefined : formatCurrency(totals.grandTotal)}
              sub={noNumbers ? "нет данных" : totals.avgCheck ? `средний чек ${formatMoneyCompact(totals.avgCheck)}` : "—"}
            />
            <StatTile
              label="Заказов"
              value={shownOr(formatNumber(totals.orders))}
              sub={noNumbers ? "нет данных" : `сегодня +${totals.today.orders} · 7 дней +${totals.week.orders}`}
            />
            <StatTile
              label="В работе"
              value={shownOr(formatNumber(totals.summary.busy))}
              sub={[
                noNumbers ? "нет данных" : finOnly ? "с прошлыми месяцами" : null,
                totals.summary.rework ? `переделка ${totals.summary.rework}` : null,
                showPayment && totals.summary.payment ? `ждём оплату ${totals.summary.payment}` : null,
                totals.summary.freeze ? `заморозка ${totals.summary.freeze}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || "ничего не ждёт"}
            />
            <StatTile
              label="Свободны"
              value={shownOr(`${totals.freeTechs - noDataTechs} из ${totals.techs}`)}
              sub={
                noDataTechs
                  ? [totals.busyTechs ? `заняты ${totals.busyTechs}` : null, `нет данных ${noDataTechs}`].filter(Boolean).join(" · ")
                  : totals.busyTechs
                    ? `заняты ${totals.busyTechs}`
                    : "все свободны"
              }
            />
            {!studio && (
              <StatTile
                label="Оценка заказов"
                value={totals.ratingAvg !== null ? `${formatScore(totals.ratingAvg)} / 10` : "—"}
                sub={totals.ratingCount ? `${totals.ratingCount} ${ratingsWord(totals.ratingCount)}` : "оценок нет"}
              />
            )}
          </div>

          {/* В студии премий нет, оценки ставят ОС, «Отчёты» выключены — всего этого не показываем. */}
          {!studio && (
            <>
              <BonusTop monthLabel={periodLabel(prevMonthKey, periods).toLowerCase()} entries={previousBonuses} />

              <MonthlyRatingTop monthLabel={periodLabel(prevMonthKey, periods).toLowerCase()} entries={previousTop} />

              <p className="-mt-2 text-right text-[12px]">
                <Link to="/reports" className="text-muted-foreground hover:text-foreground">
                  Отчёты за прошлые периоды →
                </Link>
              </p>
            </>
          )}

          <LeadersRow byDone={byDone[0] ?? null} byRating={studio ? null : byRating[0] ?? null} byOrders={byOrders} myUid={uid} />

          {/* В студии рядом с рейтингом — график по месяцам: панели «ОС» там нет. */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <DoneLeaderboard ranked={byDone} myUid={uid} bonuses={bonuses} studio={studio} noDataLabel={finOnly ? "нет данных" : null} />
            {studio ? (
              <MonthlyChart months={months} labelOf={(key) => periodShortLabel(key, periods)} />
            ) : (
              <RatingLeaderboard
                ranked={byRating}
                unrated={finOnly ? [] : unrated}
                myUid={uid}
                emptyText={
                  finOnly
                    ? "Оценки заказов ставились на столах Nova. Заказы этого месяца ведутся в Google-таблице — там оценок нет."
                    : undefined
                }
              />
            )}
          </div>

          <DailyChart days={overview.days} today={today} monthName={monthGenitive} fin={finOnly} />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
            <div className="min-w-0 lg:col-span-3">
              <LoadChart
                technicians={overview.technicians}
                showPayment={showPayment}
                myUid={uid}
                linkDesks={permissions.hasFullDeskAccess}
                studio={studio}
                noDataLabel={finOnly ? "нет данных" : null}
              />
            </div>
            <div className="min-w-0 lg:col-span-2">
              <StatusBars statusCounts={overview.statusCounts} statusOptions={statusOptions} total={totals.orders} />
            </div>
          </div>

          {!studio && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <OsBars os={overview.os} myOsValue={myOsValue} />
              <MonthlyChart months={months} labelOf={(key) => periodShortLabel(key, periods)} />
            </div>
          )}

          {finOnly ? (
            <p className="text-center text-[11px] text-muted-foreground">
              Цифры этого месяца — из Google-таблицы: заказы, где вписан технарь. «Готово» и суммы — по её статусам и ценам.
            </p>
          ) : studio ? (
            <p className="text-center text-[11px] text-muted-foreground">
              Цифры считает каждый стол, пока менеджер в нём работает; у Owner дашборд ещё и пересчитывает все столы.
              Пустые строки не считаются.
            </p>
          ) : (
            <p className="text-center text-[11px] text-muted-foreground">
              Цифры считает каждый стол, пока технарь в нём работает; у Owner дашборд ещё и пересчитывает все столы.
              Пустые строки не считаются.
            </p>
          )}
        </>
      )}
    </div>
  );
}
