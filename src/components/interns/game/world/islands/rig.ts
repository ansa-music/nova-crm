import * as THREE from "three";
import type { Kit, ToyUniforms } from "../kit";
import type { V3 } from "./shapes";

/**
 * Верстак: детали красятся и складываются в один меш, а подвижные части
 * становятся костями. Поэтому остров или герой рисуется за один вызов, сколько
 * бы в нём ни было деталей, и тень движется вместе с ними.
 */

export interface Place {
  p?: V3;
  r?: V3;
  s?: number | V3;
}

export interface Paint extends Place {
  /** Свечение 0..2 — горит, когда остров открыт. */
  glow?: number;
  /** Фаза мигания, 0 — горит ровно. */
  blink?: number;
  /** 0,2 — глянец, 0,9 — картон. */
  rough?: number;
  /** Насколько темнее низ детали. */
  dark?: number;
  /** Цвет верха, если деталь в два тона. */
  top?: string;
  /** Неровность краски. */
  noise?: number;
}

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

export function trs(o: Place): THREE.Matrix4 {
  const [x, y, z] = o.p ?? [0, 0, 0];
  const [rx, ry, rz] = o.r ?? [0, 0, 0];
  const s = o.s ?? 1;
  const [sx, sy, sz] = typeof s === "number" ? [s, s, s] : s;
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
}

export class Rig {
  readonly root = new THREE.Bone();
  readonly bones: THREE.Bone[] = [this.root];
  private rest: THREE.Matrix4[] = [new THREE.Matrix4()];
  private cur = 0;
  private local = new THREE.Matrix4();

  readonly pos: number[] = [];
  readonly nor: number[] = [];
  private col: number[] = [];
  private fx: number[] = [];
  private si: number[] = [];
  private sw: number[] = [];
  readonly idx: number[] = [];

  private bPos: number[] = [];
  private bNor: number[] = [];
  private bTint: number[] = [];
  private bGlow: number[] = [];
  private bBone: number[] = [];
  private bIdx: number[] = [];
  private aPos: number[] = [];
  private aCol: number[] = [];
  private aIdx: number[] = [];

  /** Где в списке треугольников кончается сама площадка и начинаются предметы. */
  floorEnd = 0;
  endFloor(): void {
    this.floorEnd = this.idx.length;
  }

  /** Куски, по которым кроится чехол: крупные предметы, без проводов и кустов. */
  readonly veils: Array<[number, number]> = [];
  private veilFrom = -1;
  veilOn(): void {
    this.veilFrom = this.idx.length;
  }
  veilOff(): void {
    this.veils.push([this.veilFrom, this.idx.length]);
  }

  /** Всё, что построит `build`, стоит относительно места `o`. */
  at(o: Place, build: () => void): void {
    const keep = this.local;
    this.local = keep.clone().multiply(trs(o));
    build();
    this.local = keep;
  }

  /** Подвижная часть: своя кость с осью в точке `o`. */
  part(o: Place, build: () => void): THREE.Bone {
    const bone = new THREE.Bone();
    const m = this.local.clone().multiply(trs(o));
    // Сначала поворот, потом наклон: иначе у развёрнутых кусков покачивание по одной оси опрокидывает предмет.
    bone.rotation.order = "YXZ";
    m.decompose(bone.position, bone.quaternion, bone.scale);
    this.bones[this.cur].add(bone);
    const keepCur = this.cur;
    const keepLocal = this.local;
    this.bones.push(bone);
    this.rest.push(this.rest[keepCur].clone().multiply(m));
    this.cur = this.bones.length - 1;
    this.local = new THREE.Matrix4();
    build();
    this.cur = keepCur;
    this.local = keepLocal;
    return bone;
  }

