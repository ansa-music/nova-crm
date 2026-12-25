import type { ReactNode } from "react";
import type { InternAwardIcon } from "@/utils/internGame";

/**
 * Рисованные награды и значки достижений: те же толстые чернильные контуры и
 * плоские тени, что у `HeroFace`. Подпись всегда стоит рядом, поэтому сами
 * рисунки для экранного диктора скрыты.
 */

const INK = "#221f3d";
const GOLD = "#FFC234";
const GOLD_DEEP = "#E79A12";
const GOLD_LIGHT = "#FFE7A3";

function starPoints(cx: number, cy: number, outer: number, inner: number): string {
  return Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  }).join(" ");
}

/** Правая грань каждого луча — темнее: звезда читается объёмной. */
function starFacets(cx: number, cy: number, outer: number, inner: number): string {
  return Array.from({ length: 5 }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    const b = a + Math.PI / 5;
    const p = (r: number, t: number) => `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`;
    return `M${cx} ${cy}L${p(outer, a)}L${p(inner, b)}Z`;
  }).join("");
}

/** Звезда с гранями — и у награды, и в сцене «Дубль принят». */
export function StarShape({ cx, cy, r, stroke = 3.5 }: { cx: number; cy: number; r: number; stroke?: number }) {
  const inner = r * 0.48;
  return (
    <g strokeLinejoin="round">
      <polygon points={starPoints(cx, cy, r, inner)} fill={GOLD} stroke={INK} strokeWidth={stroke * 2} />
      <polygon points={starPoints(cx, cy, r, inner)} fill={GOLD} />
      <path d={starFacets(cx, cy, r, inner)} fill={GOLD_DEEP} />
      <path
        d={`M${cx - r * 0.08} ${cy - r * 0.72}L${cx - r * 0.26} ${cy - r * 0.34}L${cx - r * 0.6} ${cy - r * 0.27}`}
        fill="none"
        stroke={GOLD_LIGHT}
        strokeWidth={r * 0.1}
        strokeLinecap="round"
      />
    </g>
  );
}

/** Картонная ракета: награда, афиша «Ультимы». Рисуется в поле 120×96, центр по x — 60. */
export function RocketShape({ flame = true }: { flame?: boolean }) {
  return (
    <g stroke={INK} strokeWidth="3.5" strokeLinejoin="round">
      {flame ? (
        <g className="mo-flame">
          <path d="M51 74C47 84 54 88 60 98C66 88 73 84 69 74Z" fill="#FF8A3D" />
          <path d="M56 75C54.5 82 58 84 60 89C62 84 65.5 82 64 75Z" fill="#FFE08A" stroke="none" />
        </g>
      ) : null}
      <path d="M45 46L28 66V82L46 71Z" fill="#EF4B5F" />
      <path d="M75 46L92 66V82L74 71Z" fill="#C93248" />
      <path d="M60 5C77 17 82 40 76 69H44C38 40 43 17 60 5Z" fill="#FFFDF6" />
      <path d="M66 11C78 24 80 44 75.5 67.3H67C72 46 72 26 66 11Z" fill="#DAD6EE" stroke="none" />
      <path d="M60 5C68 10.6 73.5 18.6 76.2 28H43.8C46.5 18.6 52 10.6 60 5Z" fill="#EF4B5F" />
      <circle cx="60" cy="43" r="9" fill="#7CC4F2" />
      <path d="M55 42A6 6 0 0 1 60 37.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="49" y="67" width="22" height="8" rx="2.5" fill="#6A63B0" />
    </g>
  );
}

function Plinth() {
  return (
    <g stroke={INK} strokeWidth="3.5" strokeLinejoin="round">
      <path d="M33 104H87L92 117H28Z" fill="#4B4690" />
      <rect x="38" y="95" width="44" height="10" rx="3" fill="#6A63B0" />
      <rect x="50" y="107.5" width="20" height="5.5" rx="1.5" fill={GOLD} stroke="none" />
    </g>
  );
}

