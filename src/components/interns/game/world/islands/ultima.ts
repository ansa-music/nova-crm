import * as THREE from "three";
import type { Rig } from "./rig";
import { ball, blob, bulb, chip, cut, cyl, loft, plank, puck, rbox, rectShape, ring, rod, wob, type V3 } from "./shapes";
import { C, platform, spotlight, star, tapeMark } from "./props";
import { rest, type StageSet } from "./stage";

/** Ультима: ночь, картонная ракета на старте, планета и звёзды на нитках. */
export function buildUltima(rig: Rig): StageSet {
  platform(rig, { seed: 7.2, top: "#A7A3EA", rim: "#5B63E6", edge: "#8F97FF", layers: ["#4850D0", "#3C42B4", "#323696", "#292B78", "#20205C"] });
  // Кратеры: бортик и дно темнее.
  for (const [x, z, r] of [[-2.35, 1.75, 0.42], [2.75, 1.35, 0.5], [-3.05, -0.35, 0.34], [2.2, 2.75, 0.3], [-1.5, 2.95, 0.36], [3.25, -0.9, 0.26], [-0.9, 0.75, 0.2]] as const) {
    rig.add(loft([[0, r * 1.25], [0.05, r * 1.08], [0.055, r * 0.98], [0.012, r * 0.82]], 18, (a) => 1 + wob(a, x, 0.05)), "#BDB9F6", { p: [x, 0, z], dark: 0, rough: 0.9 });
    rig.add(loft([[0.012, r * 0.84], [0.014, 0]], 18, (a) => 1 + wob(a, x, 0.05)), "#837DD0", { p: [x, 0, z], dark: 0, rough: 0.9 });
  }
  tapeMark(rig, [0, 0.01, 1.5], "#FFC234");
  rig.endFloor();

  rig.veilOn();
  // ---------------- стартовый стол ----------------
  rig.ao(0.25, -1.05, 1.85, 1.55, 0.6);
  rig.part({ p: [0.25, 0, -1.05] }, () => {
    rig.add(cyl(1.5, 1.4, 0.2, 0.05, 36), "#3A3F9E", { rough: 0.5 });
    rig.add(loft([[0.2, 1.4], [0.205, 1.4], [0.205, 1.12], [0.2, 1.12]], 36), C.white, { dark: 0 });
    // Чёрно-жёлтая полоса по кругу.
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      rig.add(chip(0.19, 0.03, 0.28, 0.008), i % 2 ? C.sun : C.ink, { p: [Math.sin(a) * 1.26, 0.195, Math.cos(a) * 1.26], r: [0, a, 0], dark: 0, rough: 0.5 });
    }
    rig.add(cyl(0.95, 0.72, 0.18, 0.04, 28), "#5B63E6", { p: [0, 0.2, 0], rough: 0.45 });
    rig.add(cyl(0.5, 0.5, 0.05, 0.02, 20), C.ink, { p: [0, 0.37, 0] });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const p: V3 = [Math.sin(a) * 1.46, 0.13, Math.cos(a) * 1.46];
      rig.add(bulb(0.06), "#9BE4FF", { p, glow: 1.5, blink: 0.05 + i / 8, dark: 0 });
      rig.halo(p, 0.3, "#6FC8FF", 0.75, 0.05 + i / 8);
    }
  });

  // ---------------- ракета ----------------
  let flame!: THREE.Bone;
  let core!: THREE.Bone;
  const rocket = rig.part({ p: [0.25, 0.92, -1.05] }, () => {
    const hull: Array<readonly [number, number]> = [[0, 0], [0, 0.34], [0.06, 0.42], [0.45, 0.58], [0.95, 0.64], [1.45, 0.58], [1.9, 0.42]];
    rig.add(loft(hull, 28), "#FFFDF6", { rough: 0.38, dark: 0.14 });
    rig.add(loft([[1.9, 0.425], [1.92, 0.45], [2.18, 0.31], [2.42, 0.13], [2.5, 0.05], [2.52, 0]], 28), C.red, { dark: 0, rough: 0.35 });
    rig.add(rod([0, 2.5, 0], [0, 2.78, 0], 0.028), C.ink, {});
    rig.add(bulb(0.075), "#FF5468", { p: [0, 2.8, 0], glow: 1.7, blink: 0.4, dark: 0 });
    rig.halo([0, 2.8, 0], 0.4, "#FF5468", 0.9, 0.4);
    // Пояски и заклёпки.
    rig.add(loft([[0.36, 0.55], [0.36, 0.585], [0.5, 0.62], [0.5, 0.57]], 28), "#5B63E6", { dark: 0, rough: 0.4 });
    rig.add(loft([[1.62, 0.52], [1.62, 0.545], [1.74, 0.505], [1.74, 0.46]], 28), C.sun, { dark: 0, rough: 0.35 });
    // Иллюминаторы.
    for (const [y, r, z] of [[1.17, 0.27, 0.6], [0.66, 0.13, 0.605]] as const) {
      rig.at({ p: [0, y, z], r: [y > 1 ? -0.07 : 0.07, 0, 0] }, () => {
        rig.add(ring(r, 0.055, 24, 8), C.sun, { rough: 0.3, dark: 0 });
        rig.add(puck(r, 0.05, 0.02, 20), "#4AA8FF", { top: "#BDEBFF", glow: 0.45, rough: 0.1, dark: 0 });
        rig.add(rbox(r * 0.28, r * 0.9, 0.02, 0.01), C.white, { p: [-r * 0.32, -r * 0.35, 0.025], r: [0, 0, -0.5], dark: 0, glow: 0.3 });
      });
    }
    // Крылья-стабилизаторы с нашивкой.
    const fin = () => {
      const s = new THREE.Shape();
      s.moveTo(0, 0.82);
      s.bezierCurveTo(0.42, 0.7, 0.66, 0.3, 0.66, -0.42);
      s.quadraticCurveTo(0.6, -0.5, 0.52, -0.42);
      s.bezierCurveTo(0.4, -0.12, 0.2, 0.02, -0.06, 0.04);
      s.closePath();
      return cut(s, 0.13, 0.035, 8);
    };
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      rig.at({ r: [0, a, 0] }, () => {
        rig.add(fin(), C.red, { p: [0.5, 0.18, 0], rough: 0.4, dark: 0.16 });
        rig.add(puck(0.09, 0.16, 0.015, 12), C.white, { p: [0.86, 0.3, 0] });
      });
    }
    rig.add(loft([[-0.2, 0.36], [-0.16, 0.38], [0.02, 0.24], [0.02, 0]], 20), C.ink, { dark: 0, rough: 0.35 });
    rig.add(loft([[-0.2, 0.36], [-0.05, 0.2], [-0.04, 0]].reverse() as Array<[number, number]>, 20), "#5A3A6E", { dark: 0 });
    flame = rig.part({ p: [0, -0.12, 0] }, () => {
      rig.add(loft([[-0.62, 0], [-0.5, 0.1], [-0.25, 0.25], [-0.05, 0.3], [0.04, 0.22], [0.04, 0]], 14, (a, i) => 1 + 0.12 * Math.sin(a * 5 + i)), "#FF7A2E", { glow: 1.5, dark: 0, top: "#FFB13D" });
    });
    core = rig.part({ p: [0, -0.12, 0] }, () => {
      rig.add(loft([[-0.72, 0], [-0.35, 0.1], [-0.05, 0.17], [0.02, 0]], 12), "#FFF0A8", { glow: 1.8, dark: 0 });
      rig.halo([0, -0.3, 0], 1.35, "#FF8A3D", 0.85);
      rig.halo([0, -0.25, 0.1], 0.6, "#FFE9A0", 0.8);
    });
  });
  rig.veilOff();
  // Дым-вата вокруг стола.
  const puffs: THREE.Bone[] = [];
  const cotton: Array<[number, number, number]> = [[-0.75, -0.45, 0.36], [1.2, -0.35, 0.4], [0.3, 0.05, 0.3], [-0.95, -1.35, 0.42], [1.5, -1.3, 0.44], [0.85, 0.0, 0.26], [-0.32, -0.12, 0.26]];
  cotton.forEach(([x, z, r], i) =>
    puffs.push(
      rig.part({ p: [x, 0.3, z] }, () => {
        rig.add(blob(r, i, 0.09, 0.82, 11, 6), "#D9D4FA", { top: "#FFFFFF", dark: 0.1, rough: 0.95 });
        rig.add(blob(r * 0.62, i + 3, 0.09, 0.85, 8, 5), "#FFCFB0", { p: [r * 0.6 * (x > 0.25 ? -1 : 1), -r * 0.05, r * 0.32], top: "#FFF3E6", dark: 0.1, rough: 0.95 });
      })
    )
  );

  // ---------------- мачта обслуживания ----------------
  rig.part({ p: [1.62, 0.02, -2.05] }, () => {
    const H = 3.0;
    const q = 0.24;
    for (const x of [-q, q]) for (const z of [-q, q]) rig.add(rod([x, 0, z], [x, H, z], 0.045, 0.04, 6), C.coral, { rough: 0.45 });
    for (let i = 0; i < 6; i++) {
      const y = 0.1 + i * 0.5;
      for (const s of [-1, 1]) {
        rig.add(rod([-q, y, s * q], [q, y + 0.5, s * q], 0.024, 0.024, 5), C.white, { dark: 0 });
        rig.add(rod([s * q, y, q], [s * q, y + 0.5, -q], 0.024, 0.024, 5), C.white, { dark: 0 });
      }
      rig.add(rbox(q * 2.3, 0.045, q * 2.3, 0.015), C.coral, { p: [0, y + 0.46, 0] });
    }
    rig.add(bulb(0.08), "#FFD66B", { p: [0, H + 0.1, 0], glow: 1.6, blink: 0.7, dark: 0 });
    rig.halo([0, H + 0.1, 0], 0.4, "#FFD66B", 0.9, 0.7);
  });
  const arm = rig.part({ p: [1.5, 2.12, -1.9], r: [0, 0.66, 0] }, () => {
    rig.add(rbox(0.9, 0.12, 0.26, 0.04), C.sun, { p: [-0.42, 0, 0], rough: 0.4 });
    rig.add(rbox(0.16, 0.26, 0.36, 0.05), C.ink, { p: [-0.86, -0.07, 0] });
  });

  // ---------------- штанкет: небо на нитках ----------------
  const top = 4.3;
  const back = -2.75;
  const wide = 2.75;
  for (const s of [-1, 1]) {
    rig.ao(s * wide, back + 0.1, 0.5, 0.45, 0.45);
    rig.add(rod([s * wide, 0, back], [s * wide, top + 0.12, back], 0.07, 0.06, 8), "#7D86FF", { rough: 0.35 });
    rig.add(cyl(0.3, 0.24, 0.12, 0.04, 14), C.ink, { p: [s * wide, 0, back] });
    rig.add(plank([s * wide, 0.05, back + 0.55], [s * wide, 0.95, back], 0.07, 0.06), "#7D86FF", {});
  }
  rig.add(rod([-wide - 0.25, top, back], [wide + 0.25, top, back], 0.065, 0.065, 8), "#7D86FF", { rough: 0.35, dark: 0 });
  const hung: THREE.Bone[] = [];
  const hang = (x: number, len: number, build: () => void) =>
    hung.push(
      rig.part({ p: [x, top, back + 0.02] }, () => {
        rig.add(cyl(0.014, 0.014, len, 0.003, 5), "#E9E6FF", { p: [0, -len, 0], dark: 0 });
        rig.add(ring(0.085, 0.022, 10, 5), C.sun, { r: [0, Math.PI / 2, 0] });
        rig.at({ p: [0, -len, 0] }, build);
      })
    );
  const shine = (r: number, c: string, a: number, tilt: number) => () => {
    star(rig, r, c, { p: [0, -r * 0.86, 0], r: [0, 0, tilt], d: 0.12, glow: 0.85 });
    rig.halo([0, -r * 0.86, 0.1], r * 2.6, c, a);
  };
  hang(-0.62, 0.75, shine(0.27, "#FFD45E", 0.5, 0.15));
  hang(0.62, 0.42, shine(0.2, "#FFF0B8", 0.5, -0.2));
  hang(1.12, 1.35, shine(0.24, "#FFD45E", 0.5, 0.1));
  hang(2.35, 0.78, shine(0.3, "#FFC234", 0.5, -0.12));
  hang(-2.55, 0.55, shine(0.22, "#FFF0B8", 0.5, 0.2));
  hang(-1.08, 2.0, shine(0.18, "#FFF0B8", 0.45, -0.1));
  hang(1.72, 0.35, () => {
    // Месяц.
    const s = new THREE.Shape();
    s.moveTo(0.12, 0.4);
    s.bezierCurveTo(-0.36, 0.36, -0.46, -0.28, 0.04, -0.42);
    s.bezierCurveTo(0.18, -0.45, 0.32, -0.38, 0.38, -0.26);
    s.bezierCurveTo(0.06, -0.24, -0.1, 0.1, 0.12, 0.4);
    rig.add(cut(s, 0.13, 0.035, 8), "#FFF3C9", { p: [0.02, -0.38, 0], glow: 0.7, dark: 0.05 });
    rig.halo([0, -0.4, 0.1], 0.95, "#FFE9A8", 0.4);
  });

  // ---------------- планета с кольцом ----------------
  let globe!: THREE.Bone;
  const planet = rig.part({ p: [-1.95, top, back + 0.05] }, () => {
    rig.add(cyl(0.02, 0.02, 0.95, 0.004, 5), "#E9E6FF", { p: [0, -0.95, 0], dark: 0 });
    rig.at({ p: [0, -1.62, 0.25], r: [0.42, 0, 0.36] }, () => {
      globe = rig.part({}, () => {
        // Полосы газового гиганта: шар из поясов разного цвета.
        const bands = ["#FF8A5C", "#FFB27A", "#F26A8D", "#FFC98F", "#FF8A5C", "#E95C8A", "#FFB27A"];
        const R = 0.68;
        const M = bands.length * 2;
        for (let b = 0; b < bands.length; b++) {
          const rings: Array<readonly [number, number]> = [];
          for (let i = 0; i <= 2; i++) {
            const a = ((b * 2 + i) / M) * Math.PI;
            rings.push([-Math.cos(a) * R, Math.max(0, Math.sin(a) * R * (1 + (b % 2 ? 0.012 : 0)))]);
          }
          rig.add(loft(rings, 28), bands[b], { dark: 0, rough: 0.5, glow: 0.08 });
        }
        rig.add(ball(0.13, 10, 7), "#FFE2B8", { p: [0.4, 0.12, 0.47], s: [1, 0.7, 0.6], dark: 0 });
      });
      rig.add(loft([[-0.02, 0.86], [-0.02, 1.16], [0.02, 1.16], [0.02, 0.86], [-0.02, 0.86]], 44), "#FFE08A", { dark: 0, rough: 0.45, glow: 0.18 });
      rig.add(loft([[-0.016, 1.2], [-0.016, 1.3], [0.016, 1.3], [0.016, 1.2], [-0.016, 1.2]], 44), "#9FA8FF", { dark: 0, rough: 0.45, glow: 0.18 });
    });
  });

  // ---------------- прожекторы и пульт ----------------
  const left = spotlight(rig, { p: [-2.35, 0, 0.35], h: 1.15, color: "#5B63E6", aim: [-0.62, 2.12, 0], size: 0.85, beam: 3.5, spread: 1.0, alpha: 0.5, light: "#A9C6FF" });
  const right = spotlight(rig, { p: [2.75, 0, 0.1], h: 1.15, color: "#FF6F59", aim: [-0.55, -2.05, 0], size: 0.85, beam: 3.5, spread: 1.0, alpha: 0.45, light: "#FFC9A0" });
  rig.ao(1.25, 2.95, 0.55, 0.42, 0.45);
  rig.part({ p: [1.25, 0, 2.95], r: [0, -0.3, 0] }, () => {
    rig.add(rbox(0.72, 0.42, 0.42, 0.07, 2), "#5B63E6", { rough: 0.45 });
    rig.at({ p: [0, 0.4, 0.02], r: [0.42, 0, 0] }, () => {
      rig.add(rbox(0.76, 0.07, 0.5, 0.03), C.white, { rough: 0.4 });
      ["#FF5468", "#FFC234", "#35E0A1", "#6FC8FF"].forEach((c, i) => {
        rig.add(bulb(0.05), c, { p: [-0.24 + i * 0.16, 0.08, -0.1], glow: 1.4, blink: 0.1 + i * 0.23, dark: 0 });
        rig.halo([-0.24 + i * 0.16, 0.1, -0.1], 0.17, c, 0.6, 0.1 + i * 0.23);
      });
      rig.add(cyl(0.13, 0.13, 0.05, 0.02, 16), C.ink, { p: [0, 0.06, 0.11] });
      rig.add(cyl(0.1, 0.085, 0.08, 0.03, 16), C.red, { p: [0, 0.1, 0.11], glow: 0.5, rough: 0.3 });
    });
  });
  // Флаг.
  rig.part({ p: [-1.62, 0, 2.95] }, () => {
    rig.add(rod([0, 0, 0], [0, 0.85, 0], 0.028), C.white, {});
    rig.add(cut(rectShape(0.5, 0.32, 0.05), 0.04, 0.012, 4), C.coral, { p: [0.27, 0.66, 0], rough: 0.7 });
    star(rig, 0.09, C.white, { p: [0.27, 0.66, 0.03], d: 0.02 });
  });
  for (const [x, z, r, s] of [[-3.15, -1.6, 0.42, 1], [-2.7, -1.95, 0.3, 2], [3.05, -1.75, 0.4, 3], [3.35, 0.35, 0.22, 4]] as const) {
    rig.ao(x, z, r * 1.5, r * 1.3, 0.45);
    rig.add(blob(r, s, 0.16, 0.8, 9, 6), "#6F69C9", { p: [x, r * 0.5, z], top: "#B4AFF2", rough: 0.95 });
  }

  const r0 = rest(rocket);
  const a0 = rest(arm);
  const l0 = rest(left);
  const q0 = rest(right);
  const p0 = puffs.map(rest);
  return {
    stand: [0, 0.015, 1.5],
    label: [0, 5.0, -1.6],
    tick(t, k) {
      // Ракета дрожит на старте и рвётся вверх, но не улетает.
      const push = Math.max(0, Math.sin(t * 0.5)) * k;
      r0.b.position.set(r0.p.x + Math.sin(t * 41) * 0.008 * k, r0.p.y + push * 0.1 + Math.sin(t * 53) * 0.006 * k, r0.p.z);
      r0.b.rotation.z = Math.sin(t * 1.3) * 0.012 * k;
      const f = 1 + (0.16 * Math.sin(t * 23) + 0.12 * Math.sin(t * 37 + 1) + push * 0.35) * k;
      flame.scale.set(1 + 0.08 * Math.sin(t * 29) * k, f, 1 + 0.08 * Math.cos(t * 31) * k);
      core.scale.set(1, 1 + (0.2 * Math.sin(t * 31 + 2) + push * 0.3) * k, 1);
      a0.b.rotation.y = a0.r.y - push * 0.35;
      p0.forEach((p, i) => {
        const s = 1 + Math.sin(t * 1.4 + i * 1.9) * 0.09 * k + push * 0.14;
        p.b.scale.setScalar(s);
        p.b.position.y = p.p.y + Math.sin(t * 1.1 + i) * 0.03 * k;
      });
      hung.forEach((b, i) => {
        b.rotation.z = Math.sin(t * 0.9 + i * 1.3) * 0.07 * k;
        b.rotation.y = Math.sin(t * 0.6 + i * 2.1) * 0.5 * k;
      });
      planet.rotation.z = Math.sin(t * 0.55) * 0.05 * k;
      globe.rotation.y = t * 0.45;
      l0.b.rotation.y = l0.r.y + Math.sin(t * 0.55) * 0.12 * k;
      q0.b.rotation.y = q0.r.y - Math.sin(t * 0.48 + 1) * 0.12 * k;
    },
  };
}
