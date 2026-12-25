import { useId, type ReactNode } from "react";
import type { InternStage } from "@/services/internService";
import { LEVEL_META } from "./levelMeta";
import { RocketShape, StarShape } from "./AwardArt";

/**
 * Рисунки для сцен-наград: афиши уровней, режиссёрское кресло, занавес.
 * Декорации те же, что на островах, — афиша обещает ровно то, что стажёр
 * увидит на площадке. Движение — в moments.css (классы `mo-…`).
 */

const INK = "#221f3d";
const PAPER = "#FFFDF6";

const line = { stroke: INK, strokeWidth: 4, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

function Tree({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} {...line}>
      <path d="M0 0V-18" strokeWidth="8" />
      <path d="M-24 -14H24L0 -52Z" fill="#2E7D63" />
      <path d="M-18 -38H18L0 -72Z" fill="#3C9A79" />
      <path d="M0 -72L18 -38H4ZM0 -50L24 -14H6Z" fill="#1F5C49" stroke="none" />
    </g>
  );
}

function Tripod({ x, y, accent }: { x: number; y: number; accent: string }) {
  return (
    <g transform={`translate(${x} ${y})`} {...line}>
      <path d="M0 0L-34 82M0 0L36 82M0 0L4 86" fill="none" strokeWidth="8" />
      <rect x="-12" y="-10" width="24" height="16" rx="4" fill="#6A63B0" />
      <circle cx="-18" cy="-72" r="17" fill={PAPER} />
      <circle cx="22" cy="-76" r="20" fill={PAPER} />
      <circle cx="-18" cy="-72" r="5" fill={INK} />
      <circle cx="22" cy="-76" r="6" fill={INK} />
      <rect x="-40" y="-58" width="82" height="50" rx="10" fill={accent} />
      <path d="M28 -58H32A10 10 0 0 1 42 -48V-18A10 10 0 0 1 32 -8H8C26 -20 30 -36 28 -58Z" fill={INK} opacity="0.22" stroke="none" />
      <path d="M-40 -46L-64 -56V-10L-40 -20Z" fill="#6A63B0" />
      <circle cx="-4" cy="-33" r="13" fill={PAPER} />
      <circle cx="-4" cy="-33" r="6" fill={INK} stroke="none" />
      <circle className="mo-rec" cx="28" cy="-46" r="4.5" fill="#FF4D5E" stroke="none" />
    </g>
  );
}

function Econom() {
  return (
    <>
      <g className="mo-sunrise">
        <g className="mo-turn" style={{ transformOrigin: "236px 214px" }}>
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d="M236 214L222 -60H250Z" fill="#FFF3C4" opacity="0.32" transform={`rotate(${(i * 360) / 14} 236 214)`} />
          ))}
        </g>
        <circle cx="236" cy="214" r="70" fill="#FFD766" />
        <circle cx="236" cy="214" r="54" fill="#FFF0B8" />
      </g>
      <path d="M0 226Q70 176 158 214T316 204T420 212V330H0Z" fill="#E58D74" />
      <path d="M0 256Q110 214 214 250T420 238V330H0Z" fill="#A65469" />
      <Tree x={352} y={262} s={0.95} />
      <Tree x={388} y={278} s={1.2} />
      <Tree x={24} y={268} s={1.05} />
      <path d="M0 284Q200 262 420 282V330H0Z" fill="#5B3560" />
      <path className="mo-glow" d="M128 150L262 176V232L128 218Z" fill="#FFF3C4" opacity="0.5" />
      <g {...line}>
        <path d="M94 214V300M94 280L72 306M94 280L116 306" fill="none" strokeWidth="7" />
        <path d="M58 136L128 146V222L58 230Z" fill={PAPER} />
        <path d="M58 136L44 158V210L58 230Z" fill="#6A63B0" />
      </g>
      <Tripod x={256} y={218} accent={LEVEL_META.econom.accent} />
      <g transform="translate(330 270) rotate(8)" {...line}>
        <rect x="0" y="8" width="52" height="34" rx="4" fill={INK} />
        <rect x="0" y="-6" width="52" height="11" rx="3" fill={PAPER} transform="rotate(-15 0 6)" />
        <path d="M10 16H42M10 25H34" stroke={PAPER} strokeWidth="3" />
      </g>
    </>
  );
}

function Cloud({ x, y, s, className }: { x: number; y: number; s: number; className?: string }) {
  return (
    <g className={className}>
      <path transform={`translate(${x} ${y}) scale(${s})`} d="M10 34C-6 34 -6 12 12 13C14 -4 40 -6 46 9C62 2 74 18 66 34Z" fill="#fff" />
    </g>
  );
}

