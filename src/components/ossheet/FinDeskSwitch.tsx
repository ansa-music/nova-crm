import { cn } from "@/utils/cn";

type DataAttrs = Record<`data-${string}`, string>;

/**
 * Переключатель из нескольких слов в одной рамке: «Своя | Финстол» в шапке
 * стола и «Клиенты | Листы» внутри. Слова видны всегда — по ним человек и
 * понимает, где он. Не вкладки (`role=tab`): своих панелей у частей нет.
 */
export function FinDeskSwitch<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  attrs,
}: {
  value: T;
  options: { value: T; label: string; title?: string; badge?: number; badgeTitle?: string; attrs?: DataAttrs }[];
  /** Зовётся и на уже выбранной части: «Своя» бывает показана на время, нажатие её закрепляет. */
  onChange: (value: T) => void;
  label: string;
  className?: string;
  attrs?: DataAttrs;
}) {
  return (
    // Без overflow-hidden: кольцо фокуса рисуется снаружи кнопки, рамка бы его срезала.
    <div role="group" aria-label={label} className={cn("flex shrink-0 rounded-lg border border-border p-0.5", className)} {...attrs}>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              "relative inline-flex h-7 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[12.5px] font-medium transition-colors [@media(pointer:coarse)]:min-h-11",
              active ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
            )}
            {...option.attrs}
          >
            {option.label}
            {!!option.badge && option.badge > 0 && (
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
            )}
          </button>
        );
      })}
    </div>
  );
}
