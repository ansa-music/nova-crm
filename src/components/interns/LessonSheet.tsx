import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Heading, Loader2, Plus, Terminal, Trash2, X } from "lucide-react";
import { InternText, TextWindow } from "@/components/interns/InternParts";
import { readDraft, writeDraft } from "@/components/interns/drafts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { InternLessonDraft } from "@/services/internGameService";
import { cn } from "@/utils/cn";
import { formatNumber } from "@/utils/format";
import { LESSON_STAGES, quizPassMark, type InternLessonStage, type InternQuizQuestion } from "@/utils/internGame";

/**
 * Урок: текст, видео и тест. Те же правила, что у редактора задания:
 * «Сохранить» нажимается всегда, чего не хватает — написано у поля, отказ базы —
 * над кнопкой, несохранённое лежит черновиком на этом устройстве.
 */

const MAX_QUESTIONS = 10;
const MAX_OPTIONS = 6;
/** Потолок базы. Молча не обрезаем: вставили длиннее — говорим у поля. */
const MAX_BODY = 20_000;

interface QuestionDraft {
  key: string;
  q: string;
  options: string[];
  answer: number | null;
  why: string;
}

interface LessonForm {
  stage: InternLessonStage;
  title: string;
  body: string;
  videoUrl: string;
  published: boolean;
  quiz: QuestionDraft[];
}

type Problems = Record<string, string>;

const newKey = () => Math.random().toString(36).slice(2, 9);
const emptyQuestion = (): QuestionDraft => ({ key: newKey(), q: "", options: ["", ""], answer: null, why: "" });

function formOf(d: InternLessonDraft): LessonForm {
  return {
    stage: d.stage,
    title: d.title,
    body: d.body,
    videoUrl: d.videoUrl,
    published: d.published,
    quiz: d.quiz.map((q) => ({ key: newKey(), q: q.q, options: [...q.options], answer: q.answer ?? null, why: q.why ?? "" })),
  };
}

/** Сравнение без служебных ключей вопросов. */
const signature = (f: LessonForm) =>
  JSON.stringify([f.stage, f.title, f.body, f.videoUrl, f.published, f.quiz.map((q) => [q.q, q.options, q.answer, q.why])]);

/** Вопрос добавили и не тронули — при сохранении просто выпадает. */
const isBlankQuestion = (q: QuestionDraft) => !q.q.trim() && !q.why.trim() && q.options.every((o) => !o.trim());

/** «youtube.com/…» без http — дописываем сами. */
function normalizeVideo(raw: string): string {
  const v = raw.trim();
  return v && !/^[a-z][a-z0-9+.-]*:/i.test(v) && /^[\w-]+(\.[\w-]+)+(\/|$|\?)/.test(v) ? `https://${v}` : v;
}

function toDraft(id: string | null, f: LessonForm): InternLessonDraft {
  const quiz: InternQuizQuestion[] = f.quiz
    .filter((q) => !isBlankQuestion(q))
    .map((q) => {
      // Пустые строки ответов выбрасываем — номер верного сдвигается вместе с ними.
      const kept = q.options.map((text, i) => ({ text: text.trim(), i })).filter((o) => o.text);
      return {
        q: q.q.trim(),
        options: kept.map((o) => o.text),
        answer: kept.findIndex((o) => o.i === q.answer),
        ...(q.why.trim() ? { why: q.why.trim() } : {}),
      };
    });
  return { id, stage: f.stage, title: f.title.trim(), body: f.body.trim(), videoUrl: normalizeVideo(f.videoUrl), quiz, published: f.published };
}

