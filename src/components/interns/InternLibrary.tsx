import { useState } from "react";
import { toast } from "sonner";
import { ChevronDown, Copy, Loader2, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { pageChipClass } from "@/components/common/PageHeader";
import { InternText, TextWindow } from "@/components/interns/InternParts";
import { LongTextEditor, TaskSheet, type TaskDraft } from "@/components/interns/TaskSheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useUrlState } from "@/hooks/useUrlState";
import {
  INTERN_STAGES,
  addInternTask,
  deleteInternTemplate,
  internLabel,
  openTaskOf,
  saveInternStageNote,
  saveInternTemplate,
  sortInterns,
  stageLabel,
  taskTitle,
  type Intern,
  type InternStaffData,
  type InternStage,
  type InternTemplate,
} from "@/services/internService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { pluralRu } from "@/utils/format";

/** «Готовые задания» — библиотека ответственного: добавить, изменить, выдать сразу нескольким, удалить. */

const STAGE_VALUES = INTERN_STAGES.map((s) => s.key);

type Editing = { id: string | null; draftKey: string; initial: TaskDraft; title: string };

export function InternLibrary({ ws, data }: { ws: string; data: InternStaffData }) {
  const [stage, setStage] = useUrlState<InternStage>("s", INTERN_STAGES[0].key, { values: STAGE_VALUES });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [giving, setGiving] = useState<InternTemplate | null>(null);
  const list = data.templates.filter((t) => t.stage === stage);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Этап">
        {INTERN_STAGES.map((s) => {
          const count = data.templates.filter((t) => t.stage === s.key).length;
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={stage === s.key}
              className={pageChipClass(stage === s.key)}
              onClick={() => setStage(s.key)}
            >
              {s.label}
              {count ? <span className="opacity-70">{count}</span> : null}
            </button>
          );
        })}
      </div>

      <section className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold">Задания «{stageLabel(stage)}»</h2>
          <Button
            size="sm"
            className="min-h-11 sm:min-h-9"
            onClick={() =>
              setEditing({
                id: null,
                draftKey: `${ws}:tpl:new`,
                initial: { stage, title: "", scenario: "", instructions: "" },
                title: "Новое готовое задание",
              })
            }
          >
            <Plus className="h-4 w-4" />
            Добавить задание
          </Button>
        </div>
        {list.map((t) => (
          <TemplateRow
            key={t.id}
            ws={ws}
            template={t}
            onGive={() => setGiving(t)}
            onEdit={() =>
              setEditing({
                id: t.id,
                draftKey: `${ws}:tpl:${t.id}`,
                initial: { stage: t.stage, title: t.title, scenario: t.scenario, instructions: t.instructions },
                title: "Изменить готовое задание",
              })
            }
            onCopy={() =>
              setEditing({
                id: null,
                draftKey: `${ws}:tpl:copy:${t.id}`,
                initial: { stage: t.stage, title: `${t.title.slice(0, 190)} — копия`, scenario: t.scenario, instructions: t.instructions },
                title: "Копия задания",
              })
            }
          />
        ))}
        {!list.length ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
            Здесь пусто. Добавьте задание один раз — и выдавайте его всем стажёрам.
          </p>
        ) : null}
      </section>

      <StageNote key={stage} ws={ws} stage={stage} text={data.stageNotes[stage]} />

      {editing ? (
        <TaskSheet
          key={editing.draftKey}
          title={editing.title}
          description="Уже выданные стажёрам задания не изменятся."
          draftKey={editing.draftKey}
          initial={editing.initial}
          withTitle
          saveLabel="Сохранить"
          onSave={async (d) => {
            await saveInternTemplate(ws, { id: editing.id, ...d });
            toast.success(editing.id ? "Сохранено" : `Добавлено в «${stageLabel(d.stage)}»`);
            if (d.stage !== stage) setStage(d.stage);
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {giving ? <GiveDialog ws={ws} template={giving} interns={data.interns} onClose={() => setGiving(null)} /> : null}
    </div>
  );
}

function TemplateRow({
  ws,
  template,
  onGive,
  onEdit,
  onCopy,
}: {
  ws: string;
  template: InternTemplate;
  onGive: () => void;
  onEdit: () => void;
  onCopy: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = taskTitle(template.scenario, 140);

  async function remove() {
    const ok = await confirmDialog({
      title: `Удалить «${template.title}»?`,
      description: "Пропадёт из готовых. Уже выданное стажёрам останется у них.",
      confirmLabel: "Удалить",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteInternTemplate(ws, template.id);
      toast.success("Задание удалено");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось удалить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={cn("rounded-lg border border-border bg-card", busy && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-1 pr-1">
        <button
          type="button"
          className="flex min-h-12 min-w-0 flex-1 basis-56 items-center gap-2 px-3 py-2 text-left"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{template.title}</span>
            {first && first !== template.title ? <span className="block truncate text-[12px] text-muted-foreground">{first}</span> : null}
          </span>
        </button>
        <div className="ml-auto flex items-center gap-0.5 pb-1 sm:pb-0">
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={onGive}>
            <Send className="h-3.5 w-3.5" />
            Выдать
          </Button>
          <Button variant="ghost" size="icon" aria-label="Изменить" title="Изменить" onClick={onEdit}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Сделать копию" title="Сделать копию" onClick={onCopy}>
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Удалить"
            title="Удалить"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => void remove()}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {open ? (
        <div className="border-t border-border px-3 py-3">
          <TextWindow>
            <InternText text={template.scenario} />
            {template.instructions ? (
              <InternText text={template.instructions} className="mt-3 border-t border-border pt-2 text-muted-foreground" />
            ) : null}
          </TextWindow>
        </div>
      ) : null}
    </article>
  );
}

/** «Выдать» готовое задание сразу нескольким: занятым — в очередь. */
function GiveDialog({ ws, template, interns, onClose }: { ws: string; template: InternTemplate; interns: Intern[]; onClose: () => void }) {
  const people = sortInterns(interns.filter((i) => !i.archived && !i.promotedAt));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState(false);

  async function give() {
    const targets = people.filter((i) => picked.has(i.id));
    if (!targets.length) {
      setHint(true);
      return;
    }
    setBusy(true);
    const failed: string[] = [];
    let reason = "";
    for (const intern of targets) {
      try {
        await addInternTask(ws, intern.id, template.stage, template.scenario, template.instructions);
      } catch (e) {
        failed.push(intern.id);
        reason = e instanceof Error ? e.message : "ошибка";
      }
    }
    setBusy(false);
    const ok = targets.length - failed.length;
    if (ok) toast.success(`Задание добавлено · ${ok} ${pluralRu(ok, ["стажёр", "стажёра", "стажёров"])}`);
    if (failed.length) {
      // Кому выдали — галочку снимаем: повтор не выдаст им второй раз.
      setPicked(new Set(failed));
      toast.error(`Не выдано: ${failed.length}. ${reason}`);
    } else {
      onClose();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col overflow-hidden">
        <div className="min-w-0 pr-8">
          <DialogTitle>Кому выдать?</DialogTitle>
          <DialogDescription className="mt-1 truncate">{template.title}</DialogDescription>
        </div>
        <div className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto">
          {people.map((i) => {
            const given = i.tasks.some((t) => t.status !== "cancelled" && t.scenario === template.scenario);
            const waits = Boolean(openTaskOf(i.tasks)) || !i.approvedAt || i.tasks.some((t) => t.status === "queued");
            return (
              <label key={i.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-accent">
                <Checkbox
                  checked={picked.has(i.id)}
                  onCheckedChange={(v) => {
                    setHint(false);
                    setPicked((cur) => {
                      const next = new Set(cur);
                      if (v === true) next.add(i.id);
                      else next.delete(i.id);
                      return next;
                    });
                  }}
                />
                <MemberAvatar id={i.id} name={i.name} className="h-7 w-7" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{internLabel(i)}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">
                    {given ? "уже получал · " : ""}
                    {waits ? "встанет в очередь" : "увидит сразу"}
                  </span>
                </span>
              </label>
            );
          })}
          {!people.length ? <p className="px-2 py-6 text-center text-sm text-muted-foreground">Сначала добавьте стажёра.</p> : null}
        </div>
        {hint ? <p className="text-[13px] font-medium text-warning">Отметьте хотя бы одного стажёра.</p> : null}
        <Button className="min-h-11 w-full" disabled={busy || !people.length} onClick={() => void give()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
          {picked.size ? `Выдать · ${picked.size}` : "Выдать"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function StageNote({ ws, stage, text }: { ws: string; stage: InternStage; text: string }) {
  const [mode, setMode] = useState<"closed" | "read" | "edit">("closed");
  const filled = text.trim() !== "";
  return (
    <section className="rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left sm:min-h-9"
          onClick={() => setMode((m) => (m === "closed" ? (filled ? "read" : "edit") : "closed"))}
          aria-expanded={mode !== "closed"}
        >
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", mode !== "closed" && "rotate-180")}
            aria-hidden
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">Промпты и памятка «{stageLabel(stage)}»</span>
            <span className="block truncate text-[12px] text-muted-foreground">
              {filled ? "Стажёр видит их рядом с каждым заданием этапа" : "Пока не заполнено"}
            </span>
          </span>
        </button>
        {mode !== "edit" ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setMode("edit")}>
            <Pencil className="h-3.5 w-3.5" />
            {filled ? "Изменить" : "Заполнить"}
          </Button>
        ) : null}
      </div>
      {mode === "read" ? (
        <div className="border-t border-border px-3 py-3">
          <TextWindow>
            <InternText text={text} />
          </TextWindow>
        </div>
      ) : null}
      {mode === "edit" ? (
        <div className="border-t border-border px-3 py-3">
          <LongTextEditor
            draftKey={`${ws}:note:${stage}`}
            text={text}
            label={`Памятка этапа ${stageLabel(stage)}`}
            placeholder={"Порядок работы и готовые промпты этого этапа.\nСтрока с «## » — заголовок. Промпт — между строками ```."}
            maxLength={100000}
            onSave={async (value) => {
              await saveInternStageNote(ws, stage, value);
              toast.success("Памятка сохранена");
            }}
            onClose={() => setMode("closed")}
          />
        </div>
      ) : null}
    </section>
  );
}
