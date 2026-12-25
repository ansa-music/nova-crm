import type * as THREE from "three";
import type { Place, Rig } from "./rig";
import { ball, blob, bulb, cord, cut, cyl, dot, loft, plank, puck, rbox, ring, rod, starShape, tag, wob, type V3 } from "./shapes";

/** Реквизит, который встречается на разных островах. */

export const C = {
  ink: "#2B2657",
  inkSoft: "#454080",
  cream: "#FFF1D8",
  white: "#FFFDF6",
  sun: "#FFC234",
  coral: "#FF6F59",
  red: "#E8344F",
  mint: "#35C796",
  teal: "#13846A",
  blue: "#3E8BF2",
  sky: "#9AD4FF",
  violet: "#7F60E8",
  pink: "#F06BB2",
  wood: "#E8AE78",
  woodDark: "#B8774A",
  kraft: "#DDB083",
  grey: "#C9C6DE",
  steel: "#8C88B4",
  warm: "#FFD98A",
} as const;

const TAU = Math.PI * 2;

/**
 * Площадка: верх и под ним «топографический» макет — листы картона с
 * неровным краем, каждый следующий меньше и темнее.
 */
export function platform(
  rig: Rig,
  o: { seed: number; top: string; rim: string; layers: readonly string[]; radius?: number; edge?: string; gap?: number; thick?: number }
): (a: number) => number {
  // Край ниже и у́же четырёх единиц: через него перекидывается кинолента (y ≈ 0,06).
  const R = o.radius ?? 3.86;
  const outline = (a: number) => 1 + wob(a, o.seed, 0.045);
  const n = 44;
  const inner = R - 0.2;
  // Пол чуть утоплен в бортик, чтобы читался край «подноса».
  rig.add(loft([[0, inner + 0.03], [0, 0]], n, outline), o.top, { dark: 0, noise: 0.012, rough: 0.82 });
  rig.add(loft([[-0.4, R - 0.12], [-0.33, R], [-0.07, R], [0.012, R - 0.07], [0.012, R - 0.15], [-0.01, R - 0.2]], n, outline), o.rim, { dark: 0.1, rough: 0.5 });
  let y = -0.36;
  const last = o.layers.length - 1;
  o.layers.forEach((color, i) => {
    const f = (i + 1) / o.layers.length;
    const r = R * (0.99 - 0.66 * Math.pow(f, 1.7)) + (i % 2 ? 0.12 : -0.05);
    const t = (o.thick ?? 0.56) * (1 + 0.22 * Math.sin(i * 2.1 + o.seed));
    const s = o.seed + i * 1.37;
    const shape = (a: number) => outline(a) * (1 + wob(a + i * 0.5, s, 0.09 + 0.05 * i));
    const m = n - 6 - i * 4;
    const e = o.edge ?? C.kraft;
    rig.add(loft([[y - t, i === last ? 0 : r * 0.5], [y - t, r]], m, shape), color, { dark: 0.3, rough: 0.85 });
    // Срез гофрокартона: светлая кромка и тёмная жилка посередине.
    rig.add(loft([[y - t, r], [y - t * 0.6, r * 1.01]], m, shape), e, { dark: 0.12, rough: 0.92 });
    rig.add(loft([[y - t * 0.6, r * 1.01], [y - t * 0.38, r * 1.01]], m, shape), color, { dark: 0, rough: 0.95 });
    rig.add(loft([[y - t * 0.38, r * 1.01], [y, r * 0.985], [y, r * 0.8]], m, shape), e, { dark: 0, top: color, rough: 0.9 });
    y -= t;
  });
  return (a) => outline(a) * inner;
}

/** Метка скотчем «встань сюда» — как на настоящей площадке. */
export function tapeMark(rig: Rig, p: V3, color: string): void {
  rig.at({ p, r: [0, 0.35, 0] }, () => {
    rig.add(rbox(0.92, 0.018, 0.15, 0.008), color, { r: [0, Math.PI / 4, 0], dark: 0, rough: 0.7 });
    rig.add(rbox(0.92, 0.02, 0.15, 0.008), color, { r: [0, -Math.PI / 4, 0], dark: 0, rough: 0.7 });
  });
}

