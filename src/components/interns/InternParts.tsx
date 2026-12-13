import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Copy, Trophy } from "lucide-react";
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

/** «Визуал: …», «Озвучка: …», «Когда: …» — метка в начале строки. */
const LABEL_RE = /^([A-Za-zА-ЯЁ][^:«»"\n]{0,32}):\s+(.*)$/;
/** Таймкод сцены: «0:10–0:20», «00:00–00:10». */
const TIME_RE = /\s*[·|(]?\s*(\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2})\s*\)?\s*/;

/** Метка — короткая подпись («Текст (диктор)», «Кто в кадре»), а не начало фразы. */
function isLabel(candidate: string): boolean {
  const words = candidate.replace(/\([^)]*\)/g, " ").trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 3;
}

function Line({ text }: { text: string }) {
  if (!text.trim()) return <p className="h-2" aria-hidden />;
  const label = LABEL_RE.exec(text);
  if (label && isLabel(label[1])) {
    return (
      <p>
        <span className="font-semibold text-foreground/90">{label[1]}:</span> {linkify(label[2])}
      </p>
    );
  }
  return <p>{linkify(text)}</p>;
}

function SectionHeading({ text }: { text: string }) {
  const time = TIME_RE.exec(text);
  const title = time ? text.replace(TIME_RE, " ").replace(/\s+[—–-]\s*$/, "").trim() : text;
  return (
    <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-semibold text-foreground">{linkify(title)}</span>
      {time ? (
        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary">{time[1].replace(/\s+/g, "")}</span>
      ) : null}
    </div>
  );
}

type Section = { heading: string | null; blocks: TextBlock[] };

function splitSections(blocks: TextBlock[]): Section[] {
  const out: Section[] = [{ heading: null, blocks: [] }];
  for (const block of blocks) {
    const heading = block.kind === "line" ? /^#{1,3}\s+(.*)$/.exec(block.text) : null;
    if (heading) out.push({ heading: heading[1], blocks: [] });
    else out[out.length - 1].blocks.push(block);
  }
  return out;
}

function Blocks({ blocks }: { blocks: TextBlock[] }) {
  // Пустые строки по краям секции не нужны — отступы даёт сама карточка.
  let start = 0;
  let end = blocks.length;
  while (start < end && blocks[start].kind === "line" && !blocks[start].text.trim()) start++;
  while (end > start && blocks[end - 1].kind === "line" && !blocks[end - 1].text.trim()) end--;
  return (
    <>
      {blocks.slice(start, end).map((block, i) =>
        block.kind === "prompt" ? (block.text ? <PromptBlock key={i} text={block.text} /> : null) : <Line key={i} text={block.text} />
      )}
    </>
  );
}

/**
 * Текст как написан (переносы строк), ссылки — кликабельны. Строка с «## » —
 * заголовок раздела: всё до следующего заголовка — одна карточка (сцена
 * сценария, раздел памятки), таймкод сцены — бейджем. «Метка: текст» — метка
 * жирным. Текст между строками ``` — готовый промпт с кнопкой «Копировать».
 */
export function InternText({
  text,
  className,
  checks,
}: {
  text: string;
  className?: string;
  /** Стажёр отмечает готовые сцены: какие отмечены (номер по порядку) и переключение. */
  checks?: { done: ReadonlySet<number>; onToggle: (index: number) => void };
}) {
  const sections = splitSections(splitBlocks(text));
  return (
    <div className={cn("whitespace-pre-wrap break-words text-sm leading-6", className)}>
      {sections.map((section, i) =>
        section.heading === null ? (
          <Blocks key={i} blocks={section.blocks} />
        ) : (
          <section
            key={i}
            className={cn(
              "mt-2 rounded-lg border px-3 py-2 first:mt-0",
              checks?.done.has(i) ? "border-success/40 bg-success/[0.06]" : "border-border/70 bg-muted/25"
            )}
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <SectionHeading text={section.heading} />
              </div>
              {checks ? (
                <button
                  type="button"
                  aria-pressed={checks.done.has(i)}
                  onClick={() => checks.onToggle(i)}
                  className={cn(
                    "-mr-1 inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium leading-none transition-colors [@media(pointer:coarse)]:min-h-11",
                    checks.done.has(i) ? "border-success/40 bg-success/12 text-success" : "border-border text-muted-foreground hover:bg-accent"
                  )}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden />
                  {checks.done.has(i) ? "Готово" : "Отметить"}
                </button>
              ) : null}
            </div>
            <Blocks blocks={section.blocks} />
          </section>
        )
      )}
    </div>
  );
}

