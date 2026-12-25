import * as THREE from "three";
import type { Rig } from "./rig";
import { ball, blob, bulb, chip, cloudShape, cord, cut, cyl, loft, plank, puck, rbox, rectShape, ring, rod, starShape, tag } from "./shapes";
import { C, bush, platform, spotlight, star, tapeMark, tree, tripod } from "./props";
import { rest, type StageSet } from "./stage";

/** База: монтажная под открытым небом — два монитора, режиссёрский стул, «пушка». */
export function buildBase(rig: Rig): StageSet {
  platform(rig, { seed: 4.1, top: "#F3EAD7", rim: "#35C796", edge: "#FFE6C2", layers: ["#25B084", "#1B9A75", "#158366", "#126C5A", "#10564C"] });
  // Плитка павильона: шахматка вставками, с просветом по краю.
  for (let i = -4; i <= 4; i++)
    for (let j = -4; j <= 4; j++) {
      const x = i * 0.78;
      const z = j * 0.78;
      if ((i + j) % 2 || Math.hypot(x, z) > 3.05) continue;
      rig.add(chip(0.74, 0.03, 0.74, 0.012), "#BFE9D6", { p: [x, -0.008, z], dark: 0, rough: 0.55 });
    }
  // Ковёр под столом.
  rig.add(cut(rectShape(4.3, 2.1, 0.5), 0.05, 0.02, 8), "#FF8A6B", { p: [0.1, 0.035, -0.9], r: [-Math.PI / 2, 0, 0], dark: 0, rough: 0.95 });
  rig.add(cut(rectShape(3.95, 1.76, 0.4), 0.05, 0.02, 8), "#FFF1D8", { p: [0.1, 0.045, -0.9], r: [-Math.PI / 2, 0, 0], dark: 0, rough: 0.95 });
  rig.add(cut(rectShape(3.7, 1.52, 0.32), 0.05, 0.02, 8), "#FF6F59", { p: [0.1, 0.055, -0.9], r: [-Math.PI / 2, 0, 0], dark: 0, rough: 0.95 });
  tapeMark(rig, [0, 0.025, 1.5], "#FF6F59");
  rig.endFloor();

  rig.veilOn();
  // ---------------- монтажный стол ----------------
  rig.ao(0.1, -1.2, 2.05, 0.95, 0.5, 0, 0.09);
  const desk = 1.02;
  rig.part({ p: [0.1, 0.06, -1.25] }, () => {
    rig.add(rbox(3.5, 0.13, 1.15, 0.05, 2), "#FFC98C", { p: [0, desk - 0.13, 0], rough: 0.6, dark: 0.08 });
    for (const s of [-1, 1]) {
      for (const z of [-0.4, 0.4]) rig.add(plank([s * 1.25, desk - 0.1, z * 0.7], [s * 1.5, 0, z], 0.12, 0.12, 0.03), C.white, { rough: 0.45 });
      rig.add(plank([s * 1.38, 0.42, -0.36], [s * 1.38, 0.42, 0.36], 0.08, 0.08), C.white, {});
    }
    // Тумба с ящиками.
    rig.add(rbox(0.72, 0.74, 0.84, 0.06, 2), "#35C796", { p: [0.86, 0.1, 0], rough: 0.5 });
    for (const y of [0.16, 0.39, 0.62]) {
      rig.add(tag(0.6, 0.18, 0.05, 0.015), "#7FE3BE", { p: [0.86, y + 0.09, 0.42] });
      rig.add(tag(0.2, 0.035, 0.05, 0.01), C.white, { p: [0.86, y + 0.1, 0.46] });
    }
    // Клавиатура с цветными клавишами, колесо, кружка, наушники.
    rig.add(rbox(1.0, 0.05, 0.36, 0.02), C.white, { p: [-0.25, desk, 0.32], rough: 0.4 });
    const keys = [C.coral, C.grey, C.sun, C.grey, C.mint, C.blue, C.grey, C.pink];
    for (let r = 0; r < 3; r++) for (let q = 0; q < 8; q++) rig.add(chip(0.095, 0.035, 0.085, 0.012), keys[(q + r * 3) % 8], { p: [-0.655 + q * 0.116, desk + 0.045, 0.215 + r * 0.105], dark: 0 });
    rig.add(cyl(0.16, 0.16, 0.07, 0.02, 18), C.ink, { p: [0.52, desk, 0.33], rough: 0.4 });
    rig.add(cyl(0.12, 0.12, 0.05, 0.015, 18), C.coral, { p: [0.52, desk + 0.06, 0.33], rough: 0.3 });
    rig.add(ball(0.025, 6, 4), C.white, { p: [0.52, desk + 0.115, 0.4], dark: 0 });
    rig.at({ p: [1.36, desk, 0.3] }, () => {
      rig.add(cyl(0.11, 0.125, 0.25, 0.03, 14), C.sun, { rough: 0.35 });
      rig.add(cyl(0.1, 0.1, 0.01, 0.002, 12), "#7A4A2E", { p: [0, 0.243, 0], dark: 0 });
      rig.add(ring(0.075, 0.022, 12, 6, Math.PI * 1.2), C.sun, { p: [0.13, 0.13, 0], r: [0, 0, -Math.PI * 0.6] });
    });
  });

  // ---------------- мониторы ----------------
  const W = 1.58;
  const H = 0.98;
  const monitor = (x: number, turn: number, screen: () => void) =>
    rig.at({ p: [0.1 + x, 0.06 + desk, -1.45], r: [0, turn, 0] }, () => {
      rig.add(rbox(0.5, 0.05, 0.32, 0.02), C.ink, { rough: 0.4 });
      rig.add(rod([0, 0.03, -0.04], [0, 0.4, -0.06], 0.055), C.ink, { rough: 0.4 });
      rig.at({ p: [0, 0.2 + H / 2, 0], r: [-0.05, 0, 0] }, () => {
        rig.add(cut(rectShape(W + 0.16, H + 0.16, 0.12), 0.13, 0.035, 6), C.ink, { rough: 0.35, dark: 0.1 });
        rig.add(cut(rectShape(W, H, 0.06), 0.02, 0.004, 5), "#1F2A5A", { p: [0, 0, 0.062], rough: 0.25, dark: 0, glow: 0.25 });
        rig.add(rbox(0.22, 0.03, 0.02, 0.008), C.grey, { p: [0, -H / 2 - 0.055, 0.07] });
        rig.at({ p: [0, 0, 0.078] }, screen);
      });
    });
  const lit = (g = 0.75) => ({ dark: 0, rough: 0.3, glow: g });
  const tile = (w: number, h: number) => tag(w, h, 0.012, 0.004);
  let head!: THREE.Bone;
  let sun!: THREE.Bone;
  let ship!: THREE.Bone;
  // Левый — дорожки монтажа с бегущей меткой.
  monitor(-0.84, 0.17, () => {
    const rows: Array<[number, ReadonlyArray<readonly [number, number, string]>]> = [
      [0.02, [[-0.52, 0.36, "#FF8A6B"], [-0.13, 0.34, "#FFC94A"], [0.24, 0.32, "#FF8A6B"], [0.56, 0.24, "#FFC94A"]]],
      [-0.13, [[-0.44, 0.5, "#6BB8FF"], [0.08, 0.44, "#6BB8FF"], [0.5, 0.3, "#A68BFF"]]],
      [-0.28, [[-0.36, 0.66, "#4FE0AC"], [0.36, 0.6, "#4FE0AC"]]],
    ];
    for (const [y, clips] of rows) for (const [x, w, c] of clips) rig.add(tile(w, 0.12), c, { p: [x, y, 0], ...lit() });
    for (let i = 0; i < 22; i++) rig.add(tile(0.018, 0.02 + 0.07 * Math.abs(Math.sin(i * 1.9) * Math.cos(i * 0.7))), "#E4FFF4", { p: [-0.64 + i * 0.058, -0.28, 0.008], ...lit(0.9) });
    // Кадры над дорожками.
    ["#FFB37A", "#7CC4F2", "#8A5BE8", "#35C796"].forEach((c, i) => {
      rig.add(tile(0.32, 0.22), c, { p: [-0.54 + i * 0.36, 0.3, 0], ...lit(0.55) });
      rig.add(puck(0.045, 0.012, 0.002, 12), "#FFF6D2", { p: [-0.6 + i * 0.36, 0.34, 0.008], ...lit(1) });
      rig.add(tile(0.32, 0.07), C.ink, { p: [-0.54 + i * 0.36, 0.225, 0.006], ...lit(0.2) });
    });
    rig.add(tile(1.46, 0.02), "#5766B0", { p: [0, 0.13, 0], ...lit(0.6) });
    head = rig.part({ p: [-0.66, 0, 0.02] }, () => {
      rig.add(tile(0.022, 0.52), "#FFFFFF", { p: [0, -0.12, 0], ...lit(1.2) });
      rig.add(cut(starShape(0.05, 0.05, 3), 0.014, 0.002, 1), "#FFFFFF", { p: [0, 0.14, 0], r: [0, 0, Math.PI], ...lit(1.2) });
      rig.halo([0, -0.1, 0.02], 0.3, "#BFD4FF", 0.35);
    });
  });
  // Правый — готовый кадр: закат, холмы, летит ракета.
  monitor(0.9, -0.17, () => {
    rig.add(tile(1.46, 0.72), "#FF9A6E", { p: [0, 0.08, 0], top: "#7F60E8", ...lit(0.6) });
    sun = rig.part({ p: [0.32, 0.08, 0.01] }, () => rig.add(puck(0.17, 0.012, 0.002, 22), "#FFE9A8", lit(1.1)));
    const hills = (dx: number, k: number) => {
      const s = new THREE.Shape();
      s.moveTo(-0.73, -0.28);
      for (let i = 0; i <= 14; i++) s.lineTo(-0.73 + (i / 14) * 1.46, -0.12 + k + 0.08 * Math.sin(i * 0.7 + dx) + 0.03 * Math.sin(i * 1.7));
      s.lineTo(0.73, -0.28);
      s.closePath();
      return cut(s, 0.01, 0, 2);
    };
    rig.add(hills(0.4, 0.05), "#C44A8C", { p: [0, 0, 0.018], ...lit(0.55) });
    rig.add(hills(2.6, -0.04), "#5A2F8F", { p: [0, 0, 0.03], ...lit(0.5) });
    ship = rig.part({ p: [-0.3, 0.12, 0.045] }, () => {
      rig.at({ r: [0, 0, -0.7] }, () => {
        rig.add(tile(0.08, 0.2), "#FFFFFF", lit(1));
        rig.add(cut(starShape(0.07, 0.07, 3), 0.014, 0.002, 1), C.coral, { p: [0, 0.11, 0], ...lit(1) });
        rig.add(cut(starShape(0.05, 0.05, 3), 0.014, 0.002, 1), C.sun, { p: [0, -0.13, 0], r: [0, 0, Math.PI], ...lit(1.4) });
      });
    });
    for (const [i, c] of [C.coral, C.white, C.white].entries()) rig.add(puck(0.035, 0.012, 0.002, 10), c, { p: [-0.12 + i * 0.12, -0.38, 0], ...lit(0.9) });
    rig.add(tile(1.4, 0.022), "#5766B0", { p: [0, -0.31, 0], ...lit(0.7) });
    rig.add(tile(0.62, 0.026), C.coral, { p: [-0.39, -0.31, 0.006], ...lit(1) });
  });
  rig.halo([-0.75, 1.75, -1.2], 1.5, "#7FA6FF", 0.16);
  rig.halo([1.0, 1.75, -1.2], 1.5, "#FF9A8A", 0.16);

  // ---------------- режиссёрский стул ----------------
  rig.ao(-2.25, 0.28, 0.75, 0.66, 0.45);
  rig.part({ p: [-2.25, 0.02, 0.2], r: [0, 0.55, 0] }, () => {
    const wood = { rough: 0.6, dark: 0.05 };
    for (const z of [-0.36, 0.36]) {
      rig.add(plank([-0.44, 0.04, z], [0.44, 0.72, z], 0.08, 0.06), C.wood, wood);
      rig.add(plank([0.44, 0.04, z * 0.86], [-0.44, 0.72, z * 0.86], 0.08, 0.06), C.woodDark, wood);
    }
    for (const x of [-0.46, 0.46]) {
      rig.add(plank([x, 0.03, -0.42], [x, 0.03, 0.42], 0.08, 0.06), C.woodDark, wood);
      rig.add(plank([x, 0.72, -0.42], [x, 0.72, 0.42], 0.08, 0.07), C.wood, wood);
      rig.add(plank([x, 0.72, 0.3], [x, 1.06, 0.3], 0.07, 0.06), C.wood, wood);
      rig.add(plank([x, 0.72, -0.36], [x, 1.62, -0.42], 0.07, 0.06), C.wood, wood);
      rig.add(rbox(0.11, 0.06, 0.8, 0.025), C.wood, { p: [x, 1.05, -0.05], ...wood });
    }
    rig.add(rbox(0.94, 0.05, 0.72, 0.02), "#E8344F", { p: [0, 0.72, 0], rough: 0.85 });
    rig.add(rbox(1.02, 0.42, 0.06, 0.03), "#E8344F", { p: [0, 1.18, -0.4], r: [-0.06, 0, 0], rough: 0.85 });
    star(rig, 0.14, C.white, { p: [0, 1.39, -0.345], d: 0.03 });
    // Рупор на сиденье.
    rig.at({ p: [0.1, 0.94, 0.05], r: [0, 0.6, Math.PI / 2 - 0.1] }, () => {
      rig.add(loft([[-0.22, 0], [-0.22, 0.05], [0.1, 0.09], [0.24, 0.19], [0.26, 0.19], [0.24, 0.15], [0.1, 0.05]], 16), C.sun, { dark: 0, rough: 0.35 });
      rig.add(cyl(0.1, 0.1, 0.05, 0.012, 14), C.white, { p: [0, 0.02, 0] });
    });
  });

  rig.veilOff();
  // ---------------- микрофон-«пушка» ----------------
  rig.ao(2.75, -0.45, 0.7, 0.7, 0.42);
  rig.part({ p: [2.75, 0, -0.5] }, () => {
    tripod(rig, 1.35, 0.56, C.inkSoft, C.ink, 0.045, 0.2);
    rig.add(rod([0, 1.2, 0], [0, 2.72, 0], 0.045), C.grey, { rough: 0.3 });
    rig.add(cyl(0.09, 0.09, 0.16, 0.03, 12), C.sun, { p: [0, 1.3, 0] });
  });
  const boom = rig.part({ p: [2.75, 2.76, -0.5], r: [0, 0.5, 0] }, () => {
    rig.add(ball(0.12, 10, 8), C.sun, { rough: 0.35 });
    rig.add(rod([0.95, -0.42, 0], [-1.75, 0.76, 0], 0.045, 0.035), C.ink, { rough: 0.4 });
    rig.add(cyl(0.15, 0.15, 0.3, 0.05, 12), C.coral, { p: [0.95, -0.52, 0], r: [0, 0, 1.16] });
    // Пушистая ветрозащита.
    rig.at({ p: [-1.82, 0.62, 0], r: [0.25, 0.3, 0] }, () => {
      rig.add(rod([0.04, 0.16, 0], [0, -0.02, 0], 0.03), C.ink, {});
      rig.at({ p: [0, -0.2, 0], r: [Math.PI / 2, 0, 0] }, () => {
        const rings: Array<readonly [number, number]> = [];
        for (let i = 0; i <= 13; i++) {
          const f = i / 13;
          rings.push([-0.56 + f * 1.12, i === 0 || i === 13 ? 0 : 0.2 * Math.pow(Math.sin(f * Math.PI), 0.42)]);
        }
        rig.add(loft(rings, 18, (a, i) => 1 + 0.11 * Math.sin(a * 9 + i * 2.2), 0.5), "#B9B4D8", { top: "#E9E6F7", dark: 0.1, rough: 0.98, noise: 0.08 });
        rig.add(cyl(0.12, 0.13, 0.2, 0.03, 12), C.ink, { p: [0, -0.7, 0] });
      });
    });
  });

  // ---------------- задник и мелочи ----------------
  const clouds: THREE.Bone[] = [];
  for (const [x, y, z, w] of [[-2.15, 2.65, -2.35, 1.75], [2.1, 3.0, -2.3, 1.5], [0.15, 3.3, -2.75, 1.15]] as const) {
    rig.add(rod([x, 0, z - 0.07], [x, y + 0.05, z - 0.07], 0.04), C.white, { rough: 0.6 });
    rig.add(cyl(0.22, 0.18, 0.08, 0.02, 12), C.mint, { p: [x, 0, z - 0.07] });
    clouds.push(
      rig.part({ p: [x, y, z] }, () => {
        rig.add(cut(cloudShape(w * 1.1), 0.08, 0.02, 5), "#8FD3FF", { p: [0.05, -0.05, -0.08], dark: 0.05, rough: 0.8 });
        rig.add(cut(cloudShape(w), 0.12, 0.03, 5), "#FFFFFF", { dark: 0.06, rough: 0.8 });
      })
    );
  }
  const crown = tree(rig, [-3.1, 0, -1.25], 1.7, 4, "#1F9A74", "#7FE0A6");
  // Кактус в горшке — единственный зритель.
  rig.ao(-2.0, -1.5, 0.4, 0.4, 0.4);
  rig.part({ p: [-2.02, 0.02, -1.6] }, () => {
    rig.add(loft([[0, 0], [0, 0.2], [0.05, 0.22], [0.3, 0.28], [0.32, 0.33], [0.42, 0.33], [0.42, 0.27], [0.38, 0]], 16), C.coral, { rough: 0.7 });
    rig.add(blob(0.24, 2, 0.03, 1.5, 14, 9), "#2FA97F", { p: [0, 0.68, 0], top: "#7FE0A6" });
    rig.add(rod([0.18, 0.62, 0], [0.38, 0.7, 0], 0.08), "#2FA97F", {});
    rig.add(blob(0.1, 5, 0.03, 1.5, 9, 6), "#2FA97F", { p: [0.4, 0.82, 0], top: "#7FE0A6" });
    rig.add(bulb(0.08), C.pink, { p: [0, 1.06, 0], dark: 0 });
  });
  bush(rig, [3.05, 0, -1.55], 0.42, 3, "#1F9A74", "#7FE0A6", C.sun);
  const lamp = spotlight(rig, { p: [3.2, 0, 0.55], h: 1.45, color: "#35C796", aim: [-0.12, -1.0, 0], size: 0.72, beam: 2.2, spread: 0.85, alpha: 0.2, light: "#FFF0C2" });
  // Жёсткие диски стопкой и кабели.
  rig.ao(1.35, 3.05, 0.42, 0.34, 0.4);
  rig.part({ p: [1.35, 0.02, 3.0], r: [0, -0.35, 0] }, () => {
    ["#FF6F59", "#FFFDF6", "#3E8BF2"].forEach((c, i) => {
      rig.add(rbox(0.56, 0.12, 0.4, 0.035), c, { p: [i * 0.03 - 0.03, i * 0.125, 0], r: [0, i * 0.18 - 0.1, 0], rough: 0.4 });
      rig.add(bulb(0.022), "#8CFFC9", { p: [0.18, i * 0.125 + 0.06, 0.2], glow: 1.5, blink: 0.2 + i * 0.3, dark: 0 });
    });
  });
  rig.add(cord([[1.0, 0.09, -1.8], [1.9, 0.05, -1.9], [2.5, 0.05, -1.2], [2.75, 0.05, -0.5]], 0.03, 16, 5), C.ink, { dark: 0 });
  rig.add(cord([[-0.7, 0.09, -1.75], [-1.3, 0.05, -2.3], [-0.4, 0.05, -2.7], [0.8, 0.05, -2.5]], 0.03, 16, 5), C.ink, { dark: 0 });

  const b0 = rest(boom);
  const h0 = rest(head);
  const s0 = rest(sun);
  const p0 = rest(ship);
  const l0 = rest(lamp);
  const cl = clouds.map(rest);
  return {
    stand: [0, 0.03, 1.5],
    label: [0, 4.7, -1.4],
    tick(t, k) {
      h0.b.position.x = h0.p.x + ((t * 0.16 + 0.35) % 1) * 1.32;
      s0.b.position.y = s0.p.y + Math.sin(t * 0.35) * 0.12 * k;
      const f = (t * 0.12 + 0.4) % 1;
      p0.b.position.set(p0.p.x - 0.3 + f * 1.1, p0.p.y - 0.12 + Math.sin(f * Math.PI) * 0.26, p0.p.z);
      p0.b.scale.setScalar(Math.max(0.001, Math.min(1, Math.min(f, 1 - f) * 10)));
      p0.b.rotation.z = -f * 1.1 + 0.4;
      b0.b.rotation.y = b0.r.y + Math.sin(t * 0.5) * 0.16 * k;
      b0.b.rotation.z = Math.sin(t * 0.8) * 0.03 * k;
      l0.b.rotation.y = l0.r.y + Math.sin(t * 0.45) * 0.12 * k;
      crown.rotation.z = Math.sin(t * 1.2) * 0.035 * k;
      cl.forEach((c, i) => {
        c.b.position.x = c.p.x + Math.sin(t * 0.4 + i * 2.1) * 0.14 * k;
        c.b.position.y = c.p.y + Math.sin(t * 0.7 + i) * 0.04 * k;
      });
    },
  };
}
