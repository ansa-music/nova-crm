import type { ReactNode } from "react";
import { BookOpen, Clapperboard, Star, Trophy, UserCheck, type LucideIcon } from "lucide-react";
import { GameButton } from "@/components/interns/game/GameUi";
import { InternText } from "@/components/interns/InternParts";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { INTERN_STAGES } from "@/services/internService";
import { LEVEL_META } from "@/components/interns/game/levelMeta";

const STEPS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: UserCheck, title: "Уровень открывает ответственный", text: "Он выдаёт задание, и остров оживает. Сами открыть уровень вы не можете." },
  { icon: BookOpen, title: "Сначала урок", text: "Короткий текст или видео, иногда — несколько вопросов." },
  { icon: Clapperboard, title: "Потом съёмка", text: "Ролик делаете в нейросети: копируете промпт — готовый текст-запрос, вставляете его, сохраняете сцену. Все сцены готовы — собираете ролик и сдаёте ссылку." },
  { icon: Star, title: "Оценка и опыт", text: "Ответственный ставит от 1 до 10 или просит исправить. За всё дают опыт и звания." },
];

/** Правила игры и памятка ответственного. При первом входе открывается само. */
export function GameHelp({ open, first, general, onClose }: { open: boolean; first: boolean; general: string; onClose: () => void }): ReactNode {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className="ig-root max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-[40rem] gap-0 rounded-[24px] border-2 border-[color:var(--game-ink)] bg-white p-0"
        onOpenAutoFocus={(e) => {
          // Иначе фокус (и рамка) встаёт на первую ссылку внутри памятки.
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus();
        }}
        tabIndex={-1}
      >
        <div className="px-5 pb-1 pt-6 sm:px-7">
          <DialogTitle className="ig-display pr-10 text-[1.4rem] font-bold leading-[1.2] sm:text-[1.7rem]">{first ? "Добро пожаловать на съёмки" : "Как это работает"}</DialogTitle>
          <DialogDescription className="mt-2 text-[15px] leading-[1.5]">
            Вы учитесь делать ролики и проходите четыре уровня. Прошли все — вас могут взять в команду.
          </DialogDescription>
        </div>

        {/* Весь путь одной лентой: четыре уровня и премьера. */}
        <div className="px-5 pt-4 sm:px-7">
          <ol className="ig-film flex gap-1 sm:gap-1.5" style={{ backgroundRepeat: "round no-repeat" }} aria-label="Уровни по порядку">
            {[...INTERN_STAGES.map((s) => ({ key: s.key, label: s.label })), { key: "final" as const, label: "Премьера" }].map((s, i) => (
              <li
                key={s.key}
                className="flex min-w-0 flex-auto flex-col items-center justify-center gap-1 rounded-md px-1 py-2.5 sm:flex-1 text-center text-white"
                style={{ background: LEVEL_META[s.key].accent }}
              >
                {s.key === "final" ? <Trophy className="h-5 w-5" aria-hidden /> : <span className="ig-display text-[1.05rem] font-bold leading-5">{i + 1}</span>}
                <span className="w-full truncate text-[11.5px] font-semibold tracking-[-0.01em] sm:text-[13px]">{s.label}</span>
              </li>
            ))}
          </ol>
        </div>

        <ul className="grid gap-x-6 gap-y-4 px-5 py-5 sm:grid-cols-2 sm:px-7">
          {STEPS.map((s) => (
            <li key={s.title} className="flex gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--game-ink)] text-white">
                <s.icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-bold leading-snug">{s.title}</span>
                <span className="mt-0.5 block text-[14px] leading-[1.45] text-muted-foreground">{s.text}</span>
              </span>
            </li>
          ))}
        </ul>

        {general.trim() && !first ? (
          <details className="mx-5 mb-5 rounded-2xl border-2 border-[color:var(--game-edge)] sm:mx-7">
            <summary className="flex min-h-12 cursor-pointer items-center px-4 text-[15px] font-bold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[color:var(--game-ink)]">
              Правила от ответственного
            </summary>
            <div className="border-t-2 border-[color:var(--game-edge)] px-4 py-3">
              <InternText text={general} className="text-[14.5px]" />
            </div>
          </details>
        ) : null}

        <div className="sticky bottom-0 border-t-2 border-[color:var(--game-edge)] bg-white px-5 pb-5 pt-3.5 sm:px-7">
          <GameButton size="lg" className="w-full" onClick={onClose}>
            {first ? "Начать" : "Понятно"}
          </GameButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
