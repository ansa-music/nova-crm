import type { WorldNode } from "@/utils/internGame";

/**
 * Лицо каждого уровня. Стажировка — один съёмочный день: «Эконом» снимают на
 * рассвете, «Базу» днём, «Премку» на закате, «Ультиму» ночью, а премьера —
 * праздничная ночь. Цвет неба в 3D и цвет плашек на экране берутся отсюда.
 */
export interface LevelMeta {
  /** Время съёмочного дня — подпись под названием. */
  time: string;
  /** Декорация острова одной строкой. */
  place: string;
  /** Цвет уровня: кнопки, плашки, лента. На белом читается белым текстом поверх (≥ 4,5:1). */
  accent: string;
  /** Очень светлый тон того же цвета — подложки. */
  tint: string;
  /** Небо: верх, середина, горизонт. */
  sky: readonly [string, string, string];
}

export const LEVEL_META: Record<WorldNode, LevelMeta> = {
  start: { time: "до съёмки", place: "гримёрка и вагончик", accent: "#5B57C9", tint: "#EEEDFC", sky: ["#6E8FD9", "#A9C3F0", "#F6D9D3"] },
  econom: { time: "рассвет", place: "штатив, хлопушка и свет", accent: "#C4502A", tint: "#FFEDE4", sky: ["#6FA6E8", "#F3B9A5", "#FFE0B0"] },
  base: { time: "день", place: "монтажная под открытым небом", accent: "#15775C", tint: "#E1F6EE", sky: ["#2F8FE0", "#7CC4F2", "#DDF3FA"] },
  premium: { time: "закат", place: "павильон с краном и рельсами", accent: "#A8328A", tint: "#FBE6F5", sky: ["#5B3FA0", "#E0609A", "#FFB37A"] },
  ultima: { time: "ночь", place: "космическая декорация с ракетой", accent: "#3D45C4", tint: "#E8EAFF", sky: ["#11143F", "#2C2F86", "#7A5BC7"] },
  final: { time: "премьера", place: "кинотеатр и красная дорожка", accent: "#D92B46", tint: "#FFE7EA", sky: ["#1A0F3C", "#5B2178", "#F2785C"] },
};