const FIGURE: Record<InternAwardIcon, ReactNode> = {
  star: (
    <g>
      <path d="M53 74H67L71 96H49Z" fill={GOLD_DEEP} stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
      <StarShape cx={60} cy={45} r={41} stroke={3.5} />
    </g>
  ),
  trophy: (
    <g strokeLinejoin="round" strokeLinecap="round">
      <path d="M36 22H19C17 42 27 53 42 54M84 22H101C103 42 93 53 78 54" fill="none" stroke={INK} strokeWidth="13" />
      <path d="M36 22H19C17 42 27 53 42 54M84 22H101C103 42 93 53 78 54" fill="none" stroke={GOLD_DEEP} strokeWidth="6" />
      <path d="M53 66H67L70 88H50Z" fill={GOLD_DEEP} stroke={INK} strokeWidth="3.5" />
      <rect x="43" y="85" width="34" height="11" rx="3.5" fill={GOLD} stroke={INK} strokeWidth="3.5" />
      <path d="M32 9H88V31C88 56 76 70 60 70C44 70 32 56 32 31Z" fill={GOLD} stroke={INK} strokeWidth="3.5" />
      <path d="M74 11H86V31C86 53 76 66 63 68C72 58 75 44 74 11Z" fill={GOLD_DEEP} />
      <path d="M40.5 18V33C40.5 41 42 47 45 52" fill="none" stroke={GOLD_LIGHT} strokeWidth="5" />
      <polygon points={starPoints(59, 36, 13, 6)} fill="#FFF7DC" stroke={INK} strokeWidth="2.6" />
      <rect x="28" y="5" width="64" height="9" rx="4.5" fill={GOLD} stroke={INK} strokeWidth="3.5" />
    </g>
  ),
  rocket: <RocketShape />,
  flame: (
    <g strokeLinejoin="round">
      <path
        d="M62 4C66 24 91 36 91 63C91 84 77 96 60 96C43 96 29 84 29 64C29 49 38 42 40 28C49 32 53 39 53 47C60 37 64 21 62 4Z"
        fill="#FF7A3D"
        stroke={INK}
        strokeWidth="3.5"
      />
      <path d="M66 14C70 31 89 40 89 63C89 82 77 93 63 94C78 84 82 70 76 55C72 45 66 34 66 14Z" fill="#E2502B" />
      <path d="M61 45C64 56 77 60 77 75C77 87 69 94 60 94C51 94 43 87 43 76C43 67 50 64 52 55C57 58 58 62 59 66C62 60 62 53 61 45Z" fill={GOLD} />
      <path d="M61 68C63 74 68 76 68 83C68 90 64 94 60 94C55 94 51 90 51 84C51 79 55 78 56 73C59 75 60 77 60 79C61 76 61.5 72 61 68Z" fill="#FFF3C4" />
    </g>
  ),
  heart: (
    <g strokeLinejoin="round">
      <path d="M53 78H67L71 96H49Z" fill={GOLD} stroke={INK} strokeWidth="3.5" />
      <path d="M60 86C21 60 13 42 19 25C25 8 49 7 60 26C71 7 95 8 101 25C107 42 99 60 60 86Z" fill="#EF4B5F" stroke={INK} strokeWidth="3.5" />
      <path d="M99 26C105 42 97 58 62 83C80 63 87 45 82 15C90 15 96.5 19 99 26Z" fill="#C93248" />
      <path d="M26 38C24 29 29 21 38 20" fill="none" stroke="#FFC9D0" strokeWidth="6" strokeLinecap="round" />
    </g>
  ),
  bolt: (
    <g strokeLinejoin="round">
      <circle cx="60" cy="50" r="42" fill="#3E8BF2" stroke={INK} strokeWidth="3.5" />
      <path d="M60 9.8A40.2 40.2 0 0 1 60 90.2A52 52 0 0 0 60 9.8Z" fill="#2867C9" />
      <path d="M26 39A36 36 0 0 1 41 19.5" fill="none" stroke="#B9D8FF" strokeWidth="5" strokeLinecap="round" />
      <path d="M71 2L29 55H54L46 97L93 40H66Z" fill={GOLD} stroke={INK} strokeWidth="3.5" />
      <path d="M66 40H93L48 94L59 52H54L68 40Z" fill={GOLD_DEEP} />
      <path d="M62 18L43 44" stroke={GOLD_LIGHT} strokeWidth="4.5" strokeLinecap="round" />
    </g>
  ),
  crown: (
    <g strokeLinejoin="round">
      <path d="M17 32L38 52L60 14L82 52L103 32L95 90H25Z" fill={GOLD} stroke={INK} strokeWidth="3.5" />
      <path d="M103 32L95 90H72C80 76 82 66 82 52Z" fill={GOLD_DEEP} />
      <path d="M28 58L31 76" stroke={GOLD_LIGHT} strokeWidth="5" strokeLinecap="round" />
      <rect x="22" y="78" width="76" height="17" rx="5" fill="#8A5BE8" stroke={INK} strokeWidth="3.5" />
      <circle cx="40" cy="86.5" r="3.6" fill="#fff" />
      <path d="M60 80.5L66 86.5L60 92.5L54 86.5Z" fill={GOLD} />
      <circle cx="80" cy="86.5" r="3.6" fill="#fff" />
      <circle cx="17" cy="29" r="7" fill="#3E8BF2" stroke={INK} strokeWidth="3.5" />
      <circle cx="60" cy="12" r="8" fill="#EF4B5F" stroke={INK} strokeWidth="3.5" />
      <circle cx="103" cy="29" r="7" fill="#2BB98B" stroke={INK} strokeWidth="3.5" />
    </g>
  ),
  diamond: (
    <g strokeLinejoin="round">
      <path d="M50 80H70L74 96H46Z" fill={GOLD} stroke={INK} strokeWidth="3.5" />
      <path d="M33 13H87L108 40L60 92L12 40Z" fill="#6FD0F5" stroke={INK} strokeWidth="3.5" />
      <path d="M33 14.5L43 40H14.5ZM60 14.5L77 40H43Z" fill="#C9F0FF" />
      <path d="M87 14.5L77 40L60 14.5ZM43 40L60 89L15 41Z" fill="#9BE1FA" />
      <path d="M77 40L105.5 41L60 90Z" fill="#2F9BD6" />
      <path d="M87 14.5L105.5 39.5H77Z" fill="#4FBBE8" />
      <path d="M14 40H106M33 14L43 40L60 14L77 40L87 14M43 40L60 90L77 40" fill="none" stroke={INK} strokeWidth="2" strokeOpacity="0.55" />
      <path d="M27 31L34 21" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
    </g>
  ),
};

