import * as THREE from "three";
import { WORLD_NODES } from "@/utils/internGame";
import { LEVEL_META } from "../levelMeta";
import type { Kit } from "./kit";
import { skyVec } from "./sky";

/**
 * Дорога мира — кинолента. Пройденная часть горит цветом уровня, в кадриках
 * видны маленькие пейзажи, по краю бегут огоньки; впереди — тусклые отдельные
 * кадры, «ещё не снято». Рисунок считает шейдер: без картинок и чётко вблизи.
 */

const WIDTH = 1.75;
const THICK = 0.12;
/** Радиус площадки острова, где лента ложится на землю. */
const DECK = 3.55;
const STEPS = 72;
/** Углов в сечении: верх, низ и два ребра — по две вершины. */
const RING = 8;
const FLIES = 6;

const FILM_VERT = /* glsl */ `
attribute vec3 aUv; // x — вдоль, y — поперёк, z — 0 верх, 1 низ, 2 ребро
varying vec3 vUv3;
varying float vFog;
varying vec3 vN;
void main() {
  vUv3 = aUv;
  vN = normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vFog = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const FILM_FRAG = /* glsl */ `
precision highp float;
varying vec3 vUv3;
varying float vFog;
varying vec3 vN;
uniform float uLen, uLit, uTime, uNight;
uniform vec3 uA, uB, uTop, uMid, uLow, uFogColor;
uniform vec2 uFog;
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float hash(float n) { return fract(sin(n * 91.17) * 4358.5); }
void main() {
  float along = vUv3.x, v = vUv3.y;
  float k = along / uLen;
  float aa = max(fwidth(along), 0.004) * 0.75;
  float av = max(fwidth(v), 0.002) * 0.75;
  float lit = 1.0 - smoothstep(uLit - 0.004, uLit + 0.004, k);
  vec3 ink = vec3(0.133, 0.122, 0.239);
  vec3 accent = mix(uA, uB, smoothstep(0.1, 0.9, k));

  float pitch = 1.42;
  float id = floor(along / pitch);
  vec2 cell = vec2((fract(along / pitch) - 0.5) * pitch, (v - 0.5) * ${WIDTH.toFixed(2)});
  // Непройденная лента — отдельные кадрики с просветами.
  if (lit < 0.5 && abs(cell.x) > 0.5) discard;

  float frame = 1.0 - smoothstep(-aa, aa, box(cell, vec2(0.58, 0.5), 0.1));
  float hp = pitch / 4.0;
  vec2 hole = vec2((fract(along / hp) - 0.5) * hp, (0.5 - abs(v - 0.5)) * ${WIDTH.toFixed(2)} - 0.17);
  float perf = 1.0 - smoothstep(-aa, aa, box(hole, vec2(0.1, 0.075), 0.035));

  // Кадр: небо, солнце и холмы — у каждого свои.
  vec2 p = vec2(cell.y / 0.5, cell.x / 0.58);
  float h = hash(id + uLen);
  vec3 pic = mix(uLow, uTop, smoothstep(-0.7, 1.0, p.y));
  pic = mix(pic, vec3(1.0, 0.95, 0.76), 1.0 - smoothstep(0.24, 0.29, length(cell - vec2(0.14, (h - 0.5) * 0.5))));
  float hill = -0.45 + 0.24 * sin(p.x * 2.6 + h * 9.0) + 0.1 * sin(p.x * 6.0 + h * 20.0);
  pic = mix(pic, mix(accent, ink, 0.25), 1.0 - smoothstep(hill - 0.05, hill + 0.05, p.y));

  vec3 litC = mix(accent, vec3(1.0), 0.1);
  litC = mix(litC, vec3(1.0, 0.98, 0.93), perf);
  litC = mix(litC, pic, frame);
  // Волна света идёт к следующему уровню.
  float beat = fract(along * 0.085 - uTime * 0.3);
  float wave = smoothstep(0.6, 0.82, beat) * (1.0 - smoothstep(0.82, 1.0, beat));
  litC += (accent * 0.5 + 0.12) * wave * (1.0 - frame * 0.45);
  litC += vec3(1.0, 0.85, 0.5) * exp(-abs(k - uLit) * uLen * 1.6) * step(uLit, 0.995) * 0.9;

  vec3 dimBase = mix(mix(ink, uFogColor, 0.5), vec3(1.0), 0.12 * (1.0 - uNight));
  vec3 dimC = mix(dimBase, dimBase * 1.0 + 0.16, max(frame, perf * 0.8));

  vec3 c = mix(dimC, litC, lit);
  float shade = 0.9 + 0.16 * clamp(vN.y, -1.0, 1.0);
  if (vUv3.z > 1.5) { c = mix(dimBase * 0.8, mix(accent, vec3(1.0), 0.32), lit); shade = 1.0; }
  else if (vUv3.z > 0.5) c *= 0.62;
  c *= shade;
  c = mix(c, uFogColor, smoothstep(uFog.x, uFog.y, vFog) * 0.85);
  gl_FragColor = vec4(c, 1.0);
}`;

const GLOW_FRAG = /* glsl */ `
precision mediump float;
varying vec3 vUv3;
varying float vFog;
varying vec3 vN;
uniform float uLen, uLit, uTime, uNight;
uniform vec3 uA, uB;
void main() {
  float k = vUv3.x / uLen;
  float lit = 1.0 - smoothstep(uLit - 0.02, uLit + 0.01, k);
  float e = 1.0 - abs(vUv3.y - 0.5) * 2.0;
  float ends = smoothstep(0.0, 0.07, k) * smoothstep(1.0, 0.93, k);
  vec3 c = mix(mix(uA, uB, k), vec3(1.0, 0.93, 0.8), 0.35);
  gl_FragColor = vec4(c, e * e * lit * ends * (0.4 + uNight * 0.3));
}`;

interface Segment {
  curve: THREE.CatmullRomCurve3;
  len: number;
  film: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
  mesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  lit: number;
  want: number;
}

export interface PathPoint {
  /** Середина площадки острова. */
  at: THREE.Vector3;
  /** Где встаёт герой. */
  stand: THREE.Vector3;
}

export class FilmPath {
  readonly group = new THREE.Group();
  private segs: Segment[] = [];
  private flies: THREE.InstancedMesh;
  private time = { value: 0 };
  private night = { value: 0 };
  private fog = { value: new THREE.Vector2(60, 200) };
  private fogColor = { value: new THREE.Vector3(1, 1, 1) };
  private points: PathPoint[] = [];

  constructor(kit: Kit) {
    for (let i = 0; i + 1 < WORLD_NODES.length; i++) {
      const a = LEVEL_META[WORLD_NODES[i]], b = LEVEL_META[WORLD_NODES[i + 1]];
      const uniforms = {
        uLen: { value: 1 }, uLit: { value: 0 }, uTime: this.time, uNight: this.night, uFog: this.fog, uFogColor: this.fogColor,
        uA: { value: skyVec(a.accent) }, uB: { value: skyVec(b.accent) },
        uTop: { value: skyVec(b.sky[0]) }, uMid: { value: skyVec(b.sky[1]) }, uLow: { value: skyVec(b.sky[2]) },
      };
      const mat = kit.own(new THREE.ShaderMaterial({ vertexShader: FILM_VERT, fragmentShader: FILM_FRAG, uniforms, toneMapped: false, side: THREE.DoubleSide }));
      const glowMat = kit.own(new THREE.ShaderMaterial({ vertexShader: FILM_VERT, fragmentShader: GLOW_FRAG, uniforms, toneMapped: false, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      const film = kit.own(ribbon(RING, [[0, 1, 0], [2, 3, 1], [4, 5, 2], [6, 7, 2]]));
      const glow = kit.own(ribbon(2, [[0, 1, 0]]));
      const mesh = new THREE.Mesh(film, mat);
      const glowMesh = new THREE.Mesh(glow, glowMat);
      mesh.frustumCulled = glowMesh.frustumCulled = false;
      glowMesh.renderOrder = 2;
      this.group.add(mesh, glowMesh);
      this.segs.push({ curve: new THREE.CatmullRomCurve3(), len: 1, film, glow, mat, mesh, glowMesh, lit: 0, want: 0 });
    }
    const flyMat = kit.own(new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }));
    this.flies = new THREE.InstancedMesh(kit.own(new THREE.OctahedronGeometry(0.15, 0)), flyMat, this.segs.length * FLIES);
    kit.own(this.flies);
    this.flies.frustumCulled = false;
    const c = new THREE.Color();
    for (let i = 0; i < this.flies.count; i++) this.flies.setColorAt(i, c.set(i % 2 ? "#fff3cf" : "#ffd45e"));
    this.group.add(this.flies);
  }

  /** Проложить ленту заново между островами. */
  layout(points: PathPoint[]) {
    this.points = points;
    const front = new THREE.Vector3(0, 0, 1);
    this.segs.forEach((s, i) => {
      const a = points[i].at, b = points[i + 1].at;
      const flat = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
      flat.normalize();
      // Лента выходит с передней стороны: так её видно и она не режет декорации.
      // К ближнему острову идём почти напрямик, иначе лента закручивается крючком.
      const nearer = flat.z > 0;
      const out = flat.clone().addScaledVector(front, nearer ? 0.05 : 0.5).normalize();
      const inn = flat.clone().negate().addScaledVector(front, nearer ? -0.12 : 0.25).normalize();
      const p0 = a.clone().addScaledVector(out, DECK - 0.7).setY(a.y + 0.08);
      const p1 = a.clone().addScaledVector(out, DECK + 0.45).setY(a.y + 0.05);
      const q0 = b.clone().addScaledVector(inn, DECK - 0.7).setY(b.y + 0.08);
      const q1 = b.clone().addScaledVector(inn, DECK + 0.45).setY(b.y + 0.05);
      // Между островами — одна широкая дуга, без изломов у берегов.
      const pull = nearer ? p1.distanceTo(q1) * 0.36 : Math.max(2.2, p1.distanceTo(q1) * 0.55);
      const arc = new THREE.CubicBezierCurve3(p1, p1.clone().addScaledVector(out, pull).setY(p1.y - 0.3), q1.clone().addScaledVector(inn, pull).setY(q1.y - (nearer ? 0.05 : 0.55)), q1);
      s.curve = new THREE.CatmullRomCurve3([p0, p1, ...[0.2, 0.4, 0.6, 0.8].map((k) => arc.getPoint(k)), q1, q0], false, "centripetal");
      s.curve.arcLengthDivisions = 120;
      s.len = s.curve.getLength();
      s.mat.uniforms.uLen.value = s.len;
      this.shape(s);
    });
  }

  private shape(s: Segment) {
    const film = s.film.attributes.position as THREE.BufferAttribute;
    const uv = s.film.attributes.aUv as THREE.BufferAttribute;
    const nor = s.film.attributes.normal as THREE.BufferAttribute;
    const glow = s.glow.attributes.position as THREE.BufferAttribute;
    const guv = s.glow.attributes.aUv as THREE.BufferAttribute;
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS;
      s.curve.getPointAt(u, P);
      s.curve.getTangentAt(u, T);
      // Посередине лента чуть наклонена лицом к камере — кадрики лучше видно.
      const lean = Math.sin(Math.PI * u) * 0.5;
      N.set(0, 1, lean).normalize();
      SIDE.crossVectors(T, N).normalize();
      N.crossVectors(SIDE, T).normalize();
      const w = (WIDTH / 2) * Math.min(1, 0.72 + Math.min(u, 1 - u) * 6);
      const L = V1.copy(P).addScaledVector(SIDE, -w);
      const R = V2.copy(P).addScaledVector(SIDE, w);
      const at = i * RING;
      const along = u * s.len;
      const put = (j: number, p: THREE.Vector3, down: number, v: number, face: number, n: THREE.Vector3, sign: number) => {
        film.setXYZ(at + j, p.x - N.x * down, p.y - N.y * down, p.z - N.z * down);
        uv.setXYZ(at + j, along, v, face);
        nor.setXYZ(at + j, n.x * sign, n.y * sign, n.z * sign);
      };
      put(0, L, 0, 0, 0, N, 1); put(1, R, 0, 1, 0, N, 1);
      put(2, R, THICK, 1, 1, N, -1); put(3, L, THICK, 0, 1, N, -1);
      put(4, L, THICK, 0, 2, SIDE, -1); put(5, L, 0, 0, 2, SIDE, -1);
      put(6, R, 0, 1, 2, SIDE, 1); put(7, R, THICK, 1, 2, SIDE, 1);
      const g = w * 1.75;
      glow.setXYZ(i * 2, P.x - SIDE.x * g - N.x * 0.16, P.y - SIDE.y * g - N.y * 0.16, P.z - SIDE.z * g - N.z * 0.16);
      glow.setXYZ(i * 2 + 1, P.x + SIDE.x * g - N.x * 0.16, P.y + SIDE.y * g - N.y * 0.16, P.z + SIDE.z * g - N.z * 0.16);
      guv.setXYZ(i * 2, along, 0, 0);
      guv.setXYZ(i * 2 + 1, along, 1, 0);
    }
    for (const a of [film, uv, nor, glow, guv]) a.needsUpdate = true;
  }

  /** Какие перегоны пройдены (по одному на пару соседних островов). */
  setLit(open: readonly boolean[], instant: boolean) {
    this.segs.forEach((s, i) => {
      s.want = open[i] ? 1 : 0;
      if (instant) s.lit = s.want;
    });
  }

  /** Герой бежит: лента загорается под ногами, а не вся сразу. */
  litAtLeast(i: number, u: number) {
    const s = this.segs[i];
    if (s) s.lit = Math.max(s.lit, u);
  }

  /** Точка маршрута на перегоне `i` (0..1 от площадки до площадки) и ход ленты под ней. */
  at(i: number, u: number, out: THREE.Vector3): number {
    const s = this.segs[i];
    const a = this.points[i].stand, b = this.points[i + 1].stand;
    const e = 0.14;
    if (u < e) {
      s.curve.getPointAt(0.05, P);
      const k = u / e;
      out.copy(a).lerp(P, k);
      return 0;
    }
    if (u > 1 - e) {
      s.curve.getPointAt(0.95, P);
      out.copy(P).lerp(b, (u - 1 + e) / e);
      return 1;
    }
    const f = 0.05 + ((u - e) / (1 - 2 * e)) * 0.9;
    s.curve.getPointAt(f, out);
    out.y += 0.02;
    return f;
  }

  length(i: number) {
    return this.segs[i].len;
  }

  tick(t: number, dt: number, k: number, night: number, fog: THREE.Fog, held: readonly number[]) {
    this.time.value = t * k;
    this.night.value = night;
    this.fog.value.set(fog.near, fog.far);
    const c = C.copy(fog.color).convertLinearToSRGB();
    this.fogColor.value.set(c.r, c.g, c.b);
    this.segs.forEach((s, i) => {
      // Перегон, по которому сейчас бегут, зажигает герой.
      if (!held.includes(i) && s.lit !== s.want) {
        const d = s.want - s.lit;
        s.lit = Math.abs(d) < 0.01 ? s.want : s.lit + Math.sign(d) * Math.min(Math.abs(d), dt * 0.9);
      }
      s.mat.uniforms.uLit.value = s.lit;
      s.glowMesh.visible = s.lit > 0.01;
      for (let j = 0; j < FLIES; j++) {
        const n = i * FLIES + j;
        const u = (j / FLIES + t * 0.045 * k) % 1;
        const on = u < s.lit - 0.02 ? 1 : 0;
        if (on) {
          s.curve.getPointAt(u, P);
          const side = j % 2 ? 0.62 : -0.62;
          s.curve.getTangentAt(u, T);
          SIDE.set(-T.z, 0, T.x).normalize();
          P.addScaledVector(SIDE, side);
          P.y += 0.42 + Math.sin(t * 2.2 * k + n * 1.7) * 0.14;
        }
        const size = on * (0.75 + 0.35 * Math.sin(t * 3 * k + n * 2.3)) * Math.min(1, Math.min(u, 1 - u) * 9);
        M.compose(P, Q.setFromAxisAngle(UP, t * 2 * k + n), V1.setScalar(Math.max(0.0001, size)));
        this.flies.setMatrixAt(n, M);
      }
    });
    this.flies.instanceMatrix.needsUpdate = true;
  }

  get busy() {
    return this.segs.some((s) => s.lit !== s.want);
  }
}

/** Пустая полоса: вершины заполняет `shape`, индексы — один раз. */
function ribbon(ring: number, faces: ReadonlyArray<[number, number, number]>): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const count = (STEPS + 1) * ring;
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute("aUv", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const idx: number[] = [];
  for (let i = 0; i < STEPS; i++)
    for (const [a, b] of faces) {
      const p = i * ring + a, q = i * ring + b, r = p + ring, s = q + ring;
      idx.push(p, q, r, q, s, r);
    }
  if (ring === RING) {
    const e = STEPS * ring;
    idx.push(0, 3, 1, 1, 3, 2, e, e + 1, e + 3, e + 1, e + 2, e + 3);
  }
  g.setIndex(idx);
  return g;
}

const P = new THREE.Vector3();
const T = new THREE.Vector3();
const N = new THREE.Vector3();
const SIDE = new THREE.Vector3();
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const Q = new THREE.Quaternion();
const M = new THREE.Matrix4();
const C = new THREE.Color();
