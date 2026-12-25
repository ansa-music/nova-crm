import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Hourglass, Lock, Star } from "lucide-react";
import { cn } from "@/utils/cn";
import { WORLD_NODES, nodeLabel, type WorldNode, type WorldNodeState } from "@/utils/internGame";
import { HeroFace } from "./HeroFace";
import { LEVEL_META } from "./levelMeta";
import type { WorldEffect, WorldInsets, WorldState } from "./world/types";

/**
 * Плоская карта: тот же съёмочный день, вырезанный из картона. Её видят там,
 * где нет WebGL, поэтому здесь нет ни three, ни холста — только SVG и CSS.
 */

const INK = "#221f3d";

// ---------------------------------------------------------------------
// Подпись острова — одна на плоскую карту и на 3D-мир.
// ---------------------------------------------------------------------

function statusWord(st: WorldNodeState): string {
  if (st.key === "final") return st.status === "done" ? "вы в команде" : st.status === "locked" ? "финал" : "ждёт решения";
  if (st.key === "start") return st.status === "done" ? LEVEL_META.start.time : "начните здесь";
  if (st.status === "open") return "идёт съёмка";
  if (st.status === "review") return "на проверке";
  return LEVEL_META[st.key].time;
}

/** Полная подпись для скринридера: всё, что видно значками, — словами. */
export function islandAria(st: WorldNodeState): string {
  const name = nodeLabel(st.key);
  const stars = st.stars ? `, звёзд: ${st.stars} из 3` : "";
  if (st.key === "start") return st.status === "done" ? "Старт, пройден" : "Старт, начните здесь";
  if (st.key === "final")
    return st.status === "done" ? "Премьера, вы в команде" : st.status === "open" ? "Премьера, все уровни пройдены, ждёт решения" : "Премьера, заперта: сначала пройдите все уровни";
  const time = LEVEL_META[st.key].time;
  const what =
    st.status === "locked" ? "заперт, откроет ответственный" : st.status === "open" ? "идёт съёмка" : st.status === "review" ? "работа на проверке" : "пройден";
  return `Уровень «${name}», ${time}, ${what}${stars}`;
}

const PEEK_MS = 3500;
/** Тесный экран: у запертых островов только замок, имя — на пару секунд по касанию. */
export function usePeek(onPick: (node: WorldNode) => void): [WorldNode | null, (node: WorldNode) => void] {
  const [peek, setPeek] = useState<WorldNode | null>(null);
  useEffect(() => {
    if (!peek) return;
    const t = window.setTimeout(() => setPeek(null), PEEK_MS);
    return () => window.clearTimeout(t);
  }, [peek]);
  const pick = useCallback(
    (node: WorldNode) => {
      setPeek(node);
      onPick(node);
    },
    [onPick]
  );
  return [peek, pick];
}

/** На телефоне боком мало высоты, стоя — ширины: и там и там полные подписи ложатся друг на друга. */
export const isTight = (w: number, h: number) => w < 640 || h < 480;

