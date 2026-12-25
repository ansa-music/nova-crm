import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, Copy, MoreHorizontal, Pencil, Plus, Search, Send, Trash2, X } from "lucide-react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { FilmStrip, PaneTitle } from "@/components/interns/desk/DeskUi";
import { EmptyBlock, errorText, tap, useBusy } from "@/components/interns/desk/program/bits";
import { GiveDialog } from "@/components/interns/desk/program/GiveDialog";
import { taskFacts } from "@/components/interns/desk/program/sections";
import { TaskReader } from "@/components/interns/desk/program/TaskReader";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { INTERN_STAGES, deleteInternTemplate, taskTitle, type InternStage, type InternTemplate } from "@/services/internService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { pluralRu } from "@/utils/format";

/** Больше — появляется поиск. */
const SEARCH_FROM = 8;
const NOTHING_DONE: ReadonlySet<number> = new Set();
/** У готового задания снятых кадров нет, но плёнка всё равно цветом уровня — бледным. */
const FILM_TINT =
  "[&>span]:bg-[color-mix(in_srgb,var(--lv-l)_30%,transparent)] dark:[&>span]:bg-[color-mix(in_srgb,var(--lv-d)_35%,transparent)]";

/** «ё» и «е» — одна буква: в названиях пишут и так и так. */
const fold = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
const matches = (t: InternTemplate, words: readonly string[]) => {
  const text = fold(`${t.title} ${t.scenario} ${t.instructions}`);
  return words.every((w) => text.includes(w));
};

