import * as THREE from "three";
import type { WorldNode } from "@/utils/internGame";
import type { WorldInsets } from "./types";

/**
 * Камера мира. Поза считается точно: по точкам, которые обязаны быть в кадре,
 * и свободной от панелей части экрана — без подбора и «на глаз».
 */

export const FOV = 30;

export interface Shot {
  /** Точки, которые должны влезть. */
  points: readonly THREE.Vector3[];
  yaw: number;
  pitch: number;
  /** Поля в пикселях внутри свободной части. */
  pad: { x: number; top: number; bottom: number };
  /** Ближе этого не подходить. */
  min?: number;
}

export interface Pose {
  at: THREE.Vector3;
  yaw: number;
  pitch: number;
  dist: number;
}

const newPose = (): Pose => ({ at: new THREE.Vector3(), yaw: 0, pitch: 0.4, dist: 50 });
const mixPose = (a: Pose, b: Pose, k: number, out: Pose) => {
  out.at.lerpVectors(a.at, b.at, k);
  out.yaw = a.yaw + (b.yaw - a.yaw) * k;
  out.pitch = a.pitch + (b.pitch - a.pitch) * k;
  // Расстояние — в логарифме: приближение идёт ровно, без рывка в конце.
  out.dist = Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * k);
  return out;
};
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const clamp = THREE.MathUtils.clamp;

