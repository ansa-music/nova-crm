import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronDown, Loader2 } from "lucide-react";
import { StagePicker } from "@/components/interns/InternParts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { stageLabel, taskTitle, type InternStage, type InternTask, type InternTemplate } from "@/services/internService";
import { cn } from "@/utils/cn";

/**
 * Одна форма на все задания «Стажёров» (13.12.2026): выдать стажёру, изменить
 * выданное, завести и поправить задание библиотеки.
 *
 * Жалоба: «багает — сохранить не нажимается». Было четыре формы, у каждой
 * кнопка молча гасла при пустом «Названии» или неизменном тексте, а после
 * первого сохранения могла остаться выключенной. Теперь кнопка стоит внизу
 * шторки, видна всегда и нажимается всегда: чего не хватает — написано у поля,
 * отказ базы — над кнопкой, текст при этом на месте (черновик).
 */

export interface TaskDraft {
  stage: InternStage;
  title: string;
  scenario: string;
  instructions: string;
}

const DRAFT_PREFIX = "nova:intern-draft:";

export function readDraft<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(DRAFT_PREFIX + key);
    else window.localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(value));
  } catch {
    /* память переполнена или закрыта — форма работает и без черновика */
  }
}

function sameDraft(a: TaskDraft, b: TaskDraft) {
  return a.stage === b.stage && a.title === b.title && a.scenario === b.scenario && a.instructions === b.instructions;
}

export function TaskSheet({
  title,
  description,
  draftKey,
  initial,
  withTitle = false,
  templates = [],
  tasks = [],
  suggested = null,
  saveLabel,
  canSaveToLibrary = false,
  onSave,
  onClose,
}: {
  title: string;
  description?: ReactNode;
  /** Черновик: один на цель (стажёр, задание, карточка библиотеки). */
  draftKey: string;
  initial: TaskDraft;
  /** Поле «Название» — только у карточек библиотеки. */
  withTitle?: boolean;
  /** Готовые задания — подставляются одним нажатием. */
  templates?: readonly InternTemplate[];
  /** Задания стажёра: какие этапы пройдены и что уже выдавали. */
  tasks?: readonly InternTask[];
  suggested?: InternStage | null;
  saveLabel: string;
  canSaveToLibrary?: boolean;
  /** Бросает — текст ошибки показываем, форма остаётся открытой. */
  onSave: (draft: TaskDraft, opts: { toLibrary: boolean }) => Promise<void>;
  onClose: () => void;
}) {
  const initialRef = useRef(initial);
  const restoredRef = useRef<TaskDraft | null>(null);
  const [draft, setDraft] = useState<TaskDraft>(() => {
    const saved = readDraft<TaskDraft>(draftKey);
    if (saved && typeof saved.scenario === "string" && !sameDraft({ ...initial, ...saved }, initial)) {
      restoredRef.current = { ...initial, ...saved };
      return restoredRef.current;
    }
    return initial;
  });
  const [restored, setRestored] = useState(Boolean(restoredRef.current));
  const [picked, setPicked] = useState<string | null>(null);
  const [showInstructions, setShowInstructions] = useState(draft.instructions.trim() !== "");
  const [toLibrary, setToLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scenarioRef = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();

  const set = (patch: Partial<TaskDraft>) => setDraft((cur) => ({ ...cur, ...patch }));

  useEffect(() => {
    writeDraft(draftKey, sameDraft(draft, initialRef.current) ? null : draft);
  }, [draft, draftKey]);

  const stageTemplates = templates.filter((t) => t.stage === draft.stage);
  const given = useMemo(() => new Set(tasks.filter((t) => t.status !== "cancelled").map((t) => t.scenario)), [tasks]);

  async function save() {
    if (busy) return;
    if (!draft.scenario.trim()) {
      setMissing(true);
      scenarioRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...draft, title: draft.title.trim() || taskTitle(draft.scenario) || "Задание" }, { toLibrary });
      writeDraft(draftKey, null);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent
        side="right"
        className="flex w-full max-w-full flex-col gap-0 p-0 sm:w-[min(42rem,92vw)] sm:max-w-none"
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
            {description ?? "Форма задания"}
          </SheetDescription>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4">
          {restored ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1">Вернули то, что вы не успели сохранить.</span>
              <button
                type="button"
                className="min-h-9 font-medium text-primary hover:underline"
                onClick={() => {
                  setDraft(initialRef.current);
                  setShowInstructions(initialRef.current.instructions.trim() !== "");
                  setRestored(false);
                }}
              >
                Начать заново
              </button>
            </div>
          ) : null}

          <Field label="Этап">
            <StagePicker
              value={draft.stage}
              onChange={(stage) => {
                set({ stage });
                setPicked(null);
              }}
              suggested={suggested}
              tasks={tasks}
            />
          </Field>

          {stageTemplates.length ? (
            <Field label="Готовые задания" hint="нажмите — текст подставится">
              <div className="flex flex-col gap-1.5">
                {stageTemplates.map((t) => {
                  const on = picked === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setPicked(t.id);
                        setMissing(false);
                        set({ scenario: t.scenario, instructions: t.instructions });
                        setShowInstructions(t.instructions.trim() !== "");
                      }}
                      className={cn(
                        "flex min-h-11 items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-sm transition-colors",
                        on ? "border-primary/40 bg-primary/12 text-primary" : "border-border hover:bg-accent"
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      {given.has(t.scenario) ? <span className="shrink-0 text-[11px] text-muted-foreground">уже было</span> : null}
                    </button>
                  );
                })}
              </div>
            </Field>
          ) : null}

          {withTitle ? (
            <Field label="Название" hint="можно не писать — возьмём первую строку" htmlFor={`${fieldId}-title`}>
              <Input
                id={`${fieldId}-title`}
                value={draft.title}
                onChange={(e) => set({ title: e.target.value })}
                placeholder={taskTitle(draft.scenario) || "Например, «Наша история, 2:30»"}
                maxLength={200}
                className="min-h-11 sm:min-h-10"
              />
            </Field>
          ) : null}

          <Field label="Что нужно сделать" htmlFor={`${fieldId}-scenario`}>
            <Textarea
              id={`${fieldId}-scenario`}
              ref={scenarioRef}
              value={draft.scenario}
              onChange={(e) => {
                set({ scenario: e.target.value });
                if (e.target.value.trim()) setMissing(false);
              }}
              placeholder="Вставьте сценарий или напишите задание. Ссылки можно."
              rows={12}
              maxLength={100000}
              aria-invalid={missing}
              className={cn("min-h-[14rem]", missing && "border-destructive")}
            />
            {missing ? <p className="text-[13px] font-medium text-destructive">Напишите, что нужно сделать, — без этого задание не сохранить.</p> : null}
          </Field>

          {showInstructions ? (
            <Field label="Подсказка к заданию" hint="необязательно" htmlFor={`${fieldId}-instructions`}>
              <Textarea
                id={`${fieldId}-instructions`}
                value={draft.instructions}
                onChange={(e) => set({ instructions: e.target.value })}
                placeholder="На что обратить внимание, куда загружать, сколько времени есть"
                rows={4}
                maxLength={50000}
              />
            </Field>
          ) : (
            <button
              type="button"
              className="flex min-h-11 items-center gap-1 self-start text-sm font-medium text-primary hover:underline sm:min-h-9"
              onClick={() => setShowInstructions(true)}
            >
              <ChevronDown className="h-4 w-4" aria-hidden />
              Добавить подсказку к заданию
            </button>
          )}

          <FormatHelp />
        </div>

        <footer className="flex flex-col gap-2 border-t border-border px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
          {error ? (
            <Alert tone="error" title="Не сохранилось">
              {error} Текст на месте — нажмите ещё раз.
            </Alert>
          ) : null}
          {canSaveToLibrary && !picked ? (
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={toLibrary} onCheckedChange={(v) => setToLibrary(v === true)} />
              Сохранить и в готовые задания «{stageLabel(draft.stage)}»
            </label>
          ) : null}
          <div className="flex gap-2">
            <Button className="min-h-11 flex-1" disabled={busy} onClick={() => void save()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {busy ? "Сохраняю…" : saveLabel}
            </Button>
            <Button variant="ghost" className="min-h-11" disabled={busy} onClick={onClose}>
              Закрыть
            </Button>
          </div>
        </footer>
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium" htmlFor={htmlFor}>
        {label}
        {hint ? <span className="ml-2 text-[12px] font-normal text-muted-foreground">{hint}</span> : null}
      </label>
      {children}
    </div>
  );
}

