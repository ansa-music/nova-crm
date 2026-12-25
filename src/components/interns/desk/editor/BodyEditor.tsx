import { useEffect, useRef, useState } from "react";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { GrowArea, HeadField } from "@/components/interns/desk/editor/fields";
import { lf } from "@/components/interns/desk/editor/source";
import {
  appendPart,
  blankPart,
  joinBody,
  promptLabel,
  PROMPT_LABEL_MAX,
  splitBody,
  splitTask,
  withPromptLabel,
  type PromptPart,
  type ScenePart,
} from "@/utils/taskScenes";

const partsOf = (body: string, eol: string): ScenePart[] => {
  const parts = splitBody(body);
  return parts.length ? parts : [blankPart("text", eol)];
};
const sameShape = (a: readonly ScenePart[], b: readonly ScenePart[]) =>
  a.length === b.length && a.every((p, i) => p.kind === b[i].kind && p.text === b[i].text);
/** В поле вписали разметку: ``` — это промпт, «## » — новая сцена. */
const hasMarkup = (text: string) => text.includes("```") || splitTask(text).scenes.length > 0;

/** Вернуть удалённый промпт в текст, который с тех пор правили: к тем же соседям, а не нашлись — в конец. */
function putBack(body: string, raw: string, before: string, after: string, eol: string): string {
  const at = body.startsWith(before) ? before.length : after && body.endsWith(after) ? body.length - after.length : body.length;
  const glue = (a: string, b: string) => (a && b && !a.endsWith("\n") ? a + eol + b : a + b);
  return glue(glue(body.slice(0, at), raw), body.slice(at));
}

/**
 * Содержимое сцены: текст и промпты своими полями, чтобы знаков ``` не писать
 * и не сломать. Лишнего не переписываем: меняется только тот кусок, который тронули.
 */
