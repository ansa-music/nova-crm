import type { TaskDraft } from "@/components/interns/drafts";
import type { EditorRequest } from "@/components/interns/desk/deskContext";
import { INTERN_STAGES, internLabel, openTaskOf, queuedTasksOf, type Intern, type InternTask, type InternTemplate } from "@/services/internService";
import { formatCount } from "@/utils/format";
import { splitTask } from "@/utils/taskScenes";

/** Что лежит в черновике: форма прежней шторки плюс то, что нужно правке по сценам. */
export interface StoredDraft extends TaskDraft {
  /** Откуда каждая сцена; нет — черновик ещё от шторки, узнаём по тексту. */
  map?: Array<number | null>;
  /** Отпечаток текста, с которого начали: сменился — задание правил кто-то ещё. */
  base?: string;
  /** То же про уровень, название и подсказку. */
  rest?: string;
  /** Время сцен, которое не разобрали: [номер в черновике, как написано]. */
  times?: Array<[number, string]>;
  /** Номера снятых сцен (с единицы, в черновике), которые просим переснять. */
  again?: number[];
}

export interface EditorSource {
  draftKey: string;
  initial: TaskDraft;
  /** Правим то, что уже лежит в базе: там его может изменить кто-то ещё. */
  stored?: boolean;
}

/** Поле ввода само меняет переносы Windows на обычные — сравниваем без них. */
export const lf = (s: string) => s.replace(/\r\n/g, "\n");
export const sameText = (a: string, b: string) => a === b || lf(a).trim() === lf(b).trim();

/** Короткий отпечаток: сам текст в черновик второй раз не кладём. */
export function printOf(text: string): string {
  const t = lf(text).trim();
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return `${t.length}:${h.toString(36)}`;
}

/** Отпечаток всего, кроме сценария, и всего вместе. */
export const restPrint = (f: TaskDraft) => printOf([f.stage, f.title.trim(), f.instructions.trim()].join("\n"));
export const formPrint = (f: TaskDraft) => `${printOf(f.scenario)}/${restPrint(f)}`;

export const taskForm = (t: Pick<InternTask, "stage" | "scenario" | "instructions">): TaskDraft => ({
  stage: t.stage,
  title: "",
  scenario: t.scenario,
  instructions: t.instructions,
});

export const templateForm = (t: InternTemplate): TaskDraft => ({ stage: t.stage, title: t.title, scenario: t.scenario, instructions: t.instructions });

/** Ключи — как у прежней шторки: начатые черновики подхватятся. */
export function sourceOf(ws: string, r: EditorRequest): EditorSource {
  if (r.kind === "task") return { draftKey: `${ws}:task:${r.task.id}`, initial: taskForm(r.task), stored: true };
  if (r.kind === "give") {
    const from = r.from;
    // «Выдать ещё раз» раньше помнило id прежнего задания.
    const again = from ? (r.intern.tasks.find((t) => t.scenario === from.scenario)?.id ?? printOf(from.scenario)) : "";
    return {
      draftKey: `${ws}:give:${r.intern.id}:${again}`,
      initial: { stage: r.stage, title: "", scenario: from?.scenario ?? "", instructions: from?.instructions ?? "" },
    };
  }
  const t = r.template;
  if (!t) return { draftKey: `${ws}:tpl:new`, initial: { stage: r.stage, title: "", scenario: "", instructions: "" } };
  return {
    draftKey: r.copy ? `${ws}:tpl:copy:${t.id}` : `${ws}:tpl:${t.id}`,
    initial: r.copy ? { ...templateForm(t), title: `${t.title.slice(0, 190)} — копия` } : templateForm(t),
    stored: !r.copy,
  };
}

export const willQueue = (intern: Intern) => Boolean(openTaskOf(intern.tasks)) || queuedTasksOf(intern.tasks).length > 0 || !intern.approvedAt;

export const isStage = (v: unknown) => INTERN_STAGES.some((s) => s.key === v);

/** Одна строка под названием окна: чьё задание и что с ним сейчас. */
export function aboutRequest(r: EditorRequest, live: InternTask | null, shot: number): { title: string; note: string } {
  if (r.kind === "template") {
    return {
      title: r.template ? (r.copy ? "Копия готового задания" : "Готовое задание") : "Новое готовое задание",
      note: "Уже выданные стажёрам задания не изменятся.",
    };
  }
  const who = internLabel(r.intern);
  if (r.kind === "give") {
    const when = willQueue(r.intern)
      ? r.intern.approvedAt
        ? "встанет в очередь и выдастся само"
        : "выдастся, когда подтвердите вход"
      : "появится у стажёра сразу";
    return { title: `Новое задание: ${who}`, note: when.charAt(0).toUpperCase() + when.slice(1) + "." };
  }
  const t = live ?? r.task;
  const total = splitTask(t.scenario).scenes.length;
  const state =
    t.status === "active"
      ? `${t.returns ? "На доработке" : "В работе"}${shot ? `, снято ${shot} из ${total}` : ""}. Правки видны сразу.`
      : t.status === "submitted"
        ? "Сдано, ждёт вашей оценки."
        : t.status === "graded"
          ? `Оценено: ${t.score ?? 0} из 10.`
          : t.status === "queued"
            ? "Ждёт своей очереди."
            : "Отменено.";
  return { title: `Задание: ${who}`, note: state };
}

export const scenesCount = (n: number) => formatCount(n, ["сцена", "сцены", "сцен"]);
export const promptsCount = (n: number) => formatCount(n, ["промпт", "промпта", "промптов"]);
