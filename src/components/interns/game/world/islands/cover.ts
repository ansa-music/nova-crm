import * as THREE from "three";
import { toyUniforms, type Kit, type ToyUniforms } from "../kit";
import { Rig } from "./rig";
import { cord, cut, cyl, plank, puck, rbox, ring, starShape, type V3 } from "./shapes";

/**
 * Чехол. Ткань не нарисована от руки: она «падает» на крупные предметы острова
 * (сетка высот, натяжение и провисание), поэтому силуэт под брезентом всегда
 * свой и угадывается — хочется узнать, что там.
 */

const HALF = 4.2;
const N = 50;
const CELL = (HALF * 2) / (N - 1);
/** Насколько тяжёлая ткань: больше — круче падает у края предмета. */
const SAG = 5.2;

export interface Cover {
  setOpen(k: number): void;
  tick(t: number, k: number): void;
}

function heights(rig: Rig): Float32Array {
  const top = new Float32Array(N * N);
  const { pos, idx } = rig;
  const ranges: ReadonlyArray<readonly [number, number]> = rig.veils.length ? rig.veils : [[rig.floorEnd, idx.length]];
  for (const [from, to] of ranges)
    for (let t = from; t < to; t += 3) {
      const a = idx[t] * 3;
      const b = idx[t + 1] * 3;
      const c = idx[t + 2] * 3;
      const size = Math.max(Math.hypot(pos[a] - pos[b], pos[a + 2] - pos[b + 2]), Math.hypot(pos[a] - pos[c], pos[a + 2] - pos[c + 2]), Math.hypot(pos[c] - pos[b], pos[c + 2] - pos[b + 2]));
      const n = Math.max(1, Math.ceil(size / (CELL * 0.8)));
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n - i; j++) {
          const u = i / n;
          const v = j / n;
          const w = 1 - u - v;
          const x = Math.round((pos[a] * w + pos[b] * u + pos[c] * v + HALF) / CELL);
          const z = Math.round((pos[a + 2] * w + pos[b + 2] * u + pos[c + 2] * v + HALF) / CELL);
          if (x < 0 || z < 0 || x >= N || z >= N) continue;
          const y = pos[a + 1] * w + pos[b + 1] * u + pos[c + 1] * v;
          if (y > top[z * N + x]) top[z * N + x] = y;
        }
    }
  // Запас на толщину: иначе угол предмета протыкает ткань между узлами сетки.
  const fat = new Float32Array(N * N);
  for (let j = 1; j < N - 1; j++)
    for (let i = 1; i < N - 1; i++) {
      let m = 0;
      for (let y = j - 1; y <= j + 1; y++) for (let x = i - 1; x <= i + 1; x++) m = Math.max(m, top[y * N + x]);
      fat[j * N + i] = m > 0.05 ? m + 0.08 : 0;
    }
  const h = fat.slice();
  const drop = (SAG * CELL * CELL) / 4;
  for (let pass = 0; pass < 70; pass++)
    for (let q = 1; q < N - 1; q++) {
      const j = pass % 2 ? N - 1 - q : q;
      for (let p = 1; p < N - 1; p++) {
        const at = j * N + (pass % 4 > 1 ? N - 1 - p : p);
        const mean = (h[at - 1] + h[at + 1] + h[at - N] + h[at + N]) / 4 - drop;
        h[at] = mean > fat[at] ? mean : fat[at];
      }
    }
  return h;
}