/** Дерево-игрушка; возвращает крону, чтобы её качать. */
export function tree(rig: Rig, p: V3, h: number, seed: number, leaf: string, tip: string, kind: "ball" | "cone" = "ball"): THREE.Bone {
  rig.ao(p[0], p[2], h * 0.42, h * 0.38, 0.42);
  return rig.part({ p }, () => {
    rig.add(cyl(0.11, 0.075, h * 0.5, 0.03, 9), C.woodDark, { top: C.wood, rough: 0.8 });
    if (kind === "cone") {
      const seg = [[0.3, 0.46, 0.42], [0.54, 0.37, 0.38], [0.76, 0.26, 0.36]] as const;
      seg.forEach(([y, r, k], i) =>
        rig.add(
          loft([[0, 0], [0.02, r * h * 0.6], [0.05, r * h], [0.1, r * h * 1.02], [k * h * 0.55, r * h * 0.52], [k * h, r * h * 0.13], [k * h * 1.04, 0]], 14, (a) => 1 + wob(a, seed + i, 0.09), 1.3),
          leaf,
          { p: [0, y * h, 0], top: tip, dark: 0.22, rough: 0.75 }
        )
      );
    } else {
      rig.add(blob(h * 0.33, seed, 0.07, 0.95), leaf, { p: [0, h * 0.68, 0], top: tip, dark: 0.26, rough: 0.75 });
      rig.add(blob(h * 0.21, seed + 2, 0.08, 0.95, 11, 7), leaf, { p: [h * 0.24, h * 0.52, h * 0.1], top: tip, dark: 0.24, rough: 0.75 });
      rig.add(blob(h * 0.18, seed + 4, 0.08, 0.95, 11, 7), leaf, { p: [-h * 0.23, h * 0.5, h * 0.12], top: tip, dark: 0.24, rough: 0.75 });
    }
  });
}

export function bush(rig: Rig, p: V3, r: number, seed: number, leaf: string, tip: string, dots?: string): void {
  rig.ao(p[0], p[2], r * 1.7, r * 1.4, 0.4);
  rig.at({ p }, () => {
    rig.add(blob(r, seed, 0.07, 0.8, 12, 7), leaf, { p: [0, r * 0.55, 0], top: tip, dark: 0.3, rough: 0.8 });
    rig.add(blob(r * 0.68, seed + 1, 0.08, 0.8, 10, 6), leaf, { p: [r * 0.95, r * 0.36, r * 0.15], top: tip, dark: 0.3, rough: 0.8 });
    rig.add(blob(r * 0.6, seed + 2, 0.08, 0.8, 10, 6), leaf, { p: [-r * 0.9, r * 0.32, r * 0.2], top: tip, dark: 0.3, rough: 0.8 });
    if (dots) for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + seed;
      const e = 0.35 + (i % 3) * 0.3;
      rig.add(bulb(r * 0.13), dots, { p: [Math.cos(a) * r * Math.cos(e) * 0.98, r * 0.55 + Math.sin(e) * r * 0.78, Math.abs(Math.sin(a)) * r * Math.cos(e) * 0.98], dark: 0, rough: 0.5 });
    }
  });
}

