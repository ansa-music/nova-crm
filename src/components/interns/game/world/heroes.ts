import * as THREE from "three";
import { HERO_COLOR_HEX, type HeroKind, type InternHero } from "@/utils/internGame";
import { toyUniforms, type HeroModel, type Kit } from "./kit";
import { Rig } from "./islands/rig";
import { ball, bulb, cord, cut, cyl, loft, plank, puck, rbox, reelShape, ring, rod, starShape, type V3 } from "./islands/shapes";

export type { HeroModel } from "./kit";

/**
 * Герои — виниловые фигурки на резиновых ножках. Тело у каждого своё, а
 * скелет один: корпус, глаза, рот, две ручки, две ножки, плюс «фишка»
 * (бобины, планка хлопушки, шторки, наушники), которой он живёт.
 */

const INK = "#2B2657";
const WHITE = "#FFFDF6";
const HIP = 0.4;

interface Body {
  /** Верх фигурки. */
  height: number;
  /** Половина расстояния между ножками и откуда растут ручки. */
  legX: number;
  arm: V3;
  eyes: THREE.Bone[];
  pupils: THREE.Bone[];
  mouth: THREE.Bone | null;
  /** Своя часть: t, сила движения, бег 0..1, радость 0..1. */
  extra: (t: number, k: number, run: number, cheer: number) => void;
}

const mix = (a: string, b: string, k: number) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();

/** Глаз-наклейка с объёмом: белок, зрачок с бликом. Моргает сплющиванием. */
function eye(rig: Rig, p: V3, r: number, lash = false): { eye: THREE.Bone; pupil: THREE.Bone } {
  let pupil!: THREE.Bone;
  const bone = rig.part({ p }, () => {
    rig.add(ball(r, 18, 12), WHITE, { s: [0.92, 1.08, 0.42], dark: 0.05, rough: 0.2 });
    pupil = rig.part({ p: [0, 0, r * 0.3] }, () => {
      rig.add(ball(r * 0.6, 14, 10), INK, { s: [0.95, 1.12, 0.36], dark: 0, rough: 0.12 });
      rig.add(ball(r * 0.2, 8, 6), "#FFFFFF", { p: [r * 0.2, r * 0.27, r * 0.19], s: [1, 1, 0.5], dark: 0, glow: 0.7, rough: 0.2 });
      rig.add(ball(r * 0.1, 6, 5), "#FFFFFF", { p: [-r * 0.2, -r * 0.22, r * 0.19], s: [1, 1, 0.5], dark: 0, glow: 0.5, rough: 0.2 });
    });
    if (lash) rig.add(cord([[-r * 0.95, r * 0.55, r * 0.1], [0, r * 1.16, r * 0.24], [r * 0.95, r * 0.55, r * 0.1]], r * 0.1, 10, 5), INK, { dark: 0 });
  });
  return { eye: bone, pupil };
}

/** Рот: улыбка, которая раскрывается, когда герой радуется. */
function mouth(rig: Rig, p: V3, w: number, turn: V3 = [0, 0, 0]): THREE.Bone {
  return rig.part({ p, r: turn }, () => {
    const s = new THREE.Shape();
    s.moveTo(-w, 0);
    s.quadraticCurveTo(0, w * 0.16, w, 0);
    s.bezierCurveTo(w * 0.92, -w * 1.25, -w * 0.92, -w * 1.25, -w, 0);
    rig.add(cut(s, 0.03, 0.008, 9), "#5A1733", { dark: 0, rough: 0.4 });
    const t = new THREE.Shape();
    t.absellipse(0, -w * 0.66, w * 0.5, w * 0.28, 0, Math.PI * 2, false, 0);
    rig.add(cut(t, 0.02, 0.006, 8), "#FF7D8E", { p: [0, 0, 0.012], dark: 0, rough: 0.35 });
    rig.add(cord([[-w * 1.1, w * 0.06, 0], [-w * 0.5, w * 0.03, 0.012], [0, w * 0.06, 0.016], [w * 0.5, w * 0.03, 0.012], [w * 1.1, w * 0.06, 0]], w * 0.09, 10, 5), INK, { dark: 0 });
  });
}

