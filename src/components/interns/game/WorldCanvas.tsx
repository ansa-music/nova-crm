import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { cn } from "@/utils/cn";
import { WORLD_NODES, type WorldNode } from "@/utils/internGame";
import { HeroFace } from "./HeroFace";
import { IslandTag, WorldMap2D, islandAria, isTight, skyCss, usePeek, type MapBurst } from "./WorldMap2D";
import type { WorldEffect, WorldHandle, WorldInsets, WorldLabelPoint, WorldState } from "./world/types";
import "./game.css";

/**
 * 3D-мир в React: холст, подписи-кнопки поверх и запасная плоская карта.
 * Кадры идут мимо React — подписи двигаются прямо через style.
 */

export interface WorldPlayer {
  play(effect: WorldEffect): Promise<void>;
}

export interface WorldCanvasProps {
  state: WorldState;
  /** Сколько пикселей закрыто панелями. */
  insets?: WorldInsets;
  paused?: boolean;
  onPick: (node: WorldNode) => void;
  onReady?: () => void;
  worldRef?: MutableRefObject<WorldPlayer | null>;
  className?: string;
}

const NO_INSETS: WorldInsets = { top: 0, right: 0, bottom: 0, left: 0 };
/** Чанк мира не приехал за это время — показываем плоскую карту, не держим пустое небо. */
const LOAD_WAIT_MS = 20_000;
const FLAT_FX_MS = 1100;
/** Столько событие ждёт, пока мир догрузится: дольше экран держать нельзя. */
const FX_WAIT_MS = 3500;

let glOk: boolean | null = null;
/** Проверка до загрузки: без WebGL незачем тянуть three. */
function webglWorks(): boolean {
  if (glOk !== null) return glOk;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    glOk = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    glOk = false;
  }
  return glOk;
}

/** Просвет между подписями, px. */
const TAG_GAP = 6;
interface Tag {
  b: HTMLButtonElement;
  p: WorldLabelPoint;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Что важнее, то стоит на месте и лежит сверху: выбранный, текущий, пройденный, запертый. */
  rank: number;
}
/** Подписи, которые легли друг на друга, раздвигаем по вертикали; важная остаётся на месте. */
function spread(list: Tag[], top: number, bottom: number) {
  const done: Tag[] = [];
  for (const t of [...list].sort((a, b) => b.rank - a.rank || a.p.y - b.p.y)) {
    for (let pass = 0; pass < 3; pass++)
      for (const o of done) {
        // Сдвиг нарастает по мере сближения: камера покачивается, и скачок был бы виден.
        const near = Math.min(1, 1 + ((t.w + o.w) / 2 - Math.abs(t.x - o.x)) / 12);
        const deep = Math.min(t.y, o.y) - Math.max(t.y - t.h, o.y - o.h) + TAG_GAP;
        if (near <= 0 || deep <= 0) continue;
        const up = t.p.y < o.p.y ? t.y - (o.y - o.h - TAG_GAP) : -1;
        const down = o.y + t.h + TAG_GAP - t.y;
        t.y += (up >= 0 && t.y - up - t.h - 8 >= top ? -up : t.y + down <= bottom ? down : 0) * near;
      }
    done.push(t);
  }
}

const CALM = "(prefers-reduced-motion: reduce)";
function useCalm(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(CALM);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(CALM).matches,
    () => false
  );
}

