import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronRight, Eye, HelpCircle, LogOut, RefreshCw, Volume2, VolumeX, X } from "lucide-react";
import { XpBar } from "@/components/interns/game/GameUi";
import { HeroFace } from "@/components/interns/game/HeroFace";
import { useGameSound } from "@/components/interns/game/gameSound";
import type { InternSeat } from "@/services/internService";
import type { InternHero, InternRank } from "@/utils/internGame";
import { cn } from "@/utils/cn";

/** Верх игры: слева — кто вы и сколько опыта, справа — звук, помощь, выход. */

export function HudButton({ label, wide, onClick, pressed, children }: { label: string; /** Подпись словом на широком экране. */ wide?: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className="inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-[14px] border-2 border-[color:var(--game-ink)] bg-white px-2.5 text-[13.5px] font-semibold text-[color:var(--game-ink)] shadow-[0_3px_0_rgb(34_31_61/0.9)] transition-transform hover:bg-[hsl(246_60%_96%)] active:translate-y-[2px] active:shadow-[0_1px_0_rgb(34_31_61/0.9)] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none"
    >
      {children}
      {wide ? <span className="hidden lg:inline">{wide}</span> : null}
    </button>
  );
}

/** «+180 опыта» у полосы — чтобы было видно, за что она выросла. */
function XpGain({ xp }: { xp: number }) {
  const prev = useRef(xp);
  const [gain, setGain] = useState<{ n: number; id: number } | null>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const diff = xp - prev.current;
    prev.current = xp;
    if (diff <= 0) return;
    const id = Date.now();
    setGain({ n: diff, id });
    const t = window.setTimeout(() => setGain((g) => (g?.id === id ? null : g)), 2200);
    return () => window.clearTimeout(t);
  }, [xp]);
  return (
    <AnimatePresence>
      {gain ? (
        <motion.span
          key={gain.id}
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.8 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: reduced ? 0 : -10 }}
          transition={{ duration: 0.25 }}
          className="pointer-events-none absolute -bottom-8 left-14 z-10 whitespace-nowrap rounded-full border-2 border-[color:var(--game-ink)] bg-[color:var(--game-sun)] px-2.5 py-0.5 text-[13px] font-bold text-[color:var(--game-ink)]"
        >
          +{gain.n} опыта
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

export interface HudProps {
  name: string;
  hero: InternHero;
  rank: InternRank;
  xp: number;
  /** Опыт известен (у взятого в команду его база уже не отдаёт). */
  showXp: boolean;
  preview: boolean;
  /** Рядом открыт уровень: места мало, у кнопок только значки. */
  compact: boolean;
  seats: readonly InternSeat[];
  seatId: string;
  onSeat?: (internId: string) => void;
  /** Уроки и награды не прочитались. */
  gameFailed: boolean;
  onRetry: () => void;
  /** null — смотреть нечего: взятому в команду задания уже не приходят. */
  onProfile: (() => void) | null;
  onHelp: () => void;
  onExit: () => void;
  /** Кнопка переписки с ответственным. */
  talk?: ReactNode;
}

export function Hud({ name, hero, rank, xp, showXp, preview, compact, seats, seatId, onSeat, gameFailed, onRetry, onProfile, onHelp, onExit, talk }: HudProps) {
  const [sound, setSound] = useGameSound();
  return (
    <header className="pointer-events-none flex flex-col gap-2 p-3 pt-[max(env(safe-area-inset-top),0.75rem)] sm:p-4">
      {preview ? (
        <div className="pointer-events-auto mx-auto flex max-w-full items-center gap-2 rounded-full border-2 border-[color:var(--game-ink)] bg-[color:var(--game-sun)] py-1 pl-4 pr-1 text-[color:var(--game-ink)]">
          <Eye className="h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 text-[13px] font-semibold leading-tight sm:text-[14px]">
            Просмотр<span className="hidden sm:inline"> глазами стажёра. Здесь ничего не меняется</span>
          </p>
          <button
            type="button"
            onClick={onExit}
            className="ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[color:var(--game-ink)] px-4 text-[13.5px] font-semibold text-white focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[color:var(--game-ink)]"
          >
            <X className="h-4 w-4" aria-hidden />
            Закрыть
          </button>
        </div>
      ) : null}
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onProfile ?? undefined}
          disabled={!onProfile}
          aria-label={onProfile ? `${name}, ${rank.title}. Открыть достижения и награды` : name}
          className="group pointer-events-auto relative flex min-w-0 max-w-[19rem] items-center gap-2.5 rounded-[20px] border-2 border-[color:var(--game-ink)] bg-white p-1.5 pr-3 text-left shadow-[0_4px_0_rgb(34_31_61/0.9)] transition-transform active:translate-y-[3px] active:shadow-[0_1px_0_rgb(34_31_61/0.9)] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none sm:w-[19rem] sm:pr-3.5"
        >
          <span className="relative shrink-0">
            <HeroFace hero={hero} size={48} className="h-11 w-11 sm:h-[52px] sm:w-[52px]" />
            {showXp ? (
              <span
                className="absolute -bottom-1 -right-1 flex h-[21px] min-w-[21px] items-center justify-center rounded-full border-2 border-[color:var(--game-ink)] bg-[color:var(--game-sun)] px-1 text-[11px] font-bold leading-none tabular-nums"
                aria-hidden
              >
                {rank.level}
              </span>
            ) : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="ig-display truncate text-[13.5px] font-bold leading-tight sm:text-[15px]">{name}</span>
              {showXp ? (
                <span className="hidden shrink-0 text-[12px] font-semibold tabular-nums text-muted-foreground sm:inline">
                  {rank.next !== null ? `ещё ${rank.next - xp} опыта` : `${xp} опыта`}
                </span>
              ) : null}
            </span>
            <span className="block truncate text-[12px] leading-[1.35] text-muted-foreground sm:text-[13px]">{showXp ? rank.title : onProfile ? "Добро пожаловать" : "В команде"}</span>
            {showXp ? <XpBar rank={rank} xp={xp} className="mt-1 h-2 sm:h-2.5" /> : null}
          </span>
          <ChevronRight className={cn("hidden h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none", onProfile && "sm:block")} aria-hidden />
          {showXp ? <XpGain key={seatId} xp={xp} /> : null}
        </button>

        <nav aria-label="Настройки игры" className="pointer-events-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          {talk}
          <HudButton label={sound ? "Выключить звук" : "Включить звук"} onClick={() => setSound(!sound)}>
            {sound ? <Volume2 className="h-5 w-5" aria-hidden /> : <VolumeX className="h-5 w-5" aria-hidden />}
          </HudButton>
          <HudButton label="Как это работает" wide={compact ? undefined : "Помощь"} onClick={onHelp}>
            <HelpCircle className="h-5 w-5" aria-hidden />
          </HudButton>
          {preview ? null : (
            <HudButton label="Выйти" wide={compact ? undefined : "Выйти"} onClick={onExit}>
              <LogOut className="h-5 w-5" aria-hidden />
            </HudButton>
          )}
        </nav>
      </div>

      {seats.length > 1 && onSeat ? (
        <div className="pointer-events-auto flex flex-wrap gap-1.5" role="group" aria-label="Компания">
          {seats.map((s) => (
            <button
              key={s.internId}
              type="button"
              aria-pressed={s.internId === seatId}
              onClick={() => onSeat(s.internId)}
              className={cn(
                "inline-flex min-h-11 max-w-[14rem] items-center rounded-full border-2 border-[color:var(--game-ink)] px-4 text-[13.5px] font-semibold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white",
                s.internId === seatId ? "bg-[color:var(--game-ink)] text-white" : "bg-white text-[color:var(--game-ink)]"
              )}
            >
              <span className="truncate">{s.workspaceName || "Компания"}</span>
            </button>
          ))}
        </div>
      ) : null}

      {gameFailed ? (
        <button
          type="button"
          onClick={onRetry}
          className="pointer-events-auto inline-flex min-h-11 items-center gap-2 self-start rounded-full border-2 border-[color:var(--game-ink)] bg-white px-4 text-[13px] font-semibold text-[color:var(--game-ink)] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Уроки не загрузились. Повторить
        </button>
      ) : null}
    </header>
  );
}
