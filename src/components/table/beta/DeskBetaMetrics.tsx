import { useSyncExternalStore } from "react";
import { CheckCircle2, Clock3, FileSpreadsheet, Hourglass, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useSiteConfig } from "@/config/siteTerms";
import { useStudioMode } from "@/config/studio";
import type { DeskSummary } from "@/types/deskSummary";
import { isModuleEnabled } from "@/types/siteConfig";
import { AMOUNTS_HIDDEN, formatCount, formatNumber } from "@/utils/format";

/** Тот же стор, что у DeskSummaryInline в DynamicTablePage. */
interface SummarySource {
  get: () => DeskSummary | null;
  subscribe: (listener: () => void) => () => void;
}

interface Metric {
  key: string;
  label: string;
  value: number;
  sub: string | null;
  tone: "total" | "done" | "work" | "wait";
  icon: LucideIcon;
  /** Доля от «Общего» 0..1 — тонкая полоска внизу карточки. */
  share: number | null;
}

function shareOf(part: number, total: number): number | null {
  if (!(total > 0)) return null;
  return Math.max(0, Math.min(1, part / total));
}

function percent(share: number | null): string | null {
  return share === null ? null : `${Math.round(share * 100)}%`;
}

/** Есть ли у стола «ФИНКА»: нет раздела или скрыты суммы — нет и кнопки. */
export function useFinkaShown(): boolean {
  const studio = useStudioMode();
  const site = useSiteConfig();
  return !studio && !AMOUNTS_HIDDEN && isModuleEnabled(site, "dashboard");
}

export function FinkaLink({ className }: { className: string }) {
  return (
    <Link to="/abs?v=sheet" className={className} title="Открыть фин. отчёт" data-desk-finka>
      <FileSpreadsheet className="desk-beta-finka-ico" aria-hidden />
      ФИНКА
    </Link>
  );
}

/**
 * «Новый вид (бета)» стола: итоги по видимым строкам крупными карточками —
 * «Общий · Готово · В работе · Ждём». Числа те же, что у DeskSummaryInline
 * (их считает DataTable — types/deskSummary.ts), подписка на тот же стор:
 * правка в таблице перерисовывает только этот блок. Без денежного столбца или
 * при «Скрыть суммы» блока нет; без статуса — только «Общий».
 *
 * После карточек — кнопка «ФИНКА» (просьба Nurba 23.12.2026) размером с
 * карточку: ведёт на фин. отчёт (ABS → «Таблица»). Кому он не открыт, скажет
 * сама страница. Нет раздела ABS (студия, выключен в Конструкторе) — нет и кнопки.
 *
 * `switcher` — большие «Своя | Финстол» рядом с «ФИНКА» (просьба 24.12.2026).
 * С ним ряд стоит всегда, даже без карточек: в «Финстоле» (`side` — строка
 * управления на месте карточек) и пока строки грузятся, — и кнопки не ездят
 * под рукой. `side` без переключателя — столы ведут только по таблице: ряд
 * низкий, в нём одна «ФИНКА». Без обоих разметка прежняя.
 */
export function DeskBetaMetrics({
  store,
  switcher = null,
  side = null,
}: {
  store: SummarySource;
  switcher?: ReactNode;
  /** Что стоит вместо карточек; есть — карточек «Своей» на экране нет. */
  side?: ReactNode;
}) {
  const summary = useSyncExternalStore(store.subscribe, store.get, store.get);
  const finkaShown = useFinkaShown();
  const shown = summary?.hasCurrency && !AMOUNTS_HIDDEN && !side ? summary : null;
  if (!shown && !switcher && !side) return null;

  const finka = finkaShown ? <FinkaLink className="desk-beta-metric desk-beta-finka" /> : null;
  const cards = shown ? metricsOf(shown).map((m) => <MetricCard key={m.key} metric={m} />) : null;

  if (switcher || side) {
    return (
      <div className="desk-beta-lane-box">
        <div className="desk-beta-lane" data-solo={switcher ? undefined : ""}>
          {/* Кнопки раньше карточек: Tab идёт «какой стол» → «что на нём» → список. */}
          <div className="desk-beta-modes">
            {finka}
            {switcher}
          </div>
          {side ?? (cards ? <section className="desk-beta-metrics" aria-label="Итоги по видимым строкам">{cards}</section> : null)}
        </div>
      </div>
    );
  }

  return (
    <div className="desk-beta-metrics-box">
      <section className="desk-beta-metrics" aria-label="Итоги по видимым строкам">
        {cards}
        {finka}
      </section>
    </div>
  );
}

function metricsOf(summary: DeskSummary): Metric[] {
  const metrics: Metric[] = [
    {
      key: "total",
      label: "Общий",
      value: summary.total,
      sub: formatCount(summary.rowCount, ["заказ", "заказа", "заказов"]),
      tone: "total",
      icon: Wallet,
      share: null,
    },
  ];
  if (summary.hasStatus) {
    const done = shareOf(summary.done, summary.total);
    const work = shareOf(summary.inProgress, summary.total);
    const wait = shareOf(summary.waiting, summary.total);
    metrics.push(
      { key: "done", label: "Готово", value: summary.done, sub: percent(done), tone: "done", icon: CheckCircle2, share: done },
      { key: "work", label: "В работе", value: summary.inProgress, sub: percent(work), tone: "work", icon: Clock3, share: work },
      { key: "wait", label: "Ждём", value: summary.waiting, sub: percent(wait), tone: "wait", icon: Hourglass, share: wait },
    );
  }

  return metrics;
}

function MetricCard({ metric: m }: { metric: Metric }) {
  const Icon = m.icon;
  return (
    <div className="desk-beta-metric" data-tone={m.tone} data-zero={m.value === 0 ? "" : undefined}>
      <span className="desk-beta-metric-label">
        <Icon className="desk-beta-metric-ico" aria-hidden />
        {m.label}
      </span>
      <b className="desk-beta-metric-value">{formatNumber(m.value)}</b>
      {m.sub ? <span className="desk-beta-metric-sub">{m.sub}</span> : null}
      {m.share !== null ? (
        <span className="desk-beta-metric-meter" aria-hidden>
          <i style={{ width: `${Math.round(m.share * 100)}%` }} />
        </span>
      ) : null}
    </div>
  );
}
