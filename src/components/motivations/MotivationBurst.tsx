import { useEffect, useMemo, useRef, type CSSProperties } from "react";

/**
 * Короткий праздничный «хлопок» после записи мотивашки: 22 кусочка конфетти
 * на CSS (без библиотек), ~1,1 с, потом компонент снимается. При
 * prefers-reduced-motion конфетти нет — вместо него мягкая вспышка без
 * движения (index.css, `.motiv-burst`).
 */
export function MotivationBurst({ onDone }: { onDone: () => void }) {
  // Таймер один на показ: новая стрелка onDone при перерендере его не перезапускает.
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => doneRef.current(), 1300);
    return () => clearTimeout(t);
  }, []);

  const pieces = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => {
        const angle = (i / 22) * Math.PI * 2 + Math.random() * 0.3;
        const dist = 90 + Math.random() * 120;
        return {
          i,
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist - 60,
          r: Math.round(Math.random() * 540 - 270),
          hue: i % 4,
          delay: Math.round(Math.random() * 90),
        };
      }),
    []
  );

  return (
    <div className="motiv-burst pointer-events-none fixed inset-0 z-[400] flex items-center justify-center" aria-hidden>
      <div className="motiv-burst-flash" />
      {pieces.map((p) => (
        <span
          key={p.i}
          className="motiv-confetti"
          data-hue={p.hue}
          style={
            {
              "--dx": `${p.x}px`,
              "--dy": `${p.y}px`,
              "--rot": `${p.r}deg`,
              animationDelay: `${p.delay}ms`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