export function BodyEditor({
  body,
  eol,
  label,
  placeholder,
  invalid,
  onChange,
  onDrop,
  onSettle,
}: {
  body: string;
  eol: string;
  label: string;
  placeholder: string;
  invalid?: boolean;
  onChange: (body: string) => void;
  /** Удалили промпт: `back` ставит его обратно, даже если текст успели поправить. */
  onDrop: (body: string, text: string, back: (body: string) => string) => void;
  /** Из блока ушли — вписанные «## » станут сценами. `was` — текст до вставки. */
  onSettle: (was?: string) => void;
}) {
  const [parts, setParts] = useState<ScenePart[]>(() => partsOf(body, eol));
  const sent = useRef(body);
  const boxRef = useRef<HTMLDivElement>(null);
  const focusKey = useRef<string | null>(null);
  const pasted = useRef(false);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  // Текст сменили не отсюда (отмена, чужой вариант) — поля перечитываем.
  if (body !== sent.current) {
    sent.current = body;
    setParts(partsOf(body, eol));
  }

  const focusPart = (key: string) => boxRef.current?.querySelector<HTMLElement>(`[data-part="${key}"]`)?.focus();
  useEffect(() => {
    if (!focusKey.current) return;
    focusPart(focusKey.current);
    focusKey.current = null;
  }, [parts]);

  function write(next: ScenePart[]): string {
    const text = joinBody(next, eol);
    sent.current = text;
    setParts(next);
    return text;
  }

  function settle(was?: string) {
    const next = partsOf(sent.current, eol);
    if (!sameShape(next, parts)) setParts(next);
    onSettle(was);
  }

  function setText(part: ScenePart, value: string) {
    const text = eol === "\r\n" ? value.replace(/\n/g, "\r\n") : value;
    const was = sent.current;
    onChange(write(parts.map((p) => (p.key === part.key ? { ...p, text } : p))));
    if (pasted.current && hasMarkup(value)) window.setTimeout(() => settleRef.current(was), 0);
    pasted.current = false;
  }
  const settleRef = useRef(settle);
  settleRef.current = settle;

  function add(kind: ScenePart["kind"]) {
    const last = parts[parts.length - 1];
    // Два текста подряд — это один текст: просто ставим курсор в него.
    if (kind === "text" && last?.kind === "text") return focusPart(last.key);
    const part = blankPart(kind, eol);
    focusKey.current = part.key;
    // Пустое поле текста перед промптом стало бы лишней пустой строкой.
    onChange(write(appendPart(parts, part).filter((p) => (p !== part && p.key === last?.key ? p.kind === "prompt" || p.text.trim() : true))));
  }

  function drop(part: PromptPart) {
    const next = parts.filter((p) => p.key !== part.key);
    // Пустые строки перед следующей сценой остаются.
    if (part.tail && next.length) next[next.length - 1] = { ...next[next.length - 1], tail: next[next.length - 1].tail + part.tail };
    const kept = next.length ? next : [blankPart("text", eol)];
    const name = promptLabel(part);
    const at = parts.indexOf(part);
    const [raw, before, after] = [[part], parts.slice(0, at), parts.slice(at + 1)].map((list) => joinBody(list, eol));
    const text = write(kept);
    if (part.text.trim()) onDrop(text, name ? `Промпт «${name}» удалён.` : "Промпт удалён.", (body) => putBack(body, raw, before, after, eol));
    else onChange(text);
  }

  async function copy(part: PromptPart) {
    try {
      await navigator.clipboard.writeText(lf(part.text).trim());
      setCopied(part.key);
    } catch {
      toast.error("Скопировать не вышло — выделите текст вручную");
    }
  }

  let nth = 0;
  return (
    <div
      ref={boxRef}
      className="flex flex-col gap-3"
      onPaste={() => {
        pasted.current = true;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) settle();
      }}
    >
      {parts.map((part, i) => {
        if (part.kind === "text") {
          return (
            <GrowArea
              key={part.key}
              data-part={part.key}
              value={lf(part.text)}
              onChange={(e) => setText(part, e.target.value)}
              aria-label={i ? `${label}, после промпта` : label}
              aria-invalid={(invalid && !i) || undefined}
              placeholder={i ? "Текст после промпта" : placeholder}
              className={i ? "min-h-12" : "min-h-24"}
            />
          );
        }
        nth++;
        return (
          <div key={part.key} className="rounded-lg border border-border bg-muted/30">
            <div className="flex items-center gap-1 border-b border-border/70 pl-3 pr-1">
              <span className="shrink-0 text-[12px] font-medium text-muted-foreground">Промпт</span>
              <HeadField
                value={promptLabel(part)}
                parse={(t) => t}
                maxLength={PROMPT_LABEL_MAX}
                onCommit={(name) => onChange(write(parts.map((p) => (p.key === part.key ? withPromptLabel(part, name, eol) : p))))}
                placeholder="для чего: картинка, видео…"
                aria-label={`Для чего промпт ${nth}`}
                className="h-9 min-w-0 flex-1 text-ellipsis border-0 bg-transparent px-1.5 text-[13px] font-medium placeholder:font-normal placeholder:text-muted-foreground"
              />
              <Button
                variant="ghost"
                size="icon"
                title="Скопировать промпт"
                aria-label={copied === part.key ? `Промпт ${nth} скопирован` : `Скопировать промпт ${nth}`}
                onClick={() => void copy(part)}
              >
                {copied === part.key ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              </Button>
              <Button variant="ghost" size="icon" title="Удалить промпт" aria-label={`Удалить промпт ${nth}`} onClick={() => drop(part)}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
            <GrowArea
              data-part={part.key}
              value={lf(part.text)}
              onChange={(e) => setText(part, e.target.value)}
              aria-label={`Текст промпта ${nth}`}
              placeholder="Вставьте промпт — стажёр скопирует его одной кнопкой"
              spellCheck={false}
              className="min-h-16 rounded-t-none border-0 bg-background font-mono text-[13px] focus-visible:ring-inset"
            />
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="[@media(pointer:coarse)]:h-11" onClick={() => add("prompt")}>
          <Plus className="h-4 w-4" aria-hidden />
          Промпт
        </Button>
        {parts[parts.length - 1]?.kind === "prompt" ? (
          <Button variant="ghost" size="sm" className="[@media(pointer:coarse)]:h-11" onClick={() => add("text")}>
            <Plus className="h-4 w-4" aria-hidden />
            Текст
          </Button>
        ) : null}
      </div>
    </div>
  );
}
