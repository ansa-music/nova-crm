import { Crown, Medal } from "lucide-react";
import { cn } from "@/utils/cn";

/** Место в рейтинге; `null` — места нет, прочерк. */
export function PlaceMark({ place }: { place: number | null }) {
  if (!place) return <span className="flex h-7 w-7 shrink-0 items-center justify-center text-xs text-muted-foreground">—</span>;
  const Icon = place === 1 ? Crown : Medal;
  return (
    <span
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums",
        place === 1 && "border-amber-500/60 bg-amber-400/20 text-amber-700 dark:border-amber-300/60 dark:bg-amber-300/15 dark:text-amber-200",
        place === 2 && "border-slate-400/60 bg-slate-400/15 text-slate-600 dark:border-slate-300/50 dark:bg-slate-300/10 dark:text-slate-200",
        place === 3 && "border-orange-500/50 bg-orange-400/15 text-orange-700 dark:border-orange-400/50 dark:bg-orange-400/10 dark:text-orange-200",
        place > 3 && "border-border text-muted-foreground"
      )}
      aria-label={`${place} место`}
    >
      {place <= 3 ? <Icon className="h-3.5 w-3.5" /> : place}
    </span>
  );
}
