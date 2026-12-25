import { Flag } from "lucide-react";
import { levelVars, lvBorder, lvSoft } from "@/components/interns/desk/DeskUi";
import { Frame } from "@/components/interns/desk/program/bits";
import { fillLine, gapLine, levelFill } from "@/components/interns/desk/program/levels";
import type { InternGameStaff } from "@/services/internGameService";
import type { InternStaffData } from "@/services/internService";
import { cn } from "@/utils/cn";
import { LESSON_STAGES, type InternLessonStage } from "@/utils/internGame";

/** Уровни: на компьютере — список с наполнением, на телефоне — пять кнопок в ряд. */
export function LevelNav({
  stage,
  onStage,
  data,
  game,
}: {
  stage: InternLessonStage;
  onStage: (stage: InternLessonStage) => void;
  data: InternStaffData;
  game: InternGameStaff | null;
}) {
  return (
    <nav aria-label="Уровни" className="sticky top-0 z-10 shrink-0 border-b border-border bg-background lg:static lg:w-[320px] lg:overflow-y-auto lg:border-b-0 lg:border-r">
      <ol className="grid grid-cols-5 gap-1 p-2 sm:gap-1.5 sm:px-6 lg:flex lg:flex-col lg:gap-1 lg:p-3">
        {LESSON_STAGES.map((s, i) => {
          const on = s.key === stage;
          const fill = levelFill(s.key, data, game);
          const gap = gapLine(s.key, fill);
          return (
            <li key={s.key} style={levelVars(s.key)} className="min-w-0">
              <button
                type="button"
                aria-current={on ? "true" : undefined}
                onClick={() => onStage(s.key)}
                className={cn(
                  "relative flex min-h-11 w-full min-w-0 items-center justify-center rounded-lg border px-1 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  "lg:items-start lg:justify-start lg:gap-3 lg:px-3 lg:py-3 lg:text-left",
                  on ? cn(lvSoft, lvBorder) : "border-border text-muted-foreground hover:bg-accent hover:text-foreground lg:border-transparent"
                )}
              >
                <Frame className="hidden lg:flex">{i === 0 ? <Flag className="h-3.5 w-3.5" /> : i}</Frame>
                <span className="min-w-0 lg:flex-1">
                  <span className="block truncate lg:text-[15px] lg:font-semibold lg:leading-7 lg:text-foreground">{s.label}</span>
                  <span className="hidden text-[13px] font-normal leading-5 text-muted-foreground lg:block">{fillLine(s.key, fill)}</span>
                  {gap ? <span className="mt-0.5 hidden text-[13px] font-normal leading-5 text-warning lg:block">{gap}</span> : null}
                </span>
                {gap ? (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-warning lg:hidden">
                    <span className="sr-only">{gap}</span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
