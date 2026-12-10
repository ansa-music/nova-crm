import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import { useUiBeta } from "@/config/uiBeta";
import { cn } from "@/utils/cn";

/**
 * Пустое состояние списка/раздела. Плоское: без бирюзовой полоски и без
 * `.display` — крупный лёгкий заголовок на пустом экране тянул внимание
 * сильнее, чем сам контент на соседних страницах. Теперь это две строки
 * 13px и действие; `bordered` рисует пунктирную рамку, когда пустота должна
 * занимать место будущего списка (карточка на дашборде, панель в настройках).
 */
export function EmptyState({
  eyebrow,
  title,
  description,
  action,
  icon,
  bordered = false,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
  /** Иконка lucide над заголовком, приглушённая. */
  icon?: ReactNode;
  /** Пунктирная рамка `rounded-xl` — когда заглушка занимает место списка. */
  bordered?: boolean;
  className?: string;
}) {
  // Новый вид: у пустоты всегда есть значок (по умолчанию — «ящик»), чтобы
  // заглушка читалась как спокойное «пока пусто», а не сухая строка.
  const beta = useUiBeta();
  const shownIcon = icon ?? (beta ? <Inbox aria-hidden /> : null);
  return (
    <div
      className={cn(
        // Классы `empty-state*` — крючки вида NOVA Signature (index.css); без него не значат ничего.
        "empty-state flex flex-col items-center gap-1.5 px-6 text-center",
        bordered ? "rounded-xl border border-dashed border-border py-12" : "py-16",
        className
      )}
    >
      {shownIcon && <div className="empty-state-icon mb-1 text-muted-foreground [&_svg]:h-5 [&_svg]:w-5">{shownIcon}</div>}
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <p className="empty-state-title text-[13px] font-medium leading-5 text-foreground">{title}</p>
      {description && <p className="empty-state-desc max-w-sm text-[13px] leading-5 text-muted-foreground">{description}</p>}
      {action && <div className="empty-state-action mt-3">{action}</div>}
    </div>
  );
}
