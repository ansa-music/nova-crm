import type { LucideIcon } from "lucide-react";
import { cn } from "@/utils/cn";

type DataAttrs = Record<`data-${string}`, string>;

/**
 * Переключатель из нескольких слов в одной рамке: «Своя | Финстол» и
 * «Клиенты | Листы» внутри. Слова видны всегда — по ним человек и понимает,
 * где он. Не вкладки (`role=tab`): своих панелей у частей нет.
 *
 * `look`: «tiles» — две большие кнопки в ряду карточек рядом с «ФИНКА»
 * (просьба Nurba 24.12.2026), «strong» — та же заливка обычного размера, в
 * шапке телефона. Их вид — `.desk-fin-seg` в deskBeta.css.
 */
export function FinDeskSwitch<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  attrs,
  look = "plain",
}: {
  value: T;
  options: { value: T; label: string; title?: string; badge?: number; badgeTitle?: string; attrs?: DataAttrs; icon?: LucideIcon; note?: string }[];
  /** Зовётся и на уже выбранной части: «Своя» бывает показана на время, нажатие её закрепляет. */
  onChange: (value: T) => void;
  label: string;
  className?: string;
  attrs?: DataAttrs;
  look?: "plain" | "strong" | "tiles";
}) {
  const tiles = look === "tiles";
  return (
    // Без overflow-hidden: кольцо фокуса рисуется снаружи кнопки, рамка бы его срезала.
    <div
      role="group"
      aria-label={label}
      className={cn("flex shrink-0 rounded-lg border border-border p-0.5", look !== "plain" && "desk-fin-seg", tiles && "desk-fin-tiles", className)}
      {...attrs}
    >
      {options.map((option) => {
        const active = value === option.value;
        const Icon = tiles ? option.icon : undefined;
        const badge = !!option.badge && option.badge > 0 && (
          <>
            <span
              className="rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 tabular-nums text-primary-foreground"
              title={option.badgeTitle}
              aria-hidden={option.badgeTitle ? true : undefined}
              data-fin-badge
            >
              {option.badge > 99 ? "99+" : option.badge}
            </span>
            {/* С экрана читаем словами: голое «2» после «Своя» ничего не говорит. */}
            {option.badgeTitle && <span className="sr-only">{option.badgeTitle}</span>}
          </>
        );
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              "relative inline-flex flex-auto items-center justify-center whitespace-nowrap font-medium transition-colors [@media(pointer:coarse)]:min-h-11",
              !tiles && "h-7 gap-1.5 rounded-md px-2.5 text-[12.5px]",
              look === "plain" && (active ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground")
            )}
            {...option.attrs}
          >
            {tiles ? (
              <>
                {Icon && <Icon className="desk-fin-tile-ico" aria-hidden />}
                <span className="desk-fin-tile-text">
                  <span className="desk-fin-tile-name">
                    {option.label}
                    {badge}
                  </span>
                  {option.note && <span className="desk-fin-tile-note">{option.note}</span>}
                </span>
              </>
            ) : (
              <>
                {option.label}
                {badge}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
