import { useMemo, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { levelVars, lvBorder, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { Frame, tap, tapInText } from "@/components/interns/desk/program/bits";
import { readSections, type TextSection } from "@/components/interns/desk/program/sections";
import { InternText } from "@/components/interns/InternParts";
import { Button } from "@/components/ui/button";
import type { InternStage } from "@/services/internService";
import { cn } from "@/utils/cn";

const sceneTitle = (s: TextSection) => s.scene.title || (s.scene.num !== null ? `Сцена ${s.scene.num}` : "Раздел");

/** Прочитать задание, не открывая редактор: плёнка сверху ведёт к сцене. */
export function TaskReader({ stage, scenario, instructions, onEdit }: { stage: InternStage; scenario: string; instructions: string; onEdit: () => void }) {
  const { intro, sections } = useMemo(() => readSections(scenario), [scenario]);
  const boxRef = useRef<HTMLDivElement>(null);
  const filmRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  // Куда едет окно после нажатия на кадр: пока не доехало, отметка не скачет по проезжающим сценам.
  const target = useRef<number | null>(null);

  function mark(i: number) {
    setCurrent(i);
    const film = filmRef.current;
    const frame = film?.children[i] as HTMLElement | undefined;
    if (film && frame) film.scrollTo({ left: frame.offsetLeft - film.clientWidth / 2 + frame.offsetWidth / 2 });
  }

  function jump(i: number) {
    const box = boxRef.current;
    const el = box?.querySelector<HTMLElement>(`[data-scene="${i}"]`);
    if (!box || !el) return;
    const top = Math.min(el.offsetTop - 12, box.scrollHeight - box.clientHeight);
    // Далёкую сцену показываем сразу: пролёт через тридцать сцен только укачивает.
    const near = Math.abs(top - box.scrollTop) < box.clientHeight * 2 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.current = Math.abs(top - box.scrollTop) > 1 ? top : null;
    mark(i);
    box.scrollTo({ top, behavior: near ? "smooth" : "auto" });
  }

  function onScroll() {
    const box = boxRef.current;
    if (!box) return;
    if (target.current !== null) {
      if (Math.abs(box.scrollTop - target.current) <= 2) target.current = null;
      return;
    }
    const list = [...box.querySelectorAll<HTMLElement>("[data-scene]")];
    let at = 0;
    list.forEach((el, i) => {
      if (el.offsetTop <= box.scrollTop + 40) at = i;
    });
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) at = list.length - 1;
    if (at !== current) mark(at);
  }

  return (
    <div style={levelVars(stage)} className="border-t border-border">
      <div className="flex items-start gap-3 border-b border-border px-4 py-3">
        {sections.length > 1 ? (
          <div ref={filmRef} role="group" aria-label="Перейти к сцене" className="relative flex min-w-0 flex-1 gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible">
            {sections.map((s, i) => (
              <button
                key={i}
                type="button"
                aria-current={i === current ? "true" : undefined}
                aria-label={s.scene.num !== null ? `Сцена ${s.scene.num}${s.scene.title ? `, ${s.scene.title}` : ""}` : sceneTitle(s)}
                onClick={() => jump(i)}
                className={cn(
                  "h-8 w-9 shrink-0 rounded-[5px] border font-mono text-[11px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11",
                  i === current ? cn(lvSoft, lvBorder, lvText) : "border-border bg-background text-muted-foreground hover:border-foreground/40"
                )}
              >
                {s.scene.num ?? "–"}
              </button>
            ))}
          </div>
        ) : (
          <span className="flex-1" />
        )}
        <Button variant="outline" size="sm" className={cn(tap, "shrink-0")} onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" aria-hidden />
          Изменить
        </Button>
      </div>
      <div
        ref={boxRef}
        onScroll={onScroll}
        // Взялись листать сами — выбранный кадр больше не держим.
        onWheel={() => (target.current = null)}
        onPointerDown={() => (target.current = null)}
        onKeyDown={() => (target.current = null)}
        tabIndex={0}
        role="region"
        aria-label="Текст задания"
        className="relative max-h-[45dvh] sm:max-h-[min(60dvh,36rem)] overflow-y-auto px-4 pb-5 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className={cn("flex max-w-[44rem] flex-col gap-5", tapInText)}>
          {intro ? <InternText text={intro} /> : null}
          {sections.map((s, i) => (
            <section key={i} data-scene={i} className="flex flex-col gap-1.5 sm:flex-row sm:gap-3">
              <Frame className="hidden sm:flex">{s.scene.num ?? "–"}</Frame>
              <div className="min-w-0 flex-1">
                <h4 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold leading-7">
                  {s.scene.num !== null && s.scene.title ? <span className="sm:hidden">{s.scene.num}.</span> : null}
                  {sceneTitle(s)}
                  {s.scene.time ? <span className="text-[12px] font-normal tabular-nums text-muted-foreground">{s.scene.time}</span> : null}
                </h4>
                {s.body ? <InternText text={s.body} /> : <p className="text-[13px] text-muted-foreground">Пустая сцена.</p>}
              </div>
            </section>
          ))}
          {!intro && !sections.length ? <p className="text-sm text-muted-foreground">Текста нет.</p> : null}
          {instructions.trim() ? (
            <section className="border-t border-border pt-4">
              <h4 className="text-sm font-semibold">Подсказка к заданию</h4>
              <InternText text={instructions} className="mt-0.5" />
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