function Base() {
  const clips: Array<[number, number, number, string]> = [
    [150, 178, 42, "#FF8A3D"],
    [195, 178, 26, "#FFC234"],
    [224, 178, 48, "#EF4B5F"],
    [150, 190, 62, "#2BB98B"],
    [216, 190, 38, "#3E8BF2"],
  ];
  return (
    <>
      <Cloud x={36} y={48} s={1.1} className="mo-drift" />
      <Cloud x={290} y={30} s={1.35} className="mo-drift mo-drift-slow" />
      <path d="M0 232Q90 190 190 226T420 212V330H0Z" fill="#8FD6B4" />
      <path d="M0 268Q160 240 420 262V330H0Z" fill="#4CAF87" />
      <path d="M0 290Q200 276 420 288V330H0Z" fill="#2C8768" />
      <g {...line}>
        <path d="M100 236L92 304M296 236L304 304" fill="none" strokeWidth="8" />
        <rect x="190" y="200" width="30" height="26" fill="#6A63B0" />
        <rect x="126" y="92" width="166" height="114" rx="12" fill={INK} />
        <rect x="138" y="104" width="142" height="90" rx="5" fill="#EAF6FF" strokeWidth="0" />
        <rect x="150" y="110" width="118" height="60" rx="4" fill="#7CC4F2" strokeWidth="3" />
      </g>
      <path d="M152 168L184 134L204 154L222 138L266 168Z" fill="#2C8768" />
      <circle cx="244" cy="126" r="8" fill="#FFE08A" />
      {clips.map(([x, y, w, c]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={w} height="9" rx="2.5" fill={c} />
      ))}
      <path className="mo-playhead" d="M152 174V202" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <g {...line}>
        <rect x="78" y="222" width="240" height="17" rx="6" fill="#FFC58A" />
        <rect x="150" y="210" width="84" height="12" rx="4" fill={PAPER} />
        <path d="M100 222V198H118V222Z" fill="#EF4B5F" />
        <path d="M118 203H126V215H118" fill="none" strokeWidth="3.5" />
        <path d="M268 222L262 176L288 158" fill="none" strokeWidth="5" />
        <path d="M280 146L304 158L288 178Z" fill="#FFC234" />
      </g>
      <g transform="translate(352 240)" {...line}>
        <path d="M-26 20L24 66M24 20L-26 66" fill="none" strokeWidth="7" />
        <rect x="-32" y="10" width="64" height="12" rx="4" fill={LEVEL_META.base.accent} />
        <path d="M-28 10V-40M28 10V-40" fill="none" strokeWidth="6" />
        <rect x="-34" y="-46" width="68" height="28" rx="5" fill={LEVEL_META.base.accent} />
        <StarShape cx={0} cy={-31} r={9} stroke={1.5} />
      </g>
    </>
  );
}

function Premium() {
  return (
    <>
      <g className="mo-sunrise">
        <circle cx="118" cy="214" r="92" fill="#FFD08A" opacity="0.55" />
        <circle cx="118" cy="214" r="66" fill="#FFE9B0" />
      </g>
      <path d="M0 240Q110 196 230 230T420 214V330H0Z" fill="#B5407F" />
      <g {...line}>
        <path d="M150 268V142L228 92L306 142V268Z" fill="#8A5BE8" />
        <path d="M306 142V268H262C276 220 276 172 246 104Z" fill={INK} opacity="0.2" stroke="none" />
        <path d="M138 148L228 88L318 148" fill="none" strokeWidth="15" />
        <path d="M138 148L228 88L318 148" fill="none" stroke="#FFC234" strokeWidth="7" />
        <path d="M188 268V178H268V268Z" fill="#FFE9B0" />
        <path className="mo-glow" d="M188 268V178H268V268Z" fill="#FFF7DC" stroke="none" />
        <circle cx="228" cy="140" r="14" fill={PAPER} />
        <path d="M224 133V147L235 140Z" fill={INK} stroke="none" />
      </g>
      <path d="M0 268Q200 252 420 266V330H0Z" fill="#5C2472" />
      <g {...line}>
        {[30, 82, 134, 186, 238, 290, 342, 394].map((x) => (
          <path key={x} d={`M${x} 286L${x - 8} 310`} stroke="#8A4C9E" strokeWidth="7" />
        ))}
        <path d="M-10 290H430M-10 305H430" fill="none" stroke="#FFD9C2" strokeWidth="4" />
      </g>
      <g className="mo-dolly">
        <g {...line}>
          <path d="M104 268L128 210L152 268Z" fill="#6A63B0" />
          <rect x="84" y="264" width="88" height="20" rx="6" fill={LEVEL_META.premium.accent} />
          <circle cx="102" cy="290" r="10" fill={PAPER} />
          <circle cx="154" cy="290" r="10" fill={PAPER} />
        </g>
        <g className="mo-crane" style={{ transformOrigin: "128px 208px" }} {...line}>
          <path d="M66 244L342 88" fill="none" strokeWidth="17" />
          <path d="M66 244L342 88" fill="none" stroke="#FFC234" strokeWidth="9" />
          <rect x="44" y="230" width="38" height="32" rx="6" fill="#6A63B0" />
          <path d="M342 88V104" fill="none" strokeWidth="7" />
          <rect x="318" y="104" width="54" height="34" rx="8" fill="#EF4B5F" />
          <path d="M318 112L298 104V138L318 130Z" fill="#6A63B0" />
          <circle cx="345" cy="121" r="8" fill={PAPER} />
          <circle cx="128" cy="208" r="9" fill={PAPER} />
        </g>
      </g>
    </>
  );
}