export function IslandTag({ st, compact, current, named }: { st: WorldNodeState; compact?: boolean; current?: boolean; /** Запертый остров показывает имя и на тесном экране. */ named?: boolean }) {
  const locked = st.status === "locked";
  const meta = LEVEL_META[st.key];
  const level = st.key !== "start" && st.key !== "final";
  // На телефоне вторая строка — только там, где сейчас что-то происходит: иначе подписи закрывают острова.
  const brief = compact && !current && (st.status === "done" || locked);
  if (brief && locked && !named)
    return (
      <span className="grid h-[30px] w-[30px] place-items-center rounded-full border-2 border-[#4a4570] bg-[#2f2b4f] text-white shadow-[0_3px_0_#1b1836] group-focus-visible:outline group-focus-visible:outline-[3px] group-focus-visible:outline-offset-2 group-focus-visible:outline-[#ffc234]">
        <Lock size={13} strokeWidth={2.6} aria-hidden />
      </span>
    );
  return (
    <span
      className={cn(
        "relative flex items-center gap-2 whitespace-nowrap border-2 text-left transition-[transform,background-color] duration-150",
        brief ? "min-h-[30px] rounded-xl" : "min-h-[44px] rounded-2xl",
        compact ? "gap-1.5 px-2 py-1" : "px-3 py-1.5",
        locked ? "border-[#4a4570] bg-[#2f2b4f] text-white" : "border-[#221f3d] bg-white text-[#221f3d]",
        "group-hover:-translate-y-0.5 group-focus-visible:outline group-focus-visible:outline-[3px] group-focus-visible:outline-offset-2 group-focus-visible:outline-[#ffc234]"
      )}
      style={{ boxShadow: locked ? "0 3px 0 #1b1836" : `0 4px 0 ${current ? meta.accent : INK}` }}
    >
      <span
        className={cn("grid shrink-0 place-items-center rounded-full", brief ? "h-5 w-5" : compact ? "h-6 w-6" : "h-7 w-7")}
        style={{ background: locked ? "#4a4570" : meta.accent, color: "#fff" }}
        aria-hidden
      >
        {locked ? (
          <Lock size={compact ? 12 : 14} strokeWidth={2.6} />
        ) : st.status === "review" ? (
          <Hourglass size={compact ? 12 : 14} strokeWidth={2.6} />
        ) : st.status === "open" && level ? (
          <span className="ig-rec h-2.5 w-2.5 rounded-full bg-white" />
        ) : st.status === "done" ? (
          <Check size={compact ? 13 : 15} strokeWidth={3.2} />
        ) : (
          <Star size={compact ? 12 : 14} strokeWidth={2.6} fill="currentColor" />
        )}
      </span>
      <span className="flex flex-col leading-none">
        <span className={cn("ig-display font-bold", compact ? "text-[12px]" : "text-[14px]")}>{nodeLabel(st.key)}</span>
        {brief ? null : st.stars > 0 ? (
          <span className="mt-1 flex gap-0.5" aria-hidden>
            {[1, 2, 3].map((n) => (
              <Star
                key={n}
                size={compact ? 11 : 13}
                strokeWidth={2.4}
                style={n <= st.stars ? { fill: "#ffc234", color: "#b97700" } : { fill: "rgb(34 31 61 / 0.08)", color: "rgb(34 31 61 / 0.28)" }}
              />
            ))}
          </span>
        ) : (
          <span className={cn("mt-1 font-medium", compact ? "text-[10.5px]" : "text-[12px]", locked ? "text-[#cfcaf0]" : "text-[#57527a]")}>{statusWord(st)}</span>
        )}
      </span>
      <span
        aria-hidden
        className={cn("absolute -bottom-[7px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b-2 border-r-2", locked ? "border-[#4a4570] bg-[#2f2b4f]" : "border-[#221f3d] bg-white")}
      />
    </span>
  );
}

// ---------------------------------------------------------------------
// Небо.
// ---------------------------------------------------------------------

export function skyCss(node: WorldNode): string {
  const [a, b, c] = LEVEL_META[node].sky;
  return `linear-gradient(180deg, ${a} 0%, ${b} 52%, ${c} 100%)`;
}

const SUN: Record<WorldNode, { x: number; y: number; r: number; moon: boolean; color: string }> = {
  start: { x: 12, y: 40, r: 44, moon: false, color: "#ffe2a8" },
  econom: { x: 20, y: 24, r: 62, moon: false, color: "#ffd277" },
  base: { x: 34, y: 12, r: 54, moon: false, color: "#ffe07a" },
  premium: { x: 80, y: 74, r: 92, moon: false, color: "#ffb35c" },
  ultima: { x: 20, y: 16, r: 58, moon: true, color: "#fff3d6" },
  final: { x: 14, y: 14, r: 46, moon: true, color: "#fff3d6" },
};
const STARS = Array.from({ length: 46 }, (_, i) => ({ x: (i * 61.8) % 100, y: (i * 37.3 + (i % 7) * 5) % 88, s: 2 + (i % 4), d: (i % 9) * 0.4 }));
const CLOUDS = [
  { x: 4, y: 82, w: 34, o: 0.95 },
  { x: 34, y: 88, w: 40, o: 0.9 },
  { x: 70, y: 84, w: 36, o: 0.95 },
  { x: 60, y: 22, w: 17, o: 0.7 },
  { x: 2, y: 54, w: 14, o: 0.6 },
];