export class Rig {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1.6, 1, 420);
  width = 1;
  height = 1;
  private inset: WorldInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private insetNow: WorldInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private live = newPose();
  private from = newPose();
  private want = newPose();
  private k = 1;
  private dur = 1.2;
  private started = false;
  // Рука пользователя: поворот возвращается сам, приближение остаётся.
  private drag = { yaw: 0, pitch: 0, on: false };
  private panBy = new THREE.Vector2();
  zoom = 1;
  private zoomNow = 1;

  setSize(w: number, h: number) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.camera.aspect = this.width / this.height;
  }

  setInsets(i: WorldInsets, instant: boolean) {
    this.inset = { ...i };
    if (instant || !this.started) this.insetNow = { ...i };
  }

  /** Какая доля экрана свободна и сколько закрыто сверху — по ним ставим солнце и облака. */
  get share() {
    const i = this.insetNow;
    return { x: Math.max(0.3, 1 - (i.left + i.right) / this.width), y: Math.max(0.3, 1 - (i.top + i.bottom) / this.height), top: i.top / this.height };
  }

  /** Соотношение сторон свободной части — от него зависит раскладка островов. */
  freeAspect(i = this.inset) {
    return Math.max(80, this.width - i.left - i.right) / Math.max(80, this.height - i.top - i.bottom);
  }

  /** Поза, при которой все точки кадра видны и он отцентрован в свободной части. */
  solve(s: Shot, out: Pose, i = this.insetNow): Pose {
    const freeW = Math.max(80, this.width - i.left - i.right - s.pad.x * 2);
    const freeH = Math.max(80, this.height - i.top - i.bottom - s.pad.top - s.pad.bottom);
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tH = tanV * (freeW / this.height);
    const tV = tanV * (freeH / this.height);
    basis(s.yaw, s.pitch);
    let r = -1e9, l = -1e9, t = -1e9, b = -1e9;
    for (const p of s.points) {
      const x = p.dot(RIGHT), y = p.dot(UPV), z = p.dot(FWD);
      r = Math.max(r, x / tH - z);
      l = Math.max(l, -x / tH - z);
      t = Math.max(t, y / tV - z);
      b = Math.max(b, -y / tV - z);
    }
    const d = Math.max((r + l) / 2, (t + b) / 2);
    const cx = (tH * (r - l)) / 2;
    // Поля сверху и снизу разные — сдвигаем центр на половину разницы.
    const cy = (tV * (t - b)) / 2;
    // d отсчитан от начала координат вдоль взгляда; переносим точку прицела к середине точек.
    let mid = 0;
    for (const p of s.points) mid += p.dot(FWD);
    mid /= s.points.length;
    out.dist = Math.max(s.min ?? 1, d + mid);
    const skew = ((s.pad.top - s.pad.bottom) / this.height) * tanV * out.dist;
    out.at.set(0, 0, 0).addScaledVector(RIGHT, cx).addScaledVector(UPV, cy + skew).addScaledVector(FWD, mid);
    out.yaw = s.yaw;
    out.pitch = s.pitch;
    return out;
  }

  /** Новый план: камера плавно едет к нему `dur` секунд; план может меняться на ходу. */
  cut(dur: number) {
    copy(this.live, this.from);
    this.k = dur <= 0 ? 1 : 0;
    this.dur = Math.max(0.01, dur);
  }

  get moving() {
    return this.k < 1 || this.drag.on || Math.abs(this.drag.yaw) > 0.002 || Math.abs(this.zoomNow - this.zoom) > 0.002 || this.insetsMoving;
  }
  private get insetsMoving() {
    const a = this.inset, b = this.insetNow;
    return Math.abs(a.top - b.top) + Math.abs(a.right - b.right) + Math.abs(a.bottom - b.bottom) + Math.abs(a.left - b.left) > 1;
  }

  resetHand() {
    this.zoom = 1;
    this.panBy.set(0, 0);
  }

  hold(on: boolean) {
    this.drag.on = on;
  }

  /** Перетаскивание в пикселях: поворот с упругим пределом, при приближении — ещё и сдвиг. */
  turn(dx: number, dy: number) {
    const s = 1 / Math.max(420, Math.min(this.width, 1100));
    this.drag.yaw = clamp(this.drag.yaw - dx * s * 1.1, -0.42, 0.42);
    this.drag.pitch = clamp(this.drag.pitch + dy * s * 0.7, -0.16, 0.2);
    if (this.zoom < 0.98) {
      const u = (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * this.live.dist * this.zoomNow) / this.height;
      const lim = this.live.dist * 0.34 * (1 - this.zoom);
      this.panBy.x = clamp(this.panBy.x - dx * u, -lim * this.camera.aspect, lim * this.camera.aspect);
      this.panBy.y = clamp(this.panBy.y + dy * u, -lim, lim);
    }
  }

  /** Колесо и щипок. `min` — насколько близко пускаем. */
  zoomBy(f: number) {
    this.zoom = clamp(this.zoom * f, 0.5, 1.12);
    const lim = this.live.dist * 0.34 * Math.max(0, 1 - this.zoom);
    this.panBy.x = clamp(this.panBy.x, -lim * this.camera.aspect, lim * this.camera.aspect);
    this.panBy.y = clamp(this.panBy.y, -lim, lim);
  }

  tick(shot: Shot, t: number, dt: number, still: boolean) {
    const m = still ? 1 : 1 - Math.exp(-dt * 5);
    for (const side of ["top", "right", "bottom", "left"] as const) {
      const d = this.inset[side] - this.insetNow[side];
      this.insetNow[side] = Math.abs(d) < 0.5 ? this.inset[side] : this.insetNow[side] + d * m;
    }
    this.solve(shot, this.want);
    if (!this.started || still) this.k = 1;
    this.started = true;
    if (this.k < 1) {
      this.k = Math.min(1, this.k + dt / this.dur);
      mixPose(this.from, this.want, ease(this.k), this.live);
    } else copy(this.want, this.live);

    if (!this.drag.on) {
      const back = still ? 1 : 1 - Math.exp(-dt * 3.2);
      this.drag.yaw -= this.drag.yaw * back;
      this.drag.pitch -= this.drag.pitch * back;
    }
    this.zoomNow += (this.zoom - this.zoomNow) * (still ? 1 : 1 - Math.exp(-dt * 8));

    const yaw = this.live.yaw + this.drag.yaw + (still ? 0 : Math.sin(t * 0.21) * 0.028);
    const pitch = clamp(this.live.pitch + this.drag.pitch + (still ? 0 : Math.sin(t * 0.17 + 1) * 0.01), 0.08, 1.1);
    basis(yaw, pitch);
    const cam = this.camera;
    const d = this.live.dist * this.zoomNow;
    cam.position.copy(this.live.at).addScaledVector(FWD, -d).addScaledVector(RIGHT, this.panBy.x).addScaledVector(UPV, this.panBy.y);
    cam.up.set(0, 1, 0);
    cam.lookAt(TMP.copy(cam.position).add(FWD));
    const i = this.insetNow;
    cam.setViewOffset(this.width, this.height, (i.right - i.left) / 2, (i.bottom - i.top) / 2, this.width, this.height);
    cam.updateMatrixWorld();
  }

  get distance() {
    return this.live.dist * this.zoomNow;
  }
  get target() {
    return this.live.at;
  }
}

