import * as THREE from "three";
import type { Rig } from "./rig";
import { ball, blob, bulb, chip, cord, cut, cyl, loft, puck, rbox, rectShape, rod, tag } from "./shapes";
import { C, bush, movieCamera, platform, reel, spotlight, tapeMark } from "./props";
import { rest, type StageSet } from "./stage";

/** Премка: павильон-домик без передней стены, кран, рельсы с тележкой, прожектор. */
export function buildPremium(rig: Rig): StageSet {
  platform(rig, { seed: 5.7, top: "#8C3F9E", rim: "#D9569F", edge: "#FFCFA3", layers: ["#C2468F", "#A93A86", "#8E2F7C", "#722770", "#572060"] });
  // Сцена: доски веером, тёплые к центру.
  for (let i = 0; i < 9; i++) {
    const x = -3.0 + i * 0.75;
    const half = Math.sqrt(Math.max(0.1, 3.42 * 3.42 - x * x));
    rig.add(chip(0.7, 0.05, half * 2, 0.02), ["#A85BB4", "#9C4DAA", "#B469BC"][i % 3], { p: [x, -0.022, 0], dark: 0, rough: 0.7, noise: 0.03 });
  }
  tapeMark(rig, [0, 0.03, 1.5], "#FFC234");
  rig.endFloor();
  const Y = 0.03;

  rig.veilOn();
  // ---------------- павильон-домик ----------------
  rig.ao(-1.35, -1.55, 1.95, 1.3, 0.55, 0, 0.036);
  rig.part({ p: [-1.35, Y, -1.6], r: [0, 0.16, 0] }, () => {
    const w = 2.9;
    const d = 1.9;
    const h = 1.95;
    rig.add(rbox(w + 0.24, 0.16, d + 0.2, 0.05), "#FFB37A", { rough: 0.7 });
    // Пол комнаты — ёлочка из двух тонов.
    for (let i = 0; i < 7; i++) rig.add(chip(0.385, 0.03, d - 0.06, 0.008), i % 2 ? "#E8A56C" : "#F3B982", { p: [-1.18 + i * 0.393, 0.15, 0.02], dark: 0, rough: 0.6 });
    // Стены: обои в полоску, с изнанки — рейки, как у настоящей декорации.
    rig.add(rbox(w, h, 0.12, 0.03), "#FF8F87", { p: [0, 0.14, -d / 2], dark: 0.12, rough: 0.8 });
    for (let i = 0; i < 9; i++) rig.add(tag(0.13, h - 0.42, 0.03, 0.008), "#FFB0A3", { p: [-1.24 + i * 0.31, 0.5 + (h - 0.42) / 2, -d / 2 + 0.06], dark: 0.05, rough: 0.85 });
    rig.add(rbox(w - 0.1, 0.32, 0.05, 0.02), C.cream, { p: [0, 0.17, -d / 2 + 0.075], rough: 0.6 });
    for (const s of [-1, 1]) {
      rig.add(rbox(0.12, h, d, 0.03), s < 0 ? "#F27C86" : "#F27C86", { p: [(s * w) / 2, 0.14, 0], dark: 0.12, rough: 0.8 });
      rig.add(rbox(0.05, 0.32, d - 0.1, 0.02), C.cream, { p: [(s * (w - 0.17)) / 2, 0.17, 0], rough: 0.6 });
      rig.add(rbox(0.2, h + 0.06, 0.14, 0.04), C.cream, { p: [(s * w) / 2, 0.12, d / 2], rough: 0.6 });
    }
    // Крыша: конёк и два ската черепицы; передний срезан — видно комнату.
    const roof = (side: number) => {
      rig.at({ p: [0, h + 0.92, -0.18], r: [side * 0.72, 0, 0] }, () => {
        const rows = side > 0 ? 2 : 5;
        const deep = 0.3 + rows * 0.29;
        rig.add(rbox(3.3, 0.06, deep, 0.02), C.woodDark, { p: [0, -0.1, (side * deep) / 2], dark: 0, rough: 0.9 });
        for (let r = 0; r < rows; r++)
          for (let i = 0; i < 9; i++)
            rig.add(chip(0.36, 0.08, 0.36, 0.03), ["#7F60E8", "#8E70F0", "#7051D6"][(i * 2 + r) % 3], { p: [-1.44 + i * 0.36 + (r % 2 ? 0.05 : -0.05), -0.04 - r * 0.012, side * (0.16 + r * 0.29)], r: [0.1 * side, 0, 0], dark: 0, rough: 0.55 });
      });
    };
    roof(-1);
    roof(1);
    rig.add(rod([-1.68, h + 0.93, -0.18], [1.68, h + 0.93, -0.18], 0.08), C.sun, { rough: 0.4 });
    for (const s of [-1, 1]) {
      const g = new THREE.Shape();
      g.moveTo(-0.97, 0);
      g.lineTo(0.95, 0);
      g.lineTo(0.18, 0.86);
      g.closePath();
      rig.add(cut(g, 0.11, 0.02, 3), "#FF8F87", { p: [(s * w) / 2, h + 0.12, 0], r: [0, Math.PI / 2, 0], rough: 0.8 });
    }
    // Труба с дымком-ватой.
    rig.add(rbox(0.3, 0.6, 0.3, 0.05), "#FF6F59", { p: [0.85, h + 0.55, -0.62] });
    rig.add(rbox(0.38, 0.12, 0.38, 0.04), C.cream, { p: [0.85, h + 1.12, -0.62] });
    // Окно: закат.
    rig.at({ p: [-0.55, 1.32, -d / 2 + 0.09] }, () => {
      rig.add(cut(rectShape(0.92, 0.92, 0.1), 0.08, 0.025, 5), C.white, {});
      rig.add(cut(rectShape(0.76, 0.76, 0.05), 0.04, 0.01, 4), "#FF9A5C", { p: [0, 0, 0.035], top: "#C95BD0", glow: 0.7, dark: 0 });
      rig.add(puck(0.16, 0.02, 0.005, 18), "#FFF0B0", { p: [0.1, -0.1, 0.055], glow: 1.1, dark: 0 });
      rig.add(rbox(0.05, 0.8, 0.05, 0.015), C.white, { p: [0, -0.4, 0.06], dark: 0 });
      rig.add(rbox(0.8, 0.05, 0.05, 0.015), C.white, { p: [0, -0.02, 0.06], dark: 0 });
      for (const s of [-1, 1]) rig.add(loft([[-0.62, 0], [-0.62, 0.17], [-0.1, 0.09], [0.0, 0.1], [0.44, 0.15], [0.46, 0]], 12, (a) => 1 + 0.12 * Math.sin(a * 5)), "#FFC234", { p: [s * 0.5, 0.06, 0.1], s: [1, 1, 0.5], dark: 0.15, rough: 0.9 });
      rig.add(rod([-0.72, 0.52, 0.12], [0.72, 0.52, 0.12], 0.03), C.woodDark, {});
    });
    // Картина и полка.
    rig.at({ p: [0.62, 1.5, -d / 2 + 0.09] }, () => {
      rig.add(cut(rectShape(0.6, 0.46, 0.05), 0.06, 0.02, 4), C.sun, { rough: 0.35 });
      rig.add(cut(rectShape(0.48, 0.34, 0.03), 0.04, 0.005, 3), "#7CC4F2", { p: [0, 0, 0.025], dark: 0, top: "#DDF3FA" });
      rig.add(puck(0.07, 0.02, 0.004, 12), C.coral, { p: [0.08, 0.04, 0.05], dark: 0 });
    });
    // Диван, торшер, столик.
    rig.at({ p: [0.42, 0.17, -0.38] }, () => {
      rig.add(rbox(1.36, 0.32, 0.62, 0.1, 2), "#35C796", { p: [0, 0.08, 0], rough: 0.8 });
      rig.add(rbox(1.36, 0.62, 0.24, 0.1, 2), "#2BB98B", { p: [0, 0.18, -0.26], rough: 0.8 });
      for (const s of [-1, 1]) {
        rig.add(rbox(0.22, 0.48, 0.66, 0.09, 2), "#2BB98B", { p: [s * 0.66, 0.08, 0.02], rough: 0.8 });
        rig.add(rbox(0.52, 0.14, 0.5, 0.06), "#5FDDB1", { p: [s * 0.28, 0.36, 0.06], rough: 0.85 });
        rig.add(cyl(0.04, 0.03, 0.1, 0.01, 8), C.woodDark, { p: [s * 0.55, 0, 0.24] });
      }
      rig.add(rbox(0.34, 0.34, 0.14, 0.07, 2), C.sun, { p: [-0.36, 0.46, -0.02], r: [-0.3, 0.25, 0.12], rough: 0.9 });
      rig.add(rbox(0.3, 0.3, 0.13, 0.06, 2), C.pink, { p: [0.38, 0.46, -0.02], r: [-0.3, -0.2, -0.1], rough: 0.9 });
    });
    rig.at({ p: [-1.08, 0.17, -0.45] }, () => {
      rig.add(cyl(0.17, 0.14, 0.05, 0.02, 14), C.ink, {});
      rig.add(rod([0, 0.03, 0], [0, 1.02, 0], 0.028), C.sun, { rough: 0.3 });
      rig.add(loft([[0, 0.25], [0.03, 0.27], [0.32, 0.15], [0.33, 0]], 18), "#FFE2A0", { p: [0, 0.96, 0], glow: 1.0, dark: 0 });
      rig.halo([0, 1.1, 0.1], 0.95, "#FFC46B", 0.55);
    });
    rig.add(cut(rectShape(1.5, 0.8, 0.38), 0.03, 0.012, 8), "#FFF1D8", { p: [-0.1, 0.19, 0.36], r: [-Math.PI / 2, 0, 0], dark: 0, rough: 0.95 });
    rig.add(cyl(0.26, 0.26, 0.05, 0.018, 16), C.wood, { p: [-0.42, 0.44, 0.3], rough: 0.5 });
    rig.add(cyl(0.05, 0.08, 0.25, 0.015, 9), C.woodDark, { p: [-0.42, 0.19, 0.3] });
    rig.add(cyl(0.06, 0.05, 0.09, 0.015, 10), C.white, { p: [-0.38, 0.49, 0.34] });
  });
  rig.veilOff();
  const smoke: THREE.Bone[] = [];
  for (let i = 0; i < 4; i++) smoke.push(rig.part({ p: [-0.61, 3.22, -2.35] }, () => rig.add(blob(0.24, i, 0.1, 0.85, 10, 7), "#FFE3D8", { top: "#FFFFFF", dark: 0.1, rough: 0.95 })));

  // ---------------- рельсы и тележка ----------------
  const zr = -0.02;
  rig.ao(0.35, zr, 2.9, 0.42, 0.34, 0, 0.036);
  for (let i = 0; i < 11; i++) rig.add(chip(0.14, 0.05, 0.86, 0.018), C.woodDark, { p: [-2.35 + i * 0.52, Y, zr], rough: 0.85 });
  for (const s of [-1, 1]) rig.add(rod([-2.55, Y + 0.09, zr + s * 0.3], [3.05, Y + 0.09, zr + s * 0.3], 0.035, 0.035, 6), "#E4E0F5", { rough: 0.22, dark: 0 });
  let dollyReels: THREE.Bone[] = [];
  const wheels: THREE.Bone[] = [];
  const dolly = rig.part({ p: [-0.2, Y + 0.13, zr] }, () => {
    rig.add(rbox(1.0, 0.12, 0.76, 0.045), C.sun, { p: [0, 0.1, 0], rough: 0.4 });
    rig.add(rbox(0.86, 0.04, 0.62, 0.015), C.ink, { p: [0, 0.21, 0], rough: 0.8 });
    for (const x of [-0.34, 0.34]) for (const z of [-0.3, 0.3])
      wheels.push(rig.part({ p: [x, 0.08, z] }, () => {
        rig.add(puck(0.12, 0.1, 0.02, 12), C.ink, { rough: 0.5 });
        rig.add(rbox(0.16, 0.035, 0.12, 0.01), C.coral, { p: [0, -0.017, 0] });
      }));
    rig.add(rod([0, 0.22, 0], [0, 0.62, 0], 0.07, 0.055), C.ink, { rough: 0.4 });
    rig.at({ p: [0.02, 0.8, 0], r: [0, 0.25, 0] }, () => {
      dollyReels = movieCamera(rig, "#FF6F59", 0.68).reels;
    });
    rig.add(rod([-0.44, 0.2, 0.3], [-0.6, 0.78, 0.3], 0.03), C.grey, { rough: 0.3 });
    rig.add(rod([-0.44, 0.2, -0.3], [-0.6, 0.78, -0.3], 0.03), C.grey, { rough: 0.3 });
    rig.add(rod([-0.6, 0.78, -0.36], [-0.6, 0.78, 0.36], 0.038), C.coral, { rough: 0.5 });
  });

  rig.veilOn();
  // ---------------- операторский кран ----------------
  rig.ao(2.15, -1.45, 0.95, 0.85, 0.5, 0, 0.036);
  rig.part({ p: [2.15, Y, -1.45] }, () => {
    rig.add(cut(rectShape(1.3, 1.1, 0.3), 0.18, 0.04, 6), C.sun, { p: [0, 0.2, 0], r: [-Math.PI / 2, 0, 0], rough: 0.4, dark: 0 });
    for (const x of [-0.5, 0.5]) for (const z of [-0.42, 0.42]) rig.add(puck(0.16, 0.14, 0.03, 14), C.ink, { p: [x, 0.16, z], rough: 0.7 });
    rig.add(cyl(0.3, 0.19, 0.5, 0.05, 16), C.ink, { p: [0, 0.28, 0], rough: 0.4 });
    rig.add(rod([0, 0.7, 0], [0, 1.72, 0], 0.13, 0.1, 12), C.sun, { rough: 0.35 });
    for (const y of [0.95, 1.2, 1.45]) rig.add(cyl(0.135, 0.135, 0.06, 0.015, 12), C.ink, { p: [0, y, 0] });
  });
  rig.veilOff();
  let camHead!: THREE.Bone;
  let craneReels: THREE.Bone[] = [];
  const crane = rig.part({ p: [2.15, Y + 1.82, -1.45], r: [0, 0.35, 0] }, () => {
    rig.add(cyl(0.2, 0.2, 0.22, 0.05, 14), C.ink, { p: [0, -0.12, 0], rough: 0.4 });
    // Стрела-ферма: два пояса и раскосы.
    const A = (x: number) => 0.12 - x * 0.42;
    for (const [dy, dz] of [[0, 0.11], [0, -0.11], [0.2, 0]] as const) rig.add(rod([1.05, A(1.05) + dy, dz], [-2.6, A(-2.6) + dy * 0.6, dz * 0.6], 0.036, 0.03, 6), C.sun, { rough: 0.35, dark: 0 });
    for (let i = 0; i < 9; i++) {
      const x0 = 0.9 - i * 0.38;
      const x1 = x0 - 0.19;
      for (const s of [-1, 1]) {
        rig.add(rod([x0, A(x0), s * 0.1], [x1, A(x1) + 0.17, 0], 0.017, 0.017, 5), C.sun, { dark: 0 });
        rig.add(rod([x1, A(x1) + 0.17, 0], [x1 - 0.19, A(x1 - 0.19), s * 0.1], 0.017, 0.017, 5), C.sun, { dark: 0 });
      }
    }
    for (const [i, c] of [C.ink, C.coral, C.ink].entries()) rig.add(puck(0.3 - i * 0.02, 0.13, 0.03, 18), c, { p: [1.12 + i * 0.145, A(1.12) + 0.02 - i * 0.06, 0], r: [0, Math.PI / 2, 0.4], rough: 0.4 });
    camHead = rig.part({ p: [-2.68, A(-2.68) + 0.02, 0] }, () => {
      rig.add(rod([0, 0, 0], [0, -0.26, 0], 0.045), C.ink, {});
      rig.add(ball(0.1, 10, 7), C.coral, { rough: 0.35 });
      rig.at({ p: [0, -0.46, 0], r: [0.42, 0.2, 0] }, () => {
        craneReels = movieCamera(rig, C.white, 0.66).reels;
      });
    });
    // Флажок-лампочка на хвосте.
    rig.add(bulb(0.06), "#FF4A5C", { p: [1.0, A(1.0) + 0.3, 0], glow: 1.6, blink: 0.5, dark: 0 });
    rig.halo([1.0, A(1.0) + 0.3, 0], 0.32, "#FF4A5C", 0.8, 0.5);
  });

  // ---------------- прожектор, бобины, зелень ----------------
  const lamp = spotlight(rig, { p: [-3.15, Y, 0.55], h: 1.75, color: "#FF6F59", aim: [0.12, 2.35, 0], size: 0.95, beam: 3.2, spread: 1.05, alpha: 0.42, light: "#FFD48A" });
  rig.ao(2.05, 3.0, 0.62, 0.42, 0.42, 0, 0.036);
  let bobbin!: THREE.Bone;
  rig.at({ p: [1.5, Y, 2.95], r: [0, -0.3, 0] }, () => {
    for (const [i, c] of ["#7F60E8", "#FFC234", "#35C796"].entries()) rig.at({ p: [0.02 * i, 0.09 + i * 0.17, 0], r: [-Math.PI / 2, 0, i] }, () => reel(rig, 0.4 - i * 0.03, c, C.ink, 0.16));
  });
  bobbin = rig.part({ p: [-0.72, Y + 0.44, 3.02], r: [0, 0.2, 0] }, () => reel(rig, 0.43, C.coral, C.ink, 0.2));
  rig.ao(-0.72, 3.02, 0.46, 0.28, 0.42, 0, 0.036);
  rig.add(cord([[-0.42, Y + 0.05, 3.05], [-0.1, Y + 0.04, 3.28], [0.3, Y + 0.05, 3.08], [0.7, Y + 0.04, 3.26], [1.2, Y + 0.05, 3.05]], 0.045, 26, 4), C.ink, { s: [1, 1, 1], dark: 0, rough: 0.3 });
  bush(rig, [-3.05, Y, -1.05], 0.38, 4, "#8E3FA0", "#E779C4", C.sun);
  bush(rig, [3.3, Y, -0.75], 0.36, 6, "#8E3FA0", "#E779C4", C.white);
  bush(rig, [0.6, Y, -2.95], 0.42, 8, "#8E3FA0", "#E779C4");
  // Пальма-картонка у домика.
  rig.ao(3.0, -2.35, 0.5, 0.45, 0.4, 0, 0.036);
  const palm = rig.part({ p: [2.95, Y, -2.3] }, () => {
    rig.add(cord([[0, 0, 0], [0.05, 0.8, 0], [-0.08, 1.6, 0], [-0.3, 2.35, 0]], 0.1, 14, 8), C.woodDark, { top: C.wood, rough: 0.85 });
    for (let i = 0; i < 5; i++) rig.add(cyl(0.125, 0.11, 0.07, 0.02, 9), C.wood, { p: [0.03 - Math.pow(i / 4, 2) * 0.24, 0.3 + i * 0.44, 0] });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      rig.at({ p: [-0.3, 2.35, 0], r: [0, a, 0] }, () => {
        rig.add(plankLeaf(), i % 2 ? "#2BB98B" : "#1F9A74", { top: "#7FE0A6", dark: 0.1, rough: 0.8 });
      });
    }
    for (const a of [0.4, 2.5, 4.4]) rig.add(ball(0.1, 8, 6), "#8A4B2C", { p: [-0.3 + Math.cos(a) * 0.13, 2.24, Math.sin(a) * 0.13] });
  });

  const d0 = rest(dolly);
  const c0 = rest(crane);
  const h0 = rest(camHead);
  const l0 = rest(lamp);
  const s0 = smoke.map(rest);
  return {
    stand: [0, Y + 0.01, 1.5],
    label: [0, 4.85, -1.4],
    tick(t, k) {
      const x = Math.sin(t * 0.42) * 1.75;
      d0.b.position.x = d0.p.x + 0.55 + (x - 0.35) * k;
      wheels.forEach((b) => (b.rotation.z = -x * 7));
      dollyReels.forEach((b) => (b.rotation.z = -t * 2));
      craneReels.forEach((b) => (b.rotation.z = -t * 1.6));
      c0.b.rotation.y = c0.r.y + Math.sin(t * 0.34) * 0.34 * k;
      c0.b.rotation.z = c0.r.z + Math.sin(t * 0.5 + 1) * 0.09 * k;
      h0.b.rotation.z = -c0.b.rotation.z;
      h0.b.rotation.y = Math.sin(t * 0.6) * 0.4 * k;
      l0.b.rotation.y = l0.r.y + Math.sin(t * 0.5) * 0.08 * k;
      bobbin.rotation.z = -t * 0.9;
      palm.rotation.z = Math.sin(t * 1.1) * 0.03 * k;
      s0.forEach((s, i) => {
        const f = (t * 0.16 + i / 4 + 0.12) % 1;
        s.b.position.set(s.p.x + f * f * 0.55, s.p.y + f * 1.15, s.p.z);
        s.b.scale.setScalar(Math.max(0.001, Math.sin(Math.min(1, f * 1.15) * Math.PI) * (0.6 + f * 0.7)));
      });
    },
  };
}

/** Лист пальмы: изогнутая лодочка вдоль +X. */
function plankLeaf(): THREE.BufferGeometry {
  const rings: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 7; i++) rings.push([(i / 7) * 1.15, i === 7 ? 0 : 0.02 + 0.17 * Math.sin(Math.min(1, (i + 0.6) / 7.4) * Math.PI)]);
  const g = loft([[0, 0], ...rings], 8, undefined, 9);
  g.scale(1, 1, 0.22);
  const p = g.getAttribute("position");
  const n = g.getAttribute("normal");
  for (let i = 0; i < p.count; i++) {
    const s = p.getY(i);
    const w = p.getX(i);
    const thin = p.getZ(i);
    // Дуга: поднялся и свис; края чуть опущены.
    p.setXYZ(i, s * 0.95, 0.42 * s - 0.72 * s * s + thin - Math.abs(w) * 0.5, w);
    n.setXYZ(i, -0.3 + s * 0.9, n.getZ(i) >= 0 ? 1 : -1, n.getX(i) * 0.6);
  }
  g.normalizeNormals();
  return g;
}
