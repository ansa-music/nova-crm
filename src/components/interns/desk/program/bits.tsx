import { useState, type ReactNode } from "react";
import { lvBorder, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { InternText } from "@/components/interns/InternParts";
import { readSections } from "@/components/interns/desk/program/sections";
import { cn } from "@/utils/cn";

/** Кадр с номером — как на плёнке. Нужен `levelVars` выше. */
export function Frame({ children, off = false, className }: { children: ReactNode; off?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-7 w-9 shrink-0 items-center justify-center rounded-[5px] border font-mono text-[12px] font-semibold tabular-nums",
        off ? "border-dashed border-border text-muted-foreground" : cn(lvSoft, lvBorder, lvText),
        className
      )}
    >
      {children}
    </span>
  );
}

/** Пустой блок: что здесь будет и чем его заполнить. */
export function EmptyBlock({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border px-4 py-4">
      <div className="max-w-xl">
        <p className="text-sm font-medium">{title}</p>
        {children ? <div className="mt-1 text-[13px] leading-5 text-muted-foreground">{children}</div> : null}
      </div>
      {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}

/** «Копировать» у промпта рисует `InternText` — под палец ей не хватает высоты. */
export const tapInText = "[@media(pointer:coarse)]:[&_button]:min-h-11";

/** Памятка, правила, урок: разделы заголовками, без рамки вокруг каждого. */
export function PlainText({ text, className }: { text: string; className?: string }) {
  const { intro, sections } = readSections(text);
  return (
    <div className={cn("flex max-w-[44rem] flex-col gap-4", tapInText, className)}>
      {intro ? <InternText text={intro} /> : null}
      {sections.map((s, i) => (
        <section key={i}>
          {s.heading ? <h4 className="text-sm font-semibold">{s.heading}</h4> : null}
          {s.body ? <InternText text={s.body} className="mt-0.5" /> : null}
        </section>
      ))}
    </div>
  );
}

/** Пояснение рядом с заголовком блока: на телефоне ему нет места. */
export const wideHint = (text: string) => <span className="hidden sm:inline">{text}</span>;

/** Крутилка на кнопке, пока действие идёт: второй раз не нажмётся. */
export function useBusy(): [boolean, (fn: () => Promise<unknown>) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  return [
    busy,
    async (fn) => {
      if (busy) return;
      setBusy(true);
      try {
        await fn();
      } finally {
        setBusy(false);
      }
    },
  ];
}

export const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Кнопки пульта: 36 px под мышь, 44 px под палец. */
export const tap = "min-h-9 [@media(pointer:coarse)]:min-h-11";
