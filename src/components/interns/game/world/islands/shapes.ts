import * as THREE from "three";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Формы игрушечного мира. Всё скруглено: у винила и картона нет острых рёбер,
 * и свет цепляется за фаску. Низ детали — y = 0, если не сказано иное.
 */

export type V3 = readonly [number, number, number];

const TAU = Math.PI * 2;

/** Плавная «неровность руки» по кругу: −amp..amp, без шва. */
export function wob(a: number, seed: number, amp: number): number {
  return amp * (Math.sin(a * 2 + seed * 1.7) * 0.5 + Math.sin(a * 3 + seed * 2.9) * 0.3 + Math.sin(a * 5 + seed * 4.1) * 0.2);
}

function geometry(pos: number[], nor: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Тело из колец `[y, радиус]` снизу вверх. `shape` гнёт кольцо по кругу.
 * Рёбра положе `crease` (радианы) сглаживаются с весом по длине полки, поэтому
 * широкие плоскости остаются плоскими, а узкие фаски — круглыми.
 */
export function loft(
  rings: ReadonlyArray<readonly [number, number]>,
  n = 20,
  shape?: (a: number, ring: number) => number,
  crease = 0.95
): THREE.BufferGeometry {
  const R = rings.length;
  const P: THREE.Vector3[][] = rings.map(([y, r], i) =>
    Array.from({ length: n }, (_, j) => {
      const a = (j / n) * TAU;
      const k = r * (shape ? shape(a, i) : 1);
      return new THREE.Vector3(Math.sin(a) * k, y, Math.cos(a) * k);
    })
  );
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const face = (b: number, i: number, j: number) => {
    const ring = rings[i][1] > 1e-5 ? P[i] : P[i === b ? b + 1 : b];
    u.subVectors(ring[(j + 1) % n], ring[(j + n - 1) % n]);
    v.subVectors(P[b + 1][j], P[b][j]);
    const len = v.length();
    const out = new THREE.Vector3().crossVectors(u, v);
    if (out.lengthSq() < 1e-14) out.set(0, 1, 0);
    return out.normalize().multiplyScalar(Math.max(len, 1e-4));
  };
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const row = (i: number, ns: THREE.Vector3[]) => {
    const at = pos.length / 3;
    for (let j = 0; j < n; j++) {
      const p = P[i][j];
      const m = ns[j].clone().normalize();
      pos.push(p.x, p.y, p.z);
      nor.push(m.x, m.y, m.z);
    }
    return at;
  };
  const cos = Math.cos(crease);
  let low = -1;
  for (let b = 0; b < R - 1; b++) {
    const mine = Array.from({ length: n }, (_, j) => face(b, b + 1, j));
    if (low < 0) low = row(b, Array.from({ length: n }, (_, j) => face(b, b, j)));
    let up: number;
    let next = -1;
    if (b + 1 < R - 1) {
      const after = Array.from({ length: n }, (_, j) => face(b + 1, b + 1, j));
      const smooth = mine[0].clone().normalize().dot(after[0].clone().normalize()) > cos;
      if (smooth) {
        up = row(b + 1, mine.map((m, j) => m.add(after[j])));
        next = up;
      } else {
        up = row(b + 1, mine);
        next = row(b + 1, after);
      }
    } else up = row(b + 1, mine);
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      if (rings[b][1] > 1e-5) idx.push(low + j, low + k, up + k);
      if (rings[b + 1][1] > 1e-5) idx.push(low + j, up + k, up + j);
    }
    low = next;
  }
  return geometry(pos, nor, idx);
}

/** Цилиндр/конус с фаской: r0 — низ, r1 — верх. */
export function cyl(r0: number, r1: number, h: number, bevel = 0.03, n = 16): THREE.BufferGeometry {
  const b0 = Math.min(bevel, r0 * 0.9, h * 0.45);
  const b1 = Math.min(bevel, r1 * 0.9, h * 0.45);
  const rings: Array<readonly [number, number]> = [];
  if (r0 > 0) rings.push([0, 0], [0, r0 - b0]);
  if (bevel > 0.055) rings.push([b0 * 0.3, r0 - b0 * 0.3]);
  rings.push([b0, r0], [h - b1, r1]);
  if (bevel > 0.055) rings.push([h - b1 * 0.3, r1 - b1 * 0.3]);
  if (r1 > 0) rings.push([h, r1 - b1], [h, 0]);
  return loft(rings, n);
}