function copy(a: Pose, b: Pose) {
  b.at.copy(a.at);
  b.yaw = a.yaw;
  b.pitch = a.pitch;
  b.dist = a.dist;
}

/** Оси камеры: yaw — вокруг вертикали, pitch — наклон вниз. */
function basis(yaw: number, pitch: number) {
  FWD.set(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  RIGHT.set(Math.cos(yaw), 0, -Math.sin(yaw));
  UPV.crossVectors(RIGHT, FWD);
}

const FWD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const UPV = new THREE.Vector3();
const TMP = new THREE.Vector3();

// ---------------------------------------------------------------------
// Раскладка островов: место задаём на экране (x — вправо, y — вверх), глубину
// и высоту выводим из наклона камеры — получается лестница вдаль.
// ---------------------------------------------------------------------

export type LayoutKind = "wide" | "square" | "tall";
export const MAP_PITCH = 0.46;

const PLACES: Record<LayoutKind, ReadonlyArray<[number, number]>> = {
  wide: [[-18.8, -8.2], [-11.3, -1.9], [-2.8, -5.8], [4.7, 1.2], [11.8, -3.5], [18.8, 5.9]],
  square: [[-9.6, -9], [1.6, -7.9], [9.8, -3.2], [-1.7, 2.1], [-9.8, 6], [4.8, 10.2]],
  tall: [[-4.7, -8.4], [4.7, -5.6], [-4.7, -1.2], [4.7, 1.8], [-4.7, 6], [4.7, 9.2]],
};

export function layoutKind(aspect: number): LayoutKind {
  return aspect >= 1.42 ? "wide" : aspect >= 0.92 ? "square" : "tall";
}

/** Места островов под свободную часть с таким соотношением сторон. */
export function placeIslands(aspect: number): { kind: LayoutKind; at: THREE.Vector3[]; yaw: number[] } {
  const kind = layoutKind(aspect);
  // Растягиваем рисунок под кадр, чтобы не оставалось пустых полос.
  const sx = kind === "wide" ? clamp(0.86 + (aspect - 1.42) * 0.32, 0.86, 1.25) : 1;
  const sy = kind === "tall" ? clamp(0.94 + (0.86 - aspect) * 1.5, 0.94, 1.6) : kind === "wide" ? clamp(1.12 - (aspect - 1.42) * 0.3, 0.8, 1.12) : clamp(1.12 - (aspect - 0.92) * 0.3, 0.95, 1.12);
  const at = PLACES[kind].map(([x, y]) => {
    const sy2 = y * sy;
    // Глубины больше, чем высоты: между берегами остаётся место для ленты.
    const z = -1.3 * sy2;
    return new THREE.Vector3(x * sx, (sy2 + Math.sin(MAP_PITCH) * z) / Math.cos(MAP_PITCH), z);
  });
  return { kind, at, yaw: PLACES[kind].map(([x]) => clamp(-x * 0.012, -0.2, 0.2)) };
}
