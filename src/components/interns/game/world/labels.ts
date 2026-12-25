import * as THREE from "three";
import { WORLD_NODES, type WorldNode } from "@/utils/internGame";
import type { WorldLabelPoint } from "./types";

/** Точки подписей: где на холсте висит плашка каждого острова. */
export class Labels {
  private points: WorldLabelPoint[] = WORLD_NODES.map((key) => ({ key, x: -1, y: -1, visible: false, scale: 1 }));

  constructor(private send?: (points: readonly WorldLabelPoint[]) => void) {}

  /** Отдаёт точки, только если что-то сдвинулось. */
  update(at: (node: WorldNode, out: THREE.Vector3) => void, cam: THREE.PerspectiveCamera, w: number, h: number, focus: WorldNode | null, near: number, force = false) {
    if (!this.send) return;
    let moved = force;
    this.points = this.points.map((p) => {
      at(p.key, V);
      const depth = -TMP.copy(V).applyMatrix4(cam.matrixWorldInverse).z;
      V.project(cam);
      const x = ((V.x + 1) / 2) * w;
      const y = ((1 - V.y) / 2) * h;
      const visible = depth > cam.near && x > -40 && x < w + 40 && y > -10 && y < h + 40;
      const scale = focus ? (p.key === focus ? 1 : THREE.MathUtils.clamp((near / depth) * 0.8, 0.45, 0.8)) : 1;
      if (Math.abs(x - p.x) + Math.abs(y - p.y) > 0.3 || visible !== p.visible || Math.abs(scale - p.scale) > 0.01) {
        moved = true;
        return { key: p.key, x, y, visible, scale };
      }
      return p;
    });
    if (moved) this.send(this.points);
  }
}

const V = new THREE.Vector3();
const TMP = new THREE.Vector3();