function Backdrop({ node }: { node: WorldNode }) {
  const sun = SUN[node];
  const night = sun.moon;
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden">
      {WORLD_NODES.map((n) => (
        <div key={n} className="absolute inset-0 transition-opacity duration-1000 motion-reduce:transition-none" style={{ background: skyCss(n), opacity: n === node ? 1 : 0 }} />
      ))}
      <div className="absolute inset-0 transition-opacity duration-1000 motion-reduce:transition-none" style={{ opacity: night ? 1 : 0 }}>
        {STARS.map((s, i) => (
          <span key={i} className="absolute rounded-full bg-[#fff6dd] motion-safe:animate-pulse" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.s, height: s.s, animationDelay: `${s.d}s`, animationDuration: "3.2s" }} />
        ))}
      </div>
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-1000 motion-reduce:transition-none"
        style={{ left: `${sun.x}%`, top: `${sun.y}%`, width: sun.r * 2, height: sun.r * 2, background: sun.color, boxShadow: `0 0 ${sun.r}px ${sun.r * 0.7}px ${sun.color}55` }}
      />
      {CLOUDS.map((c, i) => (
        <svg key={i} viewBox="0 0 200 90" className="absolute overflow-visible" style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, minWidth: 130, opacity: c.o * (night ? 0.4 : 1) }}>
          <path d="M20 84a28 28 0 0 1 4-55 42 42 0 0 1 78-10 34 34 0 0 1 56 18 26 26 0 0 1 20 47z" fill={night ? "#7f7bd6" : "#fff"} />
          <path d="M20 84a28 28 0 0 1-15-14q60 12 180-8a26 26 0 0 1-7 22z" fill={night ? "#5e5ab8" : "#e9e6f8"} />
        </svg>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------
// Острова-картонки, рисунок 220×200, площадка — эллипс вокруг (110, 142).
// ---------------------------------------------------------------------

const line = { stroke: INK, strokeWidth: 3, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

const DECOR: Record<WorldNode, ReactNode> = {
  start: (
    <g {...line}>
      <rect x="50" y="62" width="112" height="66" rx="18" fill="#fff" />
      <path d="M50 98h112v12a18 18 0 0 1-18 18H68a18 18 0 0 1-18-18z" fill="#8d89ee" />
      <rect x="64" y="74" width="34" height="22" rx="6" fill="#bfe3ff" />
      <path d="M116 128V80a6 6 0 0 1 6-6h16a6 6 0 0 1 6 6v48z" fill="#ffc234" />
      <circle cx="80" cy="130" r="11" fill="#4a4570" />
      <path d="M44 62h64l-8 14H36z" fill="#ff5a6e" />
      <path d="M176 128V96M168 96h16" fill="none" />
      <circle cx="176" cy="88" r="9" fill="#fff1c2" />
    </g>
  ),
  econom: (
    <g {...line}>
      <path d="M44 128V92" />
      <path d="M44 34l22 36H22z" fill="#4fbf8b" />
      <path d="M44 56l26 42H18z" fill="#35a878" />
      <path d="M110 92l-20 38M110 92l20 38M110 92v38" fill="none" />
      <rect x="84" y="58" width="50" height="34" rx="8" fill="#ff8a5c" />
      <path d="M134 68l16-8v30l-16-8z" fill="#ffd9c4" />
      <circle cx="98" cy="48" r="12" fill="#fff" />
      <circle cx="120" cy="46" r="13" fill="#fff" />
      <rect x="150" y="106" width="42" height="26" rx="4" fill="#fff" />
      <path d="M150 106l40-14 3 9-40 14z" fill={INK} />
    </g>
  ),
  base: (
    <g {...line}>
      <rect x="56" y="48" width="78" height="50" rx="7" fill="#22315c" />
      <path d="M62 86l18-18 13 12 14-20 21 26z" fill="#5fd3a8" stroke="none" />
      <circle cx="74" cy="62" r="5" fill="#ffc234" stroke="none" />
      <path d="M95 98v12" />
      <rect x="42" y="108" width="106" height="9" rx="4" fill="#ffb46b" />
      <path d="M52 117v16M138 117v16" />
      <path d="M160 132l26-28M186 132l-26-28M158 104h30" fill="none" />
      <rect x="160" y="72" width="28" height="18" rx="3" fill="#ff5a6e" />
      <path d="M161 72v32M187 72v32" />
    </g>
  ),
  premium: (
    <g {...line}>
      <path d="M40 74l42-32 42 32v56H40z" fill="#ffe3f3" />
      <path d="M32 78l50-40 50 40" fill="none" strokeWidth="6" stroke="#a8328a" />
      <path d="M62 130v-32h40v32z" fill="#7b2c74" />
      <circle cx="82" cy="78" r="9" fill="#ffd45e" />
      <path d="M150 130l4-34 40-58" fill="none" strokeWidth="5" />
      <rect x="178" y="22" width="30" height="20" rx="5" fill="#ffc234" transform="rotate(18 193 32)" />
      <path d="M142 130h30" strokeWidth="6" />
      <path d="M46 136h120M46 142h120" strokeWidth="2.4" stroke="#7b6a90" />
    </g>
  ),
  ultima: (
    <g {...line}>
      <path d="M96 128l-20 8 4-30zM132 128l20 8-4-30z" fill="#ff5a6e" />
      <path d="M114 18c22 24 28 56 20 112H94c-8-56-2-88 20-112z" fill="#fff" />
      <path d="M114 18c9 10 15 20 19 32H95c4-12 10-22 19-32z" fill="#ff5a6e" />
      <circle cx="114" cy="74" r="11" fill="#8fd9ff" />
      <circle cx="178" cy="58" r="17" fill="#ffb46b" />
      <ellipse cx="178" cy="58" rx="30" ry="8" fill="none" transform="rotate(-18 178 58)" stroke="#ffe7a8" strokeWidth="4" />
      <path d="M40 20v40M64 14v24" strokeWidth="2" stroke="#cfcaf0" />
      <path d="M40 58l4 8 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1zM64 36l3 6 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z" fill="#ffd45e" strokeWidth="2.4" />
    </g>
  ),
  final: (
    <g {...line}>
      <path d="M44 60h132v72H44z" fill="#7a2350" />
      <path d="M36 60h148v-8a8 8 0 0 0-8-8H44a8 8 0 0 0-8 8z" fill="#ffc234" />
      <rect x="66" y="16" width="88" height="30" rx="8" fill="#ff4b68" />
      <text x="110" y="38" textAnchor="middle" fontSize="20" fontWeight="800" fill="#fff" stroke="none" style={{ fontFamily: "var(--game-display, sans-serif)" }}>NOVA</text>
      <path d="M50 132V74h18v58zM152 132V74h18v58z" fill="#ffe1a6" />
      <path d="M92 142l-16 20h68l-16-20z" fill="#ff4b68" />
    </g>
  ),
};

const GROUND: Record<WorldNode, string> = { start: "#f3b877", econom: "#93de7d", base: "#f6ead9", premium: "#d05bb2", ultima: "#8f93f2", final: "#7b46b8" };

function IslandArt({ st, gate }: { st: WorldNodeState; gate: boolean }) {
  const meta = LEVEL_META[st.key];
  const locked = st.status === "locked";
  const ground = locked ? { rim: "#bdb9d3", deep: "#8f8aad", top: "#d8d5e6" } : { rim: meta.accent, deep: `color-mix(in srgb, ${meta.accent} 70%, #1b1836)`, top: GROUND[st.key] };
  // Высокие декорации накрываем чехлом побольше.
  const big = st.key === "final" || st.key === "ultima" ? 1.2 : st.key === "premium" ? 1.14 : 1.04;
  return (
    <svg viewBox="0 0 220 214" className="block h-auto w-full overflow-visible" aria-hidden>
      <g style={{ filter: locked ? "grayscale(0.85)" : undefined, transition: "filter 700ms" }}>
        {[[26, 8, 203, 1], [46, 13, 191, 0], [66, 18, 177, 1], [84, 23, 162, 0]].map(([rx, ry, cy, dark]) => (
          <ellipse key={cy} cx="110" cy={cy} rx={rx} ry={ry} fill={dark ? ground.deep : locked ? "#cfcbe0" : "#f7d3ad"} stroke={INK} strokeWidth="2.6" />
        ))}
        <ellipse cx="110" cy="152" rx="97" ry="27" fill={ground.deep} {...line} />
        <ellipse cx="110" cy="142" rx="97" ry="27" fill={ground.rim} {...line} />
        <ellipse cx="110" cy="141" rx="86" ry="21.5" fill={ground.top} />
        <ellipse cx="110" cy="146" rx="60" ry="12" fill={ground.rim} opacity="0.22" />
        {DECOR[st.key]}
        {st.key === "final" ? (
          <g {...line}>
            <rect x="78" y="78" width="64" height="54" fill="#fff1c2" />
            <g style={{ transition: "transform 900ms", transform: gate ? "scaleX(0.16)" : undefined, transformOrigin: "78px 0" }}><rect x="78" y="78" width="32" height="54" fill="#c21f3f" /></g>
            <g style={{ transition: "transform 900ms", transform: gate ? "scaleX(0.16)" : undefined, transformOrigin: "142px 0" }}><rect x="110" y="78" width="32" height="54" fill="#c21f3f" /></g>
          </g>
        ) : null}
      </g>
      {/* Чехол: заперто — накрыто, открыли — улетает вверх. */}
      <g style={{ transition: "transform 900ms cubic-bezier(.5,-.2,.6,1), opacity 700ms 150ms", transform: locked ? undefined : "translateY(-90px) rotate(8deg)", opacity: locked ? 1 : 0, transformOrigin: "110px 100px" }}>
        <g transform={`translate(110 146) scale(${big > 1.1 ? 1.06 : 1} ${big}) translate(-110 -146)`}>
          <path d="M22 142C30 92 50 38 84 26c14-12 40-12 52 0 36 12 54 66 62 116-14 10-26-4-40 6-14 8-28-6-46 2-14 8-30-6-46 0-16 4-30 0-44-8z" fill="#d9d5ea" {...line} />
          <path d="M22 142C30 92 50 38 84 26c-8 40-22 80-20 122-16 4-28 2-42-6z" fill="#b9b4d2" />
          <path d="M64 146c2-44 10-84 26-116M110 148c2-44 2-84 0-126M156 146c0-44-10-84-26-116" fill="none" stroke="#8f89b3" strokeWidth="3" strokeLinecap="round" />
          <path d="M110 18v128M40 84q70 34 140 0" fill="none" stroke="#ffb52e" strokeWidth="4" strokeLinecap="round" />
        </g>
        <g transform="translate(110 128)">
          <rect x="-19" y="-12" width="38" height="28" rx="6" fill={INK} stroke="#fff" strokeWidth="2.5" />
          <path d="M-9 -12v-6a9 9 0 0 1 18 0v6" fill="none" stroke="#fff" strokeWidth="4" />
          <path d="M0 -4.5l2.6 5.2 5.8.8-4.2 4 1 5.7L0 8.5l-5.200 2.700 1-5.700-4.200-4 5.800-.8z" fill="#ffc234" />
        </g>
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------
// Раскладка: место острова в долях площади, порядок — как у пути.
// ---------------------------------------------------------------------

type Spot = readonly [number, number];
const SPOTS: Record<"wide" | "square" | "tall", { size: number; at: readonly Spot[] }> = {
  wide: { size: 0.2, at: [[0.11, 0.76], [0.27, 0.45], [0.42, 0.72], [0.575, 0.41], [0.73, 0.64], [0.885, 0.3]] },
  square: { size: 0.25, at: [[0.16, 0.82], [0.5, 0.77], [0.83, 0.63], [0.52, 0.46], [0.18, 0.33], [0.66, 0.2]] },
  tall: { size: 0.4, at: [[0.25, 0.88], [0.75, 0.75], [0.25, 0.6], [0.75, 0.46], [0.25, 0.32], [0.74, 0.18]] },
};

export interface MapBurst {
  id: number;
  effect: WorldEffect;
}

export function WorldMap2D({
  state,
  onPick,
  className,
  insets,
  burst,
}: {
  state: WorldState;
  onPick: (node: WorldNode) => void;
  className?: string;
  /** Закрыто панелями: небо — на весь экран, острова — в свободной части. */
  insets?: WorldInsets;
  /** Событие мира: короткая вспышка у нужного острова. */
  burst?: MapBurst | null;
}) {
  const [peek, pick] = usePeek(onPick);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  const left = insets?.left ?? 0, top = insets?.top ?? 0;
  const w = Math.max(0, size.w - left - (insets?.right ?? 0));
  const h = Math.max(0, size.h - top - (insets?.bottom ?? 0));
  const aspect = w / Math.max(1, h);
  const plan = SPOTS[aspect >= 1.42 ? "wide" : aspect >= 0.92 ? "square" : "tall"];
  // Острову нужно место и по высоте: иначе в низком окне ряды лезут друг на друга.
  const art = Math.min(plan.size * w, h * (plan === SPOTS.wide ? 0.34 : plan === SPOTS.square ? 0.29 : 0.2) * 1.1);
  const small = isTight(w, size.h);
  const spots = useMemo(() => plan.at.map(([x, y]) => ({ x: left + x * w, y: top + Math.max(art * 0.62 + 54, Math.min(h - art * 0.36, y * h)) })), [plan, w, h, art, left, top]);
  const states = WORLD_NODES.map((key) => state.nodes.find((n) => n.key === key) ?? { key, status: "locked" as const, stars: 0 as const });
  const legs = useMemo(
    () =>
      spots.slice(1).map((b, i) => {
        const a = spots[i];
        const bend = Math.min(120, Math.hypot(b.x - a.x, b.y - a.y) * 0.45);
        const s = Math.sign(b.x - a.x) || 1;
        return `M${a.x} ${a.y} C${a.x + s * bend} ${a.y + bend * 0.7} ${b.x - s * bend} ${b.y + bend * 0.7} ${b.x} ${b.y}`;
      }),
    [spots]
  );

  // Герой бежит по ленте: точку берём у самих путей SVG.
  const paths = useRef<(SVGPathElement | null)[]>([]);
  const heroEl = useRef<HTMLDivElement>(null);
  const at = useRef(state.heroAt);
  useEffect(() => {
    const el = heroEl.current;
    if (!el || !w) return;
    const from = WORLD_NODES.indexOf(at.current), to = WORLD_NODES.indexOf(state.heroAt);
    const put = (x: number, y: number) => (el.style.transform = `translate(${x}px, ${y}px)`);
    const home = () => put(spots[to].x, spots[to].y);
    at.current = state.heroAt;
    if (from === to || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return void home();
    const dir = to > from ? 1 : -1;
    const legsN = Math.abs(to - from);
    const dur = Math.min(3000, 900 + legsN * 700);
    let raf = 0;
    const t0 = performance.now();
    const run = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2) * legsN;
      const i = Math.min(legsN - 1, Math.floor(e));
      const path = paths.current[dir > 0 ? from + i : from - i - 1];
      if (!path) return home();
      const u = e - i;
      const p = path.getPointAtLength(path.getTotalLength() * (dir > 0 ? u : 1 - u));
      put(p.x, p.y - Math.abs(Math.sin(now / 95)) * 9);
      if (k < 1) raf = requestAnimationFrame(run);
      else home();
    };
    raf = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(raf);
      home();
    };
  }, [state.heroAt, spots, w]);

  // Подпись крайнего острова не уходит за край: ширина у каждой своя, поэтому меряем.
  useLayoutEffect(() => {
    box.current?.querySelectorAll<HTMLElement>("[data-tag]").forEach((el, i) => {
      const half = el.offsetWidth / 2 + 6, { x } = spots[i];
      el.style.transform = `translateX(${Math.round(Math.min(Math.max(x, left + half), left + w - half) - x)}px)`;
    });
  });

  const mood = state.focus ?? state.heroAt;
  const promoted = states[5].status === "done";
  const heroSize = small ? 38 : 52;
  const hot = burst ? ("node" in burst.effect ? burst.effect.node : burst.effect.kind === "premiere" ? "final" : state.heroAt) : null;

  return (
    <div ref={box} className={cn("ig-root relative isolate h-full w-full overflow-hidden", className)}>
      <Backdrop node={mood} />
      {w > 0 ? (
        <>
          <svg className="absolute inset-0" width={size.w} height={size.h} aria-hidden>
            {legs.map((d, i) => {
              const lit = states[i + 1].status !== "locked";
              const c = lit ? LEVEL_META[WORLD_NODES[i + 1]].accent : "#8f8ab3";
              const f = small ? 0.72 : 1;
              return (
                <g key={i} fill="none" opacity={lit ? 1 : 0.62}>
                  {lit ? <path d={d} stroke={c} strokeWidth={46 * f} opacity="0.22" strokeLinecap="round" /> : null}
                  <path ref={(el) => { paths.current[i] = el; }} d={d} stroke={lit ? c : "#6f6a94"} strokeWidth={28 * f} strokeDasharray={lit ? undefined : `${22 * f} ${8 * f}`} />
                  <path d={d} stroke="#fff6e8" strokeWidth={22 * f} strokeDasharray={`${4 * f} ${6 * f}`} opacity={lit ? 1 : 0.5} />
                  <path d={d} stroke={lit ? c : "#6f6a94"} strokeWidth={15 * f} strokeDasharray={lit ? undefined : `${22 * f} ${8 * f}`} />
                  <path d={d} stroke={lit ? LEVEL_META[WORLD_NODES[i + 1]].sky[2] : "#a5a1c4"} strokeWidth={12 * f} strokeDasharray={`${16 * f} ${4 * f}`} />
                  {lit ? <path d={d} className="motion-safe:animate-[ig-flat-run_2.4s_linear_infinite]" stroke="#fff" strokeWidth={4 * f} strokeLinecap="round" strokeDasharray="1 71" /> : null}
                </g>
              );
            })}
          </svg>
          <style>{`@keyframes ig-flat-run{to{stroke-dashoffset:-72}}@keyframes ig-flat-bob{50%{transform:translateY(-5px)}}@keyframes ig-flat-pop{0%{transform:scale(.2);opacity:0}35%{opacity:1}100%{transform:scale(1.7);opacity:0}}@keyframes ig-flat-bit{0%{transform:translate(0,0) rotate(0);opacity:1}100%{transform:translate(var(--dx),var(--dy)) rotate(320deg);opacity:0}}`}</style>
          {states.map((st, i) => (
            <button
              key={st.key}
              type="button"
              onClick={() => pick(st.key)}
              aria-label={islandAria(st)}
              aria-current={state.focus === st.key ? "true" : undefined}
              className="group absolute flex flex-col items-center !shadow-none !outline-none"
              style={{ left: spots[i].x, top: spots[i].y, width: art, transform: `translate(-50%, ${-art * 0.652}px)`, zIndex: 10 - i }}
            >
              <span data-tag className={cn("absolute bottom-full z-[2]", small ? "-mb-3" : "mb-0")}>
                <IslandTag st={st} compact={small} current={state.focus === st.key} named={peek === st.key} />
              </span>
              <span className="block w-full transition-transform duration-200 group-hover:-translate-y-1.5 motion-reduce:transition-none">
                <span className="block motion-safe:animate-[ig-flat-bob_5s_ease-in-out_infinite]" style={{ animationDelay: `${-i * 0.8}s` }}>
                  <IslandArt st={st} gate={promoted} />
                </span>
              </span>
              {hot === st.key ? <Burst key={burst!.id} /> : null}
            </button>
          ))}
          <div ref={heroEl} className="pointer-events-none absolute left-0 top-0 z-[20]" aria-hidden>
            <div className="-translate-x-1/2 -translate-y-[82%] rounded-[30%] border-2 border-[#221f3d] bg-white shadow-[0_4px_0_#221f3d]">
              <HeroFace hero={state.hero} size={heroSize} className="block" />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

const BITS = ["#ff5a6e", "#ffc234", "#35c79a", "#4f9bff", "#a377f2", "#ff9a55"];
function Burst() {
  return (
    <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 motion-reduce:hidden">
      <span className="absolute -left-20 -top-20 h-40 w-40 rounded-full bg-[radial-gradient(circle,#fff6d2,#ffd45e88_45%,transparent_70%)] animate-[ig-flat-pop_.9s_ease-out_both]" />
      {Array.from({ length: 18 }, (_, i) => {
        const a = (i / 18) * Math.PI * 2;
        const r = 70 + (i % 4) * 26;
        return (
          <span
            key={i}
            className="absolute h-2.5 w-3.5 rounded-[2px] border border-[#221f3d] animate-[ig-flat-bit_1.1s_ease-out_both]"
            style={{ background: BITS[i % BITS.length], "--dx": `${Math.cos(a) * r}px`, "--dy": `${Math.sin(a) * r - 30}px` } as CSSProperties}
          />
        );
      })}
    </span>
  );
}