function sampler(h: Float32Array) {
  return (x: number, z: number) => {
    const u = THREE.MathUtils.clamp((x + HALF) / CELL, 0, N - 1.001);
    const v = THREE.MathUtils.clamp((z + HALF) / CELL, 0, N - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    return (h[j * N + i] * (1 - a) + h[j * N + i + 1] * a) * (1 - b) + (h[(j + 1) * N + i] * (1 - a) + h[(j + 1) * N + i + 1] * a) * b;
  };
}

/** Замок-хлопушка: дужка сверху, полосатая планка, звезда-скважина. */
function lock(rig: Rig, accent: string): { board: THREE.Bone; bar: THREE.Bone } {
  let bar!: THREE.Bone;
  const steel = { rough: 0.2, dark: 0 };
  const board = rig.part({}, () => {
    rig.add(ring(0.27, 0.06, 14, 6, Math.PI), "#F1EEFB", { p: [0, 0.42, -0.02], ...steel });
    for (const s of [-1, 1]) rig.add(cyl(0.06, 0.06, 0.26, 0.01, 8), "#F1EEFB", { p: [s * 0.27, 0.2, -0.02], ...steel });
    rig.add(rbox(1.06, 0.72, 0.2, 0.08, 2), "#2F2A5C", { p: [0, -0.62, 0], rough: 0.45 });
    rig.add(rbox(0.9, 0.5, 0.05, 0.04), "#454080", { p: [0, -0.54, 0.09], rough: 0.7 });
    rig.add(cut(starShape(0.24, 0.13), 0.09, 0.025, 3), "#FFC234", { p: [0, -0.29, 0.15], rough: 0.35, glow: 0.25 });
    rig.add(puck(0.05, 0.03, 0.005, 10), "#2F2A5C", { p: [0, -0.27, 0.2], dark: 0 });
    rig.add(plank([0, -0.28, 0.2], [0, -0.38, 0.2], 0.05, 0.03, 0.006), "#2F2A5C", { dark: 0 });
    rig.add(rbox(1.06, 0.17, 0.2, 0.05), "#FFFDF6", { p: [0, 0.1, 0] });
    for (let i = 0; i < 4; i++) rig.add(plank([-0.4 + i * 0.27, 0.105, 0.09], [-0.5 + i * 0.27, 0.265, 0.09], 0.11, 0.04, 0.01), accent, { dark: 0 });
    bar = rig.part({ p: [-0.5, 0.3, 0] }, () => {
      rig.add(rbox(1.06, 0.17, 0.2, 0.05), "#FFFDF6", { p: [0.5, 0, 0] });
      for (let i = 0; i < 4; i++) rig.add(plank([0.06 + i * 0.27, 0.005, 0.09], [0.16 + i * 0.27, 0.165, 0.09], 0.11, 0.04, 0.01), accent, { dark: 0 });
      rig.add(puck(0.07, 0.26, 0.02, 10), "#FFC234", { p: [0.02, 0.02, 0], rough: 0.3 });
    });
  });
  return { board, bar };
}

export function buildCover(props: Rig, kit: Kit, group: THREE.Group, name: string, accent: string): Cover {
  const h = heights(props);
  const at = sampler(h);
  let cx = 0;
  let cz = 0;
  let sum = 0;
  let peak = 0.4;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const y = h[j * N + i];
      sum += y;
      cx += y * (i * CELL - HALF);
      cz += y * (j * CELL - HALF);
      peak = Math.max(peak, y);
    }
  cx /= Math.max(1e-3, sum);
  cz /= Math.max(1e-3, sum);

  const PLEATS = 13;
  const A = PLEATS * 7;
  const R = 17;
  const TAU = Math.PI * 2;
  // Подол: чуть дальше места, где ткань легла на пол, и не за край площадки.
  let hem = Array.from({ length: A }, (_, j) => {
    const a = (j / A) * TAU;
    let r = 0.6;
    for (let q = 0.4; q < 5.2; q += 0.08) if (at(cx + Math.sin(a) * q, cz + Math.cos(a) * q) > 0.07) r = q;
    let edge = r + 0.3;
    while (edge > 0.6 && Math.hypot(cx + Math.sin(a) * edge, cz + Math.cos(a) * edge) > 3.72) edge -= 0.04;
    return edge;
  });
  for (let pass = 0; pass < 5; pass++) hem = hem.map((r, j) => (hem[(j + A - 1) % A] + r * 2 + hem[(j + 1) % A]) / 4);

  /** Складка: острый гребень наружу, широкая ложбина. 1 — гребень. */
  const pleat = (a: number) => {
    const f = (((a / TAU) * PLEATS + 0.22 * Math.sin(a * 2 + 1)) % 1 + 1) % 1;
    return Math.pow(Math.abs(f * 2 - 1), 1.7);
  };
  const light = new THREE.Color("#EAE5F7");
  const shade = new THREE.Color("#A79FCB");
  const band = new THREE.Color(accent).lerp(new THREE.Color("#B9B3D6"), 0.35);
  const mixed = new THREE.Color();
  const pos: number[] = [cx, at(cx, cz) + 0.03, cz];
  const col: number[] = [light.r, light.g, light.b];
  const idx: number[] = [];
  const skin = (x: number, z: number) => at(x, z) + 0.04;
  for (let i = 1; i <= R; i++) {
    const f = Math.pow(i / R, 0.9);
    for (let j = 0; j < A; j++) {
      const a = (j / A) * TAU;
      const p = pleat(a);
      const near = i / R;
      const r = hem[j] * f * (1 + 0.075 * (p - 0.35) * near * near);
      const x = cx + Math.sin(a) * r;
      const z = cz + Math.cos(a) * r;
      const y = at(x, z);
      const gx = at(x + 0.14, z) - at(x - 0.14, z);
      const gz = at(x, z + 0.14) - at(x, z - 0.14);
      const g = Math.hypot(gx, gz);
      const steep = THREE.MathUtils.smoothstep(g / 0.28, 0.15, 1.5);
      const low = 1 - THREE.MathUtils.clamp(y / peak, 0, 1);
      // Складка только наружу от предмета: внутрь она бы открыла угол.
      const push = p * (0.03 + 0.2 * low) * steep;
      const nx = g > 1e-3 ? -gx / g : 0;
      const nz = g > 1e-3 ? -gz / g : 0;
      pos.push(x + nx * push, i === R ? 0.006 : Math.max(0.045, y + 0.03 + p * 0.09 * near * near * (1 - steep)), z + nz * push);
      mixed.copy(shade).lerp(light, 0.28 + 0.72 * Math.max(p * 0.9, 1 - near * 1.1 - steep * 0.25));
      if (i >= R - 1) mixed.copy(band).multiplyScalar(0.72 + 0.4 * p);
      col.push(mixed.r, mixed.g, mixed.b);
    }
  }
  const id = (i: number, j: number) => (i === 0 ? 0 : 1 + (i - 1) * A + ((j + A) % A));
  for (let j = 0; j < A; j++) {
    idx.push(0, id(1, j), id(1, j + 1));
    for (let i = 1; i < R; i++) idx.push(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i, j + 1));
  }
  const cloth = new THREE.BufferGeometry();
  cloth.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  cloth.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  cloth.setIndex(idx);
  cloth.computeVertexNormals();

  const u: ToyUniforms = toyUniforms(1);
  const rig = new Rig();
  // Верёвка идёт поверх складок: берём самую высокую точку рядом.
  const strip = (x0: number, z0: number, dx: number, dz: number): V3[] => {
    const out: V3[] = [];
    for (let i = 0; i <= 32; i++) {
      const s = (i / 32) * 8 - 4;
      const x = x0 + dx * s;
      const z = z0 + dz * s;
      if (Math.hypot(x, z) > 3.6 || at(x, z) < 0.09) continue;
      out.push([x, Math.max(skin(x, z), skin(x + dx * 0.12, z + dz * 0.12), skin(x - dx * 0.12, z - dz * 0.12)) + 0.05, z]);
    }
    // У самого края площадки ткань падает отвесно — верёвка уходит вниз вместе с ней.
    if (out.length) {
      const [f, l] = [out[0], out[out.length - 1]];
      if (l[1] > 0.4) out.push([l[0] + dx * 0.2, l[1] * 0.5, l[2] + dz * 0.2], [l[0] + dx * 0.24, 0.08, l[2] + dz * 0.24]);
      if (f[1] > 0.4) out.unshift([f[0] - dx * 0.24, 0.08, f[2] - dz * 0.24], [f[0] - dx * 0.2, f[1] * 0.5, f[2] - dz * 0.2]);
    }
    return out;
  };
  // Замок висит спереди, перед самой выступающей складкой.
  let front = cz + 0.5;
  for (let z = cz; z < 3.6; z += 0.05) for (const x of [-0.45, 0, 0.45]) if (at(cx + x, z) > 0.45) front = z;
  const tagAt: V3 = [cx, 1.0, Math.min(3.35, front + 0.34)];
  const sheet = rig.part({ p: [cx, 0, cz] }, () => {
    cloth.translate(-cx, 0, -cz);
    rig.add(cloth, "#FFFFFF", { rough: 0.9, noise: 0.02 });
    rig.at({ p: [-cx, 0, -cz] }, () => {
      const rope = { rough: 0.7, dark: 0, noise: 0.1 };
      for (const line of [strip(cx, 0, 0, 1), strip(0, cz, 1, 0)]) if (line.length > 3) rig.add(cord(line, 0.05, 40, 5), "#FFCB7A", rope);
    });
  });
  let parts!: { board: THREE.Bone; bar: THREE.Bone };
  rig.at({ p: tagAt, r: [-0.12, 0, 0] }, () => {
    parts = lock(rig, accent);
  });
  const { mesh } = rig.build(kit, u, group, name + "-cover");
  mesh.raycast = () => {};
  // Ткань видна и с изнанки, когда взлетает.
  (mesh.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  (mesh.material as THREE.MeshStandardMaterial).shadowSide = THREE.BackSide;

  const { board, bar } = parts;
  const home = board.position.clone();
  const tilt = board.quaternion.clone();
  const spin = new THREE.Quaternion();
  const axis = new THREE.Vector3(0.3, 0.2, 1).normalize();
  const ease = THREE.MathUtils.smoothstep;
  let open = -1;
  return {
    setOpen(k) {
      if (k === open) return;
      open = k;
      mesh.visible = k < 0.8;
      mesh.castShadow = k < 0.4;
      const snap = ease(k, 0, 0.12);
      const fall = THREE.MathUtils.clamp((k - 0.1) / 0.3, 0, 1);
      bar.rotation.z = snap * 0.95;
      board.position.set(home.x + fall * 1.2, home.y + Math.sin(snap * Math.PI) * 0.12 + fall * 2.4 - fall * fall * 4.4, home.z + fall * 1.6);
      board.quaternion.copy(tilt).multiply(spin.setFromAxisAngle(axis, -fall * 4.5));
      board.scale.setScalar(Math.max(0.001, (1 + 0.18 * Math.sin(snap * Math.PI)) * (1 - ease(k, 0.28, 0.42))));
      // Сперва вверх, потом вбок: сдвинься ткань раньше — её проткнут журавль и облака.
      const up = THREE.MathUtils.clamp((k - 0.08) / 0.42, 0, 1);
      const away = THREE.MathUtils.clamp((k - 0.36) / 0.42, 0, 1);
      const lift = away * away;
      const thin = 0.18 + 0.82 * (1 - ease(away, 0.1, 1));
      const puff = Math.sin(Math.min(1, up * 1.4) * Math.PI);
      sheet.position.set(cx + lift * 3.8, 6.2 * Math.pow(up, 1.5) + lift * 2.4, cz - lift * 2.6);
      sheet.scale.set((1 + 0.1 * puff) * thin, (1 + 0.3 * puff) * thin, (1 + 0.1 * puff) * thin);
      sheet.rotation.set(-0.5 * lift, 1.5 * lift, -0.16 * up - 0.6 * lift);
      u.uWind.value = 0.1 + 1.6 * Math.sin(Math.min(1, k * 1.4) * Math.PI);
    },
    tick(t, k) {
      if (!mesh.visible) return;
      u.uTime.value = t;
      if (open <= 0) board.rotation.z = Math.sin(t * 1.3) * 0.06 * k;
    },
  };
}