/** Диск лицом к +Z (объективы, глаза, лампы): толщина d, центр в начале координат. */
export function puck(r: number, d: number, bevel = 0.02, n = 20): THREE.BufferGeometry {
  const g = cyl(r, r, d, bevel, n);
  g.translate(0, -d / 2, 0);
  g.rotateX(Math.PI / 2);
  return g;
}

/**
 * Коробка с одной фаской. Нормали на фаске плавно идут от грани к грани, и глаз
 * видит скругление — при 44 треугольниках вместо 108.
 */
function box(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2];
  const q = Math.min(r * 0.62, half[0] * 0.95, half[1] * 0.95, half[2] * 0.95);
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const id = (c: number, f: number) => c * 3 + f;
  for (let c = 0; c < 8; c++)
    for (let f = 0; f < 3; f++) {
      const p = [0, 1, 2].map((i) => (c & (1 << i) ? 1 : -1) * (i === f ? half[i] : half[i] - q));
      pos.push(p[0], p[1] + h / 2, p[2]);
      nor.push(...[0, 1, 2].map((i) => (i === f ? (c & (1 << i) ? 1 : -1) : 0)));
    }
  const tri = (a: number, b: number, c: number) => {
    const P = [a, b, c].map((i) => [pos[i * 3], pos[i * 3 + 1] - h / 2, pos[i * 3 + 2]]);
    const u = P[1].map((v, i) => v - P[0][i]);
    const v = P[2].map((x, i) => x - P[0][i]);
    const out = (u[1] * v[2] - u[2] * v[1]) * (P[0][0] + P[1][0] + P[2][0]) + (u[2] * v[0] - u[0] * v[2]) * (P[0][1] + P[1][1] + P[2][1]) + (u[0] * v[1] - u[1] * v[0]) * (P[0][2] + P[1][2] + P[2][2]);
    if (out > 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  for (let f = 0; f < 3; f++) {
    const g = (f + 1) % 3;
    const k = (f + 2) % 3;
    for (const s of [0, 1]) {
      const at = (x: number, y: number) => id((s << f) | (x << g) | (y << k), f);
      tri(at(0, 0), at(1, 0), at(1, 1));
      tri(at(0, 0), at(1, 1), at(0, 1));
    }
    // Рёбра вдоль оси f — между гранями g и k.
    for (const x of [0, 1])
      for (const y of [0, 1]) {
        const c0 = (x << g) | (y << k);
        const c1 = c0 | (1 << f);
        tri(id(c0, g), id(c1, g), id(c1, k));
        tri(id(c0, g), id(c1, k), id(c0, k));
      }
  }
  for (let c = 0; c < 8; c++) tri(id(c, 0), id(c, 1), id(c, 2));
  return geometry(pos, nor, idx);
}

/** Коробка со скруглёнными рёбрами, низ на y = 0. s = 1 — дешёвая, больше — для крупных тел. */
export function rbox(w: number, h: number, d: number, r = 0.06, s = 1): THREE.BufferGeometry {
  if (s === 1) return box(w, h, d, r);
  const q = Math.min(r, w / 2, h / 2, d / 2);
  const line: Array<[number, number]> = [];
  for (let i = 0; i <= s; i++) line.push([-1, Math.tan(((i / s - 1) * Math.PI) / 4)]);
  for (let i = 0; i <= s; i++) line.push([1, Math.tan(((i / s) * Math.PI) / 4)]);
  const m = line.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const half = [w / 2 - q, h / 2 - q, d / 2 - q];
  const sides: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 1, 2, 1], [1, 0, 2, -1], [1, 2, 0, 1], [2, 1, 0, -1], [2, 0, 1, 1], [0, 2, 1, -1],
  ];
  for (const [iu, iv, iw, sg] of sides) {
    const at = pos.length / 3;
    for (const [sv, tv] of line)
      for (const [su, tu] of line) {
        const dir = [0, 0, 0];
        dir[iu] = tu;
        dir[iv] = tv;
        dir[iw] = sg;
        const l = Math.hypot(dir[0], dir[1], dir[2]);
        const inner = [0, 0, 0];
        inner[iu] = su * half[iu];
        inner[iv] = sv * half[iv];
        inner[iw] = sg * half[iw];
        for (let c = 0; c < 3; c++) {
          nor.push(dir[c] / l);
          pos.push(inner[c] + (dir[c] / l) * q + (c === 1 ? h / 2 : 0));
        }
      }
    for (let y = 0; y < m - 1; y++)
      for (let x = 0; x < m - 1; x++) {
        const a = at + y * m + x;
        idx.push(a, a + 1, a + m + 1, a, a + m + 1, a + m);
      }
  }
  return geometry(pos, nor, idx);
}