/**
 * Окошко для длинного текста (сценарий, промпты, памятка): высота ограничена,
 * прокрутка — внутри. Жалоба: «текст на весь экран, нельзя найти нужную
 * кнопку» — раскрытый сценарий на 24 сцены уводил шаги и кнопки за десять
 * экранов вниз. Затухание снизу — только когда текст правда не влез.
 */
export function TextWindow({ children, tall = false, className }: { children: ReactNode; tall?: boolean; className?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  // «Ниже есть ещё текст»: не влез и долистали не до конца.
  const [more, setMore] = useState(false);
  const check = () => {
    const box = boxRef.current;
    if (box) setMore(box.scrollTop + box.clientHeight < box.scrollHeight - 4);
  };
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    check();
    const ro = new ResizeObserver(check);
    ro.observe(box);
    if (box.firstElementChild) ro.observe(box.firstElementChild);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={cn("relative", className)}>
      <div
        ref={boxRef}
        onScroll={check}
        className={cn("overflow-y-auto rounded-lg border border-border/70 bg-card px-3 py-2", tall ? "max-h-[60dvh]" : "max-h-[45dvh]")}
      >
        <div>{children}</div>
      </div>
      {more ? (
        <div aria-hidden className="pointer-events-none absolute inset-x-px bottom-px flex h-9 items-end justify-center rounded-b-lg bg-gradient-to-t from-card via-card/80 to-transparent pb-0.5">
          <span className="text-[11px] font-medium text-muted-foreground">прокрутите ↓</span>
        </div>
      ) : null}
    </div>
  );
}

/** Сколько разделов («## ») в тексте — «24 сцены». */
export function countSections(text: string): number {
  return splitSections(splitBlocks(text)).filter((s) => s.heading !== null).length;
}

/**
 * Путь стажировки для кабинета: четыре этапа кружками с линией между ними,
 * пройденный — с оценкой, текущий — пульсирует, впереди — номер; в конце —
 * «В команду».
 */
export function JourneyMap({ tasks }: { tasks: readonly InternTask[] }) {
  const open = openTaskOf(tasks);
  const steps = INTERN_STAGES.map((s, i) => {
    const score = stageScore(tasks, s.key);
    const current = open?.stage === s.key;
    return { ...s, i, score, current, done: score !== null && !current };
  });
  return (
    <ol className="relative grid grid-cols-5" aria-label="Путь стажировки">
      <span className="pointer-events-none absolute left-[10%] right-[10%] top-[18px] h-0.5 bg-border" aria-hidden />
      {steps.map((s) => (
        <li key={s.key} className="relative flex flex-col items-center gap-1 text-center" aria-current={s.current ? "step" : undefined}>
          <span
            className={cn(
              "relative z-[1] flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-semibold",
              s.current
                ? "border-primary bg-primary text-primary-foreground"
                : s.done
                  ? "border-success bg-success text-white"
                  : "border-border bg-background text-muted-foreground"
            )}
          >
            {s.done ? <Check className="h-4 w-4" aria-hidden /> : s.i + 1}
          </span>
          <span className={cn("text-[12px] font-medium leading-tight", s.current ? "text-primary" : s.done ? "text-foreground" : "text-muted-foreground")}>
            {s.label}
          </span>
          <span className="h-4 text-[11px] leading-4">
            {s.current ? (
              <span className="text-primary">сейчас</span>
            ) : s.score !== null ? (
              <span className={cn("rounded px-1 font-mono font-semibold", scoreTone(s.score))}>{s.score}/10</span>
            ) : null}
          </span>
        </li>
      ))}
      <li className="relative flex flex-col items-center gap-1 text-center">
        <span className="relative z-[1] flex h-9 w-9 items-center justify-center rounded-full border-2 border-dashed border-success/50 bg-background text-success">
          <Trophy className="h-4 w-4" aria-hidden />
        </span>
        <span className="text-[12px] font-medium leading-tight text-muted-foreground">В команду</span>
        <span className="h-4" />
      </li>
    </ol>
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
