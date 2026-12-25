import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { InternAwardIcon } from "@/utils/internGame";
import type { Kit } from "./kit";

/**
 * Праздник: конфетти из кусочков плёнки, искры, лучи, звёзды оценки, награды.
 * Всё живёт в двух общих «роях» и горстке мешей — эффект не плодит объектов.
 */

// ---------------------------------------------------------------------
// Рой: сотни мелочей одним вызовом отрисовки.
// ---------------------------------------------------------------------

interface Bit {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; spin: number;
  life: number; max: number; size: number;
  drag: number; fall: number;
}

class Swarm {
  readonly mesh: THREE.InstancedMesh;
  private bits: Bit[] = [];
  /** `flat` — искры-звёздочки всегда лицом к камере. */
  constructor(kit: Kit, geo: THREE.BufferGeometry, mat: THREE.Material, private cap: number, private flat = false) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    kit.own(this.mesh);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
  }
  get alive() {
    return this.bits.length > 0;
  }
  add(b: Bit, color: THREE.Color) {
    if (this.bits.length >= this.cap) return;
    this.mesh.setColorAt(this.bits.length, color);
    this.bits.push(b);
  }
  clear() {
    this.bits.length = 0;
    this.mesh.count = 0;
  }
  tick(dt: number, face: THREE.Quaternion) {
    if (!this.bits.length) {
      this.mesh.count = 0;
      return;
    }
    const col = this.mesh.instanceColor!;
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.life += dt;
      if (b.life >= b.max) {
        const last = this.bits.length - 1;
        this.bits[i] = this.bits[last];
        col.setXYZ(i, col.getX(last), col.getY(last), col.getZ(last));
        this.bits.pop();
        continue;
      }
      const slow = Math.exp(-dt * b.drag);
      b.vx *= slow; b.vz *= slow; b.vy = b.vy * slow - b.fall * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.rx += b.spin * dt; b.ry += b.spin * 0.7 * dt;
    }
    this.bits.forEach((b, i) => {
      const k = b.life / b.max;
      const s = b.size * Math.min(1, k * 14) * (k > 0.7 ? (1 - k) / 0.3 : 1);
      if (this.flat) Q.setFromAxisAngle(Z, b.ry * 0.5).premultiply(face);
      else Q.setFromEuler(E.set(b.rx, b.ry, b.rx * 0.6));
      M.compose(P.set(b.x, b.y, b.z), Q, S.setScalar(Math.max(0.0001, s)));
      this.mesh.setMatrixAt(i, M);
    });
    this.mesh.count = this.bits.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    col.needsUpdate = true;
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const PARTY = ["#FF5A6E", "#FFC234", "#35C79A", "#4F9BFF", "#A377F2", "#FF9A55", "#FFFFFF"].map((c) => new THREE.Color(c));
const GOLD = ["#FFD45E", "#FFF1C2", "#FFB52E"].map((c) => new THREE.Color(c));

// ---------------------------------------------------------------------
// Фигурки наград и звёзды.
// ---------------------------------------------------------------------

function starShape(outer = 1, inner = 0.52): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? inner : outer;
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return s;
}
function poly(points: ReadonlyArray<[number, number]>): THREE.Shape {
  return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
}
function cut(shape: THREE.Shape, depth = 0.3, bevel = 0.09): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 });
  g.translate(0, 0, -depth / 2);
  return g;
}

