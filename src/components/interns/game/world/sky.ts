import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { WorldNode } from "@/utils/internGame";
import { LEVEL_META } from "../levelMeta";
import type { Kit } from "./kit";

/**
 * Небо, свет и туман. Один съёмочный день: у каждого уровня свой час, между
 * ними всё перетекает плавно. Градиент и светила привязаны к кадру камеры, а
 * не к настоящему горизонту: острова парят, и камера всегда смотрит вниз.
 */

interface Mood {
  sky: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  sun: THREE.Color;
  sunPower: number;
  from: THREE.Vector3;
  hemiTop: THREE.Color;
  hemiLow: THREE.Color;
  hemi: number;
  fog: THREE.Color;
  cloud: THREE.Color;
  cloudGlow: THREE.Color;
  /** Место солнца и луны в кадре: x −1..1, y 0..1 снизу вверх, r — размер. */
  sunAt: THREE.Vector3;
  moonAt: THREE.Vector3;
  disc: THREE.Color;
  halo: THREE.Vector3;
  haloPower: number;
  night: number;
}

interface MoodSpec {
  sun: string;
  sunPower: number;
  from: [number, number, number];
  hemi: [string, string, number];
  cloud: string;
  sunAt: [number, number, number];
  moonAt: [number, number, number];
  disc: string;
  halo: number;
  night: number;
}

const SPEC: Record<WorldNode, MoodSpec> = {
  start: { sun: "#ffeeda", sunPower: 2.5, from: [-0.5, 1, 0.62], hemi: ["#e6eeff", "#cdb6cb", 1.7], cloud: "#fffafc", sunAt: [-0.9, 0.42, 0.7], moonAt: [0.5, 1.5, 0.8], disc: "#ffe2a8", halo: 0.34, night: 0 },
  econom: { sun: "#ffc79a", sunPower: 2.9, from: [-0.85, 0.82, 0.55], hemi: ["#ffe9dd", "#c493a0", 1.55], cloud: "#fff1e8", sunAt: [-0.64, 0.66, 1.15], moonAt: [0.5, 1.5, 0.8], disc: "#ffd277", halo: 0.6, night: 0 },
  base: { sun: "#fffaf0", sunPower: 3, from: [-0.38, 1, 0.5], hemi: ["#eaf6ff", "#b9cdb8", 1.75], cloud: "#ffffff", sunAt: [-0.42, 0.87, 0.95], moonAt: [0.7, 1.5, 0.8], disc: "#ffe07a", halo: 0.4, night: 0 },
  premium: { sun: "#ffa36b", sunPower: 3, from: [0.8, 0.78, 0.6], hemi: ["#ffd0ea", "#8b5a92", 1.5], cloud: "#ffc7cf", sunAt: [0.6, 0.23, 1.7], moonAt: [-0.8, 1.4, 0.8], disc: "#ffb35c", halo: 0.75, night: 0.12 },
  ultima: { sun: "#d3d9ff", sunPower: 2.4, from: [-0.5, 1, 0.55], hemi: ["#b9c0ff", "#5b53a8", 2.1], cloud: "#a5a4ee", sunAt: [0.9, -0.6, 1.4], moonAt: [-0.6, 0.8, 1.15], disc: "#ffb35c", halo: 0.42, night: 1 },
  final: { sun: "#ffd9c4", sunPower: 2.3, from: [-0.3, 1, 0.75], hemi: ["#dcc0fb", "#8a4c86", 1.95], cloud: "#e08fbd", sunAt: [0.9, -0.6, 1.4], moonAt: [-0.72, 0.88, 0.85], disc: "#ffb35c", halo: 0.36, night: 0.85 },
};

