import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Clapperboard, Loader2 } from "lucide-react";
import { STARTER_LESSONS } from "@/components/interns/starterLessons";
import { Button } from "@/components/ui/button";
import { addInternLessons } from "@/services/internGameService";
import { pluralRu } from "@/utils/format";
import { LESSON_STAGES, type InternLesson } from "@/utils/internGame";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const lessonKey = (l: { stage: string; title: string }) => `${l.stage}|${l.title.trim().toLowerCase()}`;

/** Набор предлагаем один раз: уроки потом переименовывают и удаляют, и «добавить недостающие» плодило бы копии. */
const starterKey = (ws: string) => `nova:intern-starter:${ws}`;

function readStarterDone(ws: string): boolean {
  try {
    return window.localStorage.getItem(starterKey(ws)) === "1";
  } catch {
    return false;
  }
}

/** Готовый набор: кнопка, что внутри и предупреждение, что стажёры увидят его сразу. `hint` — строкой над списками, с «Скрыть». */
export function StarterOffer({
  ws,
  lessons,
  refresh,
  hint,
}: {
  ws: string;
  lessons: readonly InternLesson[];
  refresh: () => Promise<void>;
  hint?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [hidden, setHidden] = useState(() => readStarterDone(ws));
  const taken = useMemo(() => {
    const have = new Set(lessons.map(lessonKey));
    return STARTER_LESSONS.some((l) => have.has(lessonKey(l)));
  }, [lessons]);

  function hide() {
    try {
      window.localStorage.setItem(starterKey(ws), "1");
    } catch {
      /* приватный режим — скроем до перезагрузки */
    }
    setHidden(true);
  }

  async function add() {
    if (adding) return;
    setAdding(true);
    try {
      const added = await addInternLessons(ws, STARTER_LESSONS);
      hide();
      await refresh();
      toast.success(`Добавлено: ${added} ${pluralRu(added, ["урок", "урока", "уроков"])}. Стажёры их уже видят`);
    } catch (e) {
      toast.error(errorText(e, "Не удалось добавить уроки"));
    } finally {
      setAdding(false);
    }
  }

  if (hint && (hidden || taken)) return null;

  const button = (
    <Button variant={hint ? "outline" : "default"} className="min-h-11 sm:min-h-9" disabled={adding} onClick={() => void add()}>
      {adding ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Clapperboard className="h-4 w-4" aria-hidden />}
      {adding ? "Добавляю…" : `Добавить готовые · ${STARTER_LESSONS.length}`}
    </Button>
  );
  const inside = (
    <details className="text-left text-[12px] leading-5 text-muted-foreground">
      <summary className="inline-flex cursor-pointer items-center rounded text-primary underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-11">Что внутри</summary>
      <ul className="mt-1 flex flex-col gap-1">
        {LESSON_STAGES.map((s) => (
          <li key={s.key}>
            <span className="font-medium text-foreground">{s.label}:</span>{" "}
            {STARTER_LESSONS.filter((l) => l.stage === s.key)
              .map((l) => l.title)
              .join(", ")}
          </li>
        ))}
      </ul>
    </details>
  );

  if (!hint) {
    return (
      <div className="flex flex-col items-center gap-2">
        {button}
        <p className="text-[12px] text-muted-foreground">Стажёры увидят их сразу.</p>
        {inside}
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5" aria-label="Готовые уроки">
      <p className="text-[13px] leading-5">
        {hint} <span className="text-muted-foreground">Стажёры увидят их сразу, поправить можно в любой момент.</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {button}
        <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={hide}>
          Скрыть
        </Button>
      </div>
      {inside}
    </section>
  );
}