/** Ножки штатива, сходящиеся в точку на высоте h. */
export function tripod(rig: Rig, h: number, spread: number, color: string, foot: string = C.ink, r = 0.055, turn = 0): void {
  for (let i = 0; i < 3; i++) {
    const a = turn + (i / 3) * TAU;
    const x = Math.sin(a) * spread;
    const z = Math.cos(a) * spread;
    const mid: V3 = [x * 0.52, h * 0.48, z * 0.52];
    rig.add(rod([x * 0.08, h, z * 0.08], mid, r * 1.25, r * 1.15), color, { dark: 0.1, rough: 0.45 });
    rig.add(rod([mid[0] * 0.94, mid[1] * 1.06, mid[2] * 0.94], [x, 0.05, z], r * 0.75, r * 0.7), C.grey, { dark: 0.2, rough: 0.35 });
    rig.add(cyl(r * 1.7, r * 1.7, r * 1.4, 0.02, 9), C.sun, { p: [mid[0], mid[1] - r * 0.7, mid[2]], rough: 0.4 });
    rig.add(ball(r * 1.6, 9, 6), foot, { p: [x, r * 1.1, z], rough: 0.6 });
  }
}

/** Прожектор на стойке. Возвращает голову — ею водят по сторонам; светит вдоль её +Z. */
export function spotlight(
  rig: Rig,
  o: Place & { h: number; color: string; aim: V3; light?: string; size?: number; beam?: number; spread?: number; alpha?: number }
): THREE.Bone {
  const s = o.size ?? 1;
  const light = o.light ?? "#FFE9B0";
  let head!: THREE.Bone;
  const [x, , z] = o.p ?? [0, 0, 0];
  rig.ao(x, z, 0.62 * s, 0.62 * s, 0.4);
  rig.at(o, () => {
    tripod(rig, o.h * 0.62, 0.46 * s, C.inkSoft, C.ink, 0.045 * s, 0.5);
    rig.add(rod([0, o.h * 0.5, 0], [0, o.h - 0.28 * s, 0], 0.045 * s), C.grey, { rough: 0.3 });
    rig.add(cyl(0.09 * s, 0.09 * s, 0.14 * s, 0.025, 10), C.sun, { p: [0, o.h * 0.6, 0] });
    head = rig.part({ p: [0, o.h, 0], r: o.aim }, () => {
      // Лира, которой прожектор держится за стойку.
      rig.add(ring(0.42 * s, 0.04 * s, 14, 6, Math.PI), C.ink, { r: [0, 0, Math.PI], rough: 0.4 });
      rig.add(puck(0.075 * s, 0.96 * s, 0.02, 10), C.sun, { r: [0, Math.PI / 2, 0], rough: 0.4 });
      rig.at({ r: [Math.PI / 2, 0, 0] }, () => {
        rig.add(
          loft([[-0.42 * s, 0], [-0.42 * s, 0.13 * s], [-0.36 * s, 0.22 * s], [-0.2 * s, 0.3 * s], [0.16 * s, 0.34 * s], [0.2 * s, 0.39 * s], [0.3 * s, 0.39 * s], [0.3 * s, 0.32 * s], [0.22 * s, 0.3 * s]], 20),
          o.color,
          { dark: 0.12, rough: 0.35 }
        );
        for (let i = 0; i < 3; i++) rig.add(loft([[0, 0.3 * s], [0, (0.335 - i * 0.012) * s], [0.035 * s, (0.335 - i * 0.012) * s], [0.035 * s, 0.3 * s]], 18), C.ink, { p: [0, (-0.08 - i * 0.09) * s, 0] });
      });
      rig.add(puck(0.31 * s, 0.04, 0.01, 20), light, { p: [0, 0, 0.23 * s], glow: 1.5, rough: 0.2, dark: 0 });
      // Шторки.
      for (const side of [1, -1]) rig.at({ r: [-0.55 * side, 0, 0], p: [0, 0.35 * side * s, 0.3 * s] }, () => rig.add(rbox(0.56 * s, 0.03, 0.32 * s, 0.012), C.ink, { p: [0, -0.015, 0.16 * s], rough: 0.5 }));
      rig.halo([0, 0, 0.3 * s], 0.85 * s, light, 0.75);
      if (o.beam) rig.beam(0.3 * s, o.spread ?? 1.1, o.beam, light, o.alpha ?? 0.42, { p: [0, 0, 0.26 * s] });
    });
  });
  return head;
}