/** Награда ответственного: фигурка на подставке. */
export function AwardArt({ icon, size = 48, className }: { icon: InternAwardIcon; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className={className} aria-hidden focusable="false">
      <Plinth />
      {FIGURE[icon] ?? FIGURE.star}
    </svg>
  );
}

// ---------------------------------------------------------------------
// Достижения: значок-бобина. Не получено — пустой контур без цвета.
// ---------------------------------------------------------------------

interface Badge {
  color: string;
  deep: string;
  /** Рисунок в поле 24..96; `ink` и `fill` приходят цветами состояния. */
  draw: (ink: string, fill: string, pop: string) => ReactNode;
}

const BADGES: Record<string, Badge> = {
  "first-take": {
    color: "#EF4B5F",
    deep: "#B92B40",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round">
        <rect x="38" y="55" width="44" height="28" rx="4" fill={fill} />
        <g transform="rotate(-16 39 52)">
          <rect x="38" y="42" width="44" height="10" rx="2.5" fill={pop} />
          <path d="M47 42L53 52M59 42L65 52M71 42L77 52" fill="none" />
        </g>
        <path d="M56 63.5V75L66 69.2Z" fill={ink} stroke="none" />
      </g>
    ),
  },
  "one-take": {
    color: "#2BB98B",
    deep: "#157A5A",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <rect x="35" y="42" width="50" height="36" rx="5" fill={fill} />
        <path d="M43 42V78M77 42V78" fill="none" />
        <path d="M50 60L57.5 67.5L71 52.5" fill="none" stroke={ink} strokeWidth="11" />
        <path d="M50 60L57.5 67.5L71 52.5" fill="none" stroke={pop} strokeWidth="5" />
      </g>
    ),
  },
  ten: {
    color: GOLD,
    deep: "#B97700",
    draw: (ink, fill) => (
      <text
        x="59"
        y="72"
        textAnchor="middle"
        fontSize="34"
        fontWeight="800"
        letterSpacing="-2"
        fill={fill}
        stroke={ink}
        strokeWidth="6"
        paintOrder="stroke"
        strokeLinejoin="round"
        style={{ fontFamily: "var(--game-display, 'Unbounded', 'Inter', sans-serif)" }}
      >
        10
      </text>
    ),
  },
  fast: {
    color: "#FF8A3D",
    deep: "#C05410",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M54 36H66M60 36V42M78 45L82 49" fill="none" />
        <circle cx="60" cy="63" r="21" fill={fill} />
        <path d="M60 63L60 42A21 21 0 0 1 81 63Z" fill={pop} />
        <path d="M60 63L69 54" fill="none" strokeWidth="4" />
        <circle cx="60" cy="63" r="2.6" fill={ink} />
      </g>
    ),
  },
  comeback: {
    color: "#3E8BF2",
    deep: "#1F5BB5",
    draw: (ink, fill, pop) => (
      <g strokeLinejoin="round" strokeLinecap="round">
        <path d="M41 60A19 19 0 1 0 48 45" fill="none" stroke={ink} strokeWidth="12" />
        <path d="M41 60A19 19 0 1 0 48 45" fill="none" stroke={fill} strokeWidth="5" />
        <path d="M54 34L39 43L52 55Z" fill={fill} stroke={ink} strokeWidth="3.5" />
        <path d="M56 53V68L68 60.5Z" fill={pop} stroke={ink} strokeWidth="3" />
      </g>
    ),
  },
  scholar: {
    color: "#8A5BE8",
    deep: "#5A32B0",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M44 57V70C50 77 70 77 76 70V57" fill={pop} />
        <path d="M60 38L88 51L60 64L32 51Z" fill={fill} />
        <path d="M60 51L82 56V69" fill="none" stroke={ink} />
        <circle cx="82" cy="72" r="3.6" fill={pop} />
      </g>
    ),
  },
  sharp: {
    color: "#E0509A",
    deep: "#A02A68",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <circle cx="58" cy="62" r="22" fill={fill} />
        <circle cx="58" cy="62" r="13" fill={pop} />
        <circle cx="58" cy="62" r="4.5" fill={fill} />
        <path d="M58 62L80 40" fill="none" strokeWidth="4" />
        <path d="M76 44L77 35L85 28L86 34L92 35L85 43Z" fill={pop} strokeWidth="3" />
      </g>
    ),
  },
  halfway: {
    color: "#2FA6C9",
    deep: "#14708C",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M30 82L54 49L66 65L73 57L91 82Z" fill={fill} />
        <path d="M54 49V30" fill="none" />
        <path d="M54 30L73 36L54 43Z" fill={pop} />
        <path d="M47 59L54 64L60 57" fill="none" strokeWidth="3" />
      </g>
    ),
  },
  "all-levels": {
    color: "#5B57C9",
    deep: "#38348F",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M60 83H90" fill="none" strokeWidth="10" />
        <path d="M60 83H89" fill="none" stroke={pop} strokeWidth="4" />
        <circle cx="58" cy="60" r="25" fill={fill} />
        {[0, 90, 180, 270].map((a) => (
          <circle key={a} cx={58 + 13 * Math.cos(((a + 45) * Math.PI) / 180)} cy={60 + 13 * Math.sin(((a + 45) * Math.PI) / 180)} r="5.6" fill={pop} strokeWidth="3" />
        ))}
        <circle cx="58" cy="60" r="2.6" fill={ink} />
      </g>
    ),
  },
  team: {
    color: "#D92B46",
    deep: "#97162C",
    draw: (ink, fill, pop) => (
      <g stroke={ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M29 79C29 67 35 62 42 62S55 67 55 79ZM65 79C65 67 71 62 78 62S91 67 91 79Z" fill={fill} />
        <circle cx="42" cy="53" r="8" fill={fill} />
        <circle cx="78" cy="53" r="8" fill={fill} />
        <path d="M43 85C43 70 50 64 60 64S77 70 77 85Z" fill={pop} />
        <circle cx="60" cy="50" r="10.5" fill={pop} />
        <path d="M56 51.5Q60 55.5 64 51.5" fill="none" strokeWidth="2.6" />
      </g>
    ),
  },
};

