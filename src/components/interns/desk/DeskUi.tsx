import type { CSSProperties, ReactNode } from "react";
import type { WorldNode } from "@/utils/internGame";
import { cn } from "@/utils/cn";

/**
 * Общие мелочи пульта. Цвет уровня — тот же, что у острова в игре, но с парой
 * для тёмной темы: краски игры рассчитаны на белые плашки.
 */
const LEVEL_INK: Record<WorldNode, { light: string; dark: string }> = {
  start: { light: "#5B57C9", dark: "#A6A2FF" },
  econom: { light: "#A8401F", dark: "#FF8F63" },
  base: { light: "#15775C", dark: "#46CBA2" },
  premium: { light: "#A8328A", dark: "#EC82CF" },
  ultima: { light: "#3D45C4", dark: "#95A0FF" },
  final: { light: "#C4263F", dark: "#FF7A8E" },
};

/** Кладёт цвет уровня в `--lv`; дальше — классы `lv-*` ниже. */
export function levelVars(node: WorldNode): CSSProperties {
  const ink = LEVEL_INK[node];
  return { "--lv-l": ink.light, "--lv-d": ink.dark } as CSSProperties;
}

/** Текст, заливка, подложка и рамка цветом уровня (нужен `levelVars` на этом элементе или выше). */
export const lvText = "text-[var(--lv-l)] dark:text-[var(--lv-d)]";
export const lvBg = "bg-[var(--lv-l)] dark:bg-[var(--lv-d)]";
export const lvSoft =
  "bg-[color-mix(in_srgb,var(--lv-l)_10%,transparent)] dark:bg-[color-mix(in_srgb,var(--lv-d)_14%,transparent)]";
export const lvBorder =
  "border-[color-mix(in_srgb,var(--lv-l)_45%,transparent)] dark:border-[color-mix(in_srgb,var(--lv-d)_45%,transparent)]";

/**
 * Плёнка: сцены задания кадрами. Снятый кадр залит цветом уровня. С `onPick` —
 * кнопки (открыть сцену в редакторе), без него — просто картинка с подписью.
 */
export function FilmStrip({
  node,
  total,
  done,
  current,
  onPick,
  label,
  className,
}: {
  node: WorldNode;
  total: number;
  /** Номера снятых сцен, с единицы. */
  done: ReadonlySet<number>;
  current?: number | null;
  onPick?: (scene: number) => void;
  /** Что прочитает экранный диктор: «Снято 3 из 8». */
  label: string;
  className?: string;
}) {
  const frames = Array.from({ length: total }, (_, i) => i + 1);
  const frame = (n: number) =>
    cn(
      "flex items-center justify-center rounded-[5px] border font-mono text-[11px] font-semibold tabular-nums transition-colors",
      done.has(n)
        ? cn(lvBg, "border-transparent text-white dark:text-black")
        : current === n
          ? cn(lvSoft, lvBorder, lvText)
          : "border-border bg-background text-muted-foreground"
    );
  if (!onPick) {
    return (
      <div role="img" aria-label={label} style={levelVars(node)} className={cn("flex gap-[3px]", className)}>
        {frames.map((n) => (
          <span key={n} className={cn(frame(n), "h-2 min-w-0 flex-1 rounded-[2px] border-0", !done.has(n) && "bg-muted")} />
        ))}
      </div>
    );
  }
  return (
    <div role="group" aria-label={label} style={levelVars(node)} className={cn("flex flex-wrap gap-1.5", className)}>
      {frames.map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onPick(n)}
          aria-label={`Сцена ${n}${done.has(n) ? ", снята" : ""} — открыть и изменить`}
          className={cn(
            frame(n),
            "h-9 w-11 hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11"
          )}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

/** Заголовок блока внутри панелей пульта: слева название, справа действие. */
export function PaneTitle({ children, hint, action, className }: { children: ReactNode; hint?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-9 items-center gap-2", className)}>
      <h3 className="min-w-0 flex-1 text-sm font-semibold">
        {children}
        {hint ? <span className="ml-2 text-[12px] font-normal text-muted-foreground">{hint}</span> : null}
      </h3>
      {action}
    </div>
  );
}
