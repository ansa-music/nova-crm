import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/utils/cn";
import { sheetRank, type DeskCash, type SheetCash } from "@/utils/deskOriginal";
import { currencySymbol, formatCount, formatNumber, maskAmount } from "@/utils/format";
import { toMajor } from "@/utils/money";

/** Сумма для экрана «Финстола»: целые и «₸», скрытые — «•••». Одна на итоги и на клиентов, иначе числа разошлись бы видом. */
export const money = (minor: number) => maskAmount(`${formatNumber(Math.round(toMajor(minor)))}\u00a0${currencySymbol()}`);

/**
 * Полоса итогов «Финстола» (просьба 23.12.2026): касса каждого листа
 * отдельно и всех вместе. Стоит под списком, а не строкой в нём: список
 * листают вбок и вниз, итог виден всегда.
 */
export function DeskOriginalTotals({
  cash,
  current,
  collapsible = false,
}: {
  cash: DeskCash;
  /** Открытый лист — его подпись ярче; null — выделять нечего. */
  current: string | null;
  /** Свернуть в одну строку «Всего»: на телефоне плитки 2×2 съедали бы место у клиентов. */
  collapsible?: boolean;
}) {
  const { sheets, total } = cash;
  const many = sheets.length > 1;
  const missed = sheets.some((s) => s.column === null || s.skipped > 0);
  if (collapsible) return <Collapsed sheets={sheets} total={total} missed={missed} current={current} />;
  return (
    <dl
      className="grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:flex"
      aria-label="Итоги по кассе"
      data-desk-original-totals
    >
      {sheets.map((s) => (
        <SheetTotal key={s.name} sheet={s} current={s.name === current} wide={!many} />
      ))}
      {many && (
        <div className={cn("flex min-w-0 flex-col bg-card px-3 py-2 sm:flex-1", sheets.length % 2 === 0 && "max-sm:col-span-2")} data-total="all">
          <dt className="truncate text-xs font-medium text-primary">Всего</dt>
          <dd className="truncate text-base font-semibold tabular-nums text-primary sm:text-lg sm:leading-6">{money(total)}</dd>
          <dd className={cn("truncate text-[11px]", missed ? "text-warning" : "text-muted-foreground")}>{missed ? "посчитано не всё" : "все листы вместе"}</dd>
        </div>
      )}
    </dl>
  );
}

function SheetTotal({ sheet, current, wide }: { sheet: SheetCash; current: boolean; wide: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col bg-card px-3 py-2 sm:flex-1", wide && "max-sm:col-span-2")} data-total={sheet.name}>
      <dt className={cn("truncate text-xs", current ? "font-medium text-foreground" : "text-muted-foreground")} title={sheet.name}>
        {sheet.label}
      </dt>
      <dd className="truncate text-base font-semibold tabular-nums">{sheet.column === null ? "—" : money(sheet.sum)}</dd>
      <dd className="truncate text-[11px] text-muted-foreground" title={sheet.column ?? undefined}>
        <Note sheet={sheet} />
      </dd>
    </div>
  );
}

function Collapsed({ sheets, total, missed, current }: DeskCash & { missed: boolean; current: string | null }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  // Строка стоит у нижнего края: раскрытое ушло бы под него незаметно.
  useEffect(() => {
    if (open) box.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <div
      ref={box}
      className="shrink-0 overflow-hidden rounded-lg border border-border bg-card"
      role="group"
      aria-label="Итоги по кассе"
      data-desk-original-totals
    >
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        data-total="all"
      >
        <span className="text-xs font-medium text-primary">Всего</span>
        <span className="min-w-0 truncate text-base font-semibold tabular-nums text-primary">{money(total)}</span>
        {missed && <span className="min-w-0 truncate text-[11px] text-warning">посчитано не всё</span>}
        <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <dl id={id} className="grid grid-cols-2 gap-px border-t border-border bg-border sm:flex">
          {sheets.map((s, i) => (
            <SheetTotal key={s.name} sheet={s} current={s.name === current} wide={sheets.length % 2 === 1 && i === sheets.length - 1} />
          ))}
        </dl>
      )}
    </div>
  );
}

function Note({ sheet }: { sheet: SheetCash }) {
  if (sheet.column === null) return <span className="text-warning">нет столбца «Чистая касса»</span>;
  if (sheet.skipped > 0) return <span className="text-warning">не число: {formatCount(sheet.skipped, ["ячейка", "ячейки", "ячеек"])}</span>;
  // «Чистая касса» остатков — все деньги за заказ, а не только этого месяца.
  if (sheetRank(sheet.name) === 2) return <>и за прошлые месяцы</>;
  return <>{sheet.column}</>;
}