function Ultima() {
  const hung: Array<[number, number, number]> = [
    [46, 84, 13],
    [96, 48, 9],
    [150, 104, 10],
    [262, 40, 10],
    [388, 132, 12],
  ];
  const dust: Array<[number, number, number]> = [
    [24, 150, 2], [70, 126, 1.6], [124, 22, 2], [178, 60, 1.6], [214, 18, 2.2], [244, 106, 1.5], [288, 150, 2], [330, 24, 1.8], [372, 54, 1.5], [402, 92, 2], [18, 34, 1.6], [106, 176, 1.8], [300, 82, 1.4],
  ];
  return (
    <>
      {dust.map(([x, y, r], i) => (
        <circle key={i} className="mo-twinkle" style={{ animationDelay: `${(i % 5) * -0.6}s` }} cx={x} cy={y} r={r} fill="#fff" />
      ))}
      <g className="mo-planet" style={{ transformOrigin: "332px 96px" }} {...line}>
        <path d="M270 116C250 134 268 142 316 122" fill="none" stroke="#FFC234" strokeWidth="8" />
        <circle cx="332" cy="96" r="44" fill="#F2785C" />
        <path d="M352 57A44 44 0 0 1 316 137C350 128 366 92 352 57Z" fill={INK} opacity="0.22" stroke="none" />
        <path d="M296 84Q320 76 346 84M294 104Q318 98 338 106" fill="none" stroke="#FFC9A8" strokeWidth="5" />
        <path d="M272 120C300 132 392 96 394 74C395 64 380 64 366 68" fill="none" strokeWidth="13" />
        <path d="M272 120C300 132 392 96 394 74C395 64 380 64 366 68" fill="none" stroke="#FFC234" strokeWidth="6" />
      </g>
      {hung.map(([x, y, r], i) => (
        <g key={x} className="mo-hang" style={{ transformOrigin: `${x}px 0px`, animationDelay: `${i * -0.9}s` }}>
          <path d={`M${x} 0V${y - r}`} stroke="#fff" strokeOpacity="0.5" strokeWidth="1.6" />
          <StarShape cx={x} cy={y} r={r} stroke={1.8} />
        </g>
      ))}
      <path className="mo-beam mo-beam-a" style={{ transformOrigin: "40px 300px" }} d="M40 300L150 20H226Z" fill="#fff" opacity="0.14" />
      <path className="mo-beam mo-beam-b" style={{ transformOrigin: "384px 300px" }} d="M384 300L190 20H266Z" fill="#fff" opacity="0.14" />
      <path d="M0 266Q120 232 226 256T420 250V330H0Z" fill="#6E5FC4" />
      <path d="M0 288Q190 262 420 282V330H0Z" fill="#453A93" />
      {[[70, 278, 20], [326, 272, 26], [270, 300, 14], [142, 306, 16]].map(([x, y, r]) => (
        <ellipse key={x} cx={x} cy={y} rx={r} ry={r * 0.34} fill="#332A78" />
      ))}
      <g className="mo-hover">
        <g transform="translate(76 60) scale(2.1)">
          <RocketShape />
        </g>
      </g>
      <g {...line}>
        <path d="M22 312L34 288H54L62 312Z" fill="#6A63B0" />
        <circle cx="42" cy="286" r="12" fill="#FFF3C4" />
        <path d="M362 312L370 288H390L402 312Z" fill="#6A63B0" />
        <circle cx="381" cy="286" r="12" fill="#FFF3C4" />
      </g>
    </>
  );
}

const SCENES: Record<InternStage, () => ReactNode> = { econom: Econom, base: Base, premium: Premium, ultima: Ultima };