  /**
   * Покрасить деталь и поставить на место. `bend` — вторая кость и доля её
   * веса по высоте детали: так гнутся ножки и ручки без суставов.
   */
  add(geo: THREE.BufferGeometry, color: string, o: Paint = {}, bend?: { bone: THREE.Bone; weight: (p: THREE.Vector3) => number }): void {
    const world = this.rest[this.cur].clone().multiply(this.local).multiply(trs(o));
    const nm = new THREE.Matrix3().getNormalMatrix(world);
    const P = geo.getAttribute("position");
    const N = geo.getAttribute("normal");
    const index = geo.getIndex();
    const own = geo.getAttribute("color");
    const at = this.pos.length / 3;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < P.count; i++) {
      const y = P.getY(i);
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const span = Math.max(1e-4, hi - lo);
    const dark = o.dark ?? 0.14;
    const noise = o.noise ?? 0.02;
    tmpA.set(color);
    tmpB.set(o.top ?? color);
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const second = bend ? this.bones.indexOf(bend.bone) : 0;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i);
      const f = THREE.MathUtils.smoothstep((v.y - lo) / span, 0, 1);
      const grain = 1 + noise * Math.sin(v.x * 37.7 + v.y * 51.3 + v.z * 43.1);
      const k = (1 - dark * (1 - f)) * grain;
      if (own) this.col.push(own.getX(i) * grain, own.getY(i) * grain, own.getZ(i) * grain);
      else this.col.push((tmpA.r + (tmpB.r - tmpA.r) * f) * k, (tmpA.g + (tmpB.g - tmpA.g) * f) * k, (tmpA.b + (tmpB.b - tmpA.b) * f) * k);
      const w = bend ? THREE.MathUtils.clamp(bend.weight(v), 0, 1) : 0;
      this.si.push(this.cur, second, 0, 0);
      this.sw.push(1 - w, w, 0, 0);
      v.applyMatrix4(world);
      n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(n.x, n.y, n.z);
      this.fx.push(o.glow ?? 0, o.blink ?? 0, o.rough ?? 0.62);
    }
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(at + index.getX(i));
    else for (let i = 0; i < P.count; i++) this.idx.push(at + i);
  }

  /** Луч прожектора вдоль +Z. */
  beam(r0: number, r1: number, len: number, color: string, alpha: number, o: Place = {}): void {
    const world = this.rest[this.cur].clone().multiply(this.local).multiply(trs(o));
    const nm = new THREE.Matrix3().getNormalMatrix(world);
    const at = this.bPos.length / 3;
    const n = 26;
    const rows = 4;
    tmpA.set(color);
    const v = new THREE.Vector3();
    const slope = (r0 - r1) / len;
    for (let i = 0; i <= rows; i++) {
      const f = i / rows;
      for (let j = 0; j <= n; j++) {
        const a = (j / n) * Math.PI * 2;
        const r = r0 + (r1 - r0) * f;
        v.set(Math.cos(a) * r, Math.sin(a) * r, len * f).applyMatrix4(world);
        this.bPos.push(v.x, v.y, v.z);
        v.set(Math.cos(a), Math.sin(a), slope).normalize().applyMatrix3(nm).normalize();
        this.bNor.push(v.x, v.y, v.z);
        this.bTint.push(tmpA.r, tmpA.g, tmpA.b, alpha * (1 - f) * (1 - f * 0.35));
        this.bGlow.push(0, 0, 0, 0);
        this.bBone.push(this.cur);
        if (i < rows && j < n) {
          const q = at + i * (n + 1) + j;
          this.bIdx.push(q, q + 1, q + n + 2, q, q + n + 2, q + n + 1);
        }
      }
    }
  }

  /** Ореол вокруг лампы: всегда лицом к камере. */
  halo(p: V3, size: number, color: string, alpha: number, blink = 0): void {
    const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(this.rest[this.cur].clone().multiply(this.local));
    const at = this.bPos.length / 3;
    tmpA.set(color);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.bPos.push(v.x, v.y, v.z);
      this.bNor.push(0, 0, 1);
      this.bTint.push(tmpA.r, tmpA.g, tmpA.b, alpha);
      this.bGlow.push(x, y, size, blink);
      this.bBone.push(this.cur);
    }
    this.bIdx.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }

  /** Мягкое пятно тени на полу. */
  ao(x: number, z: number, rx: number, rz = rx, alpha = 0.4, turn = 0, y = 0.014): void {
    const m = this.rest[this.cur].clone().multiply(this.local);
    const n = 16;
    const at = this.aPos.length / 3;
    tmpA.set("#1d1840");
    const v = new THREE.Vector3();
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const put = (px: number, pz: number, a: number) => {
      v.set(x + px * c + pz * s, 0, z - px * s + pz * c).applyMatrix4(m);
      this.aPos.push(v.x, y, v.z);
      this.aCol.push(tmpA.r, tmpA.g, tmpA.b, a);
    };
    put(0, 0, alpha);
    const steps = [[0.62, 0.7], [1, 0]] as const;
    for (const [k, a] of steps)
      for (let j = 0; j < n; j++) {
        const t = (j / n) * Math.PI * 2;
        put(Math.sin(t) * rx * k, Math.cos(t) * rz * k, alpha * a);
      }
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      this.aIdx.push(at, at + 1 + j, at + 1 + k);
      for (let i = 0; i < steps.length - 1; i++) {
        const a = at + 1 + i * n;
        this.aIdx.push(a + j, a + n + j, a + n + k, a + j, a + n + k, a + k);
      }
    }
  }

  /** Собрать всё в меши и повесить на `group`. */
  build(kit: Kit, u: ToyUniforms, group: THREE.Group, name: string): { mesh: THREE.SkinnedMesh; beams: THREE.SkinnedMesh | null; ao: THREE.Mesh | null } {
    const f32 = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n);
    const skin = (g: THREE.BufferGeometry, si: number[], sw: number[]) => {
      g.setAttribute("skinIndex", new THREE.Uint8BufferAttribute(si, 4));
      g.setAttribute("skinWeight", f32(sw, 4));
    };
    const geo = kit.own(new THREE.BufferGeometry());
    geo.setAttribute("position", f32(this.pos, 3));
    geo.setAttribute("normal", f32(this.nor, 3));
    geo.setAttribute("color", f32(this.col, 3));
    geo.setAttribute("aFx", f32(this.fx, 3));
    skin(geo, this.si, this.sw);
    geo.setIndex(this.idx);
    // Сфера с запасом: части ездят и качаются, а пересчитывать её по костям дорого.
    geo.computeBoundingSphere();
    const sphere = geo.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 6);
    sphere.radius *= 1.15;

    const mesh = new THREE.SkinnedMesh(geo, kit.toy(u));
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.add(this.root);
    mesh.updateMatrixWorld(true);
    // Поза покоя — та, в которой красили: остров мог уже закрыть ворота или наклонить лампу.
    const skeleton = kit.own(new THREE.Skeleton(this.bones, this.rest.map((m) => m.clone().invert())));
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.boundingSphere = sphere.clone();
    mesh.boundingBox = new THREE.Box3().setFromBufferAttribute(geo.getAttribute("position") as THREE.BufferAttribute);
    group.add(mesh);

    let beams: THREE.SkinnedMesh | null = null;
    if (this.bIdx.length) {
      const g = kit.own(new THREE.BufferGeometry());
      g.setAttribute("position", f32(this.bPos, 3));
      g.setAttribute("normal", f32(this.bNor, 3));
      g.setAttribute("aTint", f32(this.bTint, 4));
      g.setAttribute("aGlow", f32(this.bGlow, 4));
      skin(g, this.bBone.flatMap((b) => [b, 0, 0, 0]), this.bBone.flatMap(() => [1, 0, 0, 0]));
      g.setIndex(this.bIdx);
      beams = new THREE.SkinnedMesh(g, kit.beam(u));
      beams.name = name + "-light";
      beams.bind(skeleton, new THREE.Matrix4());
      beams.boundingSphere = sphere.clone();
      beams.boundingSphere.radius *= 1.8;
      beams.boundingBox = mesh.boundingBox.clone();
      beams.renderOrder = 5;
      beams.raycast = () => {};
      group.add(beams);
    }

    let ao: THREE.Mesh | null = null;
    if (this.aIdx.length) {
      const g = kit.own(new THREE.BufferGeometry());
      g.setAttribute("position", f32(this.aPos, 3));
      g.setAttribute("color", f32(this.aCol, 4));
      g.setIndex(this.aIdx);
      ao = new THREE.Mesh(g, kit.ao());
      ao.name = name + "-ao";
      ao.renderOrder = 1;
      ao.raycast = () => {};
      group.add(ao);
    }
    return { mesh, beams, ao };
  }
}
