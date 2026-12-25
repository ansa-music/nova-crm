import { HeroFace } from "@/components/interns/game/HeroFace";
import type { InternHero } from "@/utils/internGame";

/** Герой на белой подложке: контур у него тёмный, на тёмной теме иначе пропадает. */
export function HeroBadge({ hero, size }: { hero: InternHero; size: number }) {
  return (
    <span className="inline-flex shrink-0 bg-white" style={{ borderRadius: size * 0.3 }}>
      <HeroFace hero={hero} size={size} />
    </span>
  );
}
