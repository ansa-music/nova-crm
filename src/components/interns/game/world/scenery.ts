import type { WorldNode } from "@/utils/internGame";
import type { IslandModel, Kit } from "./kit";
import { buildBase } from "./islands/base";
import { buildEconom } from "./islands/econom";
import { buildFinal } from "./islands/final";
import { buildPremium } from "./islands/premium";
import { makeIsland, type StageSet } from "./islands/stage";
import { buildStart } from "./islands/start";
import { buildUltima } from "./islands/ultima";
import type { Rig } from "./islands/rig";

export type { IslandModel } from "./kit";

const SETS: Record<WorldNode, (rig: Rig) => StageSet> = {
  start: buildStart,
  econom: buildEconom,
  base: buildBase,
  premium: buildPremium,
  ultima: buildUltima,
  final: buildFinal,
};

/** Остров съёмочного дня. Верх площадки — y = 0, лицо — к +Z. */
export function buildIsland(node: WorldNode, kit: Kit): IslandModel {
  return makeIsland(node, kit, SETS[node]);
}