/**
 * Дощечка/плитка: верх с фаской и бока, дна нет — его не видно никогда.
 * 18 треугольников вместо 108, поэтому полы, черепица и клавиши — из неё.
 */
export function chip(w: number, h: number, d: number, bevel = 0.02): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const x = w / 2;
  const z = d / 2;
  const b = Math.min(bevel, x * 0.8, z * 0.8, h * 0.8);
  const quad = (p: ReadonlyArray<V3>, n: ReadonlyArray<V3>) => {
    const at = pos.length / 3;
    p.forEach((q) => pos.push(...q));
    n.forEach((q) => nor.push(...q));
    idx.push(at, at + 1, at + 2, at, at + 2, at + 3);
  };
  const up3: V3 = [0, 1, 0];
  quad([[-x + b, h, z - b], [x - b, h, z - b], [x - b, h, -z + b], [-x + b, h, -z + b]], [up3, up3, up3, up3]);
  const k = Math.SQRT1_2;
  const corners: ReadonlyArray<readonly [number, number]> = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i];
    const [cx, cz] = corners[(i + 1) % 4];
    const n: V3 = [(ax + cx) / 2, 0, (az + cz) / 2];
    const e: V3 = [n[0] * k, k, n[2] * k];
    quad([[ax * x, h - b, az * z], [cx * x, h - b, cz * z], [cx * (x - b), h, cz * (z - b)], [ax * (x - b), h, az * (z - b)]], [e, e, up3, up3]);
    quad([[ax * x, 0, az * z], [cx * x, 0, cz * z], [cx * x, h - b, cz * z], [ax * x, h - b, az * z]], [n, n, n, n]);
  }
  return geometry(pos, nor, idx);
}

/** Та же дощечка лицом к +Z: накладки, полоски обоев, кадры на экране. Центр — в начале координат. */
export function tag(w: number, h: number, d: number, bevel = 0.01): THREE.BufferGeometry {
  const g = chip(w, d, h, bevel);
  g.rotateX(Math.PI / 2);
  return g;
}

/** Плоский кружок лицом к +Z (или к −Z). */
export function dot(r: number, n = 10, back = false): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(r, n);
  g.deleteAttribute("uv");
  if (back) g.rotateY(Math.PI);
  return g;
}

export function ball(r: number, n = 14, m = 10): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, n, m);
  g.deleteAttribute("uv");
  return g;
}

/** Лампочка: самая дешёвая гладкая сфера. */
export const bulb = (r: number) => ball(r, 6, 4);

/** Комок (крона, куст, дым): сфера, помятая рукой. */
export function blob(r: number, seed: number, amp = 0.09, sy = 1, n = 14, m = 9): THREE.BufferGeometry {
  const rings: Array<readonly [number, number]> = [];
  for (let i = 0; i <= m; i++) {
    const a = (i / m) * Math.PI;
    rings.push([-Math.cos(a) * r * sy, i === 0 || i === m ? 0 : Math.sin(a) * r]);
  }
  return loft(rings, n, (a, i) => 1 + wob(a + i * 0.35, seed + i * 0.22, amp * 2), 9);
}

const up = new THREE.Vector3(0, 1, 0);

/** Ставит деталь, растущую вдоль +Y, от точки a к точке b. */
export function between(g: THREE.BufferGeometry, a: V3, b: V3): THREE.BufferGeometry {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
  g.translate(a[0], a[1], a[2]);
  return g;
}
const dist = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/** Круглая рейка от точки к точке. Тонким фаска не нужна — её не разглядеть. */
export function rod(a: V3, b: V3, r: number, r1 = r, n = r < 0.05 ? 6 : 8): THREE.BufferGeometry {
  if (r < 0.032) return between(loft([[0, r], [dist(a, b), r1]], 5), a, b);
  return between(cyl(r, r1, dist(a, b), Math.min(r, r1) * 0.4, n), a, b);
}
/** Плоская рейка (доска) от точки к точке. */
export function plank(a: V3, b: V3, w: number, d: number, r = 0.02): THREE.BufferGeometry {
  return between(rbox(w, dist(a, b), d, r), a, b);
}

