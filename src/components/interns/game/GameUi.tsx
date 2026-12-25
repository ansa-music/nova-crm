import { useEffect, type ButtonHTMLAttributes, type CSSProperties } from "react";
import { Star } from "lucide-react";
import { cn } from "@/utils/cn";
import type { InternRank } from "@/utils/internGame";
import "./game.css";

/** Общие детали игры: кнопка-клавиша, звёзды, полоса опыта, тема на время игры. */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Unbounded:wght@500;600;700;800&display=swap";

let users = 0;

/** Пока открыта игра, сайт одет в её тему (и окна, и тосты). Вышли — всё как было. */
export function useGameTheme() {
  useEffect(() => {
    const root = document.documentElement;
    users += 1;
    root.setAttribute("data-intern-game", "");
    if (!document.querySelector("link[data-intern-fonts]")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = FONTS;
      link.setAttribute("data-intern-fonts", "");
      document.head.appendChild(link);
    }
    return () => {
      users -= 1;
      if (users <= 0) root.removeAttribute("data-intern-game");
    };
  }, []);
}

export type GameTone = "red" | "sun" | "mint" | "paper" | "level";

export function GameButton({
  tone = "red",
  size = "md",
  className,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: GameTone; size?: "sm" | "md" | "lg" }) {
  return <button type={type} data-tone={tone} data-size={size} className={cn("ig-btn", className)} {...rest} />;
}

/** Цвет уровня для всего, что внутри (`data-tone="level"`, `var(--level)`). */
export function levelStyle(accent: string, tint?: string): CSSProperties {
  return { "--level": accent, ...(tint ? { "--level-tint": tint } : {}) } as CSSProperties;
}

export function Stars({ value, size = 20, className }: { value: number; size?: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} role="img" aria-label={`Звёзд: ${value} из 3`}>
      {[1, 2, 3].map((n) => (
        <Star
          key={n}
          width={size}
          height={size}
          strokeWidth={2.2}
          aria-hidden
          style={n <= value ? { fill: "var(--game-sun, #ffc234)", color: "#b97700" } : { fill: "rgb(34 31 61 / 0.08)", color: "rgb(34 31 61 / 0.28)" }}
        />
      ))}
    </span>
  );
}

/** Опыт до следующего звания. */
export function XpBar({ rank, xp, className, tone = "light" }: { rank: InternRank; xp: number; className?: string; tone?: "light" | "dark" }) {
  return (
    <div
      className={cn("h-3 w-full overflow-hidden rounded-full", tone === "dark" ? "bg-white/20" : "bg-[rgb(34_31_61/0.12)]", className)}
      role="progressbar"
      aria-valuenow={Math.round(rank.progress * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={rank.next === null ? `Опыт ${xp}, высшее звание` : `Опыт ${xp} из ${rank.next}`}
    >
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none"
        style={{ width: `${Math.max(4, rank.progress * 100)}%`, background: "var(--game-sun, #ffc234)" }}
      />
    </div>
  );
}
