import type { InternAwardIcon, InternHero, WorldNode, WorldNodeState } from "@/utils/internGame";

/**
 * Договор между 3D-миром и экранами игры. Экран говорит, ЧТО показать
 * (`WorldState`) и что случилось (`play`), мир сам решает, как это выглядит.
 */

export interface WorldState {
  nodes: readonly WorldNodeState[];
  /** Где стоит герой. Сменилось — он сам перебегает по киноленте. */
  heroAt: WorldNode;
  hero: InternHero;
  /** На какой остров смотрит камера; null — вся карта. */
  focus: WorldNode | null;
  /** Награды ответственного — кубки на полке стартового острова (последние 8). */
  trophies: readonly InternAwardIcon[];
}

/** Сколько пикселей экрана закрыто панелями: мир центрирует кадр в свободной части. */
export interface WorldInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type WorldEffect =
  /** Ответственный открыл уровень: чехол слетает, свет включается, цвета возвращаются. */
  | { kind: "unlock"; node: WorldNode }
  /** Урок пройден / сцена снята — короткая искра у героя. */
  | { kind: "spark" }
  /** Работа сдана: с острова улетает бобина. */
  | { kind: "submit"; node: WorldNode }
  /** Пришла оценка: звёзды встают над островом. */
  | { kind: "grade"; node: WorldNode; stars: 1 | 2 | 3 }
  | { kind: "award"; icon: InternAwardIcon }
  | { kind: "rankup" }
  /** Взяли в команду: ворота кинотеатра, прожекторы, салют. */
  | { kind: "premiere" };

export interface WorldLabelPoint {
  key: WorldNode;
  /** Точка над островом в пикселях холста. */
  x: number;
  y: number;
  /** Остров в кадре (не за спиной камеры и не за краем). */
  visible: boolean;
  /** Насколько близко: 1 — остров в фокусе, меньше — дальше. */
  scale: number;
}

export interface WorldHandlers {
  onPick: (node: WorldNode) => void;
  onHover?: (node: WorldNode | null) => void;
  /** Каждый кадр, в котором что-то сдвинулось. */
  onLabels?: (points: readonly WorldLabelPoint[]) => void;
  onReady?: () => void;
  /** WebGL не завёлся или потерян насовсем — экран покажет плоскую карту. */
  onFail?: () => void;
}

export interface WorldOptions {
  /** «Меньше движения»: без покачивания и пролётов, камера переставляется сразу. */
  reducedMotion: boolean;
}

export interface WorldHandle {
  setState: (state: WorldState) => void;
  setInsets: (insets: WorldInsets) => void;
  /** Разрешается, когда эффект доиграл (не дольше 3,5 с); под «меньше движения» — сразу. */
  play: (effect: WorldEffect) => Promise<void>;
  /** Панель закрыла весь мир или вкладка скрыта — кадры не считаем. */
  setPaused: (paused: boolean) => void;
  resize: () => void;
  dispose: () => void;
}

export type CreateWorld = (canvas: HTMLCanvasElement, handlers: WorldHandlers, options: WorldOptions) => WorldHandle;
