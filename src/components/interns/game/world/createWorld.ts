import * as THREE from "three";
import { WORLD_NODES, type InternAwardIcon, type WorldNode, type WorldNodeState } from "@/utils/internGame";
import { MAP_PITCH, Rig, placeIslands, type Shot } from "./camera";
import { Effects } from "./effects";
import { buildHero } from "./heroes";
import { Kit, weakGpu, type HeroModel, type IslandModel } from "./kit";
import { Labels } from "./labels";
import { FilmPath } from "./path";
import { buildIsland } from "./scenery";
import { Sky } from "./sky";
import type { CreateWorld, WorldEffect, WorldHandle, WorldInsets, WorldState } from "./types";

/**
 * Движок мира: одна сцена, один цикл кадров. Экран присылает состояние и
 * события, здесь решается, как они выглядят. Без движения (`reducedMotion`)
 * кадр рисуется только по изменению.
 */

interface Island {
  key: WorldNode;
  root: THREE.Group;
  /** Звёзды и кубки — отдельно от модели: чехол и «серость» их не касаются. */
  over: THREE.Group;
  model: IslandModel;
  home: THREE.Vector3;
  from: THREE.Vector3;
  open: number;
  wantOpen: number;
  gate: number;
  wantGate: number;
  /** Сколько ждём праздника, прежде чем открыть остров тихо. */
  wait: number;
  /** Праздник прошёл раньше, чем пришло состояние: до этого времени старое состояние его не отменяет. */
  ahead: number;
  held: boolean;
  hop: number;
  hopV: number;
  lift: number;
  stars: { mesh: THREE.Mesh; k: number; drop: number }[];
  starCount: number;
}

interface Run {
  route: { seg: number; dir: 1 | -1 }[];
  lens: number[];
  total: number;
  t: number;
  dur: number;
  nodes: WorldNode[];
}

interface Play {
  t: number;
  dur: number;
  frame: (t: number, dt: number) => void;
  end: () => void;
  resolve: () => void;
}

/** Три ступени качества: чёткость и тени. Медленно — спускаемся на ступень. */
const QUALITY = [
  { px: 1.75, shadows: true },
  { px: 1.25, shadows: true },
  { px: 1, shadows: false },
] as const;
/** Промежутки между кадрами, мс. Мониторам 120–240 Гц хватит 60–80 кадров: ноутбук не греется. */
const GAP = { normal: 13, weak: 30, asleep: 80 } as const;
/** Столько без движения мыши и касаний — карту оставили открытой, кадров нужно меньше. */
const SLEEP_MS = 40_000;
/** Сбоев кадра подряд, после которых мир уступает место плоской карте. */
const MAX_FAILS = 3;
const CLICK_PX = 9;
const LOST_WAIT_MS = 5000;
const AHEAD_MS = 30_000;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const backOut = (k: number) => 1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2);

const DEAD: WorldHandle = { setState() {}, setInsets() {}, play: () => Promise.resolve(), setPaused() {}, resize() {}, dispose() {} };

