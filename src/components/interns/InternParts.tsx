import { Fragment, useState } from "react";
import { toast } from "sonner";
import { Check, Copy } from "lucide-react";
import { INTERN_STAGES, openTaskOf, stageScore, type InternStage, type InternTask } from "@/services/internService";
import { cn } from "@/utils/cn";

/**
 * Общие куски «Стажёров» — страницы ответственного и кабинета стажёра.
 */

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;

function linkify(line: string) {
  return line.split(URL_RE).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="break-all text-primary underline underline-offset-2">
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  );
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* ниже — запасной путь */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Готовый промпт: рамка моноширинным шрифтом и одна кнопка «Копировать». */
function PromptBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-primary/30 bg-muted/50">
      <div className="flex items-center justify-between gap-2 border-b border-primary/20 px-2.5 py-1">
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Промпт</span>
        <button
          type="button"
          className={cn(
            "inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors",
            copied ? "text-success" : "text-primary hover:bg-primary/10"
          )}
          onClick={async () => {
            if (await copyToClipboard(text)) {
              setCopied(true);
              toast.success("Промпт скопирован");
              window.setTimeout(() => setCopied(false), 1800);
            } else {
              toast.error("Не удалось скопировать — выделите текст вручную");
            }
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
          {copied ? "Скопировано" : "Копировать"}
        </button>
      </div>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words px-2.5 py-2 font-mono text-[12px] leading-5 text-foreground">{text}</pre>
    </div>
  );
}

type TextBlock = { kind: "line"; text: string } | { kind: "prompt"; text: string };

function splitBlocks(text: string): TextBlock[] {
  const out: TextBlock[] = [];
  let fence: string[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^```/.test(line.trim())) {
      if (fence) {
        out.push({ kind: "prompt", text: fence.join("\n").trim() });
        fence = null;
      } else {
        fence = [];
      }
      continue;
    }
    if (fence) fence.push(line);
    else out.push({ kind: "line", text: line });
  }
  // Незакрытый блок — всё равно показываем как промпт, текст не теряется.
  if (fence) out.push({ kind: "prompt", text: fence.join("\n").trim() });
  return out;
}

/**
 * Текст как написан (переносы строк), ссылки — кликабельны. Строка с «## » —
 * заголовок раздела (длинные памятки и сценарии читаются по разделам), текст
 * между строками ``` — готовый промпт с кнопкой «Копировать».
 */
export function InternText({ text, className }: { text: string; className?: string }) {
  const blocks = splitBlocks(text);
  return (
    <div className={cn("whitespace-pre-wrap break-words text-sm leading-6", className)}>
      {blocks.map((block, i) => {
        if (block.kind === "prompt") return block.text ? <PromptBlock key={i} text={block.text} /> : null;
        const line = block.text;
        const heading = /^#{1,3}\s+(.*)$/.exec(line);
        if (heading) {
          return (
            <p key={i} className={cn("font-semibold text-foreground", i > 0 && "mt-3")}>
              {linkify(heading[1])}
            </p>
          );
        }
        return line.trim() ? <p key={i}>{linkify(line)}</p> : <p key={i} className="h-2" aria-hidden />;
      })}
    </div>
  );
}

/** Тон оценки: 1–4 красный, 5–7 янтарь, 8–10 зелёный. */
export function scoreTone(score: number): string {
  if (score >= 8) return "border-success/40 bg-success/[0.12] text-success";
  if (score >= 5) return "border-warning/40 bg-warning/[0.12] text-warning";
  return "border-destructive/40 bg-destructive/[0.12] text-destructive";
}

export function ScoreChip({ score, className }: { score: number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 min-w-6 items-center justify-center rounded-md border px-1.5 font-mono text-[12px] font-semibold tabular-nums",
        scoreTone(score),
        className
      )}
    >
      {score}
    </span>
  );
}

/**
 * Четыре этапа по очереди: пройденный — с оценкой, текущий (открытое задание)
 * — подсвечен, остальные — пустые.
 */
export function StageTrack({ tasks, size = "md" }: { tasks: readonly InternTask[]; size?: "sm" | "md" }) {
  const open = openTaskOf(tasks);
  return (
    <ol className={cn("grid grid-cols-4 gap-1", size === "md" ? "text-[12px]" : "text-[11px]")} aria-label="Этапы стажировки">
      {INTERN_STAGES.map((s) => {
        const score = stageScore(tasks, s.key);
        const current = open?.stage === s.key;
        return (
          <li
            key={s.key}
            className={cn(
              "flex min-w-0 items-center justify-between gap-1 rounded-md border px-1.5",
              size === "md" ? "h-8" : "h-7",
              current
                ? "border-primary/50 bg-primary/[0.10] text-primary"
                : score !== null
                  ? "border-border bg-muted/40 text-foreground"
                  : "border-dashed border-border text-muted-foreground"
            )}
            aria-current={current ? "step" : undefined}
          >
            <span className="truncate font-medium">{s.label}</span>
            {score !== null ? (
              <span className={cn("shrink-0 rounded px-1 font-mono font-semibold tabular-nums", scoreTone(score))}>{score}</span>
            ) : current ? (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Выбор этапа — четыре кнопки, следующий по очереди отмечен. */
export function StagePicker({
  value,
  onChange,
  suggested,
  tasks,
}: {
  value: InternStage;
  onChange: (stage: InternStage) => void;
  suggested: InternStage | null;
  tasks: readonly InternTask[];
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Этап">
      {INTERN_STAGES.map((s) => {
        const on = value === s.key;
        const done = stageScore(tasks, s.key) !== null;
        return (
          <button
            key={s.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(s.key)}
            className={cn(
              "flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-2 text-sm font-medium transition-colors sm:min-h-10",
              on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"
            )}
          >
            {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
            {s.label}
            {suggested === s.key && !on ? <span className="text-[10px] font-normal text-muted-foreground">след.</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Оценка 1–10 одной кнопкой. */
export function ScorePicker({ value, onChange }: { value: number | null; onChange: (score: number) => void }) {
  return (
    <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10" role="radiogroup" aria-label="Оценка от 1 до 10">
      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
        const on = value === n;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(n)}
            className={cn(
              "flex min-h-11 items-center justify-center rounded-lg border font-mono text-base font-semibold tabular-nums transition-colors sm:min-h-10",
              on ? cn(scoreTone(n), "ring-2 ring-current") : "border-border hover:bg-accent"
            )}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}