type Part = [geo: THREE.BufferGeometry, mat: string];
/** Фигурка вписана примерно в единичный шар. */
const ICONS: Record<InternAwardIcon, () => Part[]> = {
  star: () => [[cut(starShape(0.95, 0.5), 0.26), "gold"]],
  trophy: () => {
    const cup = new THREE.LatheGeometry([[0, -0.1], [0.2, -0.08], [0.46, 0.2], [0.58, 0.62], [0.6, 0.9], [0.52, 0.9], [0.46, 0.5], [0, 0.2]].map(([x, y]) => new THREE.Vector2(x, y)), 18);
    const foot = new THREE.LatheGeometry([[0, -0.86], [0.44, -0.86], [0.44, -0.72], [0.14, -0.6], [0.1, -0.1], [0, -0.1]].map(([x, y]) => new THREE.Vector2(x, y)), 16);
    const ear = (side: number) => {
      const g = new THREE.TorusGeometry(0.25, 0.075, 8, 16, Math.PI * 1.15);
      g.rotateZ(-Math.PI / 2 - 0.2);
      if (side < 0) g.rotateY(Math.PI);
      g.translate(0.56 * side, 0.5, 0);
      return g;
    };
    return [[cup, "gold"], [foot, "gold"], [ear(1), "gold"], [ear(-1), "gold"]];
  },
  rocket: () => {
    const body = new THREE.LatheGeometry([[0, -0.62], [0.27, -0.62], [0.36, -0.2], [0.33, 0.25], [0.2, 0.6]].map(([x, y]) => new THREE.Vector2(x, y)), 16);
    const nose = new THREE.LatheGeometry([[0.21, 0.58], [0.12, 0.84], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)), 16);
    const wins = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 16);
    wins.rotateX(Math.PI / 2);
    wins.translate(0, 0.18, 0.31);
    const fins = [0, 1, 2].map((i) => {
      const g = cut(poly([[0.26, -0.1], [0.68, -0.6], [0.62, -0.86], [0.24, -0.55]]), 0.06, 0.02);
      g.rotateY((i * Math.PI * 2) / 3 + Math.PI / 2);
      return [g, "red"] as Part;
    });
    const fire = new THREE.ConeGeometry(0.2, 0.42, 12);
    fire.rotateX(Math.PI);
    fire.translate(0, -0.82, 0);
    return [[body, "white"], [nose, "red"], [wins, "sky"], ...fins, [fire, "fire"]];
  },
  flame: () => {
    const f = (k: number) => {
      const s = new THREE.Shape();
      s.moveTo(0, -0.85 * k);
      s.bezierCurveTo(0.75 * k, -0.85 * k, 0.8 * k, -0.05 * k, 0.42 * k, 0.32 * k);
      s.bezierCurveTo(0.4 * k, 0.1 * k, 0.25 * k, 0.05 * k, 0.22 * k, 0.12 * k);
      s.bezierCurveTo(0.3 * k, 0.55 * k, 0.05 * k, 0.85 * k, -0.18 * k, 1 * k);
      s.bezierCurveTo(-0.08 * k, 0.55 * k, -0.72 * k, 0.25 * k, -0.66 * k, -0.3 * k);
      s.bezierCurveTo(-0.62 * k, -0.7 * k, -0.3 * k, -0.85 * k, 0, -0.85 * k);
      return s;
    };
    const core = cut(f(0.52), 0.42, 0.04);
    core.translate(0, -0.3, 0);
    return [[cut(f(1), 0.26), "fire"], [core, "gold"]];
  },
  heart: () => {
    const s = new THREE.Shape();
    s.moveTo(0, -0.8);
    s.bezierCurveTo(-0.45, -0.42, -0.95, -0.05, -0.92, 0.36);
    s.bezierCurveTo(-0.9, 0.78, -0.3, 0.95, 0, 0.45);
    s.bezierCurveTo(0.3, 0.95, 0.9, 0.78, 0.92, 0.36);
    s.bezierCurveTo(0.95, -0.05, 0.45, -0.42, 0, -0.8);
    return [[cut(s, 0.3, 0.12), "red"]];
  },
  bolt: () => [[cut(poly([[0.18, 0.95], [-0.52, -0.08], [-0.06, -0.08], [-0.22, -0.95], [0.54, 0.16], [0.08, 0.16], [0.42, 0.95]]), 0.28), "gold"]],
  crown: () => {
    const band = new THREE.CylinderGeometry(0.72, 0.68, 0.3, 24);
    band.translate(0, -0.45, 0);
    const teeth: Part[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const c = new THREE.ConeGeometry(0.3, 0.8, 4);
      c.scale(1, 1, 0.45);
      c.translate(0, 0.02, 0);
      c.rotateY(a);
      c.translate(Math.sin(a) * 0.62, 0, Math.cos(a) * 0.62);
      const b = new THREE.IcosahedronGeometry(0.12, 1);
      b.translate(Math.sin(a) * 0.62, 0.5, Math.cos(a) * 0.62);
      teeth.push([c, "gold"], [b, i % 2 ? "red" : "sky"]);
    }
    return [[band, "gold"], ...teeth];
  },
  diamond: () => {
    const top = new THREE.CylinderGeometry(0.5, 0.86, 0.36, 8);
    top.translate(0, 0.42, 0);
    const low = new THREE.ConeGeometry(0.86, 1.1, 8);
    low.rotateX(Math.PI);
    low.translate(0, -0.31, 0);
    return [[top, "ice"], [low, "ice"]];
  },
};

