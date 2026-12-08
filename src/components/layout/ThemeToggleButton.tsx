import { Moon, Sparkles } from "lucide-react";
import { cn } from "@/utils/cn";
import { setUiTheme, useUiBeta, useUiTheme } from "@/config/uiBeta";

/**
 * Смена темы «Строгая ↔ Живая» одной кнопкой прямо на экране (просьба Nurba:
 * «чтобы смена темы была где-то на экране»). Только в «Новом виде (бета)».
 * Значок показывает ТУ тему, на которую переключит.
 */
export function ThemeToggleButton({ className }: { className?: string }) {
  const beta = useUiBeta();
  const { theme } = useUiTheme();
  if (!beta) return null;
  const next = theme === "live" ? "strict" : "live";
  const label = next === "live" ? "Тема: включить «Живую»" : "Тема: включить «Строгую»";
  const Icon = next === "live" ? Sparkles : Moon;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-theme-toggle
      onClick={() => setUiTheme(next)}
      className={cn(
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
        next === "live" && "text-[var(--beta-c-orders,hsl(var(--primary)))]",
        className
      )}
    >
      <Icon className="h-[18px] w-[18px]" />
    </button>
  );
}
