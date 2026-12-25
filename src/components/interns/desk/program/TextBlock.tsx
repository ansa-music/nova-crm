import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { PaneTitle } from "@/components/interns/desk/DeskUi";
import { EmptyBlock, PlainText, tap } from "@/components/interns/desk/program/bits";
import { NoteEditor } from "@/components/interns/desk/program/NoteEditor";
import { readDraft } from "@/components/interns/drafts";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";

/** Сколько текста видно сразу: дальше — «Показать целиком». */
const CLAMP = 260;

/** Памятка уровня и правила для всех: текст сразу на экране, правка — на его месте. */
export function TextBlock({
  title,
  hint,
  text,
  draftKey,
  placeholder,
  maxLength,
  emptyTitle,
  emptyText,
  savedText,
  main = false,
  load,
  onSave,
}: {
  title: string;
  hint?: ReactNode;
  text: string;
  draftKey: string;
  placeholder: string;
  maxLength: number;
  emptyTitle: string;
  emptyText: string;
  savedText: string;
  /** Пустой блок здесь — главное, что стоит заполнить: кнопка залита. */
  main?: boolean;
  /** Текст, как он сейчас в базе. */
  load: () => Promise<string>;
  onSave: (text: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const wasEditing = useRef(false);
  const filled = text.trim() !== "";
  // Закрыли, не сохранив, или ушли на другой уровень — правка лежит черновиком, об этом говорим.
  const draft = editing ? null : readDraft<string>(draftKey);
  const unsaved = typeof draft === "string" && draft.trim() !== text.trim();

  useEffect(() => {
    if (editing === wasEditing.current) return;
    wasEditing.current = editing;
    // Правка длиннее текста: без этого её начало остаётся за верхним краем.
    if (editing) rootRef.current?.scrollIntoView({ block: "start" });
    // На телефоне клавиатуру сами не открываем: она закрыла бы весь текст.
    if (editing && window.matchMedia("(pointer: coarse)").matches) return;
    rootRef.current?.querySelector<HTMLElement>(editing ? "textarea" : "[data-edit]")?.focus({ preventScroll: true });
  }, [editing]);

  const editButton = (
    <Button data-edit variant={main && !filled ? "default" : "outline"} size="sm" className={tap} onClick={() => setEditing(true)}>
      <Pencil className="h-3.5 w-3.5" aria-hidden />
      {unsaved ? "Продолжить" : filled ? "Изменить" : "Заполнить"}
    </Button>
  );

  return (
    <section ref={rootRef} aria-label={title} className="flex flex-col gap-2">
      <PaneTitle hint={hint} action={!editing && filled ? editButton : null}>
        {title}
      </PaneTitle>
      {editing ? (
        <NoteEditor
          draftKey={draftKey}
          text={text}
          label={title}
          placeholder={placeholder}
          maxLength={maxLength}
          load={load}
          onSave={async (value) => {
            await onSave(value);
            toast.success(savedText);
          }}
          onClose={() => setEditing(false)}
        />
      ) : (
        <>
          {unsaved ? <p className="text-[13px] font-medium text-warning">Есть правка, которую вы не сохранили.</p> : null}
          {filled ? (
            <Clamped>
              <PlainText text={text} />
            </Clamped>
          ) : (
            <EmptyBlock title={emptyTitle} action={editButton}>
              {emptyText}
            </EmptyBlock>
          )}
        </>
      )}
    </section>
  );
}

function Clamped({ children }: { children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [full, setFull] = useState(false);
  useLayoutEffect(() => {
    const inner = boxRef.current?.firstElementChild;
    if (!inner) return;
    const check = () => setLong(inner.getBoundingClientRect().height > CLAMP + 40);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);
  const cut = long && !full;
  return (
    <div className="flex flex-col items-start gap-1">
      <div
        ref={boxRef}
        // Клавиатурой дошли до кнопки в скрытой части — раскрываем, иначе фокус уйдёт под обрез.
        onFocus={(e) => {
          const box = boxRef.current;
          if (cut && box && e.target.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom) setFull(true);
        }}
        style={cut ? { maxHeight: CLAMP } : undefined}
        className={cn("w-full", cut && "overflow-hidden [mask-image:linear-gradient(to_bottom,black_75%,transparent)]")}
      >
        <div>{children}</div>
      </div>
      {long ? (
        <button
          type="button"
          aria-expanded={full}
          onClick={() => setFull((v) => !v)}
          className={cn(tap, "rounded-md text-[13px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring")}
        >
          {full ? "Свернуть" : "Показать целиком"}
        </button>
      ) : null}
    </div>
  );
}