const move = ({ b, p, x, y }: Tag) => {
  b.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -100%) scale(${p.scale.toFixed(3)})`;
};

export default function WorldCanvas({ state, insets = NO_INSETS, paused = false, onPick, onReady, worldRef, className }: WorldCanvasProps) {
  const [flat, setFlat] = useState(() => !webglWorks());
  const [ready, setReady] = useState(false);
  const [narrow, setNarrow] = useState(() => isTight(window.innerWidth, window.innerHeight));
  const [peek, pick] = usePeek(onPick);
  const [burst, setBurst] = useState<MapBurst | null>(null);
  const calm = useCalm();
  const host = useRef<HTMLDivElement>(null);
  const world = useRef<WorldHandle | null>(null);
  const tags = useRef(new Map<WorldNode, HTMLButtonElement>());
  const sizes = useRef(new Map<WorldNode, { w: number; h: number }>());
  const lastPoints = useRef<readonly WorldLabelPoint[]>([]);
  const waiting = useRef<{ effect: WorldEffect; done: () => void } | null>(null);
  const now = useRef({ state, insets, paused, pick, onReady, flat, calm, ready, peek });
  now.current = { state, insets, paused, pick, onReady, flat, calm, ready, peek };

  const place = useCallback((points: readonly WorldLabelPoint[]) => {
    lastPoints.current = points;
    const el = host.current;
    if (!el) return;
    const W = el.clientWidth;
    const { insets: i, state: s, peek: named } = now.current;
    const floor = el.clientHeight - i.bottom;
    const free: Tag[] = [];
    for (const p of points) {
      const b = tags.current.get(p.key);
      if (!b) continue;
      const { w, h } = sizes.current.get(p.key) ?? { w: 120, h: 44 };
      const half = (Math.max(44, w) / 2) * p.scale + 6;
      // Во весь размер — вся карта или остров, на который смотрит камера.
      const side = p.scale === 1;
      // Подпись не прячется за край и под панель.
      const min = i.left + half, max = W - i.right - half;
      const hidden = !p.visible || p.y > floor + 8 || (!side && (W < 640 || p.x < min || p.x > max));
      const x = side && max > min ? Math.min(max, Math.max(min, p.x)) : p.x;
      const y = side ? Math.max(i.top + 50, p.y) : p.y;
      const status = s.nodes.find((n) => n.key === p.key)?.status;
      const rank = p.key === named || p.key === s.focus ? 3 : status === "open" || status === "review" ? 2 : status === "done" ? 1 : 0;
      b.style.visibility = hidden ? "hidden" : "visible";
      b.style.zIndex = String(Math.round(p.scale * 100) + rank * 100);
      const tag = { b, p, x, y, w, h, rank };
      if (side && !hidden) free.push(tag);
      else move(tag);
    }
    spread(free, i.top, floor);
    free.forEach(move);
  }, []);

  useEffect(() => {
    if (flat) return;
    const box = host.current;
    if (!box) return;
    let dead = false;
    // Свой холст на каждый монтаж: отданный контекст второй раз не заводится.
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 block h-full w-full";
    canvas.setAttribute("aria-hidden", "true");
    box.prepend(canvas);
    const fail = () => {
      if (!dead) setFlat(true);
    };
    const wait = window.setTimeout(fail, LOAD_WAIT_MS);
    import("./world/createWorld")
      .then(({ createWorld }) => {
        window.clearTimeout(wait);
        if (dead) return;
        const w = createWorld(
          canvas,
          {
            onPick: (n) => now.current.pick(n),
            onLabels: place,
            onReady: () => {
              if (dead) return;
              setReady(true);
              now.current.onReady?.();
              // «Уровень открыт» часто приходит вместе с входом, раньше самого мира.
              const late = waiting.current;
              waiting.current = null;
              if (late) window.setTimeout(() => void (world.current?.play(late.effect) ?? Promise.resolve()).then(late.done), 200);
            },
            onFail: fail,
          },
          { reducedMotion: calm }
        );
        world.current = w;
        w.setInsets(now.current.insets);
        w.setState(now.current.state);
        w.setPaused(now.current.paused);
      })
      .catch(fail);
    return () => {
      dead = true;
      window.clearTimeout(wait);
      world.current?.dispose();
      world.current = null;
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
      setReady(false);
    };
  }, [flat, calm, place]);

  useEffect(() => {
    if (flat) now.current.onReady?.();
  }, [flat]);

  useEffect(() => world.current?.setState(state), [state]);
  useEffect(() => {
    world.current?.setInsets(insets);
    place(lastPoints.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insets.top, insets.right, insets.bottom, insets.left, place]);
  useEffect(() => world.current?.setPaused(paused), [paused]);

  useEffect(() => place(lastPoints.current), [peek, place]);

  // Размер подписей меряем сами и только при перемене: в кадре это дорого.
  useEffect(() => {
    const o = new ResizeObserver((list) => {
      for (const { target } of list) {
        const t = target as HTMLElement;
        sizes.current.set(t.dataset.tag as WorldNode, { w: t.offsetWidth, h: t.offsetHeight });
      }
      place(lastPoints.current);
    });
    tags.current.forEach((b) => b.firstElementChild && o.observe(b.firstElementChild));
    const box = new ResizeObserver(([e]) => setNarrow(isTight(e.contentRect.width, e.contentRect.height)));
    if (host.current) box.observe(host.current);
    return () => {
      o.disconnect();
      box.disconnect();
    };
  }, [flat, place]);

  const player = useMemo<WorldPlayer>(() => {
    let id = 0;
    return {
      play(effect) {
        if (!now.current.flat) {
          if (now.current.ready) return world.current?.play(effect) ?? Promise.resolve();
          return new Promise((ok) => {
            waiting.current?.done();
            waiting.current = { effect, done: ok };
            window.setTimeout(ok, FX_WAIT_MS);
          });
        }
        if (now.current.calm || document.hidden) return Promise.resolve();
        setBurst({ id: ++id, effect });
        return new Promise((ok) => window.setTimeout(ok, FLAT_FX_MS));
      },
    };
  }, []);
  useEffect(() => {
    if (!worldRef) return;
    worldRef.current = player;
    return () => {
      if (worldRef.current === player) worldRef.current = null;
    };
  }, [worldRef, player]);

  if (flat)
    return (
      <div ref={host} className={cn("relative isolate h-full w-full overflow-hidden", className)}>
        <WorldMap2D state={state} onPick={onPick} insets={insets} burst={burst} />
      </div>
    );

  return (
    <div ref={host} className={cn("ig-root relative isolate h-full w-full overflow-hidden", className)} style={{ background: skyCss(state.focus ?? state.heroAt) }}>
      {WORLD_NODES.map((key) => {
        const st = state.nodes.find((n) => n.key === key) ?? { key, status: "locked" as const, stars: 0 as const };
        return (
          <button
            key={key}
            ref={(el) => {
              if (el) tags.current.set(key, el);
              else tags.current.delete(key);
            }}
            data-node={key}
            type="button"
            onClick={() => pick(key)}
            aria-label={islandAria(st)}
            aria-current={state.focus === key ? "true" : undefined}
            className={cn("group absolute left-0 top-0 flex min-h-[44px] min-w-[44px] origin-bottom items-end justify-center pb-2 !shadow-none !outline-none transition-opacity duration-300 will-change-transform", ready ? "opacity-100" : "opacity-0")}
            style={{ visibility: "hidden" }}
          >
            <span data-tag={key}>
              <IslandTag st={st} compact={narrow} current={state.focus === key} named={peek === key} />
            </span>
          </button>
        );
      })}
      <div
        className={cn("pointer-events-none absolute inset-0 grid place-items-center transition-opacity duration-700 motion-reduce:transition-none", ready ? "opacity-0" : "opacity-100")}
        style={{ background: skyCss(state.focus ?? state.heroAt) }}
        aria-hidden={ready}
      >
        <div
          className="flex flex-col items-center gap-3"
          style={{ transform: `translate(${(insets.left - insets.right) / 2}px, ${(insets.top - insets.bottom) / 2}px)` }}
        >
          <span className="motion-safe:animate-bounce">
            <HeroFace hero={state.hero} size={68} className="rounded-[22px] bg-white/85" />
          </span>
          <span role="status" className="ig-display rounded-full bg-white/90 px-4 py-2 text-[13px] font-semibold text-[#221f3d]">
            {ready ? "" : "Готовим площадку…"}
          </span>
        </div>
      </div>
    </div>
  );
}
