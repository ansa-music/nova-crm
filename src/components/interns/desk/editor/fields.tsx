import { forwardRef, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/utils/cn";

const GROWS = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");

/** Поле, которое растёт вместе с текстом: внутри сцены второй прокрутки не бывает. */
export const GrowArea = forwardRef<HTMLTextAreaElement, ComponentProps<typeof Textarea>>(function GrowArea({ className, ...props }, outer) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = own.current;
    if (GROWS || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [props.value]);
  return (
    <Textarea
      ref={(el) => {
        own.current = el;
        if (typeof outer === "function") outer(el);
        else if (outer) outer.current = el;
      }}
      rows={1}
      className={cn("resize-none overflow-hidden leading-6 [field-sizing:content]", className)}
      {...props}
    />
  );
});

/**
 * Поле заголовка сцены. Пока в нём печатают, показываем набранное как есть:
 * заголовок собирается заново на каждую букву и съедал бы пробел на конце.
 * `stuck` — непонятное, которое форма помнит за нас: сцену могут закрыть и открыть.
 */
export function HeadField({
  value,
  parse,
  onCommit,
  stuck,
  onStuck,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur"> & {
  value: string;
  /** Что запишем; undefined — написано непонятно, пока не пишем. */
  parse: (text: string) => string | undefined;
  onCommit: (value: string) => void;
  stuck?: string;
  /** `left` — из поля ушли, а написано непонятно; null — разобрали. */
  onStuck?: (text: string | null, left?: boolean) => void;
}) {
  const [draft, setDraft] = useState<string | null>(stuck ?? null);
  const bad = draft !== null && parse(draft) === undefined;
  return (
    <Input
      {...props}
      value={draft ?? value}
      aria-invalid={(bad && Boolean(onStuck)) || undefined}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        const next = parse(text);
        if (next !== undefined) onCommit(next);
        onStuck?.(next === undefined ? text : null);
      }}
      onBlur={() => {
        // Непонятное оставляем на виду вместе с подсказкой, а не стираем молча.
        if (bad) onStuck?.(draft, true);
        else setDraft(null);
      }}
      className={cn("h-10 [@media(pointer:coarse)]:h-11", bad && onStuck && "border-warning", className)}
    />
  );
}

export function FieldLabel({ htmlFor, children, hint }: { htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline gap-2 text-[13px] font-medium">
      {children}
      {hint ? <span className="text-[12px] font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}