export const createWorld: CreateWorld = (canvas, handlers, options) => {
  let disposed = false;
  let renderer: THREE.WebGLRenderer;
  try {
    // Программная отрисовка без видеокарты даст слайд-шоу — лучше плоская карта.
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: false, failIfMajorPerformanceCaveat: true });
  } catch {
    queueMicrotask(() => handlers.onFail?.());
    return DEAD;
  }
  const still = options.reducedMotion;
  const K = still ? 0 : 1;
  const kit = new Kit();
  let heroKit = new Kit();
  const scene = new THREE.Scene();
  const rig = new Rig();
  const weak = weakGpu(renderer.getContext());

  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  let state: WorldState | null = null;
  let building = false;
  let sky!: Sky;
  let path!: FilmPath;
  let fx!: Effects;
  let hero!: HeroModel;
  let heroCode = "";
  const heroRoot = new THREE.Group();
  let heroNode: WorldNode = "start";
  let heroYaw = 0;
  let heroOut = 0;
  let heroFace: number | null = null;
  let cheer = 0;
  let mood: "idle" | "run" | "cheer" = "idle";
  let run: Run | null = null;
  let nextRun: WorldNode | null = null;
  let islands: Island[] = [];
  let laidOut = 0;
  let moveK = 1;
  let cue: { nodes: WorldNode[]; tall: number } | null = null;
  const plays: Play[] = [];
  const trophies = new THREE.Group();
  let trophyKey = "";
  let searchK = 0;
  let search: ReturnType<Effects["beam"]>[] = [];
  let sunray!: ReturnType<Effects["beam"]>;
  let reel!: THREE.Mesh;
  let hover: WorldNode | null = null;
  const labels = new Labels(handlers.onLabels);

  const byKey = (n: WorldNode) => islands[WORLD_NODES.indexOf(n)];
  const statusOf = (n: WorldNode, s = state): WorldNodeState => s?.nodes.find((x) => x.key === n) ?? { key: n, status: "locked", stars: 0 };

  // -------------------------------------------------------------------
  // Сборка сцены — при первом состоянии: небо сразу нужного часа.
  // -------------------------------------------------------------------
  /** Острова строим по одному, отдавая браузеру ход: страница под миром не замирает. */
  async function build() {
    building = true;
    const models: IslandModel[] = [];
    for (const key of WORLD_NODES) {
      models.push(buildIsland(key, kit));
      await new Promise((ok) => window.setTimeout(ok, 0));
      if (disposed) return;
    }
    // Пока строили, состояние могло смениться — берём последнее.
    const first = state!;
    resize();
    sky = new Sky(scene, kit, first.focus ?? first.heroAt);
    path = new FilmPath(kit);
    fx = new Effects(kit);
    scene.add(path.group, fx.group, heroRoot);
    islands = WORLD_NODES.map((key, i) => {
      const root = new THREE.Group();
      const over = new THREE.Group();
      const model = models[i];
      root.add(model.group, over);
      scene.add(root);
      const st = statusOf(key, first);
      const open = st.status === "locked" ? 0 : 1;
      const gate = key === "final" && st.status === "done" ? 1 : 0;
      model.setOpen(open);
      model.setGate?.(gate);
      const it: Island = { key, root, over, model, home: new THREE.Vector3(), from: new THREE.Vector3(), open, wantOpen: open, gate, wantGate: gate, wait: 0, ahead: 0, held: false, hop: 0, hopV: 0, lift: 0, stars: [], starCount: 0 };
      showStars(it, st.stars, true);
      return it;
    });
    byKey("start").over.add(trophies);
    sunray = fx.beam("#fff0b8");
    search = [fx.beam("#ffe2a0", true), fx.beam("#ffb3d9", true)];
    search.forEach((b) => byKey("final").over.add(b.mesh));
    reel = fx.reel();
    heroNode = first.heroAt;
    layout(true);
    apply(first, null);
  }

  function layout(instant: boolean) {
    const aspect = rig.freeAspect();
    laidOut = aspect;
    const p = placeIslands(aspect);
    islands.forEach((it, i) => {
      it.from.copy(it.root.position).setY(it.root.position.y - it.hop - it.lift);
      it.home.copy(p.at[i]);
      it.root.rotation.y = p.yaw[i];
    });
    moveK = instant || still ? 1 : 0;
    settleIslands();
  }

  /** Острова на местах (или на полпути, когда раскладка меняется) и лента между ними. */
  function settleIslands() {
    const e = smooth(0, 1, moveK);
    const points = islands.map((it) => {
      const at = new THREE.Vector3().lerpVectors(it.from, it.home, e);
      it.root.position.copy(at);
      it.root.updateMatrixWorld();
      return { at, stand: it.root.localToWorld(it.model.stand.clone()) };
    });
    path.layout(points);
  }

  const mapPoints = (nodes: readonly WorldNode[], tall = 0, slim = 1): THREE.Vector3[] =>
    nodes.flatMap((n) => {
      const it = byKey(n);
      const c = it.home;
      const top = it.model.labelAt.y + tall;
      return [
        new THREE.Vector3(c.x - 4.1 * slim, c.y - 0.5, c.z), new THREE.Vector3(c.x + 4.1 * slim, c.y - 0.5, c.z),
        new THREE.Vector3(c.x, c.y - 3 * slim, c.z + 1.6), new THREE.Vector3(c.x, c.y - 0.2, c.z + 4.1 * slim),
        new THREE.Vector3(c.x - 1.6, c.y + top, c.z), new THREE.Vector3(c.x + 1.6, c.y + top, c.z),
      ];
    });

  /** Какой план сейчас у камеры. */
  function shot(): Shot {
    const small = rig.width < 640;
    const pad = small ? { x: 8, top: 52, bottom: 14 } : { x: 30, top: 66, bottom: 26 };
    if (cue) return { points: mapPoints(cue.nodes, cue.tall), yaw: 0.08, pitch: 0.34, pad, min: 21 };
    if (run) return { points: [...mapPoints(run.nodes), V1.copy(heroRoot.position).setY(heroRoot.position.y + 3).clone()], yaw: 0.04, pitch: MAP_PITCH * 0.9, pad, min: 30 };
    const f = state?.focus;
    if (f) {
      const starry = byKey(f).starCount > 0 ? 1.4 : 0.2;
      return { points: mapPoints([f], starry, 0.96), yaw: f === "final" || f === "ultima" ? 0.12 : -0.14, pitch: 0.3, pad: small ? { x: 6, top: 48, bottom: 8 } : { x: 34, top: 74, bottom: 40 }, min: 15 };
    }
    return { points: mapPoints(WORLD_NODES, 0), yaw: 0, pitch: MAP_PITCH, pad };
  }

  // -------------------------------------------------------------------
  // Состояние.
  // -------------------------------------------------------------------
  function setState(next: WorldState) {
    if (disposed) return;
    const prev = state;
    state = next;
    if (islands.length) apply(next, prev);
    else if (!building) build().catch(() => !disposed && handlers.onFail?.());
  }

  function apply(next: WorldState, prev: WorldState | null) {
    const first = !prev;
    const code = `${next.hero.kind}:${next.hero.color}`;
    if (code !== heroCode) {
      if (heroCode) {
        heroRoot.clear();
        heroKit.dispose();
        heroKit = new Kit();
        fx.sparks(heroRoot.position.clone().setY(heroRoot.position.y + 0.8), 22);
      }
      heroCode = code;
      hero = buildHero(next.hero, heroKit);
      hero.setMood(mood);
      heroRoot.add(hero.group);
    }
    for (const it of islands) {
      const st = statusOf(it.key), was = statusOf(it.key, prev);
      const open = st.status === "locked" ? 0 : 1;
      const gate = it.key === "final" && st.status === "done" ? 1 : 0;
      const early = performance.now() < it.ahead;
      if (!early || open) it.wantOpen = open;
      if (!early || gate) it.wantGate = gate;
      if (!first && st.status !== was.status && !still) it.wait = Math.max(it.wait, 0.35);
      if (still) {
        openTo(it, it.wantOpen);
        gateTo(it, it.wantGate);
      }
      if (st.stars !== it.starCount && !it.held && !(early && st.stars < it.starCount)) showStars(it, st.stars, first || still);
    }
    path.setLit(WORLD_NODES.slice(1).map((n) => statusOf(n).status !== "locked"), first || still);
    showTrophies(next.trophies, first || still);
    if (!first && next.heroAt !== prev!.heroAt) startRun(next.heroAt);
    if (!first && next.focus !== prev!.focus) {
      rig.resetHand();
      rig.cut(still ? 0 : 1.25);
      if (next.focus === null) maybeLayout();
    }
    sky.setMood(next.focus ?? next.heroAt, first || still);
    if (first) {
      placeHero();
      rig.tick(shot(), 0, 0, true);
      compose();
      // Шейдеры готовим заранее: первый кадр не подвешивает страницу.
      const go = () => {
        if (disposed || ready) return;
        ready = true;
        wake();
      };
      renderer.compileAsync(scene, rig.camera).then(go, go);
      window.setTimeout(go, 2500);
    }
    wake();
  }

  function openTo(it: Island, k: number) {
    if (it.open === k) return;
    it.open = k;
    it.model.setOpen(k);
  }
  function gateTo(it: Island, k: number) {
    if (it.gate === k) return;
    it.gate = k;
    it.model.setGate?.(k);
  }

  function showStars(it: Island, n: number, instant: boolean) {
    for (const s of it.stars) it.over.remove(s.mesh);
    it.stars = [];
    it.starCount = n;
    for (let i = 0; i < n; i++) {
      const mesh = fx.star();
      mesh.scale.setScalar(0.0001);
      it.over.add(mesh);
      it.stars.push({ mesh, k: instant ? 1 : -i * 0.22, drop: 0 });
    }
  }

  function showTrophies(list: readonly InternAwardIcon[], instant: boolean) {
    const last = list.slice(-8);
    const key = last.join();
    if (key === trophyKey) return;
    const grew = !instant && last.length > trophies.children.length;
    trophyKey = key;
    trophies.clear();
    last.forEach((icon, i) => {
      const g = fx.award(icon, true);
      // Полукруг у переднего края: виден с карты и не мешает ленте.
      const a = THREE.MathUtils.degToRad(-17 - i * 12.6);
      g.position.set(Math.sin(a) * 3.35, 0, Math.cos(a) * 3.35);
      g.userData.k = grew && i === last.length - 1 ? 0 : 1;
      trophies.add(g);
    });
  }

  // -------------------------------------------------------------------
  // Герой.
  // -------------------------------------------------------------------
  function startRun(to: WorldNode) {
    if (still) {
      heroNode = to;
      placeHero();
      return;
    }
    // Уже бежит или остров ещё под чехлом — побежит, когда можно.
    if (run || (byKey(to).open < 0.5 && byKey(to).wantOpen === 1)) {
      nextRun = to;
      return;
    }
    nextRun = null;
    const a = WORLD_NODES.indexOf(heroNode), b = WORLD_NODES.indexOf(to);
    if (a === b) return;
    const dir = b > a ? 1 : -1;
    const route: Run["route"] = [];
    for (let i = a; i !== b; i += dir) route.push({ seg: dir > 0 ? i : i - 1, dir });
    const lens = route.map((r) => path.length(r.seg));
    const total = lens.reduce((x, y) => x + y, 0);
    const nodes = WORLD_NODES.slice(Math.min(a, b), Math.max(a, b) + 1);
    run = { route, lens, total, t: 0, dur: Math.min(3, Math.max(1.5, total / 8.5)), nodes: [...nodes] };
    heroNode = to;
    if (!state?.focus) rig.cut(0.9);
  }

  function placeHero() {
    const it = byKey(heroNode);
    V1.copy(it.model.stand);
    V1.z += heroOut;
    heroRoot.position.copy(it.root.localToWorld(V1));
  }

  function moveHero(t: number, dt: number) {
    let want: number | null = null;
    if (nextRun && !run) startRun(nextRun);
    if (run) {
      run.t += dt;
      const k = clamp01(run.t / run.dur);
      let s = (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2) * run.total;
      let i = 0;
      while (i < run.route.length - 1 && s > run.lens[i]) s -= run.lens[i++];
      const { seg, dir } = run.route[i];
      const u = clamp01(s / run.lens[i]);
      const f = path.at(seg, dir > 0 ? u : 1 - u, V1);
      if (dir > 0) path.litAtLeast(seg, Math.min(f + 0.02, 1));
      V2.copy(V1).sub(heroRoot.position);
      if (V2.x * V2.x + V2.z * V2.z > 1e-6) want = Math.atan2(V2.x, V2.z);
      heroRoot.position.copy(V1);
      if (Math.random() < dt * 9) fx.sparks(V1, 1, { speed: 0.6, up: 1.4, size: 0.7, life: 0.6 });
      if (k >= 1) {
        const done = run;
        run = null;
        cheer = 1.3;
        hopIsland(byKey(done.route[done.route.length - 1].dir > 0 ? done.nodes[done.nodes.length - 1] : done.nodes[0]), -2.6);
        fx.ring(heroRoot.position.clone().setY(heroRoot.position.y + 0.08), 2.6, 0.7);
        rig.cut(1.2);
      }
    } else placeHero();
    if (heroFace !== null) want = heroFace;
    // Стоит — смотрит на зрителя.
    const goal = want ?? Math.atan2(rig.camera.position.x - heroRoot.position.x, rig.camera.position.z - heroRoot.position.z) * 0.8;
    let d = goal - heroYaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    heroYaw += d * (still ? 1 : 1 - Math.exp(-dt * (run ? 16 : 7)));
    heroRoot.rotation.y = heroYaw;
    cheer = Math.max(0, cheer - dt);
    const m = run || heroFace !== null ? "run" : cheer > 0 ? "cheer" : "idle";
    if (m !== mood) {
      mood = m;
      hero.setMood(m);
    }
    hero.tick(t, dt, K);
  }

  function hopIsland(it: Island, v: number) {
    if (!still) it.hopV += v;
  }

  // -------------------------------------------------------------------
  // Эффекты.
  // -------------------------------------------------------------------
  function timeline(dur: number, frame: Play["frame"], end: () => void = () => {}): Promise<void> {
    if (disposed || still || !running() || !ready) {
      end();
      wake();
      return Promise.resolve();
    }
    return new Promise((ok) => {
      const p: Play = { t: 0, dur, frame, end, resolve: ok };
      plays.push(p);
      // Кадры могли встать (вкладку усыпили) — праздник всё равно закончится.
      window.setTimeout(() => finish(p), dur * 1000 + 600);
      wake();
    });
  }
  function finish(p: Play) {
    const i = plays.indexOf(p);
    if (i < 0) return;
    plays.splice(i, 1);
    try {
      p.end();
    } finally {
      p.resolve();
    }
  }
  const finishAll = () => [...plays].forEach(finish);

  function lookAt(nodes: WorldNode[], tall: number) {
    if (state?.focus && nodes.includes(state.focus)) return;
    cue = { nodes, tall };
    rig.cut(0.8);
  }
  function lookBack() {
    if (!cue) return;
    cue = null;
    rig.cut(still ? 0 : 1.2);
  }

  const topOf = (it: Island, y = 0) => it.root.localToWorld(new THREE.Vector3(0, it.model.labelAt.y + y, 0));
  const heroTop = (y = 0) => heroRoot.position.clone().setY(heroRoot.position.y + hero.height + y);

  function play(e: WorldEffect): Promise<void> {
    if (disposed || !islands.length) return Promise.resolve();
    switch (e.kind) {
      case "unlock":
        return unlock(byKey(e.node));
      case "spark": {
        cheer = 0.9;
        let popped = false;
        return timeline(0.9, () => {
          if (popped) return;
          popped = true;
          fx.flash(heroTop(0.1), 3, 0.4);
          fx.sparks(heroTop(), 26, { speed: 3.4, up: 5, life: 0.9 });
        });
      }
      case "submit":
        return submit(byKey(e.node));
      case "grade":
        return grade(byKey(e.node), e.stars);
      case "award":
        return award(e.icon);
      case "rankup":
        return rankup();
      case "premiere":
        return premiere();
    }
  }

  function unlock(it: Island) {
    let boom = false;
    // Остров уже успел открыться сам — второй раз не накрываем, только праздник.
    const covered = it.open < 0.5;
    it.held = true;
    if (!still) lookAt([it.key], 1);
    const feet = it.root.position.clone();
    return timeline(
      3.2,
      (t) => {
        sunray.mesh.position.copy(feet).setY(feet.y - 0.2);
        sunray.mesh.scale.set(5.4, 17, 5.4);
        sunray.power(smooth(0, 0.5, t) * (1 - smooth(2, 3.1, t)) * 0.62);
        // Чехол сперва дрожит, потом слетает.
        if (covered) openTo(it, smooth(0.62, 1.9, t));
        it.model.group.rotation.z = t < 0.7 ? Math.sin(t * 46) * 0.012 * smooth(0, 0.5, t) : 0;
        if (t > 0.66 && !boom) {
          boom = true;
          const at = topOf(it, -1.6);
          fx.flash(at, 15, 0.7);
          fx.confetti(at, 80);
          fx.sparks(at, 36, { speed: 6, up: 6, life: 1.4 });
          fx.ring(feet.clone().setY(feet.y + 0.12), 6.4, 1);
          hopIsland(it, 4.2);
          cheer = Math.max(cheer, 1.6);
        }
      },
      () => {
        sunray.power(0);
        it.model.group.rotation.z = 0;
        it.held = false;
        it.wait = 0;
        openTo(it, 1);
        it.wantOpen = 1;
        it.ahead = performance.now() + AHEAD_MS;
        lookBack();
      }
    );
  }

  function submit(it: Island) {
    const a = it.key === heroNode ? heroTop(0.7) : topOf(it, -1.5);
    // Летит к зрителю по дуге и уходит в небо за верхний край.
    const right = V1.setFromMatrixColumn(rig.camera.matrixWorld, 0).clone();
    const up = V2.setFromMatrixColumn(rig.camera.matrixWorld, 1).clone();
    const s = rig.distance * 0.2;
    const b = a.clone().addScaledVector(right, -s * 0.45).addScaledVector(up, s * 0.35);
    const c = a.clone().addScaledVector(right, s * 0.7).addScaledVector(up, s * 1.35);
    const d = a.clone().addScaledVector(right, s * 1.6).addScaledVector(up, s * 2.3).add(new THREE.Vector3(0, 0, -s));
    const way = new THREE.CubicBezierCurve3(a, b, c, d);
    let trail = 0;
    let left = false;
    cheer = 1.6;
    return timeline(
      2.3,
      (t, dt) => {
        const grow = backOut(clamp01(t / 0.45));
        const k = clamp01((t - 0.55) / 1.55);
        const e = k * k * (1.6 - 0.6 * k);
        reel.visible = true;
        way.getPoint(e, reel.position);
        reel.scale.setScalar(Math.max(0.001, grow * 0.95 * (1 - 0.72 * e)));
        reel.rotation.set(0.25, 0.5 - e * 1.2, -t * (5 + 12 * e));
        if (t > 0.55 && !left) {
          left = true;
          fx.flash(a, 5, 0.4);
          fx.confetti(a, 16, 0.55);
          hopIsland(it, -2.4);
        }
        trail += dt * 60 * (k > 0 ? 1 : 0);
        while (trail > 1) {
          trail -= 1;
          fx.sparks(reel.position, 1, { speed: 0.8, up: 0.3, size: 1.1, life: 0.9, fall: 1.2 });
        }
      },
      () => {
        if (reel.visible) fx.flash(reel.position, 6, 0.5);
        reel.visible = false;
      }
    );
  }

  function grade(it: Island, n: 1 | 2 | 3) {
    showStars(it, n, still);
    it.held = true;
    it.stars.forEach((s) => (s.k = still ? 1 : 0));
    if (!still) lookAt([it.key], 2);
    const hit = [false, false, false];
    return timeline(
      0.7 + n * 0.55 + 0.7,
      (t) => {
        it.stars.forEach((s, i) => {
          const k = clamp01((t - 0.55 - i * 0.55) / 0.42);
          s.k = k <= 0 ? 0 : 1;
          s.drop = 1 - k;
          if (k >= 0.92 && !hit[i]) {
            hit[i] = true;
            const at = it.over.localToWorld(s.mesh.position.clone());
            fx.flash(at, 6.5, 0.45);
            fx.sparks(at, 20, { ball: true, speed: 5.5, up: 1, life: 0.8 });
            hopIsland(it, -1.7);
            if (i === n - 1) {
              if (n === 3) fx.confetti(at, 60, 0.8);
              cheer = 1.6;
            }
          }
        });
      },
      () => {
        it.held = false;
        it.ahead = performance.now() + AHEAD_MS;
        it.stars.forEach((s) => { s.k = 1; s.drop = 0; });
        lookBack();
      }
    );
  }

  function award(icon: InternAwardIcon) {
    const g = still ? null : fx.award(icon, false);
    if (g) fx.group.add(g);
    if (!still) lookAt([heroNode], 0.6);
    let hit = false;
    let bye = false;
    return timeline(
      3.3,
      (t) => {
        if (!g) return;
        const base = heroTop(1.3);
        const fall = clamp01((t - 0.25) / 0.65);
        const y = (1 - fall * fall) * 8 + Math.abs(Math.sin(clamp01((t - 0.9) / 0.5) * Math.PI)) * 0.5 * (t > 0.9 ? 1 : 0);
        const out = smooth(2.65, 3.2, t);
        g.position.copy(base).setY(base.y + y);
        g.rotation.y = t * 3.2;
        g.scale.setScalar(Math.max(0.001, 0.95 * smooth(0.1, 0.4, t) * (1 - out)));
        sunray.mesh.position.copy(heroRoot.position);
        sunray.mesh.scale.set(2, 14, 2);
        sunray.power(smooth(0, 0.35, t) * (1 - smooth(2.3, 3.1, t)) * 0.6);
        if (fall >= 1 && !hit) {
          hit = true;
          cheer = 2;
          fx.flash(base, 7, 0.55);
          fx.ring(heroRoot.position.clone().setY(heroRoot.position.y + 0.08), 3.2, 0.8);
          fx.sparks(base, 34, { ball: true, speed: 6, up: 2, life: 1.1 });
          fx.confetti(base, 26, 0.95);
          hopIsland(byKey(heroNode), -2.2);
        }
        if (out > 0.85 && !bye) {
          bye = true;
          fx.sparks(base, 14, { speed: 2, up: 3 });
        }
      },
      () => {
        if (g) fx.group.remove(g);
        sunray.power(0);
        lookBack();
      }
    );
  }

  function rankup() {
    let n = 0;
    cheer = 2.2;
    return timeline(
      2.4,
      (t, dt) => {
        const at = heroRoot.position;
        sunray.mesh.position.copy(at);
        sunray.mesh.scale.set(1.9, 7, 1.9);
        sunray.power(smooth(0, 0.3, t) * (1 - smooth(1.5, 2.3, t)) * 0.7);
        if (t > n * 0.32 && n < 5) {
          fx.ring(at.clone().setY(at.y + 0.1), 2.2 + n * 0.35, 1, n % 2 ? "#ffffff" : "#ffd45e", 2.6);
          if (n === 0) fx.flash(heroTop(-0.5), 7, 0.5);
          n++;
        }
        // Спираль искр вокруг героя.
        if (t < 1.7 && Math.random() < dt * 70) {
          const a = t * 11 + Math.random() * 0.7;
          fx.sparks(V1.set(at.x + Math.cos(a) * 1.1, at.y + 0.2 + t * 1.3, at.z + Math.sin(a) * 1.1), 1, { speed: 0.3, up: 2.6, life: 0.8, fall: 0 });
        }
      },
      () => sunray.power(0)
    );
  }

  function premiere() {
    const it = byKey("final");
    it.held = true;
    if (!still) lookAt(["final"], 5.5);
    let shots = 0;
    // Состояние «в команде» приходит после праздника — героя ставим на дорожку сами.
    if (heroNode !== "final" || run) {
      run = nextRun = null;
      heroNode = "final";
      if (!still) fx.flash(it.root.localToWorld(it.model.stand.clone().setY(0.9)), 5, 0.5);
    }
    return timeline(
      3.5,
      (t) => {
        openTo(it, Math.max(it.open, smooth(0, 0.5, t)));
        gateTo(it, Math.max(it.gate >= 1 ? 1 : 0, smooth(0.45, 1.5, t)));
        if (t > 0.5 + shots * 0.42 && shots < 7) {
          const a = shots * 2.4;
          const at = topOf(it, 3.4 + (shots % 3) * 1.5);
          at.x += Math.sin(a) * 5.5;
          at.z -= 2 + (shots % 2) * 2;
          fx.firework(at, shots);
          if (shots === 0) fx.confetti(topOf(it, 0), 70, 1.1);
          shots++;
        }
        // Выбегает к началу дорожки и торжественно идёт к воротам.
        heroOut = t < 0.5 ? smooth(0, 0.5, t) * 1.7 : 1.7 * (1 - smooth(0.7, 2.1, t));
        heroFace = t < 0.5 ? 0 : t < 2.1 ? Math.PI : null;
        if (t >= 2.1 && cheer <= 0) cheer = 1.8;
      },
      () => {
        heroOut = 0;
        heroFace = null;
        it.held = false;
        it.wait = 0;
        openTo(it, 1);
        gateTo(it, 1);
        it.wantOpen = it.wantGate = 1;
        it.ahead = performance.now() + AHEAD_MS;
        lookBack();
      }
    );
  }

  // -------------------------------------------------------------------
  // Кадр.
  // -------------------------------------------------------------------
  let raf = 0;
  let last = 0;
  let clock = 0;
  let frames = 0;
  let ready = false;
  let shown = false;
  let paused = false;
  let onScreen = true;
  let lost = false;
  let dirty = true;
  let quality = 0;
  let slow = 0;
  let measured = 0;
  let fails = 0;
  let touched = performance.now();

  const running = () => !paused && !document.hidden && onScreen && !lost;
  const busy = () => run !== null || nextRun !== null || plays.length > 0 || cheer > 0 || moveK < 1 || rig.moving || path.busy || fx.busy || !sky.settled || hover !== null || islands.some((i) => i.wait > 0 || Math.abs(i.hopV) > 0.05 || i.open !== i.wantOpen);

  function wake() {
    dirty = true;
    if (!raf && ready && !disposed && running()) {
      last = 0;
      raf = requestAnimationFrame(loop);
    }
  }

  function loop(now: number) {
    raf = 0;
    if (disposed || !running() || !ready) return;
    const active = busy();
    // Под «меньше движения» — кадр только по изменению.
    if (still && !dirty && !active) return;
    raf = requestAnimationFrame(loop);
    const gap = last ? now - last : 16;
    if (active) touched = performance.now();
    const pace = active ? GAP.normal : performance.now() - touched > SLEEP_MS ? GAP.asleep : weak ? GAP.weak : GAP.normal;
    if (last && gap < pace) return;
    if (last && pace !== GAP.asleep) watch(gap, pace === GAP.weak ? 42 : 26);
    last = now;
    const dt = Math.min(0.05, Math.max(0, gap) / 1000);
    clock += dt;
    dirty = false;
    draw(clock, dt, active);
  }

  /** Кадр со страховкой: разовый сбой пропускаем, а сломанный мир не застывает — экран покажет плоскую карту. */
  function draw(t: number, dt: number, active: boolean) {
    try {
      frame(t, dt, active);
      fails = 0;
    } catch (e) {
      if (++fails < MAX_FAILS) return;
      console.warn("Мир остановлен:", e);
      lost = true;
      cancelAnimationFrame(raf);
      raf = 0;
      try {
        finishAll();
      } finally {
        handlers.onFail?.();
      }
    }
  }

  /** Кадры идут медленнее положенного — спускаемся на ступень ниже. */
  function watch(gap: number, limit: number) {
    if (gap > 260) return;
    measured++;
    slow += gap > limit ? 1 : 0;
    if (measured < 48) return;
    if (slow > 30 && quality < QUALITY.length - 1) {
      quality++;
      applyQuality();
    }
    measured = slow = 0;
  }
  function applyQuality() {
    const q = QUALITY[quality];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.px));
    if (sky) sky.key.castShadow = q.shadows;
  }

  function frame(t: number, dt: number, active: boolean) {
    if (moveK < 1) {
      moveK = Math.min(1, moveK + dt / 0.9);
      settleIslands();
      if (moveK >= 1) compose();
    }
    for (const it of islands) tickIsland(it, t, dt);
    for (const p of [...plays]) {
      p.t += dt;
      p.frame(Math.min(p.t, p.dur), dt);
      if (p.t >= p.dur) finish(p);
    }
    moveHero(t, dt);
    trophies.children.forEach((g, i) => {
      g.userData.k = Math.min(1, (g.userData.k as number) + dt * 2);
      g.scale.setScalar(Math.max(0.001, backOut(g.userData.k as number)));
      (g.userData.toy as THREE.Group).rotation.y = Math.sin(t * 0.8 + i) * 0.6 * K;
    });

    const s = shot();
    rig.tick(s, t, dt, still);
    const focus = cue ? cue.nodes[0] : (state?.focus ?? null);
    const d = rig.distance;
    const near = focus ? d + 5 : d * 1.2, far = focus ? d + 62 : d * 3.4;
    const m = still ? 1 : 1 - Math.exp(-dt * 4);
    sky.fog.near += (near - sky.fog.near) * m;
    sky.fog.far += (far - sky.fog.far) * m;
    CENTER.set(0, 0, 0);
    for (const p of s.points) CENTER.add(p);
    CENTER.divideScalar(s.points.length);
    let radius = 0;
    for (const p of s.points) radius = Math.max(radius, p.distanceTo(CENTER));
    sky.shadowArea(CENTER, radius + 2.5);
    sky.tick(t, dt, K, { camera: rig.camera, share: rig.share, close: focus ? 1 : 0 }, renderer.getPixelRatio());

    // Прожекторы премьеры: горят, пока ворота открыты.
    const fin = byKey("final");
    searchK += (fin.gate - searchK) * m;
    search.forEach((b, i) => {
      b.mesh.position.set(i ? 3 : -3, 0.6, -1.8);
      b.mesh.scale.set(2.4, 19, 2.4);
      b.mesh.rotation.set(-0.16 + Math.sin(t * 0.5 + i) * 0.1 * K, 0, (i ? -1 : 1) * (0.34 + Math.sin(t * 0.62 + i * 2) * 0.26 * K));
      b.power(searchK * (0.16 + sky.night * 0.34));
    });

    const held = run ? run.route.filter((r) => r.dir > 0).map((r) => r.seg) : [];
    path.tick(t, dt, K, sky.night, sky.fog, held);
    fx.tick(dt, rig.camera.quaternion);

    renderer.shadowMap.needsUpdate = active || frames % 2 === 0;
    frames++;
    renderer.render(scene, rig.camera);
    // Во время эффекта камера тоже стоит у острова: чужие подписи отступают, как при фокусе.
    labels.update(labelAt, rig.camera, rig.width, rig.height, focus, d, !shown);
    if (!shown) {
      shown = true;
      handlers.onReady?.();
    }
  }

  function tickIsland(it: Island, t: number, dt: number) {
    if (!it.held) {
      if (it.wait > 0) it.wait -= dt;
      else {
        if (it.open !== it.wantOpen) openTo(it, step(it.open, it.wantOpen, dt * 1.1));
        if (it.gate !== it.wantGate) gateTo(it, step(it.gate, it.wantGate, dt * 0.9));
      }
    }
    // Пружинка: подпрыгнул от события, приподнялся под курсором.
    it.hopV += (-it.hop * 95 - it.hopV * 9) * dt;
    it.hop += it.hopV * dt;
    it.lift += ((hover === it.key ? 0.55 : 0) - it.lift) * (1 - Math.exp(-dt * 9));
    if (moveK >= 1) it.root.position.copy(it.home);
    it.root.position.y += it.hop + it.lift;
    it.model.tick(t, K);
    const n = it.stars.length;
    it.stars.forEach((s, i) => {
      if (!it.held && s.k < 1) s.k = Math.min(1, s.k + dt * 2.4);
      const k = clamp01(s.k);
      const mid = i - (n - 1) / 2;
      s.mesh.position.set(mid * 1.62, it.model.labelAt.y + 0.55 + (n === 3 && i === 1 ? 0.42 : 0) + Math.sin(t * 1.5 + i * 0.9) * 0.12 * K + s.drop * s.drop * 7, 0.4);
      s.mesh.rotation.set(0, Math.sin(t * 0.9 + i * 0.7) * 0.42 * K + s.drop * 9, -mid * 0.12);
      s.mesh.scale.setScalar(Math.max(0.0001, (k < 1 && !it.held ? backOut(k) : k) * (0.8 + s.drop * 1.1)));
    });
    it.root.updateMatrixWorld();
  }

  const labelAt = (n: WorldNode, out: THREE.Vector3) => {
    const it = byKey(n);
    out.copy(it.model.labelAt);
    if (it.starCount > 0) out.y += 1.75;
    it.root.localToWorld(out);
  };

  function compose() {
    // Небо раскладываем по кадру «вся карта», даже если сейчас смотрим на остров.
    const probe = new Rig();
    probe.setSize(rig.width, rig.height);
    probe.setInsets(lastInsets, true);
    probe.tick({ points: mapPoints(WORLD_NODES), yaw: 0, pitch: MAP_PITCH, pad: { x: 20, top: 60, bottom: 20 } }, 0, 0, true);
    sky.compose(probe.camera, probe.share, probe.distance, -MAP_PITCH, 0);
  }

  // -------------------------------------------------------------------
  // Размер, панели, пауза.
  // -------------------------------------------------------------------
  let lastInsets: WorldInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  let layoutTimer = 0;

  function resize() {
    if (disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    rig.setSize(w, h);
    applyQuality();
    renderer.setSize(w, h, false);
    if (islands.length) {
      maybeLayout();
      compose();
      // Холст после смены размера пуст — рисуем сразу, без мигания.
      if (shown && running()) draw(clock, 0, true);
    }
    wake();
  }

  /** Острова переставляем, только когда видна вся карта и кадр заметно другой. */
  function maybeLayout() {
    window.clearTimeout(layoutTimer);
    const go = () => {
      if (disposed || !islands.length || (state?.focus && shown)) return;
      if (Math.abs(Math.log(rig.freeAspect() / laidOut)) < 0.12) return;
      if (run) return maybeLayout();
      layout(!shown);
      rig.cut(still ? 0 : 0.9);
      if (still || !shown) compose();
      wake();
    };
    // Мир ещё не показан — ставим сразу начисто; потом ждём, пока панели доедут.
    if (!shown) go();
    else layoutTimer = window.setTimeout(go, 180);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const seen = new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    onScreen ? wake() : finishAll();
  });
  seen.observe(canvas);
  const onVisible = () => (document.hidden ? finishAll() : wake());
  document.addEventListener("visibilitychange", onVisible);
  // Человек вернулся к экрану, пусть и мимо холста, — мир снова идёт ровно.
  const onTouch = () => {
    touched = performance.now();
  };
  const HAND = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
  HAND.forEach((n) => window.addEventListener(n, onTouch, { passive: true, capture: true }));

  let lostTimer = 0;
  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    finishAll();
    window.clearTimeout(lostTimer);
    lostTimer = window.setTimeout(() => !disposed && lost && handlers.onFail?.(), LOST_WAIT_MS);
  };
  const onBack = () => {
    lost = false;
    window.clearTimeout(lostTimer);
    resize();
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onBack);

  // -------------------------------------------------------------------
  // Рука: клик по острову, поворот, приближение.
  // -------------------------------------------------------------------
  const ray = new THREE.Raycaster();
  const ball = new THREE.Sphere();
  const fingers = new Map<number, { x: number; y: number }>();
  let press: { x: number; y: number; t: number; moved: boolean } | null = null;
  let pinch = 0;

  function hit(e: { clientX: number; clientY: number }): WorldNode | null {
    if (!islands.length) return null;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), rig.camera);
    let best: WorldNode | null = null, near = Infinity;
    for (const it of islands) {
      // Остров с декорацией — шар: точно по мешам целиться незачем.
      ball.center.copy(it.root.position).setY(it.root.position.y + 1);
      ball.radius = 4.1;
      const p = ray.ray.intersectSphere(ball, V3);
      if (!p) continue;
      const d = p.distanceTo(ray.ray.origin);
      if (d < near) {
        near = d;
        best = it.key;
      }
    }
    return best;
  }
  function setHover(n: WorldNode | null) {
    if (n === hover) return;
    hover = n;
    canvas.style.cursor = n ? "pointer" : "grab";
    handlers.onHover?.(n);
    wake();
  }
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) {
      pinch = spread();
      if (press) press.moved = true;
    } else press = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* палец уже убрали */
    }
  };
  const onMove = (e: PointerEvent) => {
    const f = fingers.get(e.pointerId);
    if (!f) {
      if (e.pointerType === "mouse") setHover(hit(e));
      return;
    }
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    f.x = e.clientX;
    f.y = e.clientY;
    if (fingers.size === 2) {
      const now = spread();
      if (pinch > 0 && now > 0) rig.zoomBy(pinch / now);
      pinch = now;
    } else if (press) {
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < CLICK_PX) return;
      press.moved = true;
      setHover(null);
      canvas.style.cursor = "grabbing";
      if (!still) {
        rig.hold(true);
        rig.turn(dx, dy);
      }
    }
    wake();
  };
  const onUp = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) return;
    rig.hold(false);
    canvas.style.cursor = "grab";
    const p = press;
    press = null;
    if (p && !p.moved && e.type === "pointerup" && performance.now() - p.t < 700) {
      const n = hit(e);
      if (n) handlers.onPick(n);
    }
    wake();
  };
  const onLeave = () => setHover(null);
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    rig.zoomBy(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0022));
    wake();
  };
  canvas.style.touchAction = "none";
  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  return {
    setState,
    setInsets(i) {
      if (disposed) return;
      lastInsets = { ...i };
      rig.setInsets(i, still || !shown);
      if (islands.length) maybeLayout();
      wake();
    },
    play,
    setPaused(p) {
      if (paused === p) return;
      paused = p;
      p ? finishAll() : wake();
    },
    resize,
    dispose() {
      if (disposed) return;
      finishAll();
      disposed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(layoutTimer);
      window.clearTimeout(lostTimer);
      observer.disconnect();
      seen.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      HAND.forEach((n) => window.removeEventListener(n, onTouch, { capture: true }));
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onBack);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      sky?.key.shadow.map?.dispose();
      scene.clear();
      heroKit.dispose();
      kit.dispose();
      renderer.renderLists.dispose();
      renderer.dispose();
    },
  };
};

const step = (a: number, b: number, d: number) => (Math.abs(b - a) <= d ? b : a + Math.sign(b - a) * d);
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const V3 = new THREE.Vector3();
const CENTER = new THREE.Vector3();
