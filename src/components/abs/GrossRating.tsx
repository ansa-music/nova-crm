import { Fragment } from "react";
import { HardHat, Trophy, UserRound } from "lucide-react";
import { PlaceMark } from "@/components/abs/PlaceMark";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { pageChipClass } from "@/components/common/PageHeader";
import { formatMoneyCompact, ordersWord, StatTile } from "@/components/overview/OverviewParts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import { useFinGross, type GrossKind, type GrossParts, type GrossRow } from "@/services/finGrossService";
import { memberHasRole, type WorkspaceMember } from "@/types";
import { cn } from "@/utils/cn";
import { timeAgo } from "@/utils/date";
import { currencySymbol, formatCount, formatNumber } from "@/utils/format";
import { personLabel, worksAsTechnician } from "@/utils/peopleDesks";
import { periodLabel } from "@/utils/periods";

/** Из чего сумма. Один цвет трёх силы: части одного целого, подписаны цифрами в каждой строке. */
const PARTS: Array<{ key: keyof GrossParts; label: string; bar: string }> = [
  { key: "orderSum", label: "заказы", bar: "bg-primary" },
  { key: "upsellSum", label: "апсейлы", bar: "bg-primary/60" },
  { key: "restSum", label: "остатки", bar: "bg-primary/30" },
];

const money = (value: number) => `${formatNumber(value)} ${currencySymbol()}`;

/**
 * «Таблица» → «Рейтинг» (просьба Nurba 28.12.2026): кто на каком месте по
 * грязной кассе месяца — технари и ОС: заказы, апсейлы и остатки вместе. Цифры —
 * из Google-таблицы ОС, считает база. Видят все, кроме тех, от кого Owner скрыл суммы.
 */