/** Готовые задания уровня: прочитать, выдать, поправить. */
export function TasksBlock({
  stage,
  onStage,
  query,
  onQuery,
}: {
  stage: InternStage;
  onStage: (stage: InternStage) => void;
  query: string;
  onQuery: (query: string) => void;
}) {
  const { data, openEditor } = useDesk();
  // Пришли с поиском с другого уровня — поле остаётся, даже если заданий здесь мало.
  const [came] = useState(query !== "");
  const [giving, setGiving] = useState<InternTemplate | null>(null);

  const all = data.templates.filter((t) => t.stage === stage);
  const searchable = all.length > SEARCH_FROM || (came && all.length > 0);
  const words = searchable ? fold(query).split(" ").filter(Boolean) : [];
  const list = words.length ? all.filter((t) => matches(t, words)) : all;
  const elsewhere = words.length && !list.length ? INTERN_STAGES.filter((s) => s.key !== stage && data.templates.some((t) => t.stage === s.key && matches(t, words))) : [];

  const create = () => openEditor({ kind: "template", template: null, stage });

  return (
    <section aria-label="Готовые задания" className="flex flex-col gap-2">
      <PaneTitle
        action={
          all.length ? (
            <Button variant="outline" size="sm" className={tap} onClick={create}>
              <Plus className="h-4 w-4" aria-hidden />
              Задание
            </Button>
          ) : null
        }
      >
        Готовые задания
      </PaneTitle>

      {searchable ? (
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                onQuery("");
              }
            }}
            placeholder={`Найти среди ${all.length} ${pluralRu(all.length, ["задания", "заданий", "заданий"])}`}
            aria-label="Поиск по готовым заданиям"
            enterKeyHint="search"
            className={cn(tap, "pl-9 pr-11")}
          />
          {query ? (
            <Button variant="ghost" size="icon" className="absolute right-0 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label="Очистить поиск" onClick={() => onQuery("")}>
              <X className="h-4 w-4" />
            </Button>
          ) : null}
          <span role="status" className="sr-only">
            {words.length ? `Нашлось: ${list.length}` : ""}
          </span>
        </div>
      ) : null}

      {!all.length ? (
        <EmptyBlock
          title="Нет готовых заданий — выдавать будет нечего"
          action={
            <Button size="sm" className={tap} onClick={create}>
              <Plus className="h-4 w-4" aria-hidden />
              Написать задание
            </Button>
          }
        >
          Напишите задание один раз — и выдавайте его всем стажёрам.
        </EmptyBlock>
      ) : list.length ? (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {list.map((t) => (
            <TaskRow key={t.id} template={t} onGive={() => setGiving(t)} />
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed border-border px-4 py-4 text-sm">
          <p className="text-muted-foreground">
            {elsewhere.length ? "На этом уровне такого нет, но есть на другом:" : "Ничего не нашлось. Попробуйте одно слово из названия или сценария."}
          </p>
          {elsewhere.map((s) => (
            <Button key={s.key} variant="outline" size="sm" className={tap} onClick={() => onStage(s.key)}>
              {s.label}
            </Button>
          ))}
        </div>
      )}

      {giving ? (
        // Пока выбирали, кому выдать, задание могли поправить — выдаём то, что сейчас в базе.
        <GiveDialog template={data.templates.find((t) => t.id === giving.id) ?? giving} onClose={() => setGiving(null)} />
      ) : null}
    </section>
  );
}

function TaskRow({ template, onGive }: { template: InternTemplate; onGive: () => void }) {
  const { ws, openEditor } = useDesk();
  const [open, setOpen] = useState(false);
  const [busy, run] = useBusy();
  const rowRef = useRef<HTMLLIElement>(null);
  // Раскрыли у нижнего края — подтягиваем строку, иначе текст открывается под экраном.
  useEffect(() => {
    const row = rowRef.current;
    if (!open || !row || row.getBoundingClientRect().bottom <= window.innerHeight - 8) return;
    row.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [open]);
  const { scenes, prompts } = useMemo(() => taskFacts(template.scenario), [template.scenario]);
  const title = template.title || taskTitle(template.scenario) || "Без названия";
  const first = taskTitle(template.scenario, 160);

  const facts = [
    scenes ? `${scenes} ${pluralRu(scenes, ["сцена", "сцены", "сцен"])}` : "одним текстом, без сцен",
    prompts ? `${prompts} ${pluralRu(prompts, ["промпт", "промпта", "промптов"])}` : scenes ? "промптов нет" : "",
  ]
    .filter(Boolean)
    .join(", ");

  const edit = () => openEditor({ kind: "template", template, stage: template.stage });

  const remove = () =>
    run(async () => {
      const ok = await confirmDialog({
        title: `Удалить «${title}»?`,
        description: "Пропадёт из готовых. Уже выданное стажёрам останется у них.",
        confirmLabel: "Удалить",
        destructive: true,
      });
      if (!ok) return;
      try {
        await deleteInternTemplate(ws, template.id);
        toast.success("Задание удалено");
      } catch (e) {
        toast.error(errorText(e, "Не удалось удалить задание"));
      }
    });

  return (
    <li ref={rowRef} aria-busy={busy} className={cn("scroll-mt-2 bg-card", busy && "opacity-60")}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:gap-1 sm:pr-2">
        <button
          type="button"
          className="group flex min-w-0 flex-1 items-start gap-3 rounded-lg px-4 pb-2 pt-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:pb-3"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 break-words text-sm font-medium leading-5">{title}</span>
            {first && first !== title ? <span className="mt-0.5 block truncate text-[13px] leading-5 text-muted-foreground">{first}</span> : null}
            <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {scenes ? (
                // Кадр у всех заданий одной ширины: длина плёнки и есть размер задания.
                <span aria-hidden className="block" style={{ width: `min(100%, ${scenes * 17 - 3}px)` }}>
                  <FilmStrip node={template.stage} total={scenes} done={NOTHING_DONE} label="" className={FILM_TINT} />
                </span>
              ) : null}
              <span className="text-[12px] leading-5 text-muted-foreground">{facts}</span>
            </span>
          </span>
          <ChevronDown
            className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform sm:mt-0 sm:self-center group-hover:text-foreground motion-reduce:transition-none", open && "rotate-180")}
            aria-hidden
          />
        </button>
        <div className="flex items-center gap-1 px-4 pb-3 sm:p-0">
          <Button variant="outline" size="sm" className={cn(tap, "flex-1 border-primary/40 text-primary hover:bg-primary/10 sm:flex-none")} aria-label={`Выдать «${title}»`} disabled={busy} onClick={onGive}>
            <Send className="h-3.5 w-3.5" aria-hidden />
            Выдать
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Ещё: «${title}»`} disabled={busy}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={8} className="[@media(pointer:coarse)]:[&_[role=menuitem]]:min-h-11">
              <DropdownMenuItem onSelect={edit}>
                <Pencil className="h-4 w-4" />
                Изменить
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openEditor({ kind: "template", template, stage: template.stage, copy: true })}>
                <Copy className="h-4 w-4" />
                Сделать копию
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void remove()}>
                <Trash2 className="h-4 w-4" />
                Удалить
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {open ? <TaskReader stage={template.stage} scenario={template.scenario} instructions={template.instructions} onEdit={edit} /> : null}
    </li>
  );
}