/** Чего не хватает: поле → что написать рядом с ним. Порядок — как на экране. */
function problemsOf(f: LessonForm): Problems {
  const out: Problems = {};
  if (!f.title.trim()) out.title = "Назовите урок.";
  const video = normalizeVideo(f.videoUrl);
  if (!f.body.trim() && !video) out.body = "Напишите текст урока или вставьте ссылку на видео ниже.";
  if (f.body.trim().length > MAX_BODY) out.body = `Текст длиннее ${formatNumber(MAX_BODY)} знаков — разделите урок на два.`;
  if (video && !/^https?:\/\/\S+$/i.test(video)) out.video = "Вставьте ссылку целиком: она начинается с https://";
  for (const q of f.quiz) {
    if (isBlankQuestion(q)) continue;
    const filled = q.options.filter((o) => o.trim()).length;
    if (!q.q.trim()) out[`${q.key}:q`] = "Напишите вопрос.";
    if (filled < 2) out[`${q.key}:o`] = "Нужно хотя бы два ответа.";
    else if (q.answer === null || !q.options[q.answer]?.trim()) out[`${q.key}:o`] = "Отметьте верный ответ — нажмите на кружок слева.";
  }
  return out;
}

export function LessonSheet({
  title,
  description,
  draftKey,
  initial,
  onSave,
  onDelete,
  onClose,
}: {
  title: string;
  description?: ReactNode;
  draftKey: string;
  initial: InternLessonDraft;
  /** Бросает — текст ошибки показываем, форма остаётся открытой. */
  onSave: (draft: InternLessonDraft) => Promise<void>;
  /** Удалить урок; true — удалён, форму закрываем. Нет у нового урока. */
  onDelete?: () => Promise<boolean>;
  onClose: () => void;
}) {
  const initialRef = useRef<LessonForm>(formOf(initial));
  const [saved] = useState<LessonForm | null>(() => {
    const raw = readDraft<LessonForm>(draftKey);
    if (!raw || typeof raw.body !== "string" || !Array.isArray(raw.quiz)) return null;
    // Скрыли или показали урок уже после черновика — верим базе: иначе «Сохранить» вернул бы скрытый урок стажёрам.
    const merged = { ...initialRef.current, ...raw, ...(initial.id ? { published: initial.published } : {}) };
    return signature(merged) === signature(initialRef.current) ? null : merged;
  });
  const [form, setForm] = useState<LessonForm>(saved ?? initialRef.current);
  const [restored, setRestored] = useState(saved !== null);
  const [preview, setPreview] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  // Подсказки «чего не хватает» — только после первой попытки сохранить и сами гаснут по мере правки.
  const problems: Problems = checked ? problemsOf(form) : {};

  const set = (patch: Partial<LessonForm>) => setForm((cur) => ({ ...cur, ...patch }));
  const setQuestion = (key: string, patch: Partial<QuestionDraft>) =>
    setForm((cur) => ({ ...cur, quiz: cur.quiz.map((q) => (q.key === key ? { ...q, ...patch } : q)) }));

  useEffect(() => {
    writeDraft(draftKey, signature(form) === signature(initialRef.current) ? null : form);
  }, [form, draftKey]);

  function insert(before: string, sample: string, after: string) {
    const box = bodyRef.current;
    const from = box?.selectionStart ?? form.body.length;
    const to = box?.selectionEnd ?? from;
    const lead = from > 0 && form.body[from - 1] !== "\n" ? "\n" : "";
    const picked = form.body.slice(from, to) || sample;
    set({ body: form.body.slice(0, from) + lead + before + picked + after + form.body.slice(to) });
    const start = from + lead.length + before.length;
    window.requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(start, start + picked.length);
    });
  }

  async function save() {
    if (busy) return;
    const found = problemsOf(form);
    const first = Object.keys(found)[0];
    if (first) {
      setChecked(true);
      if (first === "body") setPreview(false);
      window.requestAnimationFrame(() => {
        const field = document.getElementById(`${id}-${first}`);
        field?.scrollIntoView({ block: "center" });
        field?.focus({ preventScroll: true });
      });
      return;
    }
    setBusy("save");
    setError(null);
    try {
      await onSave(toDraft(initial.id, form));
      writeDraft(draftKey, null);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить урок");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (busy || !onDelete) return;
    setBusy("delete");
    try {
      if (await onDelete()) {
        writeDraft(draftKey, null);
        onClose();
      }
    } finally {
      setBusy(null);
    }
  }

  const questions = form.quiz.filter((q) => !isBlankQuestion(q)).length;

  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent
        side="right"
        className="flex w-full max-w-full flex-col gap-0 p-0 sm:w-[min(44rem,92vw)] sm:max-w-none"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          }
        }}
      >
        <header className="border-b border-border px-4 py-3 pr-14">
          <SheetTitle className="text-base font-semibold">{title}</SheetTitle>
          <SheetDescription className={cn("mt-0.5 text-[13px] text-muted-foreground", !description && "sr-only")}>
            {description ?? "Форма урока"}
          </SheetDescription>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-4 py-4">
          {restored ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1">Вернули то, что вы не успели сохранить.</span>
              <button
                type="button"
                className="min-h-9 font-medium text-primary hover:underline"
                onClick={() => {
                  setForm(initialRef.current);
                  setRestored(false);
                  setChecked(false);
                }}
              >
                Начать заново
              </button>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium" id={`${id}-stage`}>
              Уровень
            </p>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5" role="radiogroup" aria-labelledby={`${id}-stage`}>
              {LESSON_STAGES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  aria-checked={form.stage === s.key}
                  onClick={() => set({ stage: s.key })}
                  className={cn(
                    "min-h-11 rounded-lg border px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10",
                    form.stage === s.key ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <Field label="Название" htmlFor={`${id}-title`} error={problems.title}>
            <Input
              id={`${id}-title`}
              value={form.title}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="Например, «Движение камеры»"
              maxLength={120}
              aria-invalid={Boolean(problems.title)}
              className={cn("min-h-11 sm:min-h-10", problems.title && "border-destructive")}
            />
          </Field>

          <Field
            label="Текст урока"
            htmlFor={`${id}-body`}
            error={problems.body}
            aside={
              <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Вид текста">
                {[
                  { on: !preview, label: "Текст", value: false },
                  { on: preview, label: "Как увидит стажёр", value: true },
                ].map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    aria-pressed={t.on}
                    onClick={() => setPreview(t.value)}
                    className={cn(
                      "min-h-8 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11",
                      t.on ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            }
          >
            {preview ? (
              form.body.trim() ? (
                <TextWindow tall>
                  <InternText text={form.body} />
                </TextWindow>
              ) : (
                <p className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">Текста пока нет.</p>
              )
            ) : (
              <>
                <Textarea
                  id={`${id}-body`}
                  ref={bodyRef}
                  value={form.body}
                  onChange={(e) => set({ body: e.target.value })}
                  placeholder={"О чём урок — парой фраз.\n\n## Первый раздел\nОдна мысль, один пример.\n\n```\nпромпт, который можно скопировать\n```"}
                  rows={12}
                  aria-invalid={Boolean(problems.body)}
                  className={cn("min-h-[15rem]", problems.body && "border-destructive")}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="outline" size="sm" className="min-h-9 [@media(pointer:coarse)]:min-h-11" onClick={() => insert("## ", "Название раздела", "\n")}>
                    <Heading className="h-3.5 w-3.5" aria-hidden />
                    Раздел
                  </Button>
                  <Button variant="outline" size="sm" className="min-h-9 [@media(pointer:coarse)]:min-h-11" onClick={() => insert("```\n", "текст промпта", "\n```\n")}>
                    <Terminal className="h-3.5 w-3.5" aria-hidden />
                    Промпт
                  </Button>
                  <p className="min-w-0 flex-1 basis-52 text-[12px] leading-4 text-muted-foreground">
                    Строка с «## » станет заголовком, текст между ``` — промптом с кнопкой «Копировать».
                  </p>
                </div>
              </>
            )}
          </Field>

          <Field label="Видео" hint="необязательно" htmlFor={`${id}-video`} error={problems.video}>
            <Input
              id={`${id}-video`}
              value={form.videoUrl}
              onChange={(e) => set({ videoUrl: e.target.value })}
              onBlur={() => set({ videoUrl: normalizeVideo(form.videoUrl) })}
              inputMode="url"
              placeholder="Ссылка на YouTube или Google Диск"
              maxLength={500}
              aria-invalid={Boolean(problems.video)}
              className={cn("min-h-11 sm:min-h-10", problems.video && "border-destructive")}
            />
          </Field>

          <section className="flex flex-col gap-2" aria-label="Тест">
            <div>
              <h3 className="text-sm font-medium">
                Тест
                <span className="ml-2 text-[12px] font-normal text-muted-foreground">необязательно</span>
              </h3>
              <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                {questions
                  ? `Урок зачтётся, когда верных ответов будет ${quizPassMark(questions)} из ${questions}. Пробовать можно сколько угодно раз.`
                  : "Пара вопросов после текста — так видно, что урок прочитали, а не пролистали."}
              </p>
            </div>
            {form.quiz.map((q, i) => (
              <QuestionEditor
                key={q.key}
                index={i}
                question={q}
                idBase={`${id}-${q.key}`}
                qError={problems[`${q.key}:q`]}
                oError={problems[`${q.key}:o`]}
                onChange={(patch) => setQuestion(q.key, patch)}
                onRemove={() => setForm((cur) => ({ ...cur, quiz: cur.quiz.filter((x) => x.key !== q.key) }))}
              />
            ))}
            {form.quiz.length < MAX_QUESTIONS ? (
              <Button
                variant="outline"
                className="min-h-11 self-start sm:min-h-9"
                onClick={() => {
                  const next = emptyQuestion();
                  setForm((cur) => ({ ...cur, quiz: [...cur.quiz, next] }));
                  window.requestAnimationFrame(() => document.getElementById(`${id}-${next.key}:q`)?.focus());
                }}
              >
                <Plus className="h-4 w-4" aria-hidden />
                Добавить вопрос
              </Button>
            ) : (
              <p className="text-[12px] text-muted-foreground">Больше {MAX_QUESTIONS} вопросов — уже экзамен. Разделите урок на два.</p>
            )}
          </section>

          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2">
            <Switch checked={form.published} onCheckedChange={(v) => set({ published: v })} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Показывать стажёрам</span>
              <span className="block text-[12px] text-muted-foreground">
                {form.published ? "Урок виден, когда открыт его уровень." : "Урок скрыт — видите только вы."}
              </span>
            </span>
          </label>

          {onDelete ? (
            <Button
              variant="ghost"
              className="min-h-11 self-start text-destructive hover:text-destructive sm:min-h-9"
              disabled={busy !== null}
              onClick={() => void remove()}
            >
              {busy === "delete" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
              Удалить урок
            </Button>
          ) : null}
        </div>

        <footer className="flex flex-col gap-2 border-t border-border px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
          {error ? (
            <Alert tone="error" title="Не сохранилось">
              {error} Текст на месте — нажмите ещё раз.
            </Alert>
          ) : Object.keys(problems).length ? (
            <p role="alert" className="text-[13px] font-medium text-destructive">
              Осталось дописать — поля подсвечены красным.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button className="min-h-11 flex-1" disabled={busy !== null} onClick={() => void save()}>
              {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {busy === "save" ? "Сохраняю…" : "Сохранить"}
            </Button>
            <Button variant="ghost" className="min-h-11" disabled={busy !== null} onClick={onClose}>
              Закрыть
            </Button>
          </div>
        </footer>
      </SheetContent>
    </Sheet>
  );
}

function Field({
  label,
  hint,
  htmlFor,
  error,
  aside,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  error?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label className="text-sm font-medium" htmlFor={htmlFor}>
          {label}
          {hint ? <span className="ml-2 text-[12px] font-normal text-muted-foreground">{hint}</span> : null}
        </label>
        {aside}
      </div>
      {children}
      {error ? (
        <p role="alert" className="text-[13px] font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function QuestionEditor({
  index,
  question,
  idBase,
  qError,
  oError,
  onChange,
  onRemove,
}: {
  index: number;
  question: QuestionDraft;
  idBase: string;
  qError?: string;
  oError?: string;
  onChange: (patch: Partial<QuestionDraft>) => void;
  onRemove: () => void;
}) {
  const { options, answer } = question;

  function addOption() {
    if (options.length >= MAX_OPTIONS) return;
    onChange({ options: [...options, ""] });
    window.requestAnimationFrame(() => document.getElementById(`${idBase}:opt${options.length}`)?.focus());
  }

  function removeOption(i: number) {
    onChange({
      options: options.filter((_, k) => k !== i),
      answer: answer === null || answer === i ? null : answer > i ? answer - 1 : answer,
    });
  }

  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border p-3", qError || oError ? "border-destructive/60" : "border-border")}>
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[12px] font-semibold text-primary" aria-hidden>
          {index + 1}
        </span>
        <Input
          id={`${idBase}:q`}
          value={question.q}
          onChange={(e) => onChange({ q: e.target.value })}
          placeholder="Вопрос"
          aria-label={`Вопрос ${index + 1}`}
          aria-invalid={Boolean(qError)}
          maxLength={500}
          className={cn("min-h-11 sm:min-h-9", qError && "border-destructive")}
        />
        <Button variant="ghost" size="icon" className="-mr-1 shrink-0 text-muted-foreground" aria-label={`Удалить вопрос ${index + 1}`} title="Удалить вопрос" onClick={onRemove}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      {qError ? (
        <p role="alert" className="text-[13px] font-medium text-destructive">
          {qError}
        </p>
      ) : null}

      <div id={`${idBase}:o`} tabIndex={-1} className="flex flex-col gap-1.5 outline-none" role="radiogroup" aria-label={`Ответы на вопрос ${index + 1}, отметьте верный`}>
        {options.map((o, i) => {
          const on = answer === i;
          return (
            <div key={i} className="flex items-center gap-1.5">
              <button
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`Верный ответ: ${o.trim() || `вариант ${i + 1}`}`}
                title={on ? "Верный ответ" : "Отметить верным"}
                onClick={() => onChange({ answer: i })}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              >
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors",
                    on ? "border-success bg-success text-white" : oError ? "border-destructive" : "border-muted-foreground/60 hover:border-success"
                  )}
                >
                  {on ? <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /> : null}
                </span>
              </button>
              <Input
                id={`${idBase}:opt${i}`}
                value={o}
                onChange={(e) => onChange({ options: options.map((x, k) => (k === i ? e.target.value : x)) })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (i + 1 < options.length) document.getElementById(`${idBase}:opt${i + 1}`)?.focus();
                  else if (o.trim()) addOption();
                }}
                placeholder={`Ответ ${i + 1}`}
                aria-label={`Ответ ${i + 1} на вопрос ${index + 1}`}
                maxLength={300}
                className={cn("min-h-11 sm:min-h-9", on && "border-success/50 bg-success/[0.06]")}
              />
              {options.length > 2 ? (
                <Button variant="ghost" size="icon" className="-mr-1 shrink-0 text-muted-foreground" aria-label={`Убрать ответ ${i + 1}`} title="Убрать ответ" onClick={() => removeOption(i)}>
                  <X className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>
      {oError ? (
        <p role="alert" className="text-[13px] font-medium text-destructive">
          {oError}
        </p>
      ) : answer === null && options.some((o) => o.trim()) ? (
        <p className="text-[12px] text-muted-foreground">Кружок слева отмечает верный ответ.</p>
      ) : null}
      {options.length < MAX_OPTIONS ? (
        <button type="button" className="min-h-9 self-start text-[13px] font-medium text-primary hover:underline [@media(pointer:coarse)]:min-h-11" onClick={addOption}>
          Добавить ответ
        </button>
      ) : null}

      <Input
        value={question.why}
        onChange={(e) => onChange({ why: e.target.value })}
        placeholder="Пояснение — стажёр увидит его после ответа"
        aria-label={`Пояснение к вопросу ${index + 1}`}
        maxLength={1000}
        className="min-h-11 sm:min-h-9"
      />
    </div>
  );
}
