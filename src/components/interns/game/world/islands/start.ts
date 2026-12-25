import type * as THREE from "three";
import type { Rig } from "./rig";
import { ball, blob, chip, bulb, cord, cut, cyl, loft, plank, puck, rbox, rectShape, ring, rod, starShape, wob } from "./shapes";
import { C, bush, garland, platform, star, tapeMark } from "./props";
import { rest, type StageSet } from "./stage";

/** Старт: вагончик-гримёрка, зеркало с лампочками, вешалка. Дуга слева у края свободна — там кубки. */
export function buildStart(rig: Rig): StageSet {
  platform(rig, { seed: 1.3, top: "#8E86D6", rim: "#6A63CF", edge: "#F2D3A9", layers: ["#7A73DA", "#655EC6", "#544DB2", "#463F9C", "#393384"] });
  // Дощатый настил: доски повторяют край площадки.
  for (let i = 0; i < 9; i++) {
    const z = -3.05 + i * 0.76;
    const half = Math.sqrt(Math.max(0.2, 3.42 * 3.42 - z * z)) * (1 + wob(i * 1.9, 2, 0.05));
    const tone = ["#F0BE8B", "#E8B07A", "#F4C797"][i % 3];
    rig.add(chip(half * 2, 0.07, 0.7, 0.025), tone, { p: [wob(i, 5, 0.14), -0.035, z], dark: 0.1, rough: 0.8, noise: 0.03 });
    for (const s of [-1, 1]) rig.add(chip(0.07, 0.02, 0.07, 0.015), C.woodDark, { p: [s * (half - 0.22), 0.026, z], dark: 0 });
  }
  tapeMark(rig, [0, 0.032, 1.5], "#FFFDF6");
  rig.endFloor();
  const Y = 0.035;

  rig.veilOn();
  // ---------------- вагончик ----------------
  rig.ao(-0.3, -1.35, 2.3, 1.25, 0.55, 0, Y + 0.006);
  const van = rig.part({ p: [-0.3, Y, -1.4], r: [0, 0.1, 0] }, () => {
    // Корпус «буханкой»: две половины цвета, стык под молдингом.
    rig.add(rbox(3.7, 1.95, 1.75, 0.42, 3), "#FF7A66", { p: [0, 0.34, 0], dark: 0.12, rough: 0.35 });
    rig.add(rbox(3.74, 1.1, 1.79, 0.42, 3), C.cream, { p: [0, 1.22, 0], dark: 0.04, rough: 0.35 });
    rig.add(rbox(3.8, 0.09, 1.85, 0.04), C.white, { p: [0, 1.17, 0], dark: 0, rough: 0.3 });
    rig.add(rbox(3.4, 0.16, 1.5, 0.05), C.ink, { p: [0, 0.24, 0], rough: 0.7 });
    // Колесо под крылом, упор, дышло.
    for (const x of [-0.78]) {
      rig.add(cut(rectShape(1.0, 0.72, 0.34), 0.12, 0.03, 6), C.white, { p: [x, 0.5, 0.86], rough: 0.35 });
      rig.add(puck(0.37, 0.24, 0.05, 20), C.ink, { p: [x, 0.37, 0.88], rough: 0.7, dark: 0 });
      rig.add(puck(0.2, 0.28, 0.03, 16), C.sun, { p: [x, 0.37, 0.89], rough: 0.3 });
      rig.add(ball(0.07, 8, 6), C.white, { p: [x, 0.37, 1.04] });
    }
    rig.add(rod([-1.8, 0.38, 0], [-2.2, 0.3, 0], 0.05), C.grey, { rough: 0.3 });
    rig.add(rod([-2.1, 0, 0], [-2.1, 0.5, 0], 0.045), C.grey, { rough: 0.3 });
    rig.add(cyl(0.12, 0.09, 0.05, 0.015, 10), C.ink, { p: [-2.1, 0, 0] });
    // Дверь со звездой.
    rig.at({ p: [0.98, 0, 0.9] }, () => {
      rig.add(cut(rectShape(0.88, 1.52, 0.2), 0.08, 0.025, 5), C.white, { p: [0, 1.18, 0] });
      rig.add(cut(rectShape(0.74, 1.38, 0.15), 0.08, 0.025, 5), "#5B57C9", { p: [0, 1.18, 0.035], dark: 0.16, rough: 0.4 });
      star(rig, 0.24, C.sun, { p: [0, 1.46, 0.1], d: 0.07, glow: 0.35 });
      rig.add(rbox(0.42, 0.06, 0.04, 0.02), "#837FE0", { p: [0, 0.92, 0.08] });
      rig.add(rbox(0.42, 0.06, 0.04, 0.02), "#837FE0", { p: [0, 0.78, 0.08] });
      rig.add(ball(0.055, 8, 6), C.sun, { p: [0.27, 1.1, 0.11], rough: 0.25 });
      // Ступеньки.
      rig.add(rbox(0.92, 0.17, 0.62, 0.04), C.wood, { p: [0, 0, 0.36], rough: 0.8 });
      rig.add(rbox(0.86, 0.17, 0.34, 0.04), "#F4C797", { p: [0, 0.17, 0.2], rough: 0.8 });
    });
    // Окно: тёплый свет, шторки, козырёк-маркиза.
    rig.at({ p: [-0.62, 1.52, 0.89] }, () => {
      rig.add(cut(rectShape(1.5, 0.82, 0.2), 0.09, 0.03, 5), C.white, {});
      rig.add(cut(rectShape(1.32, 0.64, 0.14), 0.06, 0.01, 5), "#FFD88A", { p: [0, 0, 0.03], glow: 0.55, dark: 0.1, rough: 0.3 });
      for (const s of [-1, 1]) rig.add(cut(rectShape(0.3, 0.62, 0.1), 0.05, 0.015, 4), C.coral, { p: [s * 0.5, 0, 0.055], r: [0, 0, s * 0.06] });
      rig.add(rbox(1.4, 0.05, 0.05, 0.015), C.white, { p: [0, -0.02, 0.06] });
      // Ящик с цветами.
      rig.add(rbox(1.36, 0.18, 0.22, 0.04), C.wood, { p: [0, -0.56, 0.12], rough: 0.8 });
      for (let i = 0; i < 6; i++) {
        rig.add(blob(0.12, i, 0.08, 0.9, 7, 5), C.mint, { p: [-0.52 + i * 0.21, -0.36, 0.13], top: "#8BE3A5" });
        rig.add(bulb(0.055), [C.sun, C.pink, C.white][i % 3], { p: [-0.52 + i * 0.21, -0.26 + (i % 2) * 0.05, 0.2], dark: 0 });
      }
    });
    rig.at({ p: [-0.62, 2.12, 0.86], r: [0.5, 0, 0] }, () => {
      for (let i = 0; i < 8; i++) {
        const c = i % 2 ? C.white : C.coral;
        const x = -0.84 + i * 0.24;
        rig.add(chip(0.242, 0.05, 0.62, 0.012), c, { p: [x, 0, 0.3], dark: 0 });
        rig.add(puck(0.121, 0.05, 0.012, 12), c, { p: [x, -0.02, 0.6], dark: 0 });
      }
    });
    // Крыша: люк, труба, вывеска-звезда с лампочками.
    rig.add(rbox(0.7, 0.14, 0.6, 0.05), C.grey, { p: [-1.1, 2.3, -0.1], rough: 0.35 });
    rig.add(cyl(0.09, 0.09, 0.3, 0.02, 10), C.grey, { p: [-0.35, 2.26, -0.35], rough: 0.35 });
    rig.add(cyl(0.15, 0.06, 0.1, 0.02, 10), C.ink, { p: [-0.35, 2.56, -0.35] });
  });
  const sign = rig.part({ p: [0.67, 2.33, -1.45], r: [0, 0.1, 0] }, () => {
    for (const x of [-0.3, 0.3]) rig.add(rod([x, 0, 0], [x * 0.7, 0.5, 0], 0.045), C.ink, {});
    rig.at({ p: [0, 1.0, 0], r: [0, 0, 0.1] }, () => {
      rig.add(cut(starShape(1.0, 0.56), 0.2, 0.05, 5), C.coral, { p: [0, 0, -0.03], rough: 0.4, dark: 0.12 });
      rig.add(cut(starShape(0.76, 0.42), 0.12, 0.04, 5), C.sun, { p: [0, 0, 0.1], rough: 0.35, glow: 0.28, dark: 0.05 });
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
        const r = i % 2 ? 0.5 : 0.82;
        rig.add(bulb(0.062), "#FFF3C4", { p: [Math.cos(a) * r, Math.sin(a) * r, 0.12], glow: 1.4, blink: 0.1 + i / 10, dark: 0 });
        rig.halo([Math.cos(a) * r, Math.sin(a) * r, 0.14], 0.27, "#FFC95E", 0.65, 0.1 + i / 10);
      }
    });
  });

  // ---------------- гримёрный столик ----------------
  rig.ao(2.4, -0.62, 0.95, 0.62, 0.45, -0.5, Y + 0.006);
  rig.part({ p: [2.4, Y, -0.7], r: [0, -0.5, 0] }, () => {
    rig.add(rbox(1.3, 0.1, 0.62, 0.04), C.white, { p: [0, 0.74, 0], rough: 0.35 });
    rig.add(rbox(1.16, 0.24, 0.5, 0.04), C.pink, { p: [0, 0.52, 0], rough: 0.5 });
    for (const x of [-0.29, 0.29]) {
      rig.add(rbox(0.5, 0.16, 0.03, 0.012), "#F793C8", { p: [x, 0.56, 0.255] });
      rig.add(ball(0.035, 7, 5), C.sun, { p: [x, 0.64, 0.29], rough: 0.25 });
    }
    for (const x of [-0.52, 0.52]) for (const z of [-0.18, 0.18]) rig.add(rod([x * 0.92, 0.54, z], [x, 0, z * 1.2], 0.05, 0.03), C.white, {});
    // Зеркало с лампочками по кругу.
    rig.at({ p: [0, 1.5, -0.2] }, () => {
      rig.add(cut(rectShape(1.36, 1.34, 0.34), 0.14, 0.04, 6), C.white, { rough: 0.35 });
      rig.add(cut(rectShape(0.92, 0.9, 0.2), 0.04, 0.01, 6), "#8FD0FF", { p: [0, 0, 0.075], top: "#DDF3FF", rough: 0.08, dark: 0.1 });
      for (const [x, w] of [[-0.12, 0.09], [0.06, 0.05]] as const) rig.add(plank([x - 0.12, -0.26, 0.1], [x + 0.2, 0.3, 0.1], w, 0.008, 0.002), C.white, { dark: 0, rough: 0.2 });
      const spots: Array<[number, number]> = [[-0.56, -0.4], [-0.56, 0], [-0.56, 0.4], [-0.28, 0.555], [0, 0.555], [0.28, 0.555], [0.56, 0.4], [0.56, 0], [0.56, -0.4]];
      spots.forEach(([x, y], i) => {
        rig.add(bulb(0.082), "#FFF0BE", { p: [x, y, 0.11], glow: 1.5, blink: 0, dark: 0 });
        rig.halo([x, y, 0.13], 0.3, "#FFD98A", 0.6, i % 4 === 2 ? 0.4 : 0);
      });
    });
    // Баночки, кисти, пудра.
    rig.add(cyl(0.09, 0.09, 0.16, 0.02, 10), "#7F60E8", { p: [-0.45, 0.84, 0.1], rough: 0.3 });
    for (const [a, c] of [[-0.25, C.coral], [0.05, C.sun], [0.3, C.mint]] as const) {
      rig.add(rod([-0.45, 0.95, 0.1], [-0.45 + a * 0.4, 1.24, 0.12], 0.014), C.woodDark, {});
      rig.add(ball(0.045, 7, 5), c, { p: [-0.45 + a * 0.42, 1.27, 0.12] });
    }
    rig.add(cyl(0.12, 0.12, 0.07, 0.02, 12), C.sun, { p: [0.12, 0.84, 0.14], rough: 0.3 });
    rig.add(ball(0.09, 9, 6), "#FFC1DD", { p: [0.12, 0.94, 0.14] });
    rig.add(cyl(0.05, 0.05, 0.16, 0.015, 9), C.ink, { p: [0.42, 0.84, 0.12], rough: 0.3 });
    rig.add(cyl(0.034, 0.024, 0.09, 0.01, 8), C.red, { p: [0.42, 0.99, 0.12], rough: 0.3 });
  });
  rig.veilOff();
  // Пуфик.
  rig.ao(1.86, 0.28, 0.42, 0.42, 0.4, 0, Y + 0.006);
  rig.part({ p: [1.86, Y, 0.26] }, () => {
    rig.add(cyl(0.3, 0.32, 0.36, 0.08, 16), C.coral, { rough: 0.7 });
    rig.add(cyl(0.33, 0.31, 0.14, 0.06, 16), "#FF9A86", { p: [0, 0.34, 0], rough: 0.7 });
    rig.add(ball(0.05, 8, 6), C.sun, { p: [0, 0.48, 0] });
  });

  // ---------------- вешалка с костюмами ----------------
  rig.ao(-2.3, 0.22, 0.42, 0.78, 0.42, -0.7, Y + 0.006);
  rig.part({ p: [-2.3, Y, 0.2], r: [0, 0.85, 0] }, () => {
    for (const x of [-0.6, 0.6]) {
      rig.add(rod([x, 0.08, 0], [x, 1.62, 0], 0.04), C.white, { rough: 0.3 });
      rig.add(rod([x, 0.09, -0.32], [x, 0.09, 0.32], 0.04), C.white, { rough: 0.3 });
      for (const z of [-0.3, 0.3]) rig.add(ball(0.07, 8, 6), C.ink, { p: [x, 0.06, z] });
    }
    rig.add(rod([-0.66, 1.6, 0], [0.66, 1.6, 0], 0.04), C.white, { rough: 0.3 });
  });
  const clothes: THREE.Bone[] = [];
  const coats: Array<[number, string, string]> = [[-0.36, "#E8344F", C.sun], [0, "#3E8BF2", C.white], [0.36, "#35C796", C.cream]];
  rig.at({ p: [-2.3, Y, 0.2], r: [0, 0.85, 0] }, () => {
    for (const [i, [x, main, trim]] of coats.entries())
      clothes.push(
        rig.part({ p: [x, 1.6, 0], r: [0, 1.15 + (i % 2) * 0.2, 0] }, () => {
          rig.add(ring(0.05, 0.014, 10, 5, Math.PI * 1.4), C.ink, { p: [0, 0.0, 0], r: [0, 0, -0.6] });
          rig.add(loft([[-1.06, 0], [-1.06, 0.3], [-1.0, 0.32], [-0.55, 0.23], [-0.3, 0.24], [-0.16, 0.2], [-0.07, 0.08], [-0.05, 0]], 16, (a, r) => (r < 4 ? 1 + 0.08 * Math.sin(a * 6) : 1)), main, { s: [1, 1, 0.42], dark: 0.24, rough: 0.8 });
          rig.add(loft([[-1.07, 0.3], [-1.05, 0.335], [-0.96, 0.325], [-0.95, 0.3]], 16, (a) => 1 + 0.08 * Math.sin(a * 6)), trim, { s: [1, 1, 0.42], dark: 0, rough: 0.8 });
          for (const s of [-1, 1]) rig.add(rod([s * 0.17, -0.18, 0], [s * 0.3, -0.62, 0.02], 0.075, 0.085, 8), main, { dark: 0.2, rough: 0.8 });
          if (i % 2 === 0) star(rig, 0.1, trim, { p: [0, -0.4, 0.115], d: 0.03 });
          else for (const y of [-0.3, -0.45, -0.6]) rig.add(ball(0.03, 6, 4), trim, { p: [0, y, 0.115], dark: 0 });
        })
      );
  });

  bush(rig, [-1.7, Y, -2.75], 0.42, 3, "#2FA97F", "#93E3AE", C.pink);
  bush(rig, [2.55, Y, -2.15], 0.46, 7, "#2FA97F", "#93E3AE", C.white);
  // Гирлянда от крыши до столба.
  rig.part({ p: [3.2, Y, -0.45] }, () => {
    rig.add(rod([0, 0, 0], [0, 2.75, 0], 0.06, 0.045), C.white, { rough: 0.4 });
    rig.add(ball(0.1, 9, 6), C.sun, { p: [0, 2.8, 0], rough: 0.3 });
    rig.add(cyl(0.2, 0.16, 0.08, 0.02, 12), C.ink, {});
  });
  garland(rig, [1.42, 2.3, -0.5], [3.2, 2.76, -0.45], 0.36, 6, ["#FFD98A", "#FF9C8A", "#9FE8C4", "#B9A9FF"], 0.065);
  garland(rig, [-1.98, 2.3, -0.18], [1.42, 2.3, -0.5], 0.16, 9, ["#FFD98A", "#FF9C8A", "#9FE8C4", "#B9A9FF"], 0.06);
  rig.add(cord([[-2.6, Y + 0.03, -1.0], [-2.9, Y + 0.03, -1.6], [-2.5, Y + 0.03, -2.3], [-1.6, Y + 0.03, -2.6]], 0.03, 16, 5), C.ink, { dark: 0 });

  const s0 = rest(sign);
  const v0 = rest(van);
  return {
    stand: [0, Y + 0.01, 1.5],
    label: [0, 4.75, -0.8],
    tick(t, k) {
      s0.b.rotation.z = s0.r.z + Math.sin(t * 1.1) * 0.035 * k;
      // Вагончик чуть покачивается: внутри кто-то готовится.
      v0.b.rotation.z = v0.r.z + Math.max(0, Math.sin(t * 0.7)) * Math.sin(t * 9) * 0.004 * k;
      clothes.forEach((b, i) => {
        b.rotation.z = Math.sin(t * 1.6 + i * 1.1) * 0.07 * k;
      });
    },
  };
}