/** Цвета неба смешиваем прямо в sRGB — так градиент совпадает с CSS-заглушкой. */
export function skyVec(hex: string): THREE.Vector3 {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
const toColor = (v: THREE.Vector3, out = new THREE.Color()) => out.setRGB(v.x, v.y, v.z, THREE.SRGBColorSpace);

function moodOf(node: WorldNode): Mood {
  const s = SPEC[node];
  const [top, mid, low] = LEVEL_META[node].sky;
  const sky: Mood["sky"] = [skyVec(top), skyVec(mid), skyVec(low)];
  const moonish = s.night > 0.5;
  return {
    sky,
    sun: new THREE.Color(s.sun),
    sunPower: s.sunPower,
    from: new THREE.Vector3(...s.from).normalize(),
    hemiTop: new THREE.Color(s.hemi[0]),
    hemiLow: new THREE.Color(s.hemi[1]),
    hemi: s.hemi[2],
    fog: toColor(sky[1].clone().lerp(sky[2], 0.35)),
    cloud: new THREE.Color(s.cloud),
    cloudGlow: toColor(sky[2].clone().lerp(sky[1], moonish ? 0.8 : 0.35)),
    sunAt: new THREE.Vector3(...s.sunAt),
    moonAt: new THREE.Vector3(...s.moonAt),
    disc: new THREE.Color(s.disc),
    halo: moonish ? skyVec("#c9ccff") : skyVec(s.disc).lerp(new THREE.Vector3(1, 1, 1), 0.25),
    haloPower: s.halo,
    night: s.night,
  };
}

function copyMood(a: Mood): Mood {
  return {
    ...a,
    sky: [a.sky[0].clone(), a.sky[1].clone(), a.sky[2].clone()],
    sun: a.sun.clone(), from: a.from.clone(), hemiTop: a.hemiTop.clone(), hemiLow: a.hemiLow.clone(), fog: a.fog.clone(),
    cloud: a.cloud.clone(), cloudGlow: a.cloudGlow.clone(), sunAt: a.sunAt.clone(), moonAt: a.moonAt.clone(), disc: a.disc.clone(), halo: a.halo.clone(),
  };
}

function towards(c: Mood, to: Mood, k: number) {
  for (let i = 0; i < 3; i++) c.sky[i].lerp(to.sky[i], k);
  c.sun.lerp(to.sun, k);
  c.sunPower += (to.sunPower - c.sunPower) * k;
  c.from.lerp(to.from, k).normalize();
  c.hemiTop.lerp(to.hemiTop, k);
  c.hemiLow.lerp(to.hemiLow, k);
  c.hemi += (to.hemi - c.hemi) * k;
  c.fog.lerp(to.fog, k);
  c.cloud.lerp(to.cloud, k);
  c.cloudGlow.lerp(to.cloudGlow, k);
  c.sunAt.lerp(to.sunAt, k);
  c.moonAt.lerp(to.moonAt, k);
  c.disc.lerp(to.disc, k);
  c.halo.lerp(to.halo, k);
  c.haloPower += (to.haloPower - c.haloPower) * k;
  c.night += (to.night - c.night) * k;
}

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
}`;
const DOME_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uTop, uMid, uLow, uHalo, uSunDir, uMoonDir;
uniform vec2 uRange;
uniform float uHaloPower, uNight;
void main() {
  vec3 d = normalize(vDir);
  float t = (asin(clamp(d.y, -1.0, 1.0)) - uRange.x) / (uRange.y - uRange.x);
  vec3 c = mix(uLow, uMid, smoothstep(0.02, 0.52, t));
  c = mix(c, uTop, smoothstep(0.42, 1.08, t));
  vec3 s = mix(uSunDir, uMoonDir, step(0.5, uNight));
  float a = max(dot(d, s), 0.0);
  float h = pow(a, 26.0) * 0.55 + pow(a, 260.0) * 0.5;
  c = mix(c, uHalo, clamp(h * uHaloPower, 0.0, 0.85));
  // Крупинка шума — без неё на плавном небе видны полосы.
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 220.0;
  gl_FragColor = vec4(c, 1.0);
}`;

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
uniform float uTime, uPx;
varying float vA;
void main() {
  vA = 0.55 + 0.45 * sin(uTime * (0.6 + aPhase * 1.3) + aPhase * 40.0);
  gl_Position = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
  gl_Position.z = gl_Position.w * 0.9999;
  gl_PointSize = aSize * uPx;
}`;
const STAR_FRAG = /* glsl */ `
precision mediump float;
uniform float uAlpha;
varying float vA;
void main() {
  vec2 p = abs(gl_PointCoord - 0.5) * 2.0;
  // Четырёхлучевая звёздочка вместо кружка.
  float s = clamp(1.0 - (sqrt(p.x) + sqrt(p.y)) * 0.92, 0.0, 1.0);
  float core = smoothstep(0.42, 0.0, length(p));
  gl_FragColor = vec4(1.0, 0.97, 0.88, clamp(s * 2.4 + core, 0.0, 1.0) * vA * uAlpha);
}`;

/** Облака заданы местом в кадре: x, y, удаление (доля расстояния камеры), размер, вид. */
const CLOUDS: ReadonlyArray<[number, number, number, number, number]> = [
  // Море облаков под островами.
  [-1.04, -0.05, 1.36, 3, 0], [-0.64, -0.07, 1.5, 3.7, 1], [-0.22, -0.07, 1.42, 3.1, 2], [0.2, -0.08, 1.55, 3.8, 0], [0.62, -0.05, 1.38, 3.2, 1], [1.04, 0, 1.5, 3.9, 2],
  [-0.86, 0.04, 1.85, 3.3, 2], [-0.4, 0.01, 1.95, 3, 0], [0.42, 0.03, 1.9, 3.3, 1], [0.86, 0.1, 2, 3.2, 0], [0.02, 0.02, 2.1, 2.8, 2],
  // Редкие облака позади и сверху.
  [-0.86, 0.64, 1.7, 2.2, 1], [-0.3, 0.72, 2.1, 1.9, 0], [0.12, 0.93, 1.9, 1.7, 2], [0.62, 0.38, 2.1, 2, 1], [-0.62, 0.95, 2.2, 1.8, 2], [0.98, 0.72, 1.9, 1.8, 0],
];

function cloudGeometry(kind: number): THREE.BufferGeometry {
  const blobs: ReadonlyArray<ReadonlyArray<[number, number, number, number]>> = [
    [[0, 0.25, 0, 1.15], [-1.25, 0, 0.15, 0.82], [1.2, 0.02, -0.1, 0.9], [2.1, -0.18, 0.1, 0.52], [-2.05, -0.2, 0, 0.5], [0.45, 0.1, 0.75, 0.7]],
    [[-0.6, 0.3, 0, 1.05], [0.75, 0.12, 0.1, 0.95], [1.85, -0.12, 0, 0.62], [-1.8, -0.1, 0.1, 0.72], [0.1, -0.05, 0.75, 0.68]],
    [[0.2, 0.35, 0, 1.2], [-1.1, 0.02, 0.2, 0.75], [1.45, 0, 0, 0.78], [-0.3, -0.05, 0.8, 0.66]],
  ];
  const parts = blobs[kind].map(([x, y, z, r], i) => {
    const g = new THREE.IcosahedronGeometry(r, 2);
    g.rotateY(i * 1.7);
    g.rotateX(i * 0.9);
    g.translate(x, y, z);
    return g;
  });
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  // Плоское дно — облако «лежит», как вырезанное из ваты.
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) < -0.35) pos.setY(i, -0.35 + (pos.getY(i) + 0.35) * 0.22);
  g.computeVertexNormals();
  return g;
}

export interface SkyFrame {
  camera: THREE.PerspectiveCamera;
  /** Свободная от панелей доля экрана. */
  share: { x: number; y: number; top: number };
  /** 0 — вся карта, 1 — остров крупно: солнце уходит вбок, чтобы его не закрыть. */
  close: number;
}

export class Sky {
  readonly group = new THREE.Group();
  readonly key: THREE.DirectionalLight;
  readonly fog = new THREE.Fog("#ffffff", 60, 200);
  /** 0 — день, 1 — ночь: по нему светят прожекторы. */
  get night() {
    return this.mood.night;
  }
  private hemi: THREE.HemisphereLight;
  private mood: Mood;
  private moods = {} as Record<WorldNode, Mood>;
  private want: WorldNode;
  private dome: THREE.ShaderMaterial;
  private starMat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private sun = new THREE.Group();
  private rays: THREE.Mesh;
  private sunMat: THREE.MeshBasicMaterial;
  private rayMat: THREE.MeshBasicMaterial;
  private moon = new THREE.Group();
  private cloudMat: THREE.MeshLambertMaterial;
  private clouds: { mesh: THREE.InstancedMesh; items: { at: THREE.Vector3; size: number; speed: number; phase: number }[] }[] = [];
  private cloudRight = new THREE.Vector3(1, 0, 0);
  private cloudWrap = 100;
  private pitch0 = -0.42;
  private yaw0 = 0;
  private close = 0;

  constructor(scene: THREE.Scene, kit: Kit, node: WorldNode) {
    for (const n of Object.keys(SPEC) as WorldNode[]) this.moods[n] = moodOf(n);
    this.want = node;
    this.mood = copyMood(this.moods[node]);

    this.dome = kit.own(
      new THREE.ShaderMaterial({
        vertexShader: DOME_VERT,
        fragmentShader: DOME_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uTop: { value: this.mood.sky[0] }, uMid: { value: this.mood.sky[1] }, uLow: { value: this.mood.sky[2] },
          uHalo: { value: this.mood.halo }, uHaloPower: { value: 0.4 }, uNight: { value: 0 },
          uSunDir: { value: new THREE.Vector3(0, 0, -1) }, uMoonDir: { value: new THREE.Vector3(0, 0, -1) }, uRange: { value: new THREE.Vector2(-0.8, -0.1) },
        },
      })
    );
    const dome = new THREE.Mesh(kit.own(new THREE.SphereGeometry(10, 24, 16)), this.dome);
    dome.frustumCulled = false;
    dome.renderOrder = -10;

    const N = 520;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const phase = new Float32Array(N);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < N; i++) {
      const yaw = (rnd() - 0.5) * 2.6;
      const el = -1.05 + rnd() * 1.6;
      pos.set([Math.sin(yaw) * Math.cos(el) * 9, Math.sin(el) * 9, -Math.cos(yaw) * Math.cos(el) * 9], i * 3);
      size[i] = rnd() < 0.12 ? 15 + rnd() * 9 : 4 + rnd() * 6;
      phase[i] = rnd();
    }
    const sg = kit.own(new THREE.BufferGeometry());
    sg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    sg.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    sg.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    this.starMat = kit.own(
      new THREE.ShaderMaterial({ vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uAlpha: { value: 0 } } })
    );
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -9;

    // Солнце — игрушечное: шар и картонные лучи.
    this.sunMat = kit.own(new THREE.MeshBasicMaterial({ color: "#ffe07a", fog: false, toneMapped: false }));
    this.rayMat = kit.own(new THREE.MeshBasicMaterial({ color: "#ffe07a", fog: false, toneMapped: false, transparent: true, opacity: 0.75 }));
    const ball = new THREE.Mesh(kit.own(new THREE.CircleGeometry(1, 40)), this.sunMat);
    const ray = [];
    for (let i = 0; i < 12; i++) {
      const g = new THREE.CircleGeometry(i % 2 ? 0.2 : 0.27, 3);
      g.rotateZ(Math.PI / 2);
      g.scale(0.8, 1, 1);
      g.translate(0, i % 2 ? 1.34 : 1.42, 0);
      g.rotateZ((i / 12) * Math.PI * 2);
      ray.push(g);
    }
    this.rays = new THREE.Mesh(kit.own(mergeGeometries(ray)!), this.rayMat);
    ray.forEach((g) => g.dispose());
    this.sun.add(ball, this.rays);

    const moonMat = kit.own(new THREE.MeshBasicMaterial({ color: "#fff3d6", fog: false, toneMapped: false }));
    const spotMat = kit.own(new THREE.MeshBasicMaterial({ color: "#e6d2b4", fog: false, toneMapped: false }));
    this.moon.add(new THREE.Mesh(ball.geometry, moonMat));
    for (const [x, y, r] of [[-0.35, 0.3, 0.2], [0.32, 0.42, 0.13], [0.2, -0.28, 0.26], [-0.42, -0.34, 0.12], [0.62, -0.02, 0.1]]) {
      const m = new THREE.Mesh(ball.geometry, spotMat);
      m.position.set(x, y, 0.01);
      m.scale.setScalar(r);
      m.renderOrder = -7;
      this.moon.add(m);
    }
    for (const o of [this.sun, this.moon]) o.traverse((x) => { x.renderOrder ||= -8; x.frustumCulled = false; });

    this.cloudMat = kit.own(new THREE.MeshLambertMaterial({ color: "#ffffff", flatShading: true }));
    for (let kind = 0; kind < 3; kind++) {
      const items = CLOUDS.filter((c) => c[4] === kind).map((_, i) => ({ at: new THREE.Vector3(), size: 1, speed: 0.22 + ((i * 7 + kind * 3) % 5) * 0.06, phase: i * 1.9 + kind }));
      const mesh = new THREE.InstancedMesh(kit.own(cloudGeometry(kind)), this.cloudMat, items.length);
      kit.own(mesh);
      mesh.frustumCulled = false;
      this.clouds.push({ mesh, items });
      this.group.add(mesh);
    }

    this.hemi = new THREE.HemisphereLight("#ffffff", "#888888", 1.5);
    this.key = new THREE.DirectionalLight("#ffffff", 3);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.05;
    this.key.shadow.radius = 3.5;
    this.group.add(dome, this.stars, this.sun, this.moon, this.hemi, this.key, this.key.target);
    scene.add(this.group);
    scene.fog = this.fog;
    this.apply();
  }

  setMood(node: WorldNode, instant = false) {
    this.want = node;
    if (instant) towards(this.mood, this.moods[node], 1);
  }

  get settled() {
    const a = this.mood, b = this.moods[this.want];
    return a.sky[0].distanceToSquared(b.sky[0]) + a.sky[2].distanceToSquared(b.sky[2]) + Math.abs(a.sunAt.y - b.sunAt.y) * 0.1 < 0.0004;
  }

  /** Расставить облака под кадр «вся карта» (раскладка или размер сменились). */
  compose(cam: THREE.PerspectiveCamera, share: SkyFrame["share"], span: number, pitch: number, yaw: number) {
    this.pitch0 = pitch;
    this.yaw0 = yaw;
    const r = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const u = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const f = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 2).negate();
    const full = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const tanV = full * share.y;
    const tanH = full * cam.aspect * share.x;
    this.cloudRight.copy(r);
    this.cloudWrap = tanH * span * 2.6;
    // В узком кадре облака мельче, иначе они закрывают всё небо.
    const fit = THREE.MathUtils.clamp((cam.aspect * share.x) / (1.6 * share.y), 0.55, 1);
    for (const [kind, c] of this.clouds.entries()) {
      CLOUDS.filter((x) => x[4] === kind).forEach(([x, y, d, s], i) => {
        const depth = d * span;
        const it = c.items[i];
        it.at.copy(cam.position).addScaledVector(f, depth).addScaledVector(r, x * tanH * depth).addScaledVector(u, (y * 2 - 1) * tanV * depth);
        it.size = s * (span / 50) * fit;
      });
    }
  }

  /** Куда светит ключевой свет и какой кусок карты в тени (в фокусе тень чётче). */
  shadowArea(center: THREE.Vector3, radius: number) {
    const cam = this.key.shadow.camera;
    this.key.target.position.copy(center);
    this.key.position.copy(center).addScaledVector(this.mood.from, 60);
    if (Math.abs(cam.right - radius) > 0.5) {
      cam.left = cam.bottom = -radius;
      cam.right = cam.top = radius;
      cam.near = 10;
      cam.far = 60 + radius * 2;
      cam.updateProjectionMatrix();
    }
  }

  tick(t: number, dt: number, k: number, frame: SkyFrame, px: number) {
    if (dt > 0) towards(this.mood, this.moods[this.want], 1 - Math.exp(-dt * 2.4));
    const cam = frame.camera;
    const dir = cam.getWorldDirection(TMP);
    // Небо следует за камерой почти целиком: наклонились к острову — закат остаётся в кадре.
    const pitch = this.pitch0 + (Math.asin(dir.y) - this.pitch0) * 0.82;
    const yaw = this.yaw0 + (Math.atan2(dir.x, -dir.z) - this.yaw0) * 0.82;
    const full = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const { share } = frame;
    const halfV = Math.atan(full * share.y);
    const halfH = Math.atan(full * cam.aspect * share.x);
    (this.dome.uniforms.uRange.value as THREE.Vector2).set(pitch - halfV * 1.05, pitch + Math.atan(full * (share.y + share.top * 2)) * 1.05);
    this.close += (frame.close - this.close) * (dt > 0 ? 1 - Math.exp(-dt * 3) : 1);
    this.place(this.sun, this.mood.sunAt, cam, pitch, yaw, halfV, halfH, this.dome.uniforms.uSunDir.value as THREE.Vector3);
    this.place(this.moon, this.mood.moonAt, cam, pitch, yaw, halfV, halfH, this.dome.uniforms.uMoonDir.value as THREE.Vector3);
    this.rays.rotation.z = t * 0.09 * k;
    const beat = 1 + Math.sin(t * 1.3) * 0.02 * k;
    this.rays.scale.set(beat, beat, 1);

    this.starMat.uniforms.uTime.value = t * k;
    this.starMat.uniforms.uPx.value = px;
    this.starMat.uniforms.uAlpha.value = this.mood.night;
    this.stars.visible = this.mood.night > 0.02;
    this.stars.rotation.y = -this.yaw0 + t * 0.002 * k;

    for (const c of this.clouds) {
      c.items.forEach((it, i) => {
        const drift = ((t * it.speed * k + it.phase * 3) % this.cloudWrap) - it.phase * 3;
        // Уплыло за край — появляется с другого, за границей кадра.
        const along = it.at.dot(this.cloudRight) + drift;
        const wrap = along > this.cloudWrap / 2 ? -this.cloudWrap : 0;
        POS.copy(it.at).addScaledVector(this.cloudRight, drift + wrap);
        POS.y += Math.sin(t * 0.25 + it.phase) * 0.25 * k;
        MAT.compose(POS, Q.setFromAxisAngle(UP, Math.sin(it.phase) * 0.5), SCL.set(it.size, it.size * 0.8, it.size));
        c.mesh.setMatrixAt(i, MAT);
      });
      c.mesh.instanceMatrix.needsUpdate = true;
    }
    this.apply();
  }

  private place(o: THREE.Object3D, at: THREE.Vector3, cam: THREE.PerspectiveCamera, pitch: number, yaw: number, halfV: number, halfH: number, dir: THREE.Vector3) {
    const shift = at.y > 0 && at.y < 1 ? this.close : 0;
    const el = pitch + ((at.y + (Math.max(at.y, 0.42) - at.y) * shift) * 2 - 1) * halfV;
    const az = yaw + (at.x + (-0.74 - at.x) * shift) * halfH;
    dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const far = 210;
    o.position.copy(cam.position).addScaledVector(dir, far);
    o.quaternion.copy(cam.quaternion);
    o.scale.setScalar(far * Math.tan(Math.min(halfV, halfH * 1.2)) * 0.135 * (at.z + (Math.min(at.z, 1) - at.z) * this.close));
    o.visible = at.y > -0.4 && at.y < 1.4;
  }

  private apply() {
    const m = this.mood;
    this.dome.uniforms.uHaloPower.value = m.haloPower;
    this.dome.uniforms.uNight.value = m.night;
    this.hemi.color.copy(m.hemiTop);
    this.hemi.groundColor.copy(m.hemiLow);
    this.hemi.intensity = m.hemi;
    this.key.color.copy(m.sun);
    this.key.intensity = m.sunPower;
    this.fog.color.copy(m.fog);
    this.cloudMat.color.copy(m.cloud);
    this.cloudMat.emissive.copy(m.cloudGlow);
    this.cloudMat.emissiveIntensity = 0.32;
    this.sunMat.color.copy(m.disc);
    this.rayMat.color.copy(m.disc);
  }
}

const TMP = new THREE.Vector3();
const POS = new THREE.Vector3();
const SCL = new THREE.Vector3();
const Q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const MAT = new THREE.Matrix4();
