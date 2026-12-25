import type { ReactNode } from "react";
import { Check, Lock, X } from "lucide-react";
import { AchievementArt, AwardArt } from "@/components/interns/game/AwardArt";
import { GameButton, Stars, XpBar } from "@/components/interns/game/GameUi";
import { HeroFace } from "@/components/interns/game/HeroFace";
import { LEVEL_META } from "@/components/interns/game/levelMeta";
import { InternText } from "@/components/interns/InternParts";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { stageLabel, type InternTask } from "@/services/internService";
import {
  HERO_NAME,
  RANKS,
  achievementsOf,
  rankOf,
  starsOf,
  xpOf,
  type InternGameData,
  type InternHero,
} from "@/utils/internGame";
import { cn } from "@/utils/cn";
import { formatDate } from "@/utils/date";

/** «Трудовая книжка» стажёра: звание, награды ответственного, достижения, оценки. */

function Block({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="ig-display text-[1.02rem] font-bold">{title}</h3>
        {aside ? <span className="shrink-0 text-[13px] font-semibold tabular-nums text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

export interface ProfileSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  workspaceName: string;
  hero: InternHero;
  tasks: readonly InternTask[];
  game: InternGameData;
  promoted: boolean;
  /** null — менять нельзя (просмотр ответственного). */
  onChangeHero: (() => void) | null;
}

export function ProfileSheet({ open, onOpenChange, name, workspaceName, hero, tasks, game, promoted, onChangeHero }: ProfileSheetProps) {
  const mobile = useIsMobile();
  const xp = xpOf(tasks, game);
  const rank = rankOf(xp.total);
  const achievements = achievementsOf(tasks, game, promoted);
  const got = achievements.filter((a) => a.got).length;
  const graded = tasks.filter((t) => t.status === "graded" && t.score !== null).sort((a, b) => (b.gradedAt ?? 0) - (a.gradedAt ?? 0));
  const awards = [...game.awards].sort((a, b) => b.at - a.at);
  const parts = [
    { label: "Оценки и сдачи", value: xp.tasks },
    { label: "Уроки", value: xp.lessons },
    { label: "Снятые сцены", value: xp.scenes },
    { label: "Награды", value: xp.awards },
  ];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={mobile ? "bottom" : "right"}
        hideClose
        hideHandle
        className={cn(
          "ig-root flex flex-col gap-0 overflow-hidden p-0 pb-0",
          mobile ? "max-h-[92dvh] rounded-t-[26px] border-t-2 border-t-[color:var(--game-ink)] bg-background" : "w-[min(30rem,92vw)] max-w-none border-l-2 border-l-[color:var(--game-ink)] bg-background"
        )}
      >
        <div className="relative shrink-0 bg-[color:var(--game-ink)] px-5 pb-5 pt-5 text-white">
          <SheetClose className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-white">
            <X className="h-5 w-5" aria-hidden />
            <span className="sr-only">Закрыть</span>
          </SheetClose>
          <div className="flex items-center gap-4 pr-10">
            <span className="shrink-0 rounded-[20px] bg-white p-1">
              <HeroFace hero={hero} size={72} />
            </span>
            <div className="min-w-0">
              <SheetTitle className="ig-display truncate text-[1.35rem] font-bold leading-tight text-white">{name}</SheetTitle>
              <SheetDescription className="mt-1 truncate text-[14px] text-white/75">
                {rank.title}, {rank.level}-е звание
              </SheetDescription>
              {onChangeHero ? (
                <button
                  type="button"
                  onClick={onChangeHero}
                  className="-ml-1 inline-flex min-h-11 items-center rounded-lg px-1 text-[14px] font-semibold text-[color:var(--game-sun)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-white"
                >
                  Герой «{HERO_NAME[hero.kind]}» — сменить
                </button>
              ) : null}
            </div>
          </div>
          <XpBar rank={rank} xp={xp.total} tone="dark" className="mt-4 h-3.5" />
          <p className="mt-2 text-[14px] tabular-nums text-white/85">
            {rank.next === null ? `${xp.total} опыта. Выше звания нет!` : `${xp.total} из ${rank.next} опыта. До звания «${rank.nextTitle}» — ещё ${rank.next - xp.total}.`}
          </p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto overscroll-contain px-5 pb-[max(env(safe-area-inset-bottom),1.75rem)] pt-6">
          {awards.length ? (
            <Block title="Награды от ответственного" aside={String(awards.length)}>
              <ul className="flex flex-col gap-2.5">
                {awards.map((a) => (
                  <li key={a.id} className="ig-panel-flat flex items-center gap-3 p-3">
                    <AwardArt icon={a.icon} size={60} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold leading-snug">{a.title}</p>
                      {a.note ? <p className="mt-0.5 text-[14px] leading-snug text-muted-foreground">{a.note}</p> : null}
                      <p className="mt-1 text-[13px] tabular-nums text-muted-foreground">
                        {a.xp > 0 ? <span className="font-bold text-foreground">+{a.xp} опыта</span> : null}
                        {a.xp > 0 && a.at ? ", " : ""}
                        {a.at ? formatDate(a.at, "d MMMM") : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Block>
          ) : null}

          <Block title="Достижения" aside={`${got} из ${achievements.length}`}>
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {achievements.map((a) => (
                <li key={a.id} className={cn("flex flex-col items-center gap-1.5 rounded-2xl border-2 px-2 pb-3 pt-2.5 text-center", a.got ? "border-[color:var(--game-edge)] bg-white" : "border-dashed border-[color:var(--game-edge)]")}>
                  <AchievementArt id={a.id} got={a.got} size={64} />
                  <p className={cn("text-[13.5px] font-bold leading-tight", !a.got && "text-muted-foreground")}>{a.title}</p>
                  <p className="text-[12.5px] leading-snug text-muted-foreground">{a.text}</p>
                  <span className="sr-only">{a.got ? "Получено" : "Ещё не получено"}</span>
                </li>
              ))}
            </ul>
          </Block>

          <Block title="Звания">
            <ol className="flex flex-col">
              {RANKS.map((r, i) => {
                const reached = xp.total >= r.from;
                const now = i + 1 === rank.level;
                return (
                  <li key={r.title} aria-current={now ? "step" : undefined} className="relative flex items-center gap-3 py-1.5">
                    {i < RANKS.length - 1 ? (
                      <span aria-hidden className={cn("absolute left-[17px] top-[calc(50%+16px)] h-[calc(100%-28px)] w-[3px]", xp.total >= RANKS[i + 1].from ? "bg-[color:var(--game-ink)]" : "bg-[color:var(--game-edge)]")} />
                    ) : null}
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 text-[14px] font-bold tabular-nums",
                        now
                          ? "border-[color:var(--game-ink)] bg-[color:var(--game-sun)] text-[color:var(--game-ink)]"
                          : reached
                            ? "border-[color:var(--game-ink)] bg-[color:var(--game-ink)] text-white"
                            : "border-[color:var(--game-edge)] bg-white text-muted-foreground"
                      )}
                    >
                      {reached && !now ? <Check className="h-4 w-4" aria-hidden /> : reached ? i + 1 : <Lock className="h-3.5 w-3.5" aria-hidden />}
                    </span>
                    <span className={cn("min-w-0 flex-1 text-[15px]", now ? "font-bold" : reached ? "font-medium" : "text-muted-foreground")}>
                      {r.title}
                      {now ? <span className="ml-2 text-[13px] font-medium text-muted-foreground">вы здесь</span> : null}
                    </span>
                    <span className="shrink-0 text-[13.5px] tabular-nums text-muted-foreground">{r.from}</span>
                  </li>
                );
              })}
            </ol>
          </Block>

          <Block title="Мои оценки" aside={graded.length ? String(graded.length) : undefined}>
            {graded.length ? (
              <ul className="flex flex-col gap-2.5">
                {graded.map((t) => (
                  <li key={t.id} className="ig-panel-flat flex items-start gap-3 p-3">
                    <span
                      className="ig-display flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[1.25rem] font-bold text-white"
                      style={{ background: LEVEL_META[t.stage].accent }}
                      aria-label={`${t.score} из 10`}
                    >
                      {t.score}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <p className="text-[15px] font-bold">{stageLabel(t.stage)}</p>
                        <Stars value={starsOf(t.score)} size={16} />
                      </div>
                      {t.review ? <InternText text={t.review} className="mt-1 text-[14px] leading-[1.5]" /> : null}
                      <p className="mt-1 text-[13px] text-muted-foreground">
                        {t.gradedAt ? formatDate(t.gradedAt, "d MMMM") : ""}
                        {t.returns === 0 ? `${t.gradedAt ? ", " : ""}с первого дубля` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[14px] leading-relaxed text-muted-foreground">Оценок пока нет. Первая появится, когда ответственный проверит вашу работу.</p>
            )}
          </Block>

          <Block title="Откуда опыт" aside={String(xp.total)}>
            <dl className="ig-panel-flat divide-y-2 divide-[color:var(--game-edge)]">
              {parts.map((p) => (
                <div key={p.label} className="flex items-baseline justify-between gap-3 px-3.5 py-2.5 text-[14.5px]">
                  <dt className="text-muted-foreground">{p.label}</dt>
                  <dd className="font-bold tabular-nums">{p.value}</dd>
                </div>
              ))}
            </dl>
          </Block>

          {workspaceName ? <p className="text-[13px] text-muted-foreground">Стажировка в «{workspaceName}»</p> : null}
          {mobile ? (
            <GameButton tone="paper" className="w-full" onClick={() => onOpenChange(false)}>
              Закрыть
            </GameButton>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