const PAINT: Record<string, { color: string; glow: string; power: number; rough: number; flat?: boolean }> = {
  gold: { color: "#ffd34d", glow: "#ffb000", power: 0.62, rough: 0.3 },
  red: { color: "#f5506a", glow: "#e01f45", power: 0.32, rough: 0.35 },
  white: { color: "#fbf6ee", glow: "#8d86a8", power: 0.25, rough: 0.5 },
  sky: { color: "#4fb4ff", glow: "#0e4f96", power: 0.4, rough: 0.25 },
  fire: { color: "#ff8534", glow: "#ff5a00", power: 0.45, rough: 0.5 },
  ice: { color: "#8fe6ff", glow: "#2a8fd6", power: 0.45, rough: 0.12, flat: true },
  ink: { color: "#34305c", glow: "#000000", power: 0, rough: 0.6 },
};

// ---------------------------------------------------------------------
// Лучи и вспышки.
// ---------------------------------------------------------------------

const BEAM_VERT = /* glsl */ `
varying float vY;
varying float vEdge;
void main() {
  vY = uv.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vEdge = abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;
const BEAM_FRAG = /* glsl */ `
precision mediump float;
varying float vY;
varying float vEdge;
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  float a = pow(vEdge, 1.8) * smoothstep(0.0, 0.08, vY) * pow(vY, 0.7);
  gl_FragColor = vec4(uColor, a * uAlpha);
}`;

export interface Beam {
  mesh: THREE.Mesh;
  power(a: number): void;
}

export class Effects {
  readonly group = new THREE.Group();
  readonly starGeo: THREE.BufferGeometry;
  private film: Swarm;
  private spark: Swarm;
  private flashTex: THREE.Texture;
  private flashes: { sprite: THREE.Sprite; k: number; dur: number; size: number }[] = [];
  private rings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; k: number; dur: number; size: number; rise: number; y: number }[] = [];
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private beamGeo: THREE.BufferGeometry;
  private discGeo: THREE.BufferGeometry;
  private awards = new Map<InternAwardIcon, THREE.BufferGeometry[]>();
  private awardMats = new Map<InternAwardIcon, THREE.Material[]>();
  private plinth: THREE.BufferGeometry;
  private reelGeo: THREE.BufferGeometry;

  constructor(private kit: Kit) {
    const tex = filmBitTexture();
    this.film = new Swarm(kit, kit.own(new THREE.PlaneGeometry(0.5, 0.4)), kit.own(new THREE.MeshBasicMaterial({ map: kit.own(tex), side: THREE.DoubleSide, toneMapped: false })), 170);
    this.spark = new Swarm(kit, kit.own(sparkGeometry()), kit.own(new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false, fog: false })), 340, true);
    this.group.add(this.film.mesh, this.spark.mesh);
    this.flashTex = kit.own(glowTexture());
    this.starGeo = kit.own(cut(starShape(0.92, 0.5), 0.24, 0.1));
    this.beamGeo = kit.own(new THREE.CylinderGeometry(1, 0.34, 1, 28, 1, true));
    this.beamGeo.translate(0, 0.5, 0);
    this.discGeo = kit.own(new THREE.RingGeometry(0.925, 1, 64));
    this.plinth = kit.own(new THREE.CylinderGeometry(0.3, 0.36, 0.22, 12));
    this.plinth.translate(0, 0.11, 0);
    this.reelGeo = kit.own(reelGeometry());
  }

  paint(name: string): THREE.MeshStandardMaterial {
    let m = this.mats.get(name);
    if (!m) {
      const p = PAINT[name];
      m = this.kit.own(new THREE.MeshStandardMaterial({ color: p.color, emissive: p.glow, emissiveIntensity: p.power, roughness: p.rough, metalness: 0.05, flatShading: p.flat ?? false }));
      this.mats.set(name, m);
    }
    return m;
  }

  /** Фигурка награды; одинаковые делят геометрию. */
  award(icon: InternAwardIcon, plinth: boolean): THREE.Group {
    if (!this.awards.has(icon)) {
      const byMat = new Map<string, THREE.BufferGeometry[]>();
      for (const [g, m] of ICONS[icon]()) {
        const plain = g.index ? g.toNonIndexed() : g;
        if (plain !== g) g.dispose();
        byMat.set(m, [...(byMat.get(m) ?? []), plain]);
      }
      const geos: THREE.BufferGeometry[] = [];
      const mats: THREE.Material[] = [];
      for (const [m, list] of byMat) {
        geos.push(this.kit.own(mergeGeometries(list)!));
        list.forEach((g) => g.dispose());
        mats.push(this.paint(m));
      }
      this.awards.set(icon, geos);
      this.awardMats.set(icon, mats);
    }
    const g = new THREE.Group();
    const toy = new THREE.Group();
    this.awards.get(icon)!.forEach((geo, i) => {
      const m = new THREE.Mesh(geo, this.awardMats.get(icon)![i]);
      m.castShadow = true;
      toy.add(m);
    });
    g.add(toy);
    if (plinth) {
      const p = new THREE.Mesh(this.plinth, this.paint("ink"));
      p.castShadow = p.receiveShadow = true;
      toy.scale.setScalar(0.36);
      toy.position.y = 0.6;
      g.add(p);
    }
    g.userData.toy = toy;
    return g;
  }

  star(): THREE.Mesh {
    return new THREE.Mesh(this.starGeo, this.paint("gold"));
  }

  reel(): THREE.Mesh {
    const m = new THREE.Mesh(this.reelGeo, [this.paint("white"), this.paint("ink"), this.paint("red")]);
    m.visible = false;
    m.castShadow = true;
    this.group.add(m);
    return m;
  }

  /** `add` — складывается со светом: для ночных прожекторов; днём такой луч не виден. */
  beam(color: string, add = false): Beam {
    const mat = this.kit.own(new THREE.ShaderMaterial({ vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false, uniforms: { uColor: { value: new THREE.Color(color).convertLinearToSRGB() }, uAlpha: { value: 0 } } }));
    const mesh = new THREE.Mesh(this.beamGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return {
      mesh,
      power(a) {
        mat.uniforms.uAlpha.value = a;
        mesh.visible = a > 0.003;
      },
    };
  }

  flash(at: THREE.Vector3, size: number, dur = 0.5, color = "#fff3cf") {
    let f = this.flashes.find((x) => x.k >= 1);
    if (!f) {
      const sprite = new THREE.Sprite(this.kit.own(new THREE.SpriteMaterial({ map: this.flashTex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false, fog: false })));
      sprite.renderOrder = 8;
      this.group.add(sprite);
      f = { sprite, k: 1, dur, size };
      this.flashes.push(f);
    }
    f.sprite.material.color.set(color);
    f.sprite.position.copy(at);
    f.k = 0;
    f.dur = dur;
    f.size = size;
  }

  ring(at: THREE.Vector3, size: number, dur = 0.8, color = "#ffd45e", rise = 0) {
    let r = this.rings.find((x) => x.k >= 1);
    if (!r) {
      const mat = this.kit.own(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
      const mesh = new THREE.Mesh(this.discGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      r = { mesh, mat, k: 1, dur, size, rise, y: 0 };
      this.rings.push(r);
    }
    r.mat.color.set(color);
    r.mesh.position.copy(at);
    Object.assign(r, { k: 0, dur, size, rise, y: at.y });
  }

  /** Кусочки киноплёнки во все стороны. */
  confetti(at: THREE.Vector3, n: number, power = 1) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), r = rnd(1.5, 6) * power;
      this.film.add(
        { x: at.x + Math.cos(a) * 0.6, y: at.y, z: at.z + Math.sin(a) * 0.6, vx: Math.cos(a) * r, vy: rnd(6, 13) * power, vz: Math.sin(a) * r, rx: rnd(0, 6), ry: rnd(0, 6), spin: rnd(-9, 9), life: 0, max: rnd(1.6, 2.9), size: rnd(0.7, 1.35), drag: 1.5, fall: 7.5 },
        PARTY[i % PARTY.length]
      );
    }
  }

  sparks(at: THREE.Vector3, n: number, opts: { speed?: number; up?: number; size?: number; life?: number; fall?: number; color?: THREE.Color[]; ball?: boolean } = {}) {
    const { speed = 3, up = 3, size = 1, life = 0.9, fall = 4, color = GOLD, ball = false } = opts;
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), z = ball ? rnd(-1, 1) : 0;
      const c = Math.sqrt(1 - z * z), v = speed * rnd(ball ? 0.82 : 0.3, 1);
      this.spark.add(
        { x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * c * v, vy: z * v + rnd(0.4, 1) * up, vz: Math.sin(a) * c * v, rx: 0, ry: rnd(0, 6), spin: rnd(2, 7), life: 0, max: life * rnd(0.6, 1), size: size * rnd(0.6, 1.3), drag: ball ? 1.9 : 1.2, fall },
        color[i % color.length]
      );
    }
  }

  /** Залп салюта: шар одного цвета с белой сердцевиной. */
  firework(at: THREE.Vector3, i: number) {
    const c = PARTY[i % 6];
    this.flash(at, 6, 0.45);
    this.sparks(at, 52, { ball: true, speed: 9, up: 0.6, size: 1.55, life: 1.5, fall: 2.6, color: [c, c, PARTY[6]] });
  }

  get busy() {
    return this.film.alive || this.spark.alive || this.flashes.some((f) => f.k < 1) || this.rings.some((r) => r.k < 1);
  }

  /** Убрать всё недоигранное. */
  clear() {
    this.film.clear();
    this.spark.clear();
    for (const f of this.flashes) f.k = 1;
    for (const r of this.rings) r.k = 1;
    this.tick(0);
  }

  tick(dt: number, face = STRAIGHT) {
    this.film.tick(dt, face);
    this.spark.tick(dt, face);
    for (const f of this.flashes) {
      f.k = Math.min(1, f.k + dt / f.dur);
      f.sprite.visible = f.k < 1;
      f.sprite.scale.setScalar(f.size * (0.35 + 0.65 * Math.sqrt(f.k)));
      f.sprite.material.opacity = (1 - f.k) * (1 - f.k);
    }
    for (const r of this.rings) {
      r.k = Math.min(1, r.k + dt / r.dur);
      r.mesh.visible = r.k < 1;
      const e = 1 - Math.pow(1 - r.k, 3);
      r.mesh.scale.setScalar(Math.max(0.01, r.size * e));
      r.mesh.position.y = r.y + r.rise * e;
      r.mat.opacity = (1 - r.k) * 0.95;
    }
  }
}

/** Четырёхлучевая искра. */
function sparkGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 0.065 : 0.24;
    const a = (i * Math.PI) / 4;
    if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ShapeGeometry(s);
}

/** Кадрик плёнки: белое поле красится цветом кусочка, рамка остаётся тёмной. */
function filmBitTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 52;
  const g = c.getContext("2d")!;
  g.fillStyle = "#2a2548";
  g.fillRect(0, 0, 64, 52);
  g.fillStyle = "#fff";
  g.fillRect(6, 13, 52, 26);
  for (let i = 0; i < 4; i++) {
    g.fillRect(5 + i * 15, 3, 9, 6);
    g.fillRect(5 + i * 15, 43, 9, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.18, "rgba(255,255,255,0.75)");
  r.addColorStop(0.5, "rgba(255,255,255,0.2)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Бобина: две щеки с окнами, намотка, втулка. Группы: щёки, плёнка, втулка. */
function reelGeometry(): THREE.BufferGeometry {
  const face = new THREE.Shape();
  face.absarc(0, 0, 1, 0, Math.PI * 2, false);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const h = new THREE.Path();
    h.absarc(Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0.23, 0, Math.PI * 2, true);
    face.holes.push(h);
  }
  const side = (z: number) => {
    const g = new THREE.ExtrudeGeometry(face, { depth: 0.09, bevelEnabled: false, curveSegments: 20 });
    g.translate(0, 0, z);
    return g;
  };
  const tape = new THREE.CylinderGeometry(0.86, 0.86, 0.3, 32);
  tape.rotateX(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.24, 0.24, 0.56, 16);
  hub.rotateX(Math.PI / 2);
  const plain = (g: THREE.BufferGeometry) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.clearGroups();
    return n;
  };
  const cheeks = mergeGeometries([plain(side(0.15)), plain(side(-0.24))])!;
  const all = mergeGeometries([cheeks, plain(tape), plain(hub)], true)!;
  return all;
}

const P = new THREE.Vector3();
const S = new THREE.Vector3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const Z = new THREE.Vector3(0, 0, 1);
const STRAIGHT = new THREE.Quaternion();
const M = new THREE.Matrix4();