/** Киношная бобина лицом к +Z, центр — в начале координат. */
export function reel(rig: Rig, r: number, color: string, film = C.ink as string, d = 0.2, o: Place = {}): void {
  rig.at(o, () => {
    // Окна бобины — тёмные кружки на диске: настоящие дырки стоят вчетверо дороже.
    for (const q of [-1, 1]) {
      rig.add(puck(r, d * 0.24, 0.018, 16), color, { p: [0, 0, q * d * 0.42], dark: 0.1, rough: 0.35 });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        rig.add(dot(r * 0.22, 8, q < 0), film, { p: [Math.cos(a) * r * 0.57, Math.sin(a) * r * 0.57, q * d * 0.545], dark: 0, rough: 0.3 });
      }
    }
    rig.add(loft([[-d * 0.35, r * 0.84], [d * 0.35, r * 0.84]], 18), film, { r: [Math.PI / 2, 0, 0], rough: 0.3, dark: 0 });
    rig.add(puck(r * 0.17, d * 1.35, 0.02, 10), C.white, { rough: 0.35 });
  });
}

/** Кинокамера: корпус, объектив к +Z, две бобины-«уха» (крутятся), красный глазок. */
export function movieCamera(rig: Rig, color: string, s = 1): { reels: THREE.Bone[] } {
  const reels: THREE.Bone[] = [];
  rig.at({ s }, () => {
    rig.add(rbox(0.62, 0.6, 0.98, 0.1, 2), color, { p: [0, -0.3, 0], dark: 0.16, rough: 0.4 });
    rig.add(rbox(0.66, 0.12, 0.72, 0.05), C.ink, { p: [0, -0.1, -0.06], rough: 0.5 });
    // Объектив с блендой.
    rig.at({ p: [0, 0.02, 0.48], r: [Math.PI / 2, 0, 0] }, () => {
      rig.add(loft([[0, 0.25], [0.12, 0.25], [0.14, 0.21], [0.3, 0.21], [0.32, 0.27], [0.46, 0.3], [0.48, 0.28], [0.4, 0.2]], 20), C.ink, { dark: 0, rough: 0.35 });
      rig.add(loft([[0.17, 0.215], [0.17, 0.235], [0.23, 0.235], [0.23, 0.215]], 20), C.sun, { dark: 0, rough: 0.35 });
    });
    rig.add(puck(0.2, 0.06, 0.03, 18), "#5B8DF0", { p: [0, 0.02, 0.86], rough: 0.08, top: "#BFE3FF", dark: 0 });
    rig.add(ball(0.045, 8, 6), C.white, { p: [-0.07, 0.1, 0.9], glow: 0.6, dark: 0 });
    // Видоискатель и ручка.
    rig.add(rbox(0.2, 0.18, 0.36, 0.05), C.ink, { p: [-0.36, 0.1, -0.34], rough: 0.4 });
    rig.add(puck(0.09, 0.1, 0.02, 12), C.coral, { p: [-0.36, 0.19, -0.54], rough: 0.4 });
    rig.add(ball(0.05, 8, 6), "#FF3B4E", { p: [0.2, 0.2, 0.5], glow: 1.6, blink: 0.5, dark: 0 });
    rig.halo([0.2, 0.2, 0.55], 0.22, "#FF4A5C", 0.8, 0.5);
    for (const [z, r] of [[-0.27, 0.34], [0.3, 0.29]] as const)
      reels.push(rig.part({ p: [0, 0.3 + r * 0.92, z], r: [0, Math.PI / 2, 0] }, () => reel(rig, r, color === C.white ? C.coral : C.white, C.ink, 0.2)));
  });
  return { reels };
}

