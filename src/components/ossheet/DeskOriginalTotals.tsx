import { cn } from "@/utils/cn";
import type { DeskCash, SheetCash } from "@/utils/deskOriginal";
import { currencySymbol, formatCount, formatNumber, maskAmount } from "@/utils/format";
import { toMajor } from "@/utils/money";

const money = (minor: number) => maskAmount(`${formatNumber(Math.round(toMajor(minor)))}\u00a0${currencySymbol()}`);

/**
 * Полоса итогов под «Оригиналом» (просьба 23.12.2026): касса каждого листа
 * отдельно и всех вместе. Стоит под таблицей, а не строкой в ней: таблицу
 * листают вбок и вниз, итог виден всегда.
 */
export function DeskOriginalTotals({ cash, current }: { cash: DeskCash; current: string | null }) {
  const { sheets, total } = cash;
  const many = sheets.length > 1;
  const missed = sheets.some((s) => s.column === null || s.skipped > 0);
  return (
    <dl
      className="grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:flex"
      aria-label="Итоги по кассе"
      data-desk-original-totals
    >
      {sheets.map((s) => (
        <div key={s.name} className={cn("flex min-w-0 flex-col bg-card px-3 py-2 sm:flex-1", !many && "max-sm:col-span-2")} data-total={s.name}>
          <dt className={cn("truncate text-xs", s.name === current ? "font-medium text-foreground" : "text-muted-foreground")} title={s.name}>
            {s.label}
          </dt>
          <dd className="truncate text-base font-semibold tabular-nums">{s.column === null ? "—" : money(s.sum)}</dd>
          <dd className="truncate text-[11px] text-muted-foreground" title={s.column ?? undefined}>
            <Note sheet={s} />
          </dd>
        </div>
      ))}
      {many && (
        <div className={cn("flex min-w-0 flex-col bg-card px-3 py-2 sm:flex-1", sheets.length % 2 === 0 && "max-sm:col-span-2")} data-total="all">
          <dt className="truncate text-xs font-medium text-primary">Всего</dt>
          <dd className="truncate text-base font-semibold tabular-nums text-primary sm:text-lg sm:leading-6">{money(total)}</dd>
          <dd className="truncate text-[11px] text-muted-foreground">{missed ? "посчитано не всё" : "все листы вместе"}</dd>
        </div>
      )}
    </dl>
  );
}

function Note({ sheet }: { sheet: SheetCash }) {
  if (sheet.column === null) return <span className="text-warning">нет столбца «Чистая касса»</span>;
  if (sheet.skipped > 0) return <span className="text-warning">не число: {formatCount(sheet.skipped, ["ячейка", "ячейки", "ячеек"])}</span>;
  return <>{sheet.column}</>;
}
