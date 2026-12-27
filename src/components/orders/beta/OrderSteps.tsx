import { useEffect, useRef, useState } from "react";
import { Inbox, Send, Table2 } from "lucide-react";
import { cn } from "@/utils/cn";
import type { WorkOrderStatus } from "@/types";
import { STEPS } from "./orderBits";

const ICONS: Record<string, typeof Inbox> = { open: Inbox, assigned: Send, taken: Table2 };

interface OrderStepsProps {
  tab: WorkOrderStatus;
  counts: Record<WorkOrderStatus, number | null>;
  /** Столы ведут в Google-таблице: выданный заказ у технаря, но строки в столе нет. */
  finOnly: boolean;
  onPick: (status: WorkOrderStatus) => void;
}

/**
 * Шаги-счётчики вверху: Открыт → Выдан → В столе. Нажатие — карточки этого шага.
 * Число выросло — короткая вспышка (во «Живой» теме ещё и конфетти, только CSS).
 */
export function OrderSteps({ tab, counts, finOnly, onPick }: OrderStepsProps) {
  const prev = useRef<Record<string, number | null> | null>(null);
  const [burst, setBurst] = useState<Record<string, number>>({});

  useEffect(() => {
    const before = prev.current;
    prev.current = { ...counts };
    if (!before) return;
    const grown = STEPS.filter((s) => {
      const a = before[s.status];
      const b = counts[s.status];
      return a != null && b != null && b > a;
    });
    if (grown.length === 0) return;
    setBurst((cur) => {
      const next = { ...cur };
      for (const s of grown) next[s.status] = (next[s.status] ?? 0) + 1;
      return next;
    });
  }, [counts]);

  return (
    <div className="ob-steps mb-3 grid grid-cols-3 gap-2" role="group" aria-label="Шаги заказа">
      {STEPS.map((step) => {
        const Icon = ICONS[step.status];
        const active = tab === step.status;
        const n = counts[step.status];
        const pulse = burst[step.status] ?? 0;
        return (
          <button
            key={step.status}
            type="button"
            aria-pressed={active}
            data-step={step.status}
            onClick={() => onPick(step.status)}
            className={cn(
              "ob-step relative flex min-h-[64px] min-w-0 flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors",
              active ? "border-primary bg-primary/10" : "border-border bg-card hover:border-foreground/25"
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="ob-emo" data-ob-emo={step.emoji}>
                <Icon className={cn("h-4 w-4", step.status === "open" ? "text-primary" : step.status === "assigned" ? "text-warning" : "text-success")} aria-hidden />
              </span>
              <span key={`n${pulse}`} className={cn("font-mono text-xl leading-none tabular-nums text-foreground", pulse > 0 && "ob-bump")}>
                {n ?? "—"}
              </span>
            </span>
            <span className={cn("max-w-full truncate text-xs font-medium", active ? "text-foreground" : "text-muted-foreground")}>{finOnly && step.status === "taken" ? "У технаря" : step.label}</span>
            {pulse > 0 && (
              <span key={`c${pulse}`} className="ob-confetti" aria-hidden>
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} style={{ ["--i" as string]: i }} />
                ))}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
