import { useState } from "react";
import { toast } from "sonner";
import { Check, Circle, X } from "lucide-react";
import { AwardBadge } from "@/components/interns/AwardDialog";
import { useDesk } from "@/components/interns/desk/deskContext";
import { PaneTitle, levelVars, lvText } from "@/components/interns/desk/DeskUi";
import { TalkPanel } from "@/components/interns/desk/TalkPanel";
import { errorText } from "@/components/interns/desk/TaskLists";
import { Button } from "@/components/ui/button";
import { deleteInternAward } from "@/services/internGameService";
import type { Intern } from "@/services/internService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate } from "@/utils/date";
import { formatCount } from "@/utils/format";
import {
  LESSON_STAGES,
  lessonStageLabel,
  lessonsOf,
  openLessons,
  rankOf,
  xpOf,
  type InternAward,
  type InternGameData,
  type InternLesson,
} from "@/utils/internGame";

/** Правая колонка: переписка и под ней — опыт, награды и уроки стажёра. */
export function InternSide({ intern, talk, glance, game, onAward }: { intern: Intern; talk: boolean; glance: boolean; game: InternGameData | null; onAward: () => void }) {
  return (
    <aside aria-label="Переписка и прогресс" className="flex min-h-0 flex-col border-l border-border">
      {talk ? (
        <>
          <PaneTitle className="shrink-0 px-4 pt-2">Переписка</PaneTitle>
          <TalkPanel intern={intern} glance={glance} className="min-h-0 flex-1" />
        </>
      ) : null}
      {game ? (
        <div className={cn("scrollbar-thin overflow-y-auto overscroll-contain px-4 py-3", talk ? "max-h-[44%] shrink-0 border-t border-border" : "min-h-0 flex-1")}>
          <ProgressPane intern={intern} game={game} onAward={onAward} />
        </div>
      ) : null}
    </aside>
  );
}

const AWARDS_SHOWN = 6;
const TOUCH_SMALL = "min-h-11 sm:min-h-8 [@media(pointer:coarse)]:min-h-11";

export function ProgressPane({ intern, game, onAward }: { intern: Intern; game: InternGameData; onAward: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <Rank intern={intern} game={game} />
      <Lessons intern={intern} game={game} />
      <Awards game={game} onAward={onAward} />
    </div>
  );
}

function Rank({ intern, game }: { intern: Intern; game: InternGameData }) {
  const xp = xpOf(intern.tasks, game).total;
  const rank = rankOf(xp);
  return (
    <div>
      <p className="text-[13px] leading-5">
        {rank.nextTitle && rank.next !== null ? (
          <>
            <span className="font-semibold tabular-nums">{rank.next - xp} опыта</span> до звания «{rank.nextTitle}»
          </>
        ) : (
          <>
            <span className="font-semibold">{rank.title}</span> — высшее звание
          </>
        )}
      </p>
      {/* Золото опыта одно в обеих темах: --warning на светлой — коричневый. */}
      <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-[#F5B01F] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${rank.progress * 100}%` }} />
      </div>
      {game.hero ? null : <p className="mt-1.5 text-[12px] leading-4 text-muted-foreground">Герой ещё не выбран.</p>}
    </div>
  );
}

const LESSONS = ["урок", "урока", "уроков"] as const;

function Lessons({ intern, game }: { intern: Intern; game: InternGameData }) {
  const { game: staff, openProgram } = useDesk();
  const all = staff?.lessons.filter((l) => l.published) ?? [];
  const opened = openLessons(all, intern.tasks);
  const later = all.length - opened.length;
  const done = new Map(game.done.map((d) => [d.lessonId, d]));
  const passed = opened.filter((l) => done.has(l.id)).length;
  const groups: Array<[(typeof LESSON_STAGES)[number]["key"], InternLesson[]]> = LESSON_STAGES.map((s) => [s.key, lessonsOf(opened, s.key)]);
  return (
    <section aria-label="Уроки">
      <PaneTitle
        hint={opened.length ? `пройдено ${passed} из ${opened.length}` : null}
        action={
          <Button size="sm" variant="ghost" className={cn("-mr-2 text-muted-foreground", TOUCH_SMALL)} onClick={() => openProgram("start")}>
            Все уроки
          </Button>
        }
      >
        Уроки
      </PaneTitle>
      {opened.length ? (
        <ul className="flex flex-col">
          {groups.flatMap(([stage, lessons]) =>
            lessons.map((l) => {
              const d = done.get(l.id);
              return (
                <li key={l.id} className="flex items-start gap-2.5 py-1.5 text-[13px] leading-5" style={levelVars(stage)}>
                  {d ? (
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                  ) : (
                    <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/60" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block break-words">{l.title || "Урок без названия"}</span>
                    <span className="block text-[12px] text-muted-foreground">
                      <span className={lvText}>{lessonStageLabel(stage)}</span>
                      {d ? (d.total > 0 ? `, верно ${d.correct} из ${d.total}` : ", пройден") : ", ещё не пройден"}
                    </span>
                  </span>
                </li>
              );
            })
          )}
        </ul>
      ) : null}
      {later > 0 || !all.length ? (
        <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
          {all.length ? `Ещё ${formatCount(later, LESSONS)} — на следующих уровнях.` : "Уроков пока нет — добавьте их в «Программе»."}
        </p>
      ) : null}
    </section>
  );
}

function Awards({ game, onAward }: { game: InternGameData; onAward: () => void }) {
  const { ws, refreshGame } = useDesk();
  const [removing, setRemoving] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const awards = [...game.awards].sort((a, b) => b.at - a.at);
  const shown = showAll ? awards : awards.slice(0, AWARDS_SHOWN);

  async function remove(a: InternAward) {
    const ok = await confirmDialog({
      title: `Снять награду «${a.title}»?`,
      description: `Пропадёт с полки стажёра вместе с опытом (+${a.xp}).`,
      confirmLabel: "Снять",
      destructive: true,
    });
    if (!ok) return;
    setRemoving(a.id);
    try {
      await deleteInternAward(ws, a.id);
      await refreshGame();
      toast.success("Награда снята");
    } catch (e) {
      toast.error(errorText(e, "Не удалось снять награду"));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section aria-label="Награды">
      <PaneTitle
        action={
          <Button size="sm" variant="ghost" className={cn("-mr-2 text-muted-foreground", TOUCH_SMALL)} onClick={onAward}>
            Наградить
          </Button>
        }
      >
        Награды
      </PaneTitle>
      {shown.length ? (
        <ul className="flex flex-col">
          {shown.map((a) => (
            <li key={a.id} className={cn("flex items-center gap-2.5 py-1", removing === a.id && "opacity-50")}>
              <AwardBadge icon={a.icon} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[13px] font-medium leading-5">{a.title}</span>
                <span className="block truncate text-[12px] text-muted-foreground" title={a.note || undefined}>
                  +{a.xp} опыта{a.at ? `, ${formatDate(a.at, "d MMM")}` : ""}
                </span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-muted-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                aria-label={`Снять награду «${a.title}»`}
                disabled={removing !== null}
                onClick={() => void remove(a)}
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] leading-4 text-muted-foreground">Наград пока нет. Отметьте удачный кадр — стажёр увидит это на весь экран.</p>
      )}
      {awards.length > shown.length ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className={cn("rounded-md text-[13px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TOUCH_SMALL)}
        >
          Показать ещё {awards.length - shown.length}
        </button>
      ) : null}
    </section>
  );
}