function cheeks(rig: Rig, x: number, y: number, z: number, r: number, color: string): void {
  for (const s of [-1, 1]) rig.add(ball(r, 10, 7), color, { p: [s * x, y, z], s: [1.15, 0.75, 0.25], dark: 0, rough: 0.7 });
}

const stripes = (rig: Rig, w: number, h: number, d: number, dir: number) => {
  rig.add(rbox(w, h, d, 0.035, 2), WHITE, { p: [w / 2, 0, 0], dark: 0.04, rough: 0.4 });
  for (let i = 0; i < 5; i++) {
    const x = w * (0.1 + i * 0.2);
    rig.add(plank([x - dir * w * 0.045, 0.006, 0], [x + dir * w * 0.045, h - 0.006, 0], w * 0.088, d * 1.06, 0.008), INK, { dark: 0, rough: 0.4 });
  }
};

/** Тела строятся от бёдер: y = 0 — точка, где начинаются ножки. */
const BODIES: Record<HeroKind, (rig: Rig, color: string) => Body> = {
  // «Кадрик»: камера с одним огромным глазом-объективом и бобинами-ушами.
  robot(rig, c) {
    const deep = mix(c, INK, 0.28);
    const pale = mix(c, "#FFFFFF", 0.55);
    rig.add(rbox(0.98, 0.7, 0.62, 0.2, 4), c, { p: [0, 0, 0], dark: 0.16, rough: 0.3 });
    rig.add(rbox(0.7, 0.05, 0.4, 0.02), deep, { p: [0, 0.68, -0.02], rough: 0.5 });
    // Глаз.
    rig.at({ p: [-0.06, 0.36, 0.3], r: [Math.PI / 2, 0, 0] }, () => {
      rig.add(loft([[-0.04, 0.33], [0.08, 0.33], [0.12, 0.31], [0.13, 0.27], [0.06, 0.255]], 32), WHITE, { dark: 0, rough: 0.25 });
      rig.add(loft([[0.02, 0.335], [0.02, 0.35], [0.055, 0.35], [0.055, 0.335]], 32), INK, { dark: 0, rough: 0.4 });
    });
    // Закрытое веко видно, когда глаз сплющен.
    rig.add(puck(0.265, 0.04, 0.01, 26), deep, { p: [-0.06, 0.36, 0.34], rough: 0.4, dark: 0 });
    rig.add(cord([[-0.27, 0.36, 0.365], [-0.06, 0.29, 0.375], [0.15, 0.36, 0.365]], 0.016, 10, 5), INK, { dark: 0 });
    let pupil!: THREE.Bone;
    const lens = rig.part({ p: [-0.06, 0.36, 0.36] }, () => {
      rig.add(ball(0.262, 26, 14), "#F4F8FF", { s: [1, 1, 0.34], dark: 0.05, rough: 0.12 });
      pupil = rig.part({ p: [0, 0, 0.055] }, () => {
        rig.add(ball(0.178, 22, 12), "#3E8BF2", { s: [1, 1, 0.3], top: "#8FD0FF", dark: 0.25, rough: 0.12 });
        rig.add(ball(0.112, 18, 10), "#17132F", { p: [0, 0, 0.026], s: [1, 1, 0.34], dark: 0, rough: 0.08 });
        rig.add(ball(0.052, 10, 7), "#FFFFFF", { p: [0.062, 0.076, 0.045], s: [1, 1, 0.5], dark: 0, glow: 0.8 });
        rig.add(ball(0.024, 8, 5), "#FFFFFF", { p: [-0.062, -0.062, 0.05], s: [1, 1, 0.5], dark: 0, glow: 0.6 });
      });
    });
    // Глазок записи, кнопки, ручка-ремешок.
    rig.add(bulb(0.045), "#FF3B4E", { p: [0.375, 0.56, 0.29], glow: 1.7, blink: 0.5, dark: 0 });
    rig.halo([0.375, 0.56, 0.32], 0.17, "#FF4A5C", 0.75, 0.5);
    for (const y of [0.4, 0.27]) rig.add(puck(0.034, 0.04, 0.012, 12), pale, { p: [0.385, y, 0.305], rough: 0.3 });
    rig.add(puck(0.12, 0.06, 0.02, 16), WHITE, { p: [0, 0.36, -0.32], rough: 0.4 });
    // Видоискатель сзади-сбоку.
    rig.add(rbox(0.16, 0.16, 0.34, 0.05, 2), INK, { p: [0.42, 0.62, -0.1], rough: 0.4 });
    const reels: THREE.Bone[] = [];
    for (const [x, r] of [[-0.25, 0.27], [0.24, 0.215]] as const)
      reels.push(
        rig.part({ p: [x, 0.7 + r * 0.92, -0.06] }, () => {
          const face = cut(reelShape(r), 0.045, 0.014, 6);
          rig.add(face, WHITE, { p: [0, 0, 0.065], dark: 0.06, rough: 0.3 });
          rig.add(face, WHITE, { p: [0, 0, -0.065], dark: 0.06, rough: 0.3 });
          rig.add(puck(r * 0.84, 0.1, 0.01, 22), INK, { dark: 0, rough: 0.3 });
          rig.add(puck(r * 0.2, 0.2, 0.02, 12), c, { rough: 0.3 });
        })
      );
    return {
      height: 1.62,
      legX: 0.23,
      arm: [0.47, 0.34, 0.06],
      eyes: [lens],
      pupils: [pupil],
      mouth: null,
      extra(t, k, run, cheer) {
        const w = 0.5 + run * 5 + cheer * 6;
        reels[0].rotation.z -= 0.016 * w * k;
        reels[1].rotation.z -= 0.02 * w * k;
      },
    };
  },
  // «Хлоп»: хлопушка, верхняя планка — непослушная чёлка.
  clapper(rig, c) {
    const pale = mix(c, "#FFFFFF", 0.3);
    rig.add(rbox(1.04, 0.74, 0.32, 0.11, 3), c, { dark: 0.16, rough: 0.32 });
    rig.add(rbox(0.88, 0.58, 0.05, 0.024, 2), pale, { p: [0, 0.075, 0.148], dark: 0.05, rough: 0.6 });
    // Меловые строчки по низу.
    rig.add(rbox(0.26, 0.028, 0.02, 0.006), WHITE, { p: [-0.27, 0.12, 0.172], dark: 0 });
    rig.add(rbox(0.2, 0.028, 0.02, 0.006), WHITE, { p: [0.3, 0.12, 0.172], dark: 0 });
    const a = eye(rig, [-0.19, 0.44, 0.17], 0.145);
    const b = eye(rig, [0.19, 0.44, 0.17], 0.145);
    const m = mouth(rig, [0, 0.27, 0.178], 0.1);
    cheeks(rig, 0.36, 0.28, 0.172, 0.06, mix(c, "#FF3B6B", 0.45));
    rig.at({ p: [-0.53, 0.735, 0] }, () => stripes(rig, 1.06, 0.15, 0.33, 1));
    rig.add(puck(0.055, 0.4, 0.02, 14), "#FFC234", { p: [-0.46, 0.88, 0], rough: 0.25 });
    // Звезда на спине.
    rig.add(cut(starShape(0.2), 0.05, 0.015, 4), "#FFC234", { p: [0, 0.38, -0.17], rough: 0.35 });
    const bar = rig.part({ p: [-0.5, 0.895, 0], r: [0, 0, 0.22] }, () => rig.at({ p: [-0.03, 0, 0] }, () => stripes(rig, 1.06, 0.15, 0.33, -1)));
    return {
      height: 1.56,
      legX: 0.25,
      arm: [0.5, 0.34, 0.02],
      eyes: [a.eye, b.eye],
      pupils: [a.pupil, b.pupil],
      mouth: m,
      extra(t, k, run, cheer) {
        // Стоя — изредка щёлкает, на бегу — тараторит, радуясь — хлопает вовсю.
        const idle = Math.max(0, Math.sin(t * 1.1)) ** 8 * Math.abs(Math.sin(t * 9)) * 0.34;
        const chat = Math.abs(Math.sin(t * 11)) * 0.36;
        const clap = Math.abs(Math.sin(t * 8)) * 0.62;
        const rest = 1 - Math.max(run, cheer);
        bar.rotation.z = 0.22 + ((idle - 0.02) * rest + (chat - 0.12) * run + (clap - 0.16) * cheer) * k;
      },
    };
  },
  // «Софит»: круглый прожектор со шторками-ушами, лицо светится.
  lamp(rig, c) {
    const deep = mix(c, INK, 0.35);
    const parts = { l: null as THREE.Bone | null, r: null as THREE.Bone | null };
    // Корпус — бочонок лицом вперёд.
    rig.at({ p: [0, 0.5, -0.02], r: [Math.PI / 2, 0, 0] }, () => {
      rig.add(loft([[-0.42, 0], [-0.42, 0.16], [-0.38, 0.27], [-0.26, 0.38], [-0.04, 0.45], [0.14, 0.46], [0.18, 0.5], [0.27, 0.5], [0.29, 0.48], [0.29, 0.42], [0.22, 0.4]], 34), c, { dark: 0, rough: 0.3 });
      for (let i = 0; i < 3; i++) rig.add(loft([[0, 0.3], [0, 0.44 - i * 0.045], [0.035, 0.45 - i * 0.045], [0.035, 0.3]], 30), deep, { p: [0, -0.12 - i * 0.075, 0], dark: 0, rough: 0.5 });
    });
    rig.add(ball(0.425, 32, 16), "#FFEFC0", { p: [0, 0.5, 0.2], s: [1, 1, 0.24], glow: 0.62, dark: 0.02, rough: 0.35 });
    rig.halo([0, 0.5, 0.3], 1.0, "#FFD98A", 0.42);
    const a = eye(rig, [-0.145, 0.54, 0.3], 0.115);
    const b = eye(rig, [0.145, 0.54, 0.3], 0.115);
    const m = mouth(rig, [0, 0.41, 0.3], 0.085);
    cheeks(rig, 0.26, 0.4, 0.27, 0.055, "#FFAE8A");
    // Лира и крепление.
    rig.at({ p: [0, 0.5, 0] }, () => {
      rig.add(ring(0.55, 0.04, 26, 7, Math.PI * 0.82), INK, { r: [0, 0, Math.PI * 1.09], rough: 0.35 });
      for (const s of [-1, 1]) rig.add(cyl(0.08, 0.08, 0.1, 0.025, 14), "#FFC234", { p: [s * 0.47, 0, 0], r: [0, 0, -s * Math.PI / 2], rough: 0.25 });
    });
    rig.add(cyl(0.13, 0.11, 0.1, 0.03, 14), INK, { p: [0, -0.09, 0], rough: 0.4 });
    // Шторки: боковые — уши, верхняя — козырёк.
    const flap = (s: number) =>
      rig.part({ p: [s * 0.44, 0.66, 0.25], r: [0, s * 0.62, s * -0.3] }, () => {
        const q = new THREE.Shape();
        q.moveTo(0, -0.2);
        q.lineTo(s * 0.34, -0.3);
        q.quadraticCurveTo(s * 0.4, 0, s * 0.34, 0.3);
        q.lineTo(0, 0.2);
        q.closePath();
        rig.add(cut(q, 0.045, 0.015, 6), INK, { rough: 0.4, dark: 0 });
        rig.add(rod([0, -0.17, 0], [0, 0.17, 0], 0.03), "#FFC234", { rough: 0.3 });
      });
    parts.l = flap(-1);
    parts.r = flap(1);
    const visor = rig.part({ p: [0, 0.98, 0.24], r: [-0.55, 0, 0] }, () => {
      const q = new THREE.Shape();
      q.moveTo(-0.24, 0);
      q.lineTo(0.24, 0);
      q.lineTo(0.31, 0.24);
      q.quadraticCurveTo(0, 0.3, -0.31, 0.24);
      q.closePath();
      rig.add(cut(q, 0.045, 0.015, 8), INK, { r: [Math.PI / 2, 0, 0], rough: 0.4, dark: 0 });
    });
    return {
      height: 1.5,
      legX: 0.2,
      arm: [0.49, 0.36, 0.02],
      eyes: [a.eye, b.eye],
      pupils: [a.pupil, b.pupil],
      mouth: m,
      extra(t, k, run, cheer) {
        const w = Math.sin(t * 2.1) * 0.08 + Math.sin(t * 13) * 0.18 * run + Math.sin(t * 15) * 0.32 * cheer;
        const L = parts.l;
        const R = parts.r;
        if (L) L.rotation.y = -0.62 + w * k;
        if (R) R.rotation.y = 0.62 - w * k;
        visor.rotation.x = -0.55 - Math.abs(w) * 0.8 * k;
      },
    };
  },
  // «Микро»: ретро-микрофон в наушниках.
  mic(rig, c) {
    const deep = mix(c, INK, 0.3);
    const metal = "#E9E6F7";
    // Капсула: цветной корпус, сверху решётка из рёбер.
    rig.add(loft([[0, 0], [0, 0.2], [0.03, 0.26], [0.1, 0.33], [0.24, 0.37], [0.62, 0.38], [0.8, 0.35], [0.93, 0.26], [1.0, 0.13], [1.02, 0]], 32), c, { s: [1, 1, 0.86], dark: 0.16, rough: 0.28 });
    for (let i = 0; i < 9; i++) {
      const a = -1.35 + i * 0.3375;
      const pts: V3[] = [];
      for (let j = 0; j <= 7; j++) {
        const y = 0.62 + (j / 7) * 0.385;
        const r = y < 0.8 ? 0.385 - ((y - 0.62) / 0.18) * 0.03 : Math.sqrt(Math.max(0, 1 - ((y - 0.72) / 0.3) ** 2)) * 0.372;
        pts.push([Math.sin(a) * r, y, Math.cos(a) * r * 0.88]);
      }
      rig.add(cord(pts, 0.024, 9, 5), metal, { dark: 0, rough: 0.25 });
      rig.add(cord(pts.map((p) => [-p[0], p[1], -p[2]] as V3), 0.024, 9, 5), metal, { dark: 0, rough: 0.25 });
    }
    rig.add(loft([[0.575, 0.385], [0.58, 0.41], [0.65, 0.41], [0.655, 0.38]], 32), metal, { s: [1, 1, 0.88], dark: 0, rough: 0.22 });
    rig.add(loft([[0.02, 0.255], [0.02, 0.3], [0.08, 0.35], [0.1, 0.34]], 32), metal, { s: [1, 1, 0.87], dark: 0, rough: 0.25 });
    const a = eye(rig, [-0.145, 0.4, 0.305], 0.125);
    const b = eye(rig, [0.145, 0.4, 0.305], 0.125);
    const m = mouth(rig, [0, 0.262, 0.325], 0.1, [0.04, 0, 0]);
    cheeks(rig, 0.265, 0.25, 0.255, 0.055, mix(c, "#FF3B6B", 0.5));
    // Наушники.
    const phones = rig.part({ p: [0, 0.5, 0] }, () => {
      rig.add(ring(0.47, 0.042, 30, 8, Math.PI), INK, { p: [0, 0.12, -0.02], s: [0.92, 1.12, 1], rough: 0.4 });
      for (const s of [-1, 1])
        rig.at({ p: [s * 0.4, 0.06, -0.02], r: [0, 0, (-s * Math.PI) / 2] }, () => {
          rig.add(cyl(0.17, 0.15, 0.09, 0.03, 20), INK, { rough: 0.7 });
          rig.add(cyl(0.155, 0.13, 0.07, 0.025, 20), "#FFC234", { p: [0, 0.075, 0], rough: 0.3 });
          rig.add(cyl(0.06, 0.05, 0.03, 0.01, 12), WHITE, { p: [0, 0.14, 0] });
        });
    });
    rig.add(rbox(0.16, 0.06, 0.03, 0.012), deep, { p: [0, 0.13, 0.283] });
    return {
      height: 1.52,
      legX: 0.17,
      arm: [0.36, 0.24, 0.02],
      eyes: [a.eye, b.eye],
      pupils: [a.pupil, b.pupil],
      mouth: m,
      extra(t, k, run, cheer) {
        // Качает головой в такт — музыка слышна только ему.
        phones.rotation.z = Math.sin(t * 2.6) * 0.03 * k;
        phones.position.y = 0.5 + (Math.abs(Math.sin(t * 5.2)) * 0.012 + Math.abs(Math.sin(t * 14)) * 0.03 * Math.max(run, cheer)) * k;
      },
    };
  },
};