/** Большая хлопушка, стоит на полу лицом к +Z; возвращает верхнюю планку. */
export function clapperboard(rig: Rig, w: number, color: string, stripe: string = C.ink): THREE.Bone {
  const h = w * 0.68;
  const d = 0.16;
  rig.add(rbox(w, h, d, 0.06, 2), color, { dark: 0.14, rough: 0.55 });
  rig.add(rbox(w * 0.88, h * 0.76, 0.04, 0.02), C.ink, { p: [0, h * 0.12, d * 0.42], rough: 0.8, dark: 0 });
  // Меловые строчки вместо текста: шрифты в мир не возим.
  const chalk = { dark: 0, rough: 0.9 };
  const line = (x: number, y: number, l: number, c: string = C.cream) => rig.add(tag(l, 0.035 * w, 0.02, 0.005), c, { p: [x, y + 0.0175 * w, d * 0.42 + 0.02], ...chalk });
  line(-w * 0.2, h * 0.7, w * 0.34);
  line(w * 0.2, h * 0.7, w * 0.22, C.sun);
  line(0, h * 0.52, w * 0.74, C.inkSoft);
  line(-w * 0.27, h * 0.33, w * 0.18);
  line(0.0, h * 0.33, w * 0.16, C.coral);
  line(w * 0.25, h * 0.33, w * 0.2);
  line(-w * 0.14, h * 0.2, w * 0.44, C.inkSoft);
  const bar = (dir: number) => {
    const t = w * 0.135;
    rig.add(rbox(w, t, d * 1.05, 0.035), C.white, { p: [w / 2, 0, 0], dark: 0.05 });
    for (let i = 0; i < 5; i++) {
      const x = w * (0.1 + i * 0.2);
      rig.add(plank([x - dir * w * 0.045, 0.004, 0], [x + dir * w * 0.045, t - 0.004, 0], w * 0.085, d * 1.1, 0.008), stripe, { dark: 0 });
    }
  };
  rig.at({ p: [-w / 2, h + 0.01, 0] }, () => bar(1));
  rig.add(puck(w * 0.05, d * 1.5, 0.02, 12), C.sun, { p: [-w * 0.44, h + w * 0.14, 0], rough: 0.3 });
  return rig.part({ p: [-w / 2, h + w * 0.15, 0] }, () => bar(-1));
}

/** Гирлянда: провод с лампочками от точки к точке. */
export function garland(rig: Rig, a: V3, b: V3, sag: number, n: number, colors: readonly string[], r = 0.055): void {
  const at = (f: number): V3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - Math.sin(f * Math.PI) * sag, a[2] + (b[2] - a[2]) * f];
  rig.add(cord([0, 0.2, 0.4, 0.6, 0.8, 1].map(at), 0.016, 16, 4), C.ink, { dark: 0 });
  for (let i = 0; i < n; i++) {
    const p = at((i + 0.5) / n);
    const c = colors[i % colors.length];
    rig.add(cyl(0.028, 0.028, 0.05, 0.01, 6), C.ink, { p: [p[0], p[1] - 0.05, p[2]] });
    rig.add(bulb(r), c, { p: [p[0], p[1] - 0.05 - r * 0.8, p[2]], glow: 1.3, blink: 0.05 + (i % 6) / 6, dark: 0, rough: 0.3 });
    rig.halo([p[0], p[1] - 0.05 - r, p[2]], r * 4.2, c, 0.55, 0.05 + (i % 6) / 6);
  }
}

/** Картонная звезда. */
export function star(rig: Rig, r: number, color: string, o: Place & { glow?: number; d?: number; edge?: string } = {}): void {
  if (o.edge) rig.add(cut(starShape(r * 1.16), (o.d ?? 0.1) * 0.7, 0.02, 1), o.edge, { ...o, p: [(o.p ?? [0, 0, 0])[0], (o.p ?? [0, 0, 0])[1], (o.p ?? [0, 0, 0])[2] - (o.d ?? 0.1) * 0.4], glow: 0 });
  rig.add(cut(starShape(r), o.d ?? 0.1, 0.03, r < 0.25 ? 1 : 2), color, { ...o, dark: 0.06, rough: 0.4 });
}

export { TAU };
