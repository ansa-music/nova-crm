import { HERO_COLOR_HEX, HERO_NAME, type InternHero } from "@/utils/internGame";

/** Лицо героя для шапки, списков и карточки у ответственного (в мире герой — 3D). */
export function HeroFace({ hero, size = 40, className }: { hero: InternHero; size?: number; className?: string }) {
  const c = HERO_COLOR_HEX[hero.color];
  const ink = "#221f3d";
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={className} role="img" aria-label={HERO_NAME[hero.kind]}>
      <rect x="1" y="1" width="46" height="46" rx="14" fill={c} fillOpacity="0.22" />
      {hero.kind === "robot" ? (
        <g>
          <rect x="8" y="15" width="32" height="22" rx="7" fill={c} stroke={ink} strokeWidth="2" />
          <rect x="28" y="9" width="9" height="7" rx="2.5" fill={c} stroke={ink} strokeWidth="2" />
          <circle cx="22" cy="26" r="8.5" fill="#fff" stroke={ink} strokeWidth="2" />
          <circle cx="23" cy="26" r="4.8" fill={ink} />
          <circle cx="25" cy="24" r="1.6" fill="#fff" />
          <circle cx="35" cy="21" r="1.8" fill="#fff" />
        </g>
      ) : hero.kind === "clapper" ? (
        <g>
          <rect x="9" y="20" width="30" height="19" rx="4" fill={c} stroke={ink} strokeWidth="2" />
          <g transform="rotate(-14 10 18)">
            <rect x="9" y="11" width="30" height="7" rx="2" fill="#fff" stroke={ink} strokeWidth="2" />
            <path d="M14 11l4 7M22 11l4 7M30 11l4 7" stroke={ink} strokeWidth="3" />
          </g>
          <circle cx="19" cy="28" r="2.6" fill={ink} />
          <circle cx="29" cy="28" r="2.6" fill={ink} />
          <path d="M20 33.5q4 3 8 0" stroke={ink} strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
      ) : hero.kind === "lamp" ? (
        <g>
          <path d="M24 34v6M17 42l7-4 7 4" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M11 9l-4 8M37 9l4 8" stroke={ink} strokeWidth="2.4" strokeLinecap="round" />
          <rect x="11" y="9" width="26" height="25" rx="9" fill={c} stroke={ink} strokeWidth="2" />
          <circle cx="24" cy="21.5" r="9" fill="#fff6d2" stroke={ink} strokeWidth="2" />
          <circle cx="20.5" cy="20.5" r="2" fill={ink} />
          <circle cx="27.5" cy="20.5" r="2" fill={ink} />
          <path d="M20.5 25q3.5 2.6 7 0" stroke={ink} strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
      ) : (
        <g>
          <path d="M12 25a12 12 0 0 0 24 0M24 37v5M17 42h14" stroke={ink} strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <rect x="15" y="6" width="18" height="28" rx="9" fill={c} stroke={ink} strokeWidth="2" />
          <path d="M15 14h18" stroke={ink} strokeWidth="2" />
          <circle cx="20.5" cy="21" r="2.2" fill={ink} />
          <circle cx="27.5" cy="21" r="2.2" fill={ink} />
          <path d="M20.5 26q3.5 2.6 7 0" stroke={ink} strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}