/** Резиновая трубка между двумя костями: вес плавно перетекает от верхней к нижней. */
function hose(rig: Rig, from: V3, to: V3, r0: number, r1: number, color: string, bone: THREE.Bone): void {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const rings: Array<readonly [number, number]> = [[0, 0]];
  for (let i = 0; i <= 9; i++) rings.push([(i / 9) * len, r0 + ((r1 - r0) * i) / 9]);
  rings.push([len, 0]);
  const g = loft(rings, 10, undefined, 1.2);
  const a = new THREE.Vector3(...from);
  const dir = new THREE.Vector3(...to).sub(a);
  const axis = dir.clone().normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
  g.translate(a.x, a.y, a.z);
  rig.add(g, color, { dark: 0, rough: 0.45 }, { bone, weight: (p) => THREE.MathUtils.smoothstep(p.clone().sub(a).dot(axis) / len, 0.05, 0.95) });
}

export function buildHero(hero: InternHero, kit: Kit): HeroModel {
  const color = HERO_COLOR_HEX[hero.color];
  const group = new THREE.Group();
  group.name = `hero-${hero.kind}`;
  const u = toyUniforms(1);
  const rig = new Rig();
  let info!: Body;
  const feet: THREE.Bone[] = [];
  const hands: THREE.Bone[] = [];
  let hips!: THREE.Bone;
  const shoe = mix(color, INK, 0.62);

  // Ступни и кисти — кости корня: корпус прыгает, а они догоняют.
  const pivot = rig.part({}, () => {
    for (const s of [-1, 1])
      feet.push(
        rig.part({ p: [s * 0.22, 0.09, 0] }, () => {
          rig.add(ball(0.13, 14, 9), shoe, { p: [0, 0.0, 0.055], s: [0.92, 0.72, 1.38], dark: 0.1, rough: 0.35 });
          rig.add(cyl(0.125, 0.12, 0.05, 0.018, 16), WHITE, { p: [0, -0.09, 0.055], s: [0.98, 1, 1.42], dark: 0, rough: 0.5 });
          rig.add(cyl(0.085, 0.075, 0.07, 0.025, 12), WHITE, { p: [0, 0.055, -0.01], dark: 0, rough: 0.5 });
        })
      );
    hips = rig.part({ p: [0, HIP, 0] }, () => {
      info = BODIES[hero.kind](rig, color);
      const [ax, ay, az] = info.arm;
      for (const s of [-1, 1])
        hands.push(
          rig.part({ p: [s * (ax + 0.2), ay - 0.26, az + 0.08] }, () => {
            rig.add(ball(0.095, 12, 9), WHITE, { s: [0.95, 1.05, 0.85], dark: 0.06, rough: 0.4 });
            rig.add(ball(0.042, 8, 6), WHITE, { p: [-s * 0.07, 0.045, 0.035], dark: 0, rough: 0.4 });
            rig.add(cyl(0.06, 0.066, 0.04, 0.014, 12), WHITE, { p: [-s * 0.03, 0.075, -0.01], r: [0, 0, s * 0.45], dark: 0.1 });
          })
        );
      hands.forEach((h, i) => {
        const s = i ? 1 : -1;
        hose(rig, [s * (ax - 0.04), ay, az], [s * (ax + 0.17), ay - 0.18, az + 0.07], 0.05, 0.043, INK, h);
      });
      feet.forEach((f, i) => {
        const s = i ? 1 : -1;
        hose(rig, [s * info.legX, 0.06, 0], [s * 0.22, 0.13 - HIP, -0.01], 0.062, 0.052, INK, f);
      });
    });
  });
  // Ножки ставим по ширине корпуса уже после привязки: шланг дотянется сам.
  rig.ao(0, 0.02, 0.5, 0.4, 0.42, 0, 0.012);
  const { mesh, ao } = rig.build(kit, u, group, `hero-${hero.kind}`);
  mesh.frustumCulled = false;

  const foot0 = feet.map((f) => f.position.clone());
  const hand0 = hands.map((h) => h.position.clone());
  const eye0 = info.eyes.map((e) => e.scale.clone());
  const pupil0 = info.pupils.map((e) => e.position.clone());
  const reach = info.eyes.length === 1 ? 0.06 : 0.032;

  let mood: "idle" | "run" | "cheer" = "idle";
  let run = 0;
  let cheer = 0;
  let clock = 0;
  let step = 0;
  let hop = 0;
  let blinkAt = 1.4;
  const ease = THREE.MathUtils.smoothstep;

  const pose = (k: number) => {
    const t = clock;
    const calm = 1 - Math.max(run, cheer);
    // --- бег ---
    const swing = Math.sin(step);
    const bounce = Math.abs(Math.cos(step));
    // --- радость: присел, взлетел с поворотом, приземлился ---
    const q = hop % 1;
    const air = q > 0.24 && q < 0.8 ? Math.sin(((q - 0.24) / 0.56) * Math.PI) : 0;
    const crouch = q <= 0.24 ? Math.sin((q / 0.24) * Math.PI) : q >= 0.8 ? Math.sin(((q - 0.8) / 0.2) * Math.PI) * 0.8 : 0;
    const turn = ease(q, 0.26, 0.78) * Math.PI * 2 * (Math.floor(hop) % 2 ? -1 : 1);
    const breathe = Math.sin(t * 2.1) * k;

    pivot.position.y = cheer * air * 0.62;
    pivot.rotation.y = cheer * turn;
    const squash = 1 + calm * breathe * 0.016 + run * (bounce - 0.5) * 0.09 + cheer * (air * 0.1 - crouch * 0.2);
    hips.position.set(calm * Math.sin(t * 0.8) * 0.012 * k, HIP + calm * breathe * 0.008 + run * (0.03 + bounce * 0.1) - cheer * crouch * 0.1, 0);
    hips.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    // Оглядывается: взгляд впереди, корпус следом.
    const look = Math.sin(t * 0.55) * Math.sin(t * 0.21 + 1);
    const lookY = Math.sin(t * 0.43 + 2) * 0.5;
    hips.rotation.set(run * 0.24 + cheer * (crouch * 0.12 - air * 0.12), calm * look * 0.26 * k + run * swing * 0.1, calm * Math.sin(t * 0.8) * 0.025 * k + run * swing * 0.07 + cheer * Math.sin(t * 9) * 0.05 * air);

    feet.forEach((f, i) => {
      const s = i ? 1 : -1;
      const ph = Math.sin(step + (i ? Math.PI : 0));
      const up = Math.max(0, Math.cos(step + (i ? Math.PI : 0)));
      f.position.set(foot0[i].x + cheer * air * s * 0.07, foot0[i].y + run * up * 0.2 + cheer * air * 0.05, foot0[i].z + run * ph * 0.27);
      f.rotation.set(run * (-ph * 0.5 + up * 0.35) + cheer * air * 0.5, s * (0.16 + cheer * air * 0.2), 0);
    });
    hands.forEach((h, i) => {
      const s = i ? 1 : -1;
      const ph = Math.sin(step + (i ? 0 : Math.PI));
      const wave = Math.sin(t * 12 + i) * 0.05;
      h.position.set(
        hand0[i].x + s * (calm * breathe * 0.008 - run * 0.03 + cheer * (0.06 + wave)),
        hand0[i].y + calm * breathe * 0.012 + run * (0.1 + Math.abs(ph) * 0.06) + cheer * (0.3 + air * 0.34 - crouch * 0.12),
        hand0[i].z + run * ph * 0.22 + cheer * 0.04
      );
      h.rotation.set(-run * ph * 0.6, 0, s * (cheer * 1.9 + run * 0.4));
    });

    // Глаза: моргание, взгляд, на прыжке — шире.
    const b = t > blinkAt && t < blinkAt + 0.16 ? Math.sin(((t - blinkAt) / 0.16) * Math.PI) : 0;
    const wide = 1 + cheer * air * 0.1;
    info.eyes.forEach((e, i) => e.scale.set(eye0[i].x * wide * (1 + b * 0.08), eye0[i].y * wide * (1 - b * 0.93), eye0[i].z));
    info.pupils.forEach((p, i) => p.position.set(pupil0[i].x + (calm * look * reach + cheer * 0) * k, pupil0[i].y + (calm * lookY * reach * 0.7 + run * 0.006) * k, pupil0[i].z));
    if (info.mouth) {
      const open = 0.34 + run * (0.3 + bounce * 0.2) + cheer * (0.55 + air * 0.35) + calm * Math.max(0, Math.sin(t * 0.7)) * 0.1 * k;
      info.mouth.scale.set(1 + cheer * 0.12, open, 1);
    }
    info.extra(t, k, run, cheer);
    if (ao) ao.scale.setScalar(1 - cheer * air * 0.35 - run * bounce * 0.08);
  };
  pose(0);

  return {
    group,
    height: info.height,
    setMood(m) {
      if (m === "cheer" && mood !== "cheer") hop = 0;
      mood = m;
    },
    tick(t, dt, k) {
      const d = Math.min(0.1, Math.max(0, dt));
      const go = 1 - Math.exp(-d * 9);
      // «Меньше движения»: никаких поз — фигурка просто стоит.
      const live = k > 0 ? 1 : 0;
      run += ((mood === "run" ? live : 0) - run) * go;
      cheer += ((mood === "cheer" ? live : 0) - cheer) * go;
      if (run < 0.002) run = 0;
      if (cheer < 0.002) cheer = 0;
      clock += d * k;
      step += d * 13.5 * k;
      hop += d * 1.15 * k;
      if (clock > blinkAt + 0.2) blinkAt = clock + (Math.sin(clock * 91.7) > 0.72 ? 0.12 : 1.6 + (Math.sin(clock * 37.3) + 1) * 1.6);
      u.uTime.value = clock;
      u.uLife.value = k;
      pose(k);
    },
  };
}
