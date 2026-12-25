import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useReducedMotion } from "framer-motion";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { useBackCloses } from "@/hooks/useBackCloses";
import { DEFAULT_HERO, HERO_ABOUT, HERO_COLORS, HERO_COLOR_HEX, HERO_KINDS, HERO_NAME, type HeroColor, type HeroKind, type InternHero } from "@/utils/internGame";
import { cn } from "@/utils/cn";
import { GameButton } from "./GameUi";
import { HeroFace } from "./HeroFace";
import { playGame } from "./gameSound";
import type { HeroStageHandle } from "./world/heroStage";
import "./moments.css";

const COLOR_NAME: Record<HeroColor, string> = {
  red: "Красный",
  blue: "Синий",
  yellow: "Жёлтый",
  mint: "Зелёный",
  violet: "Фиолетовый",
  orange: "Оранжевый",
};

export interface HeroPickerProps {
  value: InternHero | null;
  /** Ошибку показываем тостом, окно остаётся; удалось — закрываем сами через `onClose`. */
  onSave: (hero: InternHero) => Promise<void>;
  onClose: () => void;
  /** Первый выбор, а не смена героя: вместо крестика — «Выбрать потом». */
  first?: boolean;
}

/** Стрелки внутри радиогруппы: выбор едет вместе с фокусом, как у обычных радиокнопок. */
function arrowPick<T extends string>(e: KeyboardEvent<HTMLElement>, list: readonly T[], value: T, pick: (v: T) => void) {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  const to = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : step ? (list.indexOf(value) + step + list.length) % list.length : -1;
  if (to < 0) return;
  e.preventDefault();
  pick(list[to]);
  e.currentTarget.querySelector<HTMLElement>(`[data-value="${list[to]}"]`)?.focus({ preventScroll: true });
}

function BackCloses({ onBack }: { onBack: () => void }) {
  useBackCloses(onBack);
  return null;
}