/** Афиша уровня — та же декорация, что на острове. */
export function PosterArt({ stage, className }: { stage: InternStage; className?: string }) {
  const id = "sky" + useId().replace(/\W/g, "");
  const [a, b, c] = LEVEL_META[stage].sky;
  const Scene = SCENES[stage];
  return (
    <svg viewBox="0 0 420 326" preserveAspectRatio="xMidYMax slice" className={className} aria-hidden focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="0.55" stopColor={b} />
          <stop offset="0.85" stopColor={c} />
        </linearGradient>
      </defs>
      <rect x="-200" y="-200" width="820" height="530" fill={`url(#${id})`} />
      <Scene />
    </svg>
  );
}

/** Складное кресло режиссёра. Спинка пустая: звание «вышивает» HTML поверх, иначе длинное не перенести. */
export function DirectorChair({ fabric, deep }: { fabric: string; deep: string }) {
  return (
    <svg viewBox="0 0 360 300" className="mo-chair-svg" aria-hidden focusable="false">
      <ellipse cx="180" cy="286" rx="150" ry="12" fill={INK} opacity="0.35" />
      <g stroke={INK} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M84 178L264 280M276 178L96 280" fill="none" strokeWidth="17" />
        <path d="M84 178L264 280M276 178L96 280" fill="none" stroke="#E9B376" strokeWidth="8" />
        <rect x="70" y="272" width="60" height="13" rx="6" fill="#E9B376" />
        <rect x="230" y="272" width="60" height="13" rx="6" fill="#E9B376" />
        <rect x="58" y="24" width="15" height="160" rx="7" fill="#E9B376" />
        <rect x="287" y="24" width="15" height="160" rx="7" fill="#E9B376" />
        <path d="M66 166H294L282 190H78Z" fill={deep} />
        <rect x="40" y="136" width="52" height="15" rx="7" fill="#E9B376" />
        <rect x="268" y="136" width="52" height="15" rx="7" fill="#E9B376" />
        <path d="M46 34Q180 46 314 34V112Q180 124 46 112Z" fill={fabric} />
        <path d="M288 37.5L314 34V112L288 115.5Z" fill={deep} stroke="none" opacity="0.6" />
        <path d="M56 45Q180 56 304 45M56 103Q180 114 304 103" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="2.5" strokeDasharray="7 7" />
        <path d="M46 34Q180 46 314 34V112Q180 124 46 112Z" fill="none" />
      </g>
    </svg>
  );
}

/** Ламбрекен занавеса: фестоны с золотой бахромой. */
export function Pelmet() {
  const folds = Array.from({ length: 12 }, (_, i) => i * 100);
  return (
    <svg viewBox="0 0 1200 120" preserveAspectRatio="none" className="mo-pelmet" aria-hidden focusable="false">
      {folds.map((x) => (
        <g key={x}>
          <path d={`M${x - 4} 0H${x + 104}V52Q${x + 50} 134 ${x - 4} 52Z`} fill="#FFC234" />
          <path d={`M${x - 4} 0H${x + 104}V42Q${x + 50} 122 ${x - 4} 42Z`} fill="#B51F3A" />
          <path d={`M${x + 20} 0Q${x + 24} 50 ${x + 50} 80Q${x + 44} 40 ${x + 42} 0Z`} fill="#D9324F" />
          <path d={`M${x + 78} 0Q${x + 80} 40 ${x + 62} 78Q${x + 96} 60 ${x + 100} 40V0Z`} fill="#8A1229" />
        </g>
      ))}
    </svg>
  );
}

/** Стойки с бархатным канатом вдоль красной дорожки (поле 860×230, дорожка — средние 760). */
export function CarpetRopes() {
  const posts: Array<[number, number, number]> = [
    [276, 46, 0.52],
    [196, 104, 0.76],
    [88, 184, 1.08],
  ];
  const side = (
    <g strokeLinejoin="round" strokeLinecap="round">
      {posts.slice(1).map(([x, y, k], i) => {
        const [px, py, pk] = posts[i];
        const a = { x: px, y: py - 74 * pk };
        const b = { x, y: y - 74 * k };
        const d = `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${Math.max(a.y, b.y) + 46 * k} ${b.x} ${b.y}`;
        return (
          <g key={x} fill="none">
            <path d={d} stroke={INK} strokeWidth={15 * k} />
            <path d={d} stroke="#D92B46" strokeWidth={8.5 * k} />
          </g>
        );
      })}
      {posts.map(([x, y, k]) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${k})`} stroke={INK} strokeWidth="4.5">
          <ellipse cx="0" cy="0" rx="24" ry="8" fill="#E79A12" />
          <rect x="-5.5" y="-80" width="11" height="80" rx="4" fill="#FFC234" />
          <circle cx="0" cy="-88" r="11" fill="#FFE7A3" />
        </g>
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 860 230" preserveAspectRatio="xMidYMax meet" className="mo-ropes" aria-hidden focusable="false">
      {side}
      <g transform="translate(860 0) scale(-1 1)">{side}</g>
    </svg>
  );
}
