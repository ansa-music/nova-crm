import { useMemo } from "react";
import { Check, Film, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EditorRequest } from "@/components/interns/desk/deskContext";
import { levelVars, lvBorder, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { askInPlace } from "@/components/interns/desk/editor/ask";
import { FieldLabel, GrowArea } from "@/components/interns/desk/editor/fields";
import { promptsCount, sameText, scenesCount, taskForm } from "@/components/interns/desk/editor/source";
import { SplitHint } from "@/components/interns/desk/editor/TextPane";
import type { TaskForm } from "@/components/interns/desk/editor/useTaskForm";
import { INTERN_STAGES, nextStage, stageLabel, stageScore, taskTitle, type InternStage, type InternTask, type InternTemplate } from "@/services/internService";
import { cn } from "@/utils/cn";
import { countPrompts, splitTask } from "@/utils/taskScenes";

function levelNote(tasks: readonly InternTask[], stage: InternStage, score: number | null, next: boolean): string {
  const at = (status: InternTask["status"]) => tasks.some((t) => t.stage === stage && t.status === status);
  if (at("active")) return "сейчас в работе";
  if (at("submitted")) return "сдано, ждёт оценки";
  if (score !== null) return `пройден, ${score} из 10`;
  if (at("queued")) return "уже в очереди";
  return next ? "следующий" : "ещё не проходил";
}

/** Уровень, готовые задания, сам текст (пока его нет) и подсказка — всё, кроме сцен. */
export function AboutPane({
  form,
  request,
  templates,
  invalid,
  textRef,
}: {
  form: TaskForm;
  request: EditorRequest;
  templates: readonly InternTemplate[];
  /** Сохраняли без текста. */
  invalid: boolean;
  textRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const { state, doc } = form;
  const tasks = request.kind === "template" ? null : request.intern.tasks;
  const next = tasks ? nextStage(tasks) : null;
  const prompts = useMemo(() => doc.scenes.reduce((n, s) => n + countPrompts(s.body), countPrompts(doc.intro, true)), [doc]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div>
        <FieldLabel>Уровень</FieldLabel>
        <div role="radiogroup" aria-label="Уровень" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {INTERN_STAGES.map((s) => {
            const on = state.stage === s.key;
            const score = tasks ? stageScore(tasks, s.key) : null;
            const note = tasks ? levelNote(tasks, s.key, score, next === s.key) : "";
            return (
              <button
                key={s.key}
                type="button"
                role="radio"
                aria-checked={on}
                style={levelVars(s.key)}
                onClick={() => form.edit((cur) => ({ ...cur, stage: s.key }))}
                className={cn(
                  "flex min-h-12 flex-col items-start justify-center rounded-lg border px-3 py-1.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on ? cn(lvSoft, lvBorder, lvText) : "border-border hover:bg-accent"
                )}
              >
                <span className="flex items-center gap-1.5">
                  {s.label}
                  {score !== null ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                </span>
                {note ? <span className="text-[12px] font-normal leading-4 text-muted-foreground">{note}</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      {request.kind === "template" ? (
        <div>
          <FieldLabel htmlFor="task-title" hint="видите только вы">
            Название
          </FieldLabel>
          <Input
            id="task-title"
            value={state.title}
            maxLength={200}
            onChange={(e) => form.edit((cur) => ({ ...cur, title: e.target.value }))}
            placeholder={taskTitle(form.scenario, 60) || "Например: Лисёнок и мост"}
            className="h-10 [@media(pointer:coarse)]:h-11"
          />
        </div>
      ) : null}

      {request.kind === "give" ? <Templates form={form} request={request} templates={templates} /> : null}

      <div>
        {state.raw !== null ? (
          <>
            <FieldLabel htmlFor="task-text">
              {request.kind === "give" && templates.some((t) => t.stage === state.stage) ? "Или своё задание" : "Задание"}
            </FieldLabel>
            <GrowArea
              id="task-text"
              ref={textRef}
              value={state.raw}
              onChange={(e) => {
                const value = e.target.value;
                const pasted = !state.raw?.trim() && splitTask(value).scenes.length > 1;
                form.edit((cur) => ({ ...cur, raw: value }));
                if (pasted) form.setView("scenes");
              }}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? "task-text-bad" : undefined}
              placeholder="Вставьте сценарий с промптами или напишите, что нужно сделать"
              className={cn("max-h-[50vh] min-h-36 !overflow-y-auto", invalid && "border-destructive")}
            />
            {invalid ? (
              <p id="task-text-bad" role="alert" className="mt-1.5 text-[12px] text-destructive">
                {request.kind === "give" ? "Напишите задание или выберите готовое — пустое не выдать." : "Напишите задание — пустое не сохранить."}
              </p>
            ) : null}
            <SplitHint form={form} className="mt-2" />
          </>
        ) : (
          <>
            <FieldLabel>Задание</FieldLabel>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-border px-3 py-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="truncate text-sm font-medium">{taskTitle(form.scenario, 120)}</p>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  {[doc.scenes.length ? scenesCount(doc.scenes.length) : "без сцен", prompts ? promptsCount(prompts) : "без промптов"].join(", ")}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" className="[@media(pointer:coarse)]:h-11" onClick={() => form.setView(doc.scenes.length ? "scenes" : "text")}>
                  {doc.scenes.length ? <Film className="h-4 w-4" aria-hidden /> : <Type className="h-4 w-4" aria-hidden />}
                  Править {doc.scenes.length ? "сцены" : "текст"}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <div>
        <FieldLabel htmlFor="task-hint" hint="стажёр увидит её рядом с заданием">
          Подсказка
        </FieldLabel>
        <GrowArea
          id="task-hint"
          value={state.instructions}
          onChange={(e) => form.edit((cur) => ({ ...cur, instructions: e.target.value }))}
          placeholder="Необязательно: на что обратить внимание, где взять исходники"
          className="max-h-[40vh] min-h-20 !overflow-y-auto"
        />
      </div>
    </div>
  );
}

function Templates({ form, request, templates }: { form: TaskForm; request: Extract<EditorRequest, { kind: "give" }>; templates: readonly InternTemplate[] }) {
  const stage = form.state.stage;
  const list = useMemo(
    () =>
      templates
        .filter((t) => t.stage === stage)
        .map((t) => ({
          t,
          scenes: splitTask(t.scenario).scenes.length,
          had: request.intern.tasks.some((x) => x.status !== "cancelled" && sameText(x.scenario, t.scenario)),
        })),
    [templates, stage, request.intern.tasks]
  );
  if (!list.length) return null;

  async function pick(t: InternTemplate) {
    const over = form.own;
    if (over) {
      const ok = await askInPlace({
        title: "Заменить ваш текст готовым?",
        description: `Вместо того, что вы написали, встанет «${t.title}». Сразу после этого текст ещё можно вернуть.`,
        confirmLabel: "Заменить",
        cancelLabel: "Оставить мой",
      });
      if (!ok) return;
    }
    const next = taskForm(t);
    form.replaceAll(next, `Вставлено «${t.title}».`);
    form.setPicked({ id: t.id, form: next, over: over || Boolean(form.picked?.over) });
  }

  return (
    <div>
      <FieldLabel hint={`${stageLabel(stage)}, ${list.length}`}>Готовые задания</FieldLabel>
      <ul className="scrollbar-thin max-h-[17.5rem] divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {list.map(({ t, scenes, had }) => {
          const on = form.picked?.id === t.id && sameText(form.scenario, t.scenario);
          return (
            <li key={t.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => void pick(t)}
                className={cn(
                  "flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                  on ? "bg-primary/12" : "hover:bg-accent"
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm font-medium", on && "text-primary")}>{t.title}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">
                    {scenes ? scenesCount(scenes) : "без сцен"}
                    {had ? ", этому стажёру уже выдавали" : ""}
                  </span>
                </span>
                {on ? <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