const HOLES = Array.from({ length: 12 }, (_, i) => {
  const a = (i * Math.PI) / 6 + Math.PI / 12;
  return { x: 60 + 48 * Math.cos(a), y: 60 + 48 * Math.sin(a), turn: (i * 30 + 15 + 90).toFixed(0) };
});

/** Значок достижения. `id` — из `achievementsOf`; незнакомый рисуется как «Первый дубль». */
export function AchievementArt({ id, got, size = 48, className }: { id: string; got: boolean; size?: number; className?: string }) {
  const b = BADGES[id] ?? BADGES["first-take"];
  const ink = got ? INK : "#8F8AB6";
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className={className} aria-hidden focusable="false">
      {got ? (
        <>
          <circle cx="60" cy="62.5" r="55" fill={INK} />
          <circle cx="60" cy="59" r="55" fill={b.color} stroke={INK} strokeWidth="3.5" />
          <path d="M60 114A55 55 0 0 0 115 59A62 62 0 0 1 60 114Z" fill={b.deep} opacity="0.55" />
        </>
      ) : (
        <circle cx="60" cy="59" r="55" fill="#EFEDF8" stroke="#B9B4D8" strokeWidth="3.5" strokeDasharray="7 6" strokeLinecap="round" />
      )}
      {HOLES.map((h) => (
        <rect
          key={h.turn}
          x={h.x - 3.6}
          y={h.y - 1 - 2.6}
          width="7.2"
          height="5.2"
          rx="1.8"
          transform={`rotate(${h.turn} ${h.x.toFixed(2)} ${(h.y - 1).toFixed(2)})`}
          fill={got ? "#FFFDF6" : "#fff"}
          stroke={got ? "none" : "#CFCBE6"}
          strokeWidth="1.5"
        />
      ))}
      <circle cx="60" cy="59" r="39" fill={got ? "#FFFDF6" : "#F8F7FD"} stroke={ink} strokeWidth={got ? 3.5 : 2.5} />
      <g transform="translate(0 -1)">{b.draw(ink, got ? b.color : "#E4E1F2", got ? (b.color === GOLD ? "#fff" : GOLD) : "#F8F7FD")}</g>
      {got ? <path d="M24 45A39 39 0 0 1 41 25.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity="0.75" /> : null}
    </svg>
  );
}