/** Провод, канат, улыбка: трубка по гладкой кривой. */
export function cord(pts: readonly V3[], r: number, seg = 14, n = 6, closed = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])), closed);
  const g = new THREE.TubeGeometry(curve, seg, r, n, closed);
  g.deleteAttribute("uv");
  return g;
}

export function ring(r: number, tube: number, n = 28, m = 8, arc = TAU): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(r, tube, m, n, arc);
  g.deleteAttribute("uv");
  return g;
}

/** Плоская фигура, вырезанная из листа толщиной d; центр листа — z = 0. */
export function cut(shape: THREE.Shape, d: number, bevel = 0.02, curve = 10, crease = 0.7): THREE.BufferGeometry {
  const b = Math.min(bevel, d * 0.45);
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, d - b * 2),
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: 1,
    curveSegments: curve,
  });
  raw.deleteAttribute("uv");
  raw.translate(0, 0, -(d - b * 2) / 2);
  const g = toCreasedNormals(raw, crease);
  return g;
}

export function starShape(ro: number, ri = ro * 0.52, points = 5): THREE.Shape {
  const s = new THREE.Shape();
  const at = (i: number): [number, number] => {
    const a = Math.PI / 2 + (i / (points * 2)) * TAU;
    const r = i % 2 ? ri : ro;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  // Кончики скруглены: острая звезда рядом с винилом выглядит чужой.
  const N = points * 2;
  const mix = (a: [number, number], b: [number, number], k: number): [number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  for (let i = 0; i < N; i++) {
    const p = at(i);
    const a = mix(p, at((i + N - 1) % N), 0.2);
    const b = mix(p, at((i + 1) % N), 0.2);
    if (i === 0) s.moveTo(a[0], a[1]);
    else s.lineTo(a[0], a[1]);
    s.quadraticCurveTo(p[0], p[1], b[0], b[1]);
  }
  s.closePath();
  return s;
}

export function rectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = w / 2;
  const y = h / 2;
  const q = Math.min(r, x, y);
  s.moveTo(-x + q, -y);
  s.lineTo(x - q, -y);
  s.quadraticCurveTo(x, -y, x, -y + q);
  s.lineTo(x, y - q);
  s.quadraticCurveTo(x, y, x - q, y);
  s.lineTo(-x + q, y);
  s.quadraticCurveTo(-x, y, -x, y - q);
  s.lineTo(-x, -y + q);
  s.quadraticCurveTo(-x, -y, -x + q, -y);
  return s;
}

/** Облако из картона: плоский низ, три горба. */
export function cloudShape(w: number): THREE.Shape {
  const s = new THREE.Shape();
  const k = w / 2;
  s.moveTo(-k * 0.75, 0);
  s.lineTo(k * 0.75, 0);
  s.bezierCurveTo(k * 1.08, 0, k * 1.08, k * 0.48, k * 0.7, k * 0.46);
  s.bezierCurveTo(k * 0.7, k * 0.86, k * 0.2, k * 0.92, k * 0.08, k * 0.66);
  s.bezierCurveTo(-k * 0.12, k * 0.92, -k * 0.62, k * 0.78, -k * 0.56, k * 0.4);
  s.bezierCurveTo(-k * 1.05, k * 0.5, -k * 1.08, 0, -k * 0.75, 0);
  return s;
}

/** Бобина: диск с пятью окнами. */
export function reelShape(r: number, holes = 5): THREE.Shape {
  const s = new THREE.Shape(Array.from({ length: 30 }, (_, i) => new THREE.Vector2(Math.cos((i / 30) * TAU) * r, Math.sin((i / 30) * TAU) * r)));
  for (let i = 0; i < holes; i++) {
    const a = (i / holes) * TAU;
    const h = new THREE.Path();
    h.absarc(Math.cos(a) * r * 0.57, Math.sin(a) * r * 0.57, r * 0.23, 0, TAU, true);
    s.holes.push(h);
  }
  return s;
}
