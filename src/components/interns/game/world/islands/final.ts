import * as THREE from "three";
import type { Rig } from "./rig";
import { ball, blob, bulb, chip, cord, cut, cyl, loft, plank, puck, rbox, rectShape, ring, rod, tag, type V3 } from "./shapes";
import { C, platform, reel, star } from "./props";
import { rest, type StageSet } from "./stage";

type P2 = readonly [number, number];

/** Буквы вывески — рейками: шрифтов в мире нет. Клетка 1 × 1,3, начало слева снизу. */
const LETTERS: Record<"N" | "O" | "V" | "A", ReadonlyArray<readonly [P2, P2]>> = {
  N: [[[0.1, 0], [0.1, 1.3]], [[0.1, 1.3], [0.86, 0]], [[0.86, 0], [0.86, 1.3]]],
  O: [],
  V: [[[0.02, 1.3], [0.48, 0]], [[0.48, 0], [0.94, 1.3]]],
  A: [[[0.02, 0], [0.48, 1.3]], [[0.48, 1.3], [0.94, 0]], [[0.22, 0.42], [0.74, 0.42]]],
};

/** Премьера: кинотеатр с вывеской NOVA, красная дорожка и двери, за которыми свет. */
export function buildFinal(rig: Rig): StageSet {
  platform(rig, { seed: 9.4, top: "#5B3A94", rim: "#FFC234", edge: "#FFD98A", layers: ["#D92B46", "#B8233F", "#961D3B", "#741938", "#521534"] });
  // Плиты площади: кольца вокруг центра, без тех, что под дорожкой и зданием.
  for (let r = 1; r < 5; r++) {
    const d = 0.62 + r * 0.62;
    const m = Math.round(d * 5.2);
    for (let i = 0; i < m; i++) {
      const a = ((i + (r % 2) * 0.5) / m) * Math.PI * 2;
      const x = Math.sin(a) * d;
      const z = Math.cos(a) * d;
      if (z < -1.0 || (Math.abs(x) < 0.55 && z > 0)) continue;
      rig.add(chip(((Math.PI * 2 * d) / m) * 0.94, 0.022, 0.58, 0.012), ["#6D49AB", "#7650B6", "#6A45A6"][(i * 2 + r) % 3], { p: [x, 0, z], r: [0, a, 0], dark: 0, rough: 0.45 });
    }
  }
  // Красная дорожка с золотым кантом и бахромой.
  rig.add(chip(1.56, 0.06, 4.5, 0.02), C.sun, { p: [0, 0, 1.42], dark: 0, rough: 0.5 });
  rig.add(chip(1.38, 0.075, 4.4, 0.02), "#E8233F", { p: [0, 0, 1.42], dark: 0, rough: 0.9 });
  for (let i = 0; i < 9; i++) rig.add(chip(0.1, 0.05, 0.12, 0.015), C.sun, { p: [-0.68 + i * 0.17, 0, 3.7], dark: 0 });
  rig.at({ p: [0, 0.078, 1.5], r: [-Math.PI / 2, 0, 0] }, () => star(rig, 0.36, C.sun, { d: 0.02 }));
  // Звёзды в плитах, как на аллее славы.
  for (const [x, z, t] of [[-1.35, 2.55, 0.2], [1.35, 2.55, -0.2], [-1.4, 0.95, -0.1], [1.4, 0.95, 0.1]] as const) rig.at({ p: [x, 0.03, z], r: [-Math.PI / 2, 0, t] }, () => star(rig, 0.24, C.sun, { d: 0.03 }));
  rig.endFloor();

  const ZF = -1.15; // плоскость фасада
  rig.ao(0, -1.55, 3.4, 1.3, 0.6);
  let gateL!: THREE.Bone;
  let gateR!: THREE.Bone;
  let glow!: THREE.Bone;
  rig.veilOn();
  rig.part({ p: [0, 0, 0] }, () => {
    // ---------------- здание ----------------
    const wall = "#7A3FB0";
    const wallDark = "#5F2F92";
    // Боковые крылья ступенями — ар-деко.
    for (const s of [-1, 1]) {
      rig.add(rbox(1.62, 2.35, 1.7, 0.1, 2), wall, { p: [s * 1.95, 0, ZF - 0.85], dark: 0.2, rough: 0.55 });
      rig.add(rbox(1.72, 0.16, 1.8, 0.06), C.sun, { p: [s * 1.95, 2.32, ZF - 0.85], rough: 0.35 });
      rig.add(rbox(0.86, 0.42, 1.4, 0.08), wallDark, { p: [s * 1.6, 2.46, ZF - 0.85] });
      rig.add(rbox(1.74, 0.24, 1.82, 0.05), "#FFD98A", { p: [s * 1.95, 0, ZF - 0.85], rough: 0.5 });
      // Пилястры.
      for (const x of [1.26, 2.66]) rig.add(rbox(0.14, 2.1, 0.12, 0.04), "#A565DC", { p: [s * x, 0.24, ZF + 0.03], rough: 0.4 });
      // Афиша в рамке с лампочками.
      rig.at({ p: [s * 1.96, 1.24, ZF + 0.03] }, () => {
        rig.add(cut(rectShape(0.98, 1.36, 0.1), 0.1, 0.03, 5), C.sun, { rough: 0.35 });
        rig.add(cut(rectShape(0.8, 1.18, 0.05), 0.06, 0.01, 4), s < 0 ? "#2C2F86" : "#FF9A6E", { p: [0, 0, 0.035], top: s < 0 ? "#7A5BC7" : "#F9D27C", glow: 0.4, dark: 0 });
        if (s < 0) {
          rig.at({ p: [0, -0.06, 0.075], r: [0, 0, -0.35], s: 0.36 }, () => {
            rig.add(loft([[-0.8, 0], [-0.8, 0.3], [0, 0.46], [0.6, 0.3], [0.95, 0]], 14), C.white, { s: [1, 1, 0.2], glow: 0.25 });
            rig.add(loft([[0.55, 0.33], [0.62, 0.33], [0.98, 0.02], [0.99, 0]], 14), C.red, { s: [1, 1, 0.24], glow: 0.2 });
            rig.add(puck(0.17, 0.3, 0.02, 12), "#6FC8FF", { p: [0, 0.1, 0], glow: 0.4 });
            for (const q of [-1, 1]) rig.add(plank([q * 0.3, -0.35, 0], [q * 0.62, -0.95, 0], 0.26, 0.12), C.red, { glow: 0.2 });
          });
          for (const [x, y, r] of [[0.24, 0.42, 0.07], [-0.27, 0.36, 0.05], [0.27, -0.36, 0.05]] as const) star(rig, r, C.sun, { p: [x, y, 0.075], d: 0.02, glow: 0.7 });
        } else {
          rig.add(puck(0.22, 0.02, 0.004, 20), "#FFF3B8", { p: [0, 0.14, 0.07], glow: 0.7, dark: 0 });
          for (const [x, h, c] of [[-0.2, 0.5, "#C9356B"], [0.16, 0.4, "#8A2A6B"]] as const) rig.add(cut(hillShape(0.72, h), 0.02, 0.004, 6), c, { p: [x * 0.4, -0.56, 0.08 + x * 0.03], dark: 0, glow: 0.2 });
          rig.at({ p: [-0.02, -0.12, 0.11], r: [0, 0, 0.05], s: 0.42 }, () => {
            rig.add(rbox(0.62, 0.46, 0.05, 0.05), C.ink, { p: [0, -0.23, 0] });
            for (const [x, r] of [[-0.16, 0.18], [0.18, 0.15]] as const) rig.add(puck(r, 0.05, 0.01, 14), C.ink, { p: [x, 0.35, 0] });
            rig.add(puck(0.13, 0.08, 0.01, 14), C.white, {});
          });
        }
        for (let i = 0; i < 6; i++) for (const q of [-1, 1]) rig.add(bulb(0.036), "#FFF0BE", { p: [q * 0.445, -0.58 + i * 0.232, 0.06], glow: 1.4, blink: 0.05 + i / 6, dark: 0 });
      });
    }
    // Центральная башня.
    rig.add(rbox(2.36, 0.9, 1.5, 0.08), wallDark, { p: [0, 2.28, ZF - 0.75], rough: 0.55 });
    rig.add(rbox(2.5, 0.14, 1.6, 0.05), C.sun, { p: [0, 3.14, ZF - 0.75], rough: 0.35 });
    for (let i = 0; i < 7; i++) rig.add(rbox(0.13, 0.78, 0.1, 0.04), i % 2 ? "#A565DC" : "#C98BF2", { p: [-1.02 + i * 0.34, 2.36, ZF + 0.02], rough: 0.4 });
    for (const s of [-1, 1]) {
      rig.add(rbox(0.3, 2.3, 1.5, 0.05), wallDark, { p: [s * 1.02, 0, ZF - 0.75], rough: 0.55 });
      rig.add(cyl(0.13, 0.13, 1.92, 0.03, 14), C.sun, { p: [s * 0.98, 0.08, ZF + 0.12], rough: 0.3 });
      rig.add(cyl(0.2, 0.17, 0.12, 0.03, 14), "#FFE7A8", { p: [s * 0.98, 0, ZF + 0.12] });
      rig.add(cyl(0.15, 0.21, 0.12, 0.03, 14), "#FFE7A8", { p: [s * 0.98, 1.96, ZF + 0.12] });
    }

    // ---------------- вход ----------------
    rig.add(rbox(1.86, 2.1, 0.08, 0.02), "#FFB84D", { p: [0, 0.02, ZF - 1.35], glow: 1.1, dark: 0.2, top: "#FFE9A8" });
    rig.add(rbox(1.86, 0.06, 1.3, 0.02), "#C81C36", { p: [0, 0.02, ZF - 0.7], glow: 0.25, dark: 0 });
    // Внутри виден зал: экран и ряды спинок.
    rig.add(cut(rectShape(1.15, 0.72, 0.05), 0.05, 0.01, 4), "#FFFDF0", { p: [0, 1.38, ZF - 1.28], glow: 1.4, dark: 0 });
    for (let r = 0; r < 2; r++) for (let i = 0; i < 4 + r; i++) rig.add(rbox(0.26, 0.36, 0.1, 0.06), "#A81631", { p: [(i - (3 + r) / 2) * 0.32, 0.08 - r * 0.0, ZF - 1.02 + r * 0.3], glow: 0.15 });
    rig.add(rbox(2.0, 0.14, 0.18, 0.04), C.sun, { p: [0, 2.06, ZF + 0.02], rough: 0.35 });
    const door = (s: number) =>
      rig.part({ p: [s * 0.87, 0.08, ZF + 0.02] }, () => {
        rig.at({ p: [-s * 0.43, 0, 0] }, () => {
          rig.add(rbox(0.85, 1.96, 0.11, 0.035), "#D92B46", { rough: 0.4, dark: 0.16 });
          rig.add(cut(rectShape(0.6, 0.84, 0.28), 0.05, 0.015, 8), C.sun, { p: [0, 1.36, 0.045], rough: 0.3 });
          rig.add(cut(rectShape(0.5, 0.74, 0.23), 0.05, 0.01, 8), "#FFD27A", { p: [0, 1.36, 0.055], glow: 0.75, rough: 0.2, dark: 0.1 });
          rig.add(rbox(0.035, 0.74, 0.03, 0.01), C.sun, { p: [0, 0.99, 0.085], rough: 0.3 });
          rig.add(rbox(0.5, 0.035, 0.03, 0.01), C.sun, { p: [0, 1.33, 0.085], rough: 0.3 });
          rig.add(cut(rectShape(0.6, 0.5, 0.1), 0.05, 0.02, 5), "#F0455C", { p: [0, 0.45, 0.045] });
          rig.add(rod([-s * 0.32, 0.68, 0.12], [-s * 0.32, 1.12, 0.12], 0.032), "#FFE7A8", { rough: 0.2 });
          star(rig, 0.13, C.sun, { p: [0, 0.45, 0.09], d: 0.03 });
        });
      });
    gateL = door(-1);
    gateR = door(1);
    // Свет из дверей: растёт вместе с тем, как они открываются.
    glow = rig.part({ p: [0, 0.95, ZF + 0.02] }, () => {
      rig.beam(0.8, 1.0, 2.3, "#FFC766", 0.2, { s: [1, 1.05, 1] });
      rig.halo([0, 0.1, 0.1], 1.7, "#FFB84D", 0.5);
    });

    // ---------------- козырёк ----------------
    rig.part({ p: [0, 2.18, ZF] }, () => {
      const deck = new THREE.Shape();
      deck.moveTo(-1.75, 0);
      deck.lineTo(1.75, 0);
      deck.lineTo(1.42, -0.92);
      deck.quadraticCurveTo(0, -1.18, -1.42, -0.92);
      deck.closePath();
      rig.add(cut(deck, 0.34, 0.03, 10), C.red, { p: [0, 0.17, 0], r: [-Math.PI / 2, 0, 0], dark: 0, rough: 0.4 });
      rig.add(cut(deck, 0.07, 0.03, 10), C.sun, { p: [0, 0.36, 0], r: [-Math.PI / 2, 0, 0], s: [1.03, 1.04, 1], dark: 0, rough: 0.3 });
      rig.add(cut(deck, 0.07, 0.03, 10), C.sun, { p: [0, -0.02, 0], r: [-Math.PI / 2, 0, 0], s: [1.03, 1.04, 1], dark: 0, rough: 0.3 });
      // Светящиеся лайтбоксы на гранях с «строчками».
      const front = (x: number) => 1.055 - 0.13 * (x / 1.42) ** 2;
      for (let i = 0; i < 9; i++) {
        const x = -1.2 + i * 0.3;
        rig.add(tag(0.29, 0.2, 0.05, 0.012), "#FFF6DC", { p: [x, 0.17, front(x)], r: [0, (x / 1.42) * 0.17, 0], glow: 0.85, dark: 0 });
        if (i % 4 !== 3) rig.add(tag(0.19, 0.05, 0.03, 0.01), i % 3 ? C.ink : C.red, { p: [x, 0.17, front(x) + 0.022], r: [0, (x / 1.42) * 0.17, 0], dark: 0 });
      }
      // Бегущие огни по двум кантам.
      for (const y of [-0.02, 0.36])
        for (let i = 0; i < 15; i++) {
          const x = -1.42 + (i / 14) * 2.84;
          const p: V3 = [x, y, front(x) + 0.05];
          rig.add(bulb(0.048), "#FFF0BE", { p, glow: 1.6, blink: 0.02 + ((i * 3) % 15) / 15, dark: 0 });
          if (i % 2 === 0) rig.halo(p, 0.26, "#FFC95E", 0.7, 0.02 + ((i * 3) % 15) / 15);
        }
      for (let i = 0; i < 12; i++) rig.add(bulb(0.045), "#FFE9B0", { p: [-1.1 + (i % 6) * 0.44, -0.055, 0.28 + Math.floor(i / 6) * 0.42], glow: 1.5, dark: 0 });
      rig.halo([0, -0.15, 0.6], 1.6, "#FFC46B", 0.3);
    });

    // ---------------- вывеска NOVA ----------------
    rig.at({ p: [0, 3.3, ZF - 0.12] }, () => {
      for (const x of [-1.9, -0.65, 0.65, 1.9]) rig.add(rod([x, -0.55, -0.12], [x, 0.9, -0.12], 0.05), C.ink, {});
      rig.add(rod([-2.3, 0.02, -0.12], [2.3, 0.02, -0.12], 0.05), C.ink, { dark: 0 });
      const k = 0.98;
      const words = ["N", "O", "V", "A"] as const;
      words.forEach((ch, w) => {
        rig.at({ p: [-2.18 + w * 1.12, 0.08, 0], s: k }, () => {
          const lamps: P2[] = [];
          const face = (g: () => THREE.BufferGeometry, big: () => THREE.BufferGeometry) => {
            rig.add(big(), "#B5172F", { p: [0, 0, -0.05], dark: 0.1, rough: 0.4 });
            rig.add(g(), "#FF5468", { p: [0, 0, 0.09], dark: 0, rough: 0.35, glow: 0.35 });
          };
          if (ch === "O") {
            const O = (r0: number, r1: number, d: number) => {
              const s = new THREE.Shape();
              s.absellipse(0.48, 0.65, r1 * 0.86, r1 * 1.16, 0, Math.PI * 2, false, 0);
              const h = new THREE.Path();
              h.absellipse(0.48, 0.65, r0 * 0.86, r0 * 1.16, 0, Math.PI * 2, true, 0);
              s.holes.push(h);
              return cut(s, d, 0.03, 20);
            };
            face(() => O(0.36, 0.53, 0.1), () => O(0.31, 0.58, 0.22));
            for (let i = 0; i < 11; i++) {
              const a = (i / 11) * Math.PI * 2;
              lamps.push([0.48 + Math.cos(a) * 0.445 * 0.86, 0.65 + Math.sin(a) * 0.445 * 1.16]);
            }
          } else {
            for (const [a, b] of LETTERS[ch]) {
              const A: V3 = [a[0], a[1], 0];
              const B: V3 = [b[0], b[1], 0];
              face(() => plank(A, B, 0.17, 0.1, 0.03), () => plank([A[0], A[1] - 0.05, 0], [B[0], B[1] + (B[1] > A[1] ? 0.05 : -0.05), 0], 0.27, 0.22, 0.05));
              const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
              const m = Math.max(2, Math.round(len / 0.25));
              for (let i = 0; i <= m; i++) {
                const q: P2 = [a[0] + ((b[0] - a[0]) * i) / m, a[1] + ((b[1] - a[1]) * i) / m];
                if (!lamps.some((l) => Math.hypot(l[0] - q[0], l[1] - q[1]) < 0.12)) lamps.push(q);
              }
            }
          }
          lamps.forEach(([x, y], i) => {
            const phase = 0.02 + ((w * 0.25 + i * 0.09) % 0.97);
            rig.add(bulb(0.056), "#FFF4CC", { p: [x, y, 0.16], glow: 1.8, blink: phase, dark: 0 });
          });
          rig.halo([0.48, 0.65, 0.2], 1.0, "#FF4A6A", 0.42);
        });
      });
    });
    // Бобина-корона над вывеской.
    rig.add(rod([0, 4.5, ZF - 0.25], [0, 4.95, ZF - 0.25], 0.05), C.ink, {});
  });
  const crown = rig.part({ p: [0, 5.12, ZF - 0.22] }, () => {
    reel(rig, 0.42, C.sun, C.ink, 0.16);
  });

  rig.veilOff();
  // ---------------- столбики с канатом ----------------
  // Только у входа: перед ними выходит лента и пробегает герой.
  for (const s of [-1, 1]) {
    for (const x of [1.02, 2.0]) {
      rig.ao(s * x, 0.15, 0.26, 0.26, 0.45, 0, 0.034);
      rig.part({ p: [s * x, 0.02, 0.15] }, () => post(rig));
    }
    rig.add(cord([[s * 1.02, 0.66, 0.15], [s * 1.25, 0.5, 0.17], [s * 1.51, 0.43, 0.18], [s * 1.77, 0.5, 0.17], [s * 2.0, 0.66, 0.15]], 0.045, 14, 7), "#C81C36", { dark: 0, rough: 0.85 });
  }

  // ---------------- небесные прожекторы ----------------
  const sky: THREE.Bone[] = [];
  for (const s of [-1, 1]) {
    rig.ao(s * 3.12, -0.15, 0.62, 0.55, 0.5);
    rig.part({ p: [s * 3.12, 0.01, -0.15] }, () => {
      rig.add(cyl(0.42, 0.36, 0.2, 0.05, 18), C.ink, { rough: 0.5 });
      rig.add(cyl(0.3, 0.3, 0.08, 0.02, 18), C.sun, { p: [0, 0.2, 0], rough: 0.3 });
      for (const q of [-1, 1]) rig.add(plank([q * 0.36, 0.2, 0], [q * 0.36, 0.72, 0], 0.07, 0.16, 0.02), C.sun, { rough: 0.35 });
    });
    sky.push(
      rig.part({ p: [s * 3.12, 0.68, -0.15], r: [-1.2, s * 0.95, 0] }, () => {
        rig.at({ r: [Math.PI / 2, 0, 0] }, () => {
          rig.add(loft([[-0.32, 0], [-0.32, 0.16], [-0.22, 0.27], [0.18, 0.33], [0.22, 0.37], [0.32, 0.37], [0.32, 0.3], [0.2, 0.28]], 22), "#7A3FB0", { dark: 0, rough: 0.35 });
        });
        rig.add(puck(0.3, 0.05, 0.015, 22), "#FFF6DC", { p: [0, 0, 0.23], glow: 1.7, dark: 0 });
        rig.halo([0, 0, 0.32], 1.0, "#FFE3A8", 0.8);
        rig.beam(0.3, 1.0, 6.2, "#FFE6B4", 0.42, { p: [0, 0, 0.27] });
      })
    );
  }

  // ---------------- попкорн и билетная касса ----------------
  rig.ao(-2.55, 0.95, 0.55, 0.5, 0.45);
  rig.part({ p: [-2.62, 0.02, 0.85], r: [0, 0.4, 0] }, () => {
    const sq = (a: number) => Math.pow(Math.pow(Math.abs(Math.cos(a)), 7) + Math.pow(Math.abs(Math.sin(a)), 7), -1 / 7);
    // Ведро полосами: сегменты окружности красим через один.
    rig.add(loft([[0, 0], [0, 0.27], [0.03, 0.29], [0.72, 0.38], [0.76, 0.37], [0.74, 0.34]], 32, sq), C.white, { dark: 0.08 });
    for (let i = 0; i < 4; i++) rig.at({ r: [0, (i * Math.PI) / 2, 0] }, () => {
      for (const x of [-0.18, 0.02, 0.22]) rig.add(plank([x * 0.78, 0.02, 0.288], [x, 0.73, 0.381], 0.1, 0.02, 0.005), C.red, { dark: 0 });
    });
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4;
      const r = 0.36 * Math.sqrt((i % 9) / 9);
      rig.add(blob(0.12 + (i % 3) * 0.015, i, 0.16, 0.9, 6, 4), i % 4 ? "#FFF3CF" : "#FFD978", { p: [Math.cos(a) * r, 0.8 + (i > 8 ? 0.13 : 0) + (0.36 - r) * 0.3, Math.sin(a) * r], dark: 0.12, rough: 0.9 });
    }
  });
  rig.ao(2.65, 0.95, 0.45, 0.4, 0.45);
  const ticket = rig.part({ p: [2.62, 0.02, 0.88], r: [0, -0.45, 0] }, () => {
    // Билет на подставке: купон с перфорацией и звездой.
    rig.add(cyl(0.3, 0.24, 0.1, 0.03, 16), C.ink, {});
    rig.add(rod([0, 0.08, 0], [0, 0.34, 0], 0.05), C.sun, { rough: 0.3 });
    const s = rectShape(1.0, 0.6, 0.05);
    for (const [x, y] of [[-0.24, -0.18], [-0.24, -0.06], [-0.24, 0.06], [-0.24, 0.18]] as const) {
      const h = new THREE.Path();
      h.absarc(x, y, 0.026, 0, Math.PI * 2, true);
      s.holes.push(h);
    }
    rig.at({ p: [0, 0.68, 0], r: [0, 0, 0.16] }, () => {
      rig.add(cut(s, 0.07, 0.02, 5), C.sun, { rough: 0.5 });
      star(rig, 0.18, C.red, { p: [0.12, 0, 0.045], d: 0.03 });
      for (const y of [-0.12, 0, 0.12]) rig.add(rbox(0.12, 0.03, 0.02, 0.006), C.ink, { p: [-0.37, y, 0.03], dark: 0 });
    });
  });

  const c0 = rest(crown);
  const k0 = rest(ticket);
  const w0 = sky.map(rest);
  let gate = 0;
  const setGate = (k: number) => {
    gate = Math.min(1, Math.max(0, k));
    // Створки распахиваются с лёгким перелётом.
    const e = gate < 1 ? 1 + 2.2 * Math.pow(gate - 1, 3) + 1.2 * Math.pow(gate - 1, 2) : 1;
    gateL.rotation.y = -1.85 * e;
    gateR.rotation.y = 1.85 * e;
    // Закрыто — только полоска света в щели.
    glow.scale.set(0.2 + 0.8 * gate, 1, Math.max(0.001, gate));
  };
  setGate(0);
  return {
    stand: [0, 0.08, 1.5],
    label: [0, 5.75, -1.2],
    gate: setGate,
    tick(t, k) {
      c0.b.rotation.z = -t * 0.7;
      k0.b.rotation.y = k0.r.y + Math.sin(t * 0.9) * 0.22 * k;
      w0.forEach((w, i) => {
        w.b.rotation.x = w.r.x + Math.sin(t * 0.43 + i * 1.7) * 0.16 * k;
        w.b.rotation.y = w.r.y + Math.sin(t * 0.31 + i * 2.4) * 0.7 * k;
      });
    },
  };
}

function post(rig: Rig): void {
  rig.add(cyl(0.17, 0.12, 0.07, 0.025, 14), C.sun, { rough: 0.28 });
  rig.add(rod([0, 0.05, 0], [0, 0.72, 0], 0.036), C.sun, { rough: 0.25 });
  rig.add(ball(0.085, 11, 8), "#FFE08A", { p: [0, 0.77, 0], rough: 0.2 });
  rig.add(ring(0.05, 0.016, 10, 5), C.sun, { p: [0, 0.66, 0], r: [Math.PI / 2, 0, 0] });
}

function hillShape(w: number, h: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.bezierCurveTo(-w * 0.3, h * 1.2, w * 0.2, h * 1.3, w / 2, 0);
  s.closePath();
  return s;
}