/** «Выберите, кто пойдёт с вами на съёмку»: четыре живые модели на подиумах и шесть цветов. */
export function HeroPicker({ value, onSave, onClose, first = false }: HeroPickerProps) {
  const [hero, setHero] = useState<InternHero>(value ?? DEFAULT_HERO);
  const [saving, setSaving] = useState(false);
  /** Модели уже нарисованы; до этого (и без WebGL) на подиумах — рисованные лица. */
  const [live, setLive] = useState(false);
  const still = Boolean(useReducedMotion());

  const stageBox = useRef<HTMLDivElement>(null);
  const views = useRef(new Map<HeroKind, HTMLElement>());
  const stage = useRef<HeroStageHandle | null>(null);
  const look = useRef(hero);
  look.current = hero;
  const cameFrom = useRef<Element | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    let gone = false;
    const drop = () => {
      stage.current?.dispose();
      stage.current = null;
    };
    import("./world/heroStage")
      .then(({ createHeroStage }) => {
        const host = stageBox.current;
        if (gone || !host) return;
        const cells = HERO_KINDS.flatMap((kind) => {
          const el = views.current.get(kind);
          return el ? [{ kind, el }] : [];
        });
        stage.current = createHeroStage(host, cells, look.current, {
          reducedMotion: still,
          onReady: () => !gone && setLive(true),
          onFail: () => {
            if (gone) return;
            setLive(false);
            // Не из самого создания: ручка ещё не присвоена.
            window.setTimeout(drop, 0);
          },
        });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      alive.current = false;
      drop();
    };
  }, [still]);

  useEffect(() => {
    stage.current?.setLook(hero);
  }, [hero]);

  const pickKind = (kind: HeroKind) => {
    if (kind === hero.kind) return;
    playGame("step");
    setHero((h) => ({ ...h, kind }));
  };
  const pickColor = (color: HeroColor) => {
    if (color === hero.color) return;
    playGame("click");
    setHero((h) => ({ ...h, color }));
  };

  const close = () => {
    if (!saving) onClose();
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(hero);
      playGame("right");
      if (alive.current) onClose();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Не удалось сохранить героя");
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="hp-overlay" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="hp-window ig-root ig-panel"
          style={{ "--hero": HERO_COLOR_HEX[hero.color] } as CSSProperties}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cameFrom.current = document.activeElement;
            stageBox.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const el = cameFrom.current;
            if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true });
          }}
          // Касание мимо окна выбор не теряет: закрыть можно крестиком, Esc или «Выбрать потом».
          onInteractOutside={(e) => e.preventDefault()}
        >
          <BackCloses onBack={close} />
          <header className="flex flex-none items-center gap-3 px-4 py-3.5 sm:px-6 sm:py-5 [@media(max-height:480px)]:py-1.5">
            <DialogPrimitive.Title asChild>
              <h2 className="mo-title min-w-0 flex-1 text-[19px] sm:text-[27px] [@media(max-height:480px)]:text-[19px]">Выберите, кто пойдёт с вами на съёмку</h2>
            </DialogPrimitive.Title>
            {first ? null : (
              <button
                type="button"
                onClick={close}
                aria-label="Закрыть"
                className="grid h-11 w-11 flex-none place-items-center rounded-[14px] border-2 border-[#221f3d] bg-white text-[#221f3d] hover:bg-secondary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#221f3d]"
              >
                <X className="h-5 w-5" strokeWidth={2.6} aria-hidden />
              </button>
            )}
          </header>

          <div className="hp-stage">
            <div ref={stageBox} className="relative">
              <div className="hp-grid" role="radiogroup" aria-label="Герой" onKeyDown={(e) => arrowPick(e, HERO_KINDS, hero.kind, pickKind)}>
                {HERO_KINDS.map((kind) => {
                  const on = kind === hero.kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={`${HERO_NAME[kind]}, ${HERO_ABOUT[kind]}`}
                      data-value={kind}
                      tabIndex={on ? 0 : -1}
                      onClick={() => pickKind(kind)}
                      className="hp-cell"
                    >
                      <span
                        className="hp-view"
                        ref={(el) => {
                          if (el) views.current.set(kind, el);
                          else views.current.delete(kind);
                        }}
                      >
                        <span className="hp-beam" aria-hidden />
                        <span className={cn("hp-face", live && "opacity-0")} aria-hidden>
                          <HeroFace hero={{ kind, color: hero.color }} size={112} />
                        </span>
                      </span>
                      <span className="ig-display block text-[17px] font-bold leading-tight sm:text-[21px]">{HERO_NAME[kind]}</span>
                      <span className="mt-1 block text-[14px] leading-tight text-[#dcd7f7] sm:text-[15px]">{HERO_ABOUT[kind]}</span>
                      {on ? (
                        <span className="hp-check ig-pop" aria-hidden>
                          <Check className="h-4 w-4" strokeWidth={3.4} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <footer className="flex flex-none flex-col items-center gap-4 px-4 pb-6 pt-5 sm:flex-row sm:justify-between sm:px-6 [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:flex-nowrap [@media(max-height:480px)]:justify-between [@media(max-height:480px)]:gap-2 [@media(max-height:480px)]:pb-3 [@media(max-height:480px)]:pt-2">
            <div role="radiogroup" aria-label="Цвет героя" className="flex gap-2 sm:gap-2.5 [@media(max-height:480px)]:gap-1.5" onKeyDown={(e) => arrowPick(e, HERO_COLORS, hero.color, pickColor)}>
              {HERO_COLORS.map((color) => {
                const on = color === hero.color;
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={COLOR_NAME[color]}
                    title={COLOR_NAME[color]}
                    data-value={color}
                    tabIndex={on ? 0 : -1}
                    onClick={() => pickColor(color)}
                    className="hp-gel grid place-items-center"
                    style={{ background: HERO_COLOR_HEX[color] }}
                  >
                    {on ? <Check className="h-6 w-6 text-[#221f3d]" strokeWidth={3.6} aria-hidden /> : null}
                  </button>
                );
              })}
            </div>
            <div className="flex w-full flex-wrap items-center justify-end gap-3 sm:w-auto [@media(max-height:480px)]:flex-nowrap [@media(max-height:480px)]:gap-1">
              {first ? (
                <button type="button" onClick={close} className="min-h-[44px] flex-1 rounded-xl px-3 text-[15px] font-semibold underline decoration-2 underline-offset-4 hover:text-muted-foreground sm:flex-none">
                  Выбрать потом
                </button>
              ) : null}
              <GameButton size="lg" onClick={() => void save()} disabled={saving} aria-busy={saving} className="flex-1 whitespace-nowrap sm:min-w-[210px] sm:flex-none [@media(max-height:480px)]:min-w-0">
                {saving ? "Сохраняем…" : first ? "На съёмку" : "Сохранить"}
              </GameButton>
            </div>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
