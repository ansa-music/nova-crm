import type { InternGameStaff } from "@/services/internGameService";
import type { InternStaffData } from "@/services/internService";
import { pluralRu } from "@/utils/format";
import type { InternLessonStage } from "@/utils/internGame";

/** Чем наполнен уровень — для списка слева. */
export interface LevelFill {
  /** Видно стажёрам; null — уроков в базе ещё нет или они не прочитались. */
  lessons: number | null;
  hidden: number;
  tasks: number;
  /** Промпты уровня, у «Старта» — правила для всех. */
  text: boolean;
}

export function levelFill(stage: InternLessonStage, data: InternStaffData, game: InternGameStaff | null): LevelFill {
  const lessons = game?.lessons.filter((l) => l.stage === stage) ?? null;
  const shown = lessons?.filter((l) => l.published).length ?? null;
  return {
    lessons: shown,
    hidden: (lessons?.length ?? 0) - (shown ?? 0),
    tasks: data.templates.filter((t) => t.stage === stage).length,
    text: (stage === "start" ? data.general : data.stageNotes[stage]).trim() !== "",
  };
}

const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «2 урока, 3 задания, промпты есть». */
export function fillLine(stage: InternLessonStage, f: LevelFill): string {
  const parts: string[] = [];
  if (f.lessons) parts.push(`${f.lessons} ${pluralRu(f.lessons, ["урок", "урока", "уроков"])}`);
  else if (f.hidden) parts.push(pluralRu(f.hidden, ["урок скрыт", "уроки скрыты", "уроки скрыты"]));
  else if (f.lessons === 0) parts.push("уроков нет");
  if (stage === "start") {
    if (f.text) parts.push("правила есть");
  } else {
    if (f.tasks) parts.push(`${f.tasks} ${pluralRu(f.tasks, ["задание", "задания", "заданий"])}`);
    parts.push(f.text ? "промпты есть" : "промптов нет");
  }
  return upFirst(parts.join(", "));
}

/** Чего не хватает так, что работа встанет; null — всё на месте. */
export function gapLine(stage: InternLessonStage, f: LevelFill): string | null {
  if (stage === "start") return f.text ? null : "Правила для всех не написаны";
  return f.tasks ? null : "Нет готовых заданий — выдавать будет нечего";
}
