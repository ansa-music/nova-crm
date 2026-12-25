import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { scenesCount } from "@/components/interns/desk/editor/source";
import { offsetOf, sceneAt, type TaskForm } from "@/components/interns/desk/editor/useTaskForm";
import { useCanHover } from "@/hooks/useMediaQuery";
import { cn } from "@/utils/cn";
import { guessScenes } from "@/utils/taskScenes";

/** Где окажется курсор, когда текст вокруг него сменили не здесь. */
function keepCaret(was: string, now: string, caret: number): number {
  let from = 0;
  while (from < was.length && was[from] === now[from]) from++;
  return caret <= from ? caret : Math.max(from, now.length - (was.length - caret));
}

/** Сцены написаны, но без «## »: стажёр увидел бы сплошной текст. */
export function SplitHint({ form, className }: { form: TaskForm; className?: string }) {
  const raw = useDeferredValue(form.state.raw);
  const guess = useMemo(() => (raw ? guessScenes(raw) : null), [raw]);
  if (!guess) return null;
  return (
    <Alert
      tone="info"
      className={className}
      title={`Похоже, здесь ${scenesCount(guess.count)}`}
      action={
        <Button
          size="sm"
          className="[@media(pointer:coarse)]:h-11"
          onClick={() => {
            form.edit((s) => ({ ...s, raw: guess.text }));
            form.setView("scenes");
          }}
        >
          Разделить
        </Button>
      }
    >
      Сейчас они придут одним куском.
    </Alert>
  );
}

/** Всё задание одним полем: вставить готовый сценарий, заменить слово везде. */
export function TextPane({
  form,
  invalid,
  textRef,
  onCaret,
}: {
  form: TaskForm;
  invalid: boolean;
  textRef: React.RefObject<HTMLTextAreaElement | null>;
  /** На какой сцене стоит курсор; 0 — до первой. */
  onCaret: (scene: number) => void;
}) {
  const canHover = useCanHover();
  const wait = useRef(0);
  useEffect(() => () => window.clearTimeout(wait.current), []);
  const caret = useRef(0);
  function follow() {
    caret.current = textRef.current?.selectionStart ?? 0;
    window.clearTimeout(wait.current);
    wait.current = window.setTimeout(() => {
      const el = textRef.current;
      if (el) onCaret(sceneAt(el.value, el.selectionStart));
    }, 250);
  }

  // Пришли со сцены — показываем её же, а не начало текста.
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const { doc, sel } = form.state;
    const at = offsetOf(doc, sel);
    if (at > 0) {
      const full = el.value;
      el.value = full.slice(0, at);
      const top = el.scrollHeight;
      el.value = full;
      el.scrollTop = Math.max(0, top - 60);
    }
    // И на первой сцене тоже: иначе курсор стоит в конце, и «По сценам» откроет последнюю.
    el.setSelectionRange(at, at);
    // На телефоне фокус открыл бы клавиатуру на пол-экрана.
    if (canHover) el.focus({ preventScroll: true });
    follow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Текст сменили не отсюда (взяли чужую правку, отменили) — курсор остаётся у своих слов.
  const raw = form.state.raw ?? "";
  const shown = useRef(raw);
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || shown.current === raw) return;
    const at = keepCaret(shown.current, raw, caret.current);
    shown.current = raw;
    if (document.activeElement === el) el.setSelectionRange(at, at);
  }, [raw, textRef]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <Textarea
        ref={textRef}
        value={raw}
        onChange={(e) => {
          const next = e.target.value;
          shown.current = next;
          form.edit((s) => ({ ...s, raw: next }));
        }}
        onSelect={follow}
        aria-label="Текст задания"
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? "task-text-bad" : "task-text-help"}
        placeholder="Вставьте сценарий с промптами или напишите, что нужно сделать"
        className={cn("scrollbar-thin min-h-0 flex-1 resize-none px-4 py-3 leading-6", invalid && "border-destructive")}
      />
      {invalid ? (
        <p id="task-text-bad" role="alert" className="text-[12px] text-destructive">
          Напишите задание — пустое не сохранить.
        </p>
      ) : null}
      <SplitHint form={form} />
      <p id="task-text-help" className="text-[12px] leading-5 text-muted-foreground">
        Строка с <code className="rounded bg-muted px-1 font-mono">## </code> начинает сцену, промпт стоит между строками{" "}
        <code className="rounded bg-muted px-1 font-mono">```</code>.
      </p>
    </div>
  );
}
