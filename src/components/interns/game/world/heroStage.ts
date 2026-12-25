import * as THREE from "three";
import type { HeroColor, HeroKind } from "@/utils/internGame";
import { HERO_COLOR_HEX } from "@/utils/internGame";
import { buildHero } from "./heroes";
import { Kit, weakGpu, type HeroModel } from "./kit";

/**
 * Подиумы в окне выбора героя: четыре модели, но ОДИН холст и один контекст
 * WebGL — браузер держит их немного, а мир за окном уже занял свой. Холст лежит
 * поверх всей сцены окна, каждый герой рисуется в прямоугольник своей карточки.
 */

export interface HeroStageLook {
  kind: HeroKind;
  color: HeroColor;
}

export interface HeroStageHandle {
  setLook: (look: HeroStageLook) => void;
  dispose: () => void;
}

export interface HeroStageOptions {
  reducedMotion: boolean;
  onReady: () => void;
  /** WebGL не завёлся или контекст потерян — окно остаётся с рисованными лицами. */
  onFail: () => void;
}

interface Slot {
  kind: HeroKind;
  el: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Подиум вместе с героем: выбранный приподнят. */
  lift: THREE.Group;
  turn: THREE.Group;
  hero: HeroModel | null;
  ring: THREE.MeshBasicMaterial;
  top: THREE.MeshStandardMaterial;
  spot: THREE.SpotLight;
  shadow: THREE.DirectionalLightShadow;
  /** 0..1 — насколько «выбран»; едет к цели, чтобы смена была плавной. */
  on: number;
  angle: number;
  /** Остаток радостного оборота после выбора. */
  spin: number;
  /** Секунды радости: положительные — прыгает, дальше в минус — отдыхает. */
  joy: number;
}

const PODIUM_H = 0.34;
/** Поворот «в три четверти» — самый выразительный ракурс для стоящей фигурки. */
const REST = -0.32;
/** Прыгает не без остановки: иначе лицо не разглядеть, и окно мельтешит. */
const JOY = 2.6;
const CALM = 4.5;
/** У стоящих героев тень почти не меняется: обновляем её раз в столько кадров, по очереди. */
const SHADOW_EVERY = 8;

