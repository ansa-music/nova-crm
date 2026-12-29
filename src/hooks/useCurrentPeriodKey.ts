import { useMemo, useSyncExternalStore } from "react";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { isFinPeriod, periodKeyFor, sanitizePeriods, type PeriodSettings } from "@/utils/periods";

/** Настройка периодов активного workspace (`workspace.periods`, см. utils/periods.ts). */
export function usePeriodSettings(): PeriodSettings {
  // Сырая ссылка из стора, а не новый объект: zustand иначе перерисовывал бы на каждом снимке.
  const raw = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === s.activeWorkspaceId)?.periods);
  return useMemo(() => sanitizePeriods(raw), [raw]);
}

/**
 * Часы одни на приложение: со своим таймером у каждого хука ключ периода и
 * признак «столы по таблице» в полночь на миг расходились.
 */
const listeners = new Set<() => void>();
let timer: number | undefined;
function subscribeClock(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= window.setInterval(() => listeners.forEach((l) => l()), 60_000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * Ключ ТЕКУЩЕГО периода столов («2026-09» или «2026-10-2») по Алматы; сам
 * переключается в полночь границы периода, пока приложение открыто. Для
 * графика смен НЕ годится — там календарный `useCurrentMonthKey`.
 */
export function useCurrentPeriodKey(): string {
  const settings = usePeriodSettings();
  return useSyncExternalStore(subscribeClock, () => periodKeyFor(Date.now(), settings));
}

/** Столы сейчас ведутся только по Google-таблице («Финстол»). Переключается сам — в полночь первого такого месяца. */
export function useFinOnly(): boolean {
  const settings = usePeriodSettings();
  return isFinPeriod(useCurrentPeriodKey(), settings);
}

/**
 * Заказ на «Заказы» можно выбрать из Google-таблицы. Раньше `useFinOnly` на
 * целый месяц не ждём (просьба Nurba 29.12.2026): хватает того, что переход на
 * таблицу назначен.
 */
export function useFinIssue(): boolean {
  return usePeriodSettings().finFrom !== "";
}
