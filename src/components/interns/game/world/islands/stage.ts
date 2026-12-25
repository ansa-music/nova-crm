import * as THREE from "three";
import type { WorldNode } from "@/utils/internGame";
import { LEVEL_META } from "../../levelMeta";
import { toyUniforms, type IslandModel, type Kit } from "../kit";
import { buildCover } from "./cover";
import { Rig } from "./rig";
import type { V3 } from "./shapes";

/** Что остров рассказывает о себе; остальное (чехол, цвет, огни) у всех одинаково. */
export interface StageSet {
  stand: V3;
  label: V3;
  /** t — секунды, k — сила движения с учётом того, открыт ли остров. */
  tick?: (t: number, k: number) => void;
  gate?: (k: number) => void;
}

const smooth = THREE.MathUtils.smoothstep;
/**
 * Предметы встают из пола от середины к краям, пока `k` идёт по этому отрезку.
 * Ткань к его началу уже выше самого высокого из них — раньше они её протыкали.
 */
const GROW = [0.38, 0.84] as const;

export function makeIsland(node: WorldNode, kit: Kit, build: (rig: Rig) => StageSet): IslandModel {
  const group = new THREE.Group();
  group.name = `island-${node}`;
  const u = toyUniforms(1);
  const rig = new Rig();
  const set = build(rig);
  const { mesh, beams, ao } = rig.build(kit, u, group, node);
  mesh.raycast = () => {};
  const cover = buildCover(rig, kit, group, node, LEVEL_META[node].accent);

  const total = mesh.geometry.getIndex()?.count ?? 0;
  let open = -1;
  let life = 0;
  let clock = 0;
  let before = -1;

  const setOpen = (raw: number) => {
    const k = THREE.MathUtils.clamp(raw, 0, 1);
    if (k === open) return;
    open = k;
    cover.setOpen(k);
    // Под чехлом предметы не рисуем вовсе: дешевле, и ничего не торчит.
    mesh.geometry.setDrawRange(0, k <= GROW[0] ? rig.floorEnd : total);
    u.uOpen.value = smooth(k, 0.2, 0.62);
    life = smooth(k, 0.74, 1);
    // Лампы разгораются с миганием, как настоящий свет на площадке.
    const on = smooth(k, 0.72, 0.98);
    const flick = k > 0.72 && k < 0.92 ? (Math.sin(k * 160) > -0.2 ? 1 : 0.15) : 1;
    u.uLight.value = on * flick;
    if (beams) beams.visible = on > 0.01;
    if (ao) ao.visible = k > 0.56;
    u.uGrow.value = THREE.MathUtils.clamp((k - GROW[0]) / (GROW[1] - GROW[0]), 0, 1);
    // Тень не знает про раскладушку, поэтому появляется с последним предметом.
    mesh.castShadow = k <= GROW[0] || k > 0.76;
  };
  setOpen(1);

  return {
    group,
    stand: new THREE.Vector3(...set.stand),
    labelAt: new THREE.Vector3(...set.label),
    setOpen,
    tick(t, k) {
      const dt = before < 0 ? 0 : THREE.MathUtils.clamp(t - before, 0, 0.1);
      before = t;
      clock += dt * k;
      cover.tick(clock, k);
      if (open <= 0.02) return;
      u.uTime.value = clock;
      u.uLife.value = k * life;
      set.tick?.(clock, k * life);
    },
    ...(set.gate ? { setGate: set.gate } : {}),
  };
}

/** Запомнить позу кости, чтобы качать её относительно места. */
export function rest(b: THREE.Bone) {
  return { b, p: b.position.clone(), r: b.rotation.clone() };
}