export function createHeroStage(
  host: HTMLElement,
  cells: ReadonlyArray<{ kind: HeroKind; el: HTMLElement }>,
  initial: HeroStageLook,
  options: HeroStageOptions
): HeroStageHandle {
  // Холст создаём сами: после forceContextLoss прежний холст второй раз не заводится.
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  } catch {
    options.onFail();
    return { setLook() {}, dispose() {} };
  }
  host.appendChild(canvas);
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Как в мире: герой на подиуме и на острове — одного цвета.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setScissorTest(true);
  const weak = weakGpu(renderer.getContext());
  /** Окно лежит поверх мира, и четыре сцены в полную частоту занимали бы весь поток. */
  const pace = weak ? 30 : 13;

  const kit = new Kit();
  let heroKit = new Kit();
  let look = initial;
  let dead = false;
  let raf = 0;
  let last = 0;
  let clock = 0;
  let count = 0;
  let shown = false;

  const podiumGeo = kit.own(new THREE.CylinderGeometry(1, 1.1, PODIUM_H, 48));
  const lipGeo = kit.own(new THREE.CylinderGeometry(1.03, 1.03, 0.07, 48));
  const ringGeo = kit.own(new THREE.TorusGeometry(1.12, 0.028, 10, 72));
  const holeGeo = kit.own(new THREE.BoxGeometry(0.13, 0.15, 0.05));
  const sideMat = kit.own(new THREE.MeshStandardMaterial({ color: "#221f3d", roughness: 0.6 }));
  const holeMat = kit.own(new THREE.MeshStandardMaterial({ color: "#f4f1ff", roughness: 0.7 }));

  const hole = new THREE.Object3D();
  const slots: Slot[] = cells.map(({ kind, el }, i) => {
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight("#fff6ea", "#6a5fb8", 1.5));
    const key = new THREE.DirectionalLight("#fff3dc", 2.1);
    key.position.set(2.4, 4.6, 3.4);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    key.shadow.autoUpdate = false;
    key.shadow.radius = 5;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 2.6, bottom: -1.4, near: 0.5, far: 12 });
    const rim = new THREE.DirectionalLight("#9fb2ff", 1.5);
    rim.position.set(-3, 2.6, -3.2);
    const spot = new THREE.SpotLight("#ffffff", 0, 9, 0.42, 0.7, 1.2);
    spot.position.set(0, 5.4, 1.2);
    spot.target.position.set(0, 0.4, 0);
    scene.add(key, rim, spot, spot.target);

    const lift = new THREE.Group();
    const turn = new THREE.Group();
    turn.position.y = PODIUM_H + 0.035;
    const podium = new THREE.Mesh(podiumGeo, sideMat);
    podium.position.y = PODIUM_H / 2;
    podium.receiveShadow = true;
    const top = kit.own(new THREE.MeshStandardMaterial({ color: "#d9d4f4", roughness: 0.55 }));
    const lip = new THREE.Mesh(lipGeo, top);
    lip.position.y = PODIUM_H;
    lip.receiveShadow = true;
    // Бок подиума — кинолента: перфорация по кругу, все отверстия за один вызов.
    const holes = kit.own(new THREE.InstancedMesh(holeGeo, holeMat, 20));
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      hole.position.set(Math.sin(a) * 1.055, -0.03, Math.cos(a) * 1.055);
      hole.rotation.y = a;
      hole.updateMatrix();
      holes.setMatrixAt(k, hole.matrix);
    }
    podium.add(holes);
    const ring = kit.own(new THREE.MeshBasicMaterial({ color: "#8f86d8", transparent: true, opacity: 0.5 }));
    const halo = new THREE.Mesh(ringGeo, ring);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.02;
    lift.add(podium, lip, halo, turn);
    scene.add(lift);

    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
    return { kind, el, scene, camera, lift, turn, hero: null, ring, top, spot, shadow: key.shadow, on: kind === look.kind ? 1 : 0, angle: REST + i * 0.4, spin: 0, joy: JOY };
  });

  function dress() {
    const next = new Kit();
    for (const s of slots) {
      if (s.hero) s.turn.remove(s.hero.group);
      s.hero = buildHero({ kind: s.kind, color: look.color }, next);
      s.hero.setMood(s.kind === look.kind && s.joy > 0 ? "cheer" : "idle");
      s.turn.add(s.hero.group);
    }
    heroKit.dispose();
    heroKit = next;
  }
  dress();

  /** Прямоугольники карточек в координатах холста. */
  let rects: Array<{ x: number; y: number; w: number; h: number }> = [];
  let height = 0;
  function measure() {
    const box = host.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return;
    height = box.height;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, weak ? 1.5 : 2));
    renderer.setSize(box.width, box.height, false);
    rects = slots.map((s) => {
      const r = s.el.getBoundingClientRect();
      return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
    });
  }

  const tint = new THREE.Color();
  const idleTop = new THREE.Color("#d9d4f4");
  const idleRing = new THREE.Color("#8f86d8");

  function draw(dt: number) {
    const k = options.reducedMotion ? 0 : 1;
    count++;
    clock += dt;
    tint.set(HERO_COLOR_HEX[look.color]);
    slots.forEach((s, i) => {
      const r = rects[i];
      if (!r || !s.hero) return;
      const chosen = s.kind === look.kind;
      s.on = k ? s.on + ((chosen ? 1 : 0) - s.on) * Math.min(1, dt * 7) : chosen ? 1 : 0;
      if (chosen) {
        // Выбранный разворачивается лицом к вам и дальше чуть покачивается.
        const face = REST + Math.sin(clock * 0.9) * 0.28;
        const gap = Math.atan2(Math.sin(face - s.angle), Math.cos(face - s.angle));
        if (s.spin > 0) {
          const step = Math.min(s.spin, dt * (2.4 + s.spin * 2.2));
          s.spin -= step;
          s.angle += step;
        } else s.angle += gap * Math.min(1, dt * 5);
        const before = s.joy;
        s.joy = s.joy < -CALM ? JOY : s.joy - dt;
        if (before > 0 !== s.joy > 0) s.hero.setMood(s.joy > 0 ? "cheer" : "idle");
      } else {
        // Остальные красуются, но спиной не поворачиваются: выбирают по лицу.
        const face = REST * 0.5 + Math.sin(clock * 0.7 + i * 1.9) * 0.62;
        s.angle += Math.atan2(Math.sin(face - s.angle), Math.cos(face - s.angle)) * Math.min(1, dt * 3);
      }
      s.turn.rotation.y = k ? s.angle : REST;
      s.hero.tick(clock + i * 1.7, dt, k);
      s.lift.position.y = s.on * 0.1;
      const size = 1 + s.on * 0.08;
      s.turn.scale.setScalar(size);
      s.top.color.copy(idleTop).lerp(tint, s.on * 0.75);
      s.ring.color.copy(idleRing).lerp(tint, s.on);
      s.ring.opacity = 0.45 + s.on * 0.55;
      s.spot.intensity = s.on * 26;
      s.spot.color.copy(tint).lerp(idleTop, 0.55);
      if (!k || !shown || s.on > 0.02 || (count + i * 2) % SHADOW_EVERY === 0) s.shadow.needsUpdate = true;

      const { camera } = s;
      camera.aspect = r.w / Math.max(1, r.h);
      // Влезает фигурка с подиумом и запас на прыжок: выбранный герой радуется и подскакивает.
      const half = Math.tan((camera.fov * Math.PI) / 360);
      const far = Math.max(1.6 / half, 1.36 / (half * camera.aspect));
      camera.position.set(0, 1.5 + far * 0.16, far);
      camera.lookAt(0, 1.34, 0);
      camera.updateProjectionMatrix();
      renderer.setViewport(r.x, height - r.y - r.h, r.w, r.h);
      renderer.setScissor(r.x, height - r.y - r.h, r.w, r.h);
      renderer.render(s.scene, camera);
    });
    if (!shown && rects.length) {
      shown = true;
      options.onReady();
    }
  }

  function frame(now: number) {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    if (last && now - last < pace) return;
    // Вкладку прятали — без скачка на полминуты вперёд.
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    draw(dt);
  }

  const onLost = (e: Event) => {
    e.preventDefault();
    if (dead) return;
    cancelAnimationFrame(raf);
    options.onFail();
  };
  canvas.addEventListener("webglcontextlost", onLost);

  const watch = new ResizeObserver(() => {
    if (dead) return;
    measure();
    if (options.reducedMotion) draw(0);
  });
  watch.observe(host);
  for (const s of slots) watch.observe(s.el);
  measure();
  if (options.reducedMotion) draw(0);
  else raf = requestAnimationFrame(frame);

  return {
    setLook(next) {
      if (dead || (next.kind === look.kind && next.color === look.color)) return;
      const recolor = next.color !== look.color;
      const moved = next.kind !== look.kind;
      look = next;
      if (recolor) dress();
      for (const s of slots) {
        const chosen = s.kind === next.kind;
        if (chosen) s.joy = JOY;
        s.hero?.setMood(chosen ? "cheer" : "idle");
        if (chosen && (moved || recolor)) s.spin = Math.PI * 2;
      }
      if (options.reducedMotion) draw(0);
    },
    dispose() {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(raf);
      watch.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      heroKit.dispose();
      kit.dispose();
      for (const s of slots) s.scene.traverse((o) => {
        if (o instanceof THREE.DirectionalLight || o instanceof THREE.SpotLight) o.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