export function GrossRating({
  workspaceId,
  members,
  uid,
  isLead,
  kind,
  onKind,
}: {
  workspaceId: string | null;
  members: WorkspaceMember[];
  uid: string;
  isLead: boolean;
  kind: GrossKind;
  onKind: (kind: GrossKind) => void;
}) {
  const { status, rating, reload } = useFinGross(workspaceId, uid, kind, true);
  const periods = usePeriodSettings();
  const month = rating ? periodLabel(rating.month, periods) : "";
  const chips = (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Чей рейтинг">
      <button type="button" className={pageChipClass(kind === "tech")} aria-pressed={kind === "tech"} onClick={() => onKind("tech")} data-gross-kind="tech">
        <HardHat className="h-3.5 w-3.5" />
        Технари
      </button>
      <button type="button" className={pageChipClass(kind === "os")} aria-pressed={kind === "os"} onClick={() => onKind("os")} data-gross-kind="os">
        <UserRound className="h-3.5 w-3.5" />
        ОС
      </button>
    </div>
  );

  if (status === "loading") {
    return (
      <>
        {chips}
        <div className="grid grid-cols-2 gap-3" aria-hidden>
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-24 rounded-2xl" />
        </div>
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }
  if (status === "hidden") {
    return <EmptyState bordered icon={<Trophy />} title="Суммы скрыты" description="Owner скрыл суммы — рейтинг по кассе видит только руководство." />;
  }
  if (status === "error" || !rating) {
    return (
      <>
        {chips}
        {status === "error" ? (
          <Alert tone="warning" title="Рейтинг не загрузился" action={<Button size="sm" variant="outline" onClick={() => void reload()}>Повторить</Button>}>
            Проверьте интернет и попробуйте ещё раз.
          </Alert>
        ) : (
          <EmptyState
            bordered
            icon={<Trophy />}
            title="Цифр пока нет"
            description="Рейтинг появится, когда в Google-таблице будет лист «оформление» этого месяца с именами и суммами."
          />
        )}
      </>
    );
  }

  const memberOf = new Map(members.map((m) => [m.uid, m]));
  const ranked = rating.rows.filter((r) => r.sum > 0);
  const inList = new Set(ranked.map((r) => r.uid));
  const without = members.filter((m) => m.status === "active" && !inList.has(m.uid) && (kind === "tech" ? worksAsTechnician(m) : memberHasRole(m, "os")));
  const top = ranked[0]?.sum ?? 0;
  const myIndex = ranked.findIndex((r) => r.uid === uid);
  const ahead = myIndex > 0 ? ranked[myIndex - 1] : null;
  const leader = ranked[0] ? personLabel(memberOf.get(ranked[0].uid)) || "Не в команде" : "";
  const unnamed = isLead && rating.unnamed && rating.unnamed.sum > 0 ? rating.unnamed : null;

  return (
    <>
      {chips}
      <div className="grid grid-cols-2 gap-3">
        <StatTile
          label={`Грязная касса · ${month}`}
          value={formatMoneyCompact(rating.total)}
          title={money(rating.total)}
          sub={rating.pushedAt ? `Таблица менялась ${timeAgo(rating.pushedAt)}` : undefined}
        />
        {myIndex >= 0 ? (
          <StatTile
            accent
            label="Ваше место"
            value={`${myIndex + 1} из ${ranked.length}`}
            sub={ahead ? `До ${myIndex}-го места — ${money(ahead.sum - ranked[myIndex].sum)}` : "Вы впереди всех"}
          />
        ) : (
          <StatTile label="Первое место" value={leader || "—"} title={leader} sub={ranked[0] ? money(top) : "заказов с суммой пока нет"} />
        )}
      </div>

      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs" data-gross-parts>
        {PARTS.map((part) => (
          <div key={part.key} className="flex items-center gap-1.5">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span className={cn("h-2.5 w-2.5 rounded-sm", part.bar)} aria-hidden />
              {part.label}
            </dt>
            <dd className="font-medium tabular-nums">{money(rating[part.key])}</dd>
          </div>
        ))}
      </dl>

      {ranked.length > 0 && (
        <ol className="flex flex-col gap-2" data-gross-list>
          {ranked.map((row, i) => (
            <GrossLine key={row.uid} row={row} place={i + 1} member={memberOf.get(row.uid)} me={row.uid === uid} top={top} />
          ))}
        </ol>
      )}

      {without.length > 0 && (
        <p className="text-xs leading-5 text-muted-foreground" data-gross-without>
          Цифр за месяц нет: {without.map((m) => personLabel(m)).join(", ")}.
        </p>
      )}
      {unnamed && (
        <Alert tone="info" title={`Никому не засчитано — ${money(unnamed.sum)}`}>
          {unnamed.names.length > 0
            ? `В таблице есть имена, которые ни с кем не связаны: ${unnamed.names.join(", ")}. Связать можно на любом столе: «Финстол» → «Кто есть кто».`
            : `В строках с суммой не вписан ${kind === "tech" ? "технарь" : "ОС"}.`}
        </Alert>
      )}
      <p className="text-[11px] leading-4 text-muted-foreground">
        Место — по сумме за месяц: заказы («Грязная касса», отказы тоже), апсейлы («Сумма апсейла», без отказов) и остатки — сколько по старым заказам заплатили в этом
        месяце. Заказ на двоих засчитан каждому целиком.
      </p>
    </>
  );
}

function GrossLine({ row, place, member, me, top }: { row: GrossRow; place: number; member: WorkspaceMember | undefined; me: boolean; top: number }) {
  const name = personLabel(member) || "Не в команде";
  const orders = `${formatNumber(row.orders)} ${ordersWord(row.orders)}`;
  const parts = [
    row.orderSum > 0 && `${orders} на ${formatMoneyCompact(row.orderSum)}`,
    row.upsellSum > 0 && `${formatCount(row.upsells, ["апсейл", "апсейла", "апсейлов"])} на ${formatMoneyCompact(row.upsellSum)}`,
    row.restSum > 0 && `остатки ${formatMoneyCompact(row.restSum)}`,
  ].filter((x): x is string => Boolean(x));
  const made =
    row.sum === row.orderSum
      ? orders
      : parts.map((part, i) => (
          <Fragment key={part}>
            {i > 0 && " + "}
            <span className="whitespace-nowrap">{part}</span>
          </Fragment>
        ));
  return (
    <li
      className={cn(
        "grid items-center gap-x-3 gap-y-2 rounded-xl border border-border/60 bg-card/60 px-3 py-2.5 [grid-template-columns:auto_minmax(0,1fr)_auto]",
        me && "border-primary/40 bg-primary/[0.06]"
      )}
      data-gross-row={row.uid}
    >
      <PlaceMark place={place} />
      <div className="flex min-w-0 items-center gap-2.5">
        <MemberAvatar id={row.uid} name={member?.name ?? name} nickname={member?.nickname} photoURL={member?.photoURL} className="h-9 w-9 shrink-0" />
        <div className="min-w-0">
          <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
            <span className="truncate">{name}</span>
            {me && <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">вы</span>}
          </p>
          <p className="text-[11px] leading-4 text-muted-foreground max-sm:hidden">{made}</p>
        </div>
      </div>
      <p className="whitespace-nowrap text-right text-base font-semibold tabular-nums sm:text-lg">{money(row.sum)}</p>
      {/* На телефоне рядом с суммой не помещается — своей строкой. */}
      <p className="col-span-3 text-[11px] leading-4 text-muted-foreground sm:hidden">{made}</p>
      <div className="col-span-3 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted/60" aria-hidden>
        {PARTS.filter((part) => row[part.key] > 0).map((part) => (
          <div
            key={part.key}
            className={cn("h-full transition-[width] duration-500 motion-reduce:transition-none", part.bar)}
            style={{ width: `${top > 0 ? Math.max(0.5, (row[part.key] / top) * 100) : 0}%` }}
          />
        ))}
      </div>
    </li>
  );
}
