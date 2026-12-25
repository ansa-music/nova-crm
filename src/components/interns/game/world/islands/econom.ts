import * as THREE from "three";
import type { Rig } from "./rig";
import { ball, bulb, cloudShape, cord, cut, cyl, loft, plank, puck, rbox, rod, wob } from "./shapes";
import { C, bush, clapperboard, movieCamera, platform, tapeMark, tree, tripod } from "./props";
import { rest, type StageSet } from "./stage";

/** Эконом: рассветная поляна — штатив с камерой, хлопушка, софтбокс, картонное солнце. */
export function buildEconom(rig: Rig): StageSet {
  platform(rig, { seed: 2.6, top: "#9BDB7C", rim: "#6FC069", edge: "#FFD9A8", layers: ["#F08A55", "#E0703F", "#CB5A35", "#AF4931", "#8F3B30"] });
  // Тропинка по поляне и полосы стрижки.
  rig.add(loft([[0, 0.98], [0.03, 0.94], [0.03, 0]], 30, (a) => 1 + wob(a, 4, 0.08)), "#FFE3AE", { p: [0, 0, 1.5], s: [1.5, 1, 1], dark: 0, rough: 0.9 });
  for (const [x, z, s] of [[-2.3, 1.75, 0.36], [2.35, 1.7, 0.4], [-3.0, 1.95, 0.28], [3.05, 1.95, 0.3]] as const) rig.add(loft([[0, s], [0.025, s * 0.94], [0.025, 0]], 16, (a) => 1 + wob(a, x, 0.1)), "#FFE3AE", { p: [x, 0, z], dark: 0, rough: 0.9 });
  for (const [x, z, s] of [[-1.7, -2.3, 1.2], [1.9, -1.7, 1.3], [-2.6, 0.2, 0.8]] as const) rig.add(loft([[0, s], [0.012, s * 0.97], [0.012, 0]], 24, (a) => 1 + wob(a, z, 0.12)), "#8ACF6E", { p: [x, 0, z], s: [1.25, 1, 0.8], dark: 0, rough: 0.9 });
  tapeMark(rig, [0, 0.032, 1.5], "#FF6F59");
  rig.endFloor();

  // ---------------- картонное солнце ----------------
  const sun = rig.part({ p: [0.35, 2.05, -2.55] }, () => {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      rig.at({ r: [0, 0, a] }, () => rig.add(plank([0, 1.2, 0], [0, i % 2 ? 1.66 : 1.9, 0], i % 2 ? 0.2 : 0.27, 0.07, 0.03), i % 2 ? "#FFB347" : "#FF8E4A", { dark: 0, rough: 0.7, glow: 0.12 }));
    }
    rig.add(puck(1.28, 0.12, 0.03, 40), "#FF9F4F", { dark: 0, rough: 0.7, glow: 0.12 });
    rig.add(puck(1.12, 0.14, 0.03, 36), "#FFC54A", { p: [0, 0, 0.02], dark: 0, rough: 0.65, glow: 0.22 });
    rig.add(puck(0.86, 0.14, 0.03, 32), "#FFDB7A", { p: [0, 0, 0.05], dark: 0, rough: 0.65, glow: 0.25 });
  });
  rig.ao(0.35, -2.6, 1.1, 0.4, 0.4);
  rig.part({ p: [0.35, 0, -2.72] }, () => {
    rig.add(plank([-0.55, 0, 0], [-0.4, 2.0, 0], 0.14, 0.08), C.wood, { rough: 0.85 });
    rig.add(plank([0.55, 0, 0], [0.4, 2.0, 0], 0.14, 0.08), C.wood, { rough: 0.85 });
    rig.add(plank([-0.8, 0.5, 0.02], [0.8, 0.5, 0.02], 0.12, 0.08), C.woodDark, { rough: 0.85 });
  });
  // Холмы-задники из картона.
  const hill = (w: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.bezierCurveTo(-w * 0.3, h * 1.25, w * 0.18, h * 1.3, w / 2, 0);
    s.closePath();
    return s;
  };
  rig.ao(-1.2, -2.25, 1.4, 0.35, 0.36);
  rig.add(cut(hill(2.9, 1.15), 0.1, 0.02, 6), "#4FB277", { p: [-1.25, 0, -2.3], top: "#86D992", dark: 0.1, rough: 0.85 });
  rig.add(cut(hill(2.3, 0.8), 0.1, 0.02, 9), "#37A172", { p: [1.95, 0, -2.2], top: "#6FCF8D", dark: 0.1, rough: 0.85 });
  // Облака на палочках.
  const clouds: THREE.Bone[] = [];
  for (const [x, y, z, w] of [[-1.45, 2.75, -2.2, 1.35], [2.15, 2.2, -2.35, 1.15]] as const) {
    rig.add(rod([x, 0, z - 0.06], [x, y + 0.05, z - 0.06], 0.035), C.wood, { rough: 0.8 });
    clouds.push(rig.part({ p: [x, y, z] }, () => rig.add(cut(cloudShape(w), 0.12, 0.03, 5), "#FFF7EA", { top: "#FFFFFF", dark: 0.08, rough: 0.8 })));
  }

  rig.veilOn();
  // ---------------- штатив с камерой ----------------
  rig.ao(1.75, -0.35, 1.05, 0.95, 0.42);
  rig.part({ p: [1.75, 0, -0.45] }, () => {
    tripod(rig, 1.35, 0.72, "#FF6F59", C.ink, 0.062, 0.3);
    rig.add(cyl(0.17, 0.15, 0.16, 0.04, 14), C.ink, { p: [0, 1.32, 0], rough: 0.4 });
  });
  let reels: THREE.Bone[] = [];
  const cam = rig.part({ p: [1.75, 1.62, -0.45], r: [-0.04, -0.72, 0] }, () => {
    rig.add(rbox(0.34, 0.14, 0.5, 0.04), C.inkSoft, { p: [0, -0.16, 0] });
    rig.add(rod([-0.1, -0.1, -0.25], [-0.42, -0.42, -0.95], 0.035), C.ink, {});
    rig.add(ball(0.065, 8, 6), C.coral, { p: [-0.42, -0.42, -0.95] });
    rig.at({ p: [0, 0.3, 0] }, () => {
      reels = movieCamera(rig, "#FFF1D8", 1.12).reels;
    });
  });

  // ---------------- хлопушка ----------------
  rig.ao(-1.72, -0.72, 1.05, 0.45, 0.48, 0.3);
  let bar!: THREE.Bone;
  rig.part({ p: [-1.72, 0.02, -0.75], r: [-0.13, 0.34, 0] }, () => {
    bar = clapperboard(rig, 1.72, "#FF6F59");
    rig.add(plank([0.3, 0.9, -0.08], [0.42, 0.05, -0.62], 0.12, 0.06), C.wood, { rough: 0.85 });
    rig.add(plank([-0.3, 0.9, -0.08], [-0.42, 0.05, -0.62], 0.12, 0.06), C.wood, { rough: 0.85 });
  });

  rig.veilOff();
  // ---------------- софтбокс ----------------
  rig.ao(-3.05, 0.35, 0.72, 0.7, 0.4);
  rig.part({ p: [-3.05, 0, 0.3] }, () => {
    tripod(rig, 1.3, 0.52, C.inkSoft, C.ink, 0.045, 0.9);
    rig.add(rod([0, 1.2, 0], [0, 1.95, 0], 0.045), C.grey, { rough: 0.3 });
  });
  const soft = rig.part({ p: [-3.05, 2.02, 0.3], r: [0.24, 0.95, 0] }, () => {
    rig.at({ r: [Math.PI / 2, 0, 0] }, () => {
      const sq = (a: number) => {
        const q = Math.pow(Math.pow(Math.abs(Math.cos(a)), 6) + Math.pow(Math.abs(Math.sin(a)), 6), -1 / 6);
        return q;
      };
      rig.add(loft([[-0.36, 0], [-0.36, 0.13], [-0.1, 0.17], [-0.06, 0.2], [0.34, 0.56], [0.42, 0.57], [0.42, 0.52]], 32, (a, i) => (i < 3 ? 1 : sq(a))), C.ink, { dark: 0, rough: 0.6 });
      rig.add(loft([[0.34, 0.53], [0.42, 0.5], [0.45, 0.3], [0.46, 0]], 32, sq, 2), "#FFF2CF", { glow: 1.05, dark: 0, rough: 0.5 });
    });
    rig.halo([0, 0, 0.55], 1.15, "#FFDB9A", 0.55);
    rig.beam(0.5, 1.25, 2.6, "#FFE2A6", 0.3, { p: [0, 0, 0.45] });
  });

  // ---------------- зелень ----------------
  const crowns = [
    tree(rig, [-3.0, 0, -1.35], 1.75, 1, "#2E9E68", "#8FE08E"),
    tree(rig, [3.15, 0, -1.2], 1.55, 5, "#2E9E68", "#8FE08E"),
    tree(rig, [2.72, 0, -2.0], 1.9, 8, "#1F8A63", "#66CF8A", "cone"),
    tree(rig, [-2.35, 0, -2.2], 1.5, 11, "#1F8A63", "#66CF8A", "cone"),
  ];
  bush(rig, [3.2, 0, 0.35], 0.36, 2, "#35A86D", "#9BE58F", "#FFF7EA");
  bush(rig, [-0.55, 0, -1.75], 0.34, 6, "#35A86D", "#9BE58F", C.coral);
  bush(rig, [1.35, 0, 3.12], 0.27, 9, "#35A86D", "#9BE58F", C.sun);
  // Цветы.
  const meadow = [[-0.35, 3.3], [-0.95, 3.05], [0.35, 3.5], [-1.5, 3.05], [0.7, 2.85], [-3.45, 0.9], [-2.1, -0.05], [3.5, 0.75], [2.55, 0.35], [-0.2, -0.75]] as const;
  for (const [i, [x, z]] of meadow.entries()) {
    const c = [C.coral, "#FFFDF6", C.sun, C.pink][i % 4];
    rig.add(cyl(0.018, 0.018, 0.2, 0.004, 5), "#3FA764", { p: [x, 0, z] });
    for (let q = 0; q < 5; q++) rig.add(ball(0.055, 5, 3), c, { p: [x + Math.cos(q * 1.257) * 0.062, 0.21, z + Math.sin(q * 1.257) * 0.062], s: [1, 0.6, 1], dark: 0 });
    rig.add(bulb(0.042), C.sun, { p: [x, 0.235, z], dark: 0 });
  }
  // Кабель от софтбокса к катушке.
  rig.add(cord([[-3.05, 0.05, 0.3], [-2.5, 0.05, 0.55], [-2.1, 0.05, 0.2], [-1.2, 0.05, 0.35], [-0.6, 0.05, -0.3], [0.4, 0.05, -0.35]], 0.032, 24, 5), C.ink, { dark: 0 });
  rig.part({ p: [0.55, 0, -0.5], r: [0, 0.5, 0] }, () => {
    rig.add(puck(0.24, 0.05, 0.015, 16), C.sun, { p: [0, 0.25, 0.13] });
    rig.add(puck(0.24, 0.05, 0.015, 16), C.sun, { p: [0, 0.25, -0.13] });
    rig.add(puck(0.18, 0.24, 0.02, 14), C.ink, { p: [0, 0.25, 0] });
  });
  rig.ao(0.55, -0.5, 0.36, 0.3, 0.4);

  const c0 = rest(cam);
  const f0 = rest(soft);
  const u0 = rest(sun);
  const cl = clouds.map(rest);
  return {
    stand: [0, 0.035, 1.5],
    label: [0, 4.65, -1.4],
    tick(t, k) {
      reels.forEach((b, i) => (b.rotation.z = -t * (i ? 1.6 : 1.35)));
      c0.b.rotation.y = c0.r.y + Math.sin(t * 0.55) * 0.2 * k;
      f0.b.rotation.y = f0.r.y + Math.sin(t * 0.4 + 1) * 0.05 * k;
      u0.b.rotation.z = t * 0.12;
      u0.b.position.y = u0.p.y + Math.sin(t * 0.5) * 0.05 * k;
      cl.forEach((c, i) => {
        c.b.position.x = c.p.x + Math.sin(t * 0.45 + i * 2) * 0.12 * k;
        c.b.position.y = c.p.y + Math.sin(t * 0.8 + i) * 0.03 * k;
      });
      crowns.forEach((b, i) => {
        b.rotation.z = Math.sin(t * 1.2 + i * 1.7) * 0.035 * k;
        b.rotation.x = Math.sin(t * 0.9 + i * 2.3) * 0.025 * k;
      });
      // «Мотор!» — раз в пять секунд планка поднимается и хлопает.
      const q = (t % 5) / 5;
      const lift = q < 0.62 ? 0.24 : q < 0.8 ? 0.24 + ((q - 0.62) / 0.18) * 0.42 : q < 0.835 ? 0.66 * (1 - (q - 0.8) / 0.035) : q < 0.9 ? 0.1 * Math.sin(((q - 0.835) / 0.065) * Math.PI) : ((q - 0.9) / 0.1) * 0.24;
      bar.rotation.z = 0.24 + (lift - 0.24) * k;
    },
  };
}