function FormatHelp() {
  return (
    <details className="text-[13px] text-muted-foreground">
      <summary className="min-h-9 cursor-pointer py-1.5 font-medium">Как оформить текст</summary>
      <p className="pb-1 leading-6">
        Строка с «## » в начале станет заголовком сцены. Текст между строками ``` станет промптом с кнопкой «Копировать».
      </p>
    </details>
  );
}

/**
 * Длинный текст одной кнопкой: правила для всех и памятка этапа. «Сохранить»
 * нажимается всегда: нечего сохранять — так и скажет, а не промолчит.
 */
export function LongTextEditor({
  draftKey,
  text,
  label,
  placeholder,
  maxLength,
  onSave,
  onClose,
}: {
  draftKey: string;
  text: string;
  label: string;
  placeholder: string;
  maxLength: number;
  onSave: (text: string) => Promise<void>;
  onClose?: () => void;
}) {
  const [value, setValue] = useState(() => readDraft<string>(draftKey) ?? text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedRef = useRef(text);
  // Чужая правка пришла, а у меня нет несохранённого — подхватить.
  useEffect(() => {
    const prev = savedRef.current;
    savedRef.current = text;
    setValue((cur) => (cur === prev ? text : cur));
  }, [text]);
  // База обрезает пробелы по краям — их разницу правкой не считаем.
  const dirty = value.trim() !== text.trim();
  useEffect(() => {
    writeDraft(draftKey, dirty ? value : null);
  }, [draftKey, dirty, value]);

  async function save() {
    if (busy) return;
    if (!dirty) {
      if (onClose) onClose();
      else toast.info("Всё уже сохранено");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(value);
      writeDraft(draftKey, null);
      savedRef.current = value;
      onClose?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          }
        }}
        rows={14}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={label}
        className="min-h-[16rem]"
      />
      {error ? (
        <Alert tone="error" title="Не сохранилось">
          {error} Текст на месте — нажмите ещё раз.
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {busy ? "Сохраняю…" : "Сохранить"}
        </Button>
        {dirty ? (
          <Button variant="ghost" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => setValue(text)}>
            Вернуть как было
          </Button>
        ) : null}
        {onClose ? (
          <Button variant="ghost" className="min-h-11 sm:min-h-9" disabled={busy} onClick={onClose}>
            Закрыть
          </Button>
        ) : null}
        {dirty ? <span className="text-[13px] text-warning">Не сохранено</span> : null}
      </div>
    </div>
  );
}
