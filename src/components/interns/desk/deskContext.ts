import { createContext, useContext } from "react";
import type { PreviewTarget } from "@/components/interns/InternPreview";
import type { InternTalkInfo } from "@/services/internDeskService";
import type { InternGameStaff } from "@/services/internGameService";
import type { Intern, InternStaffData, InternStage, InternTask, InternTemplate } from "@/services/internService";
import type { WorkspaceMember } from "@/types";
import type { InternLessonStage } from "@/utils/internGame";

/** Что открыть в редакторе заданий — он один на весь пульт. */
export type EditorRequest =
  /** Изменить задание стажёра; `scene` — сразу на этой сцене (номер с единицы). */
  | { kind: "task"; intern: Intern; task: InternTask; scene?: number }
  /** Новое задание стажёру; `from` — текст, с которого начать. */
  | { kind: "give"; intern: Intern; stage: InternStage; from?: { scenario: string; instructions: string } }
  /** Готовое задание: `template` null — новое, `copy` — копия. */
  | { kind: "template"; template: InternTemplate | null; stage: InternStage; copy?: boolean };

export interface DeskContextValue {
  ws: string;
  data: InternStaffData;
  /** null — игры в базе ещё нет или она не прочиталась: игровое скрываем. */
  game: InternGameStaff | null;
  /** null — переписки в базе ещё нет: её скрываем. */
  talks: Record<string, InternTalkInfo> | null;
  byUid: ReadonlyMap<string, WorkspaceMember>;
  refreshGame: () => Promise<void>;
  refreshTalks: () => Promise<void>;
  openPreview: (target: PreviewTarget) => void;
  openEditor: (request: EditorRequest) => void;
  openIntern: (internId: string) => void;
  openProgram: (stage: InternLessonStage) => void;
}

export const DeskContext = createContext<DeskContextValue | null>(null);

export function useDesk(): DeskContextValue {
  const value = useContext(DeskContext);
  if (!value) throw new Error("useDesk вне пульта стажёров");
  return value;
}
