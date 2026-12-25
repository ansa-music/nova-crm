import { Fragment, memo, useEffect, useRef, type CSSProperties } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { lvBg, lvBorder, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { promptsCount } from "@/components/interns/desk/editor/source";
import { cn } from "@/utils/cn";
import { countPrompts, faceName, readHead, sameScene, sceneFaces, type DocScene, type SceneFace, type TaskDoc } from "@/utils/taskScenes";

export type SceneMark = "new" | "edited" | null;

export const markOf = (scene: DocScene, was: DocScene | undefined): SceneMark => (!was ? "new" : sameScene(was, scene) ? null : "edited");

/** Чем назвать сцену без названия: её первой строкой. */
const nameOf = (scene: DocScene) =>
  readHead(scene.head).title ||
  scene.body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("```"))
    ?.replace(/^[^:]{1,20}:\s+/, "")
    .slice(0, 80) ||
  "Пустая сцена";

const frameClass = (shot: boolean, active: boolean) =>
  cn(
    "relative flex shrink-0 items-center justify-center rounded-[5px] border font-mono text-[12px] font-semibold tabular-nums",
    shot
      ? cn(lvBg, "border-transparent text-white dark:text-black")
      : active
        ? cn(lvSoft, lvBorder, lvText)
        : "border-border bg-background text-muted-foreground"
  );

interface RowProps {
  scene: DocScene;
  /** Какой сцена была; undefined — новая. */
  was: DocScene | undefined;
  /** Показывать «изменена / новая»: есть с чем сравнивать. */
  marks: boolean;
  /** Номер в кадре — тот, что видит стажёр; null — раздел без номера. */
  num: number | null;
  active: boolean;
  shot: boolean;
  onPick: (key: string | null) => void;
}

function label(p: RowProps, mark: SceneMark) {
  return `${p.num === null ? "Раздел" : `Сцена ${p.num}`}: ${nameOf(p.scene)}${p.shot ? ", снята" : ""}${mark === "new" ? ", новая" : mark === "edited" ? ", изменена" : ""}`;
}

/** Точка — «здесь уже правили»: найти свои правки среди сорока сцен. */
const Dot = ({ className }: { className?: string }) => <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full bg-warning", className)} />;

const Row = memo(function Row(p: RowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.scene.key });
  const mark = p.marks ? markOf(p.scene, p.was) : null;
  const prompts = countPrompts(p.scene.body);
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  return (
    <li ref={setNodeRef} style={style} className={cn("relative", isDragging && "z-10 opacity-80")}>
      <button
        type="button"
        data-scene={p.scene.key}
        {...attributes}
        {...listeners}
        role={undefined}
        aria-roledescription={undefined}
        aria-describedby={undefined}
        aria-label={label(p, mark)}
        aria-current={p.active || undefined}
        onClick={() => p.onPick(p.scene.key)}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          p.active ? "bg-accent" : "hover:bg-accent/60",
          isDragging && "bg-popover shadow-lg"
        )}
      >
        <span className={cn(frameClass(p.shot, p.active), "h-8 w-9")}>{p.num ?? "–"}</span>
        <span className="min-w-0 flex-1">
          <span className={cn("line-clamp-2 break-words text-[13px] leading-5", p.active ? "font-medium" : "")}>{nameOf(p.scene)}</span>
          <span className="block truncate text-[12px] leading-4 text-muted-foreground">
            {[p.shot ? "снята" : "", mark === "new" ? "новая" : "", prompts ? promptsCount(prompts) : "без промптов"].filter(Boolean).join(" · ")}
          </span>
        </span>
        {mark === "edited" ? <Dot /> : null}
      </button>
    </li>
  );
});

const Chip = memo(function Chip(p: RowProps) {
  const mark = p.marks ? markOf(p.scene, p.was) : null;
  return (
    <button
      type="button"
      data-scene={p.scene.key}
      aria-label={label(p, mark)}
      aria-current={p.active || undefined}
      onClick={() => p.onPick(p.scene.key)}
      className={cn(frameClass(p.shot, p.active), "h-11 w-11 text-[14px]", p.active && "ring-2 ring-foreground/70")}
    >
      {p.num ?? "–"}
      {mark ? (
        <Dot className="absolute -right-1 -top-1 ring-2 ring-popover" />
      ) : p.shot ? (
        <Check className="absolute bottom-0.5 right-0.5 h-3 w-3" aria-hidden />
      ) : null}
    </button>
  );
});

/** «Добавить после сцены 5»: куда встанет новая, видно до нажатия. */
const addLabel = (face: SceneFace | undefined) =>
  !face ? "Добавить сцену" : face.num !== null ? `Добавить после сцены ${face.num}` : face.title ? `Добавить после ${faceName(face)}` : "Добавить следом";

/**
 * Плёнка сцен: сверху вниз на компьютере, лентой — на телефоне. Номер в кадре —
 * тот, под которым сцену видит стажёр; залитый кадр уже снят.
 */
export function SceneList({
  doc,
  base,
  sel,
  shots,
  marks,
  strip,
  onPick,
  onAdd,
  onMove,
}: {
  doc: TaskDoc;
  base: TaskDoc;
  sel: string | null;
  /** Снятые сцены — номера в тексте, с которого начали правку. */
  shots: ReadonlySet<number>;
  marks: boolean;
  strip: boolean;
  onPick: (key: string | null) => void;
  /** Новая сцена — на место `at` (с нуля); без него — в конец. */
  onAdd: (at?: number) => void;
  onMove: (key: string, to: number) => void;
}) {
  const boxRef = useRef<HTMLElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const hasIntro = doc.scenes.length === 0 || Boolean(doc.intro.trim()) || sel === null;

  // Открытая сцена всегда на виду, и лента не прыгает, если она и так видна.
  useEffect(() => {
    boxRef.current?.querySelector(`[aria-current="true"]`)?.scrollIntoView({ block: "nearest", inline: strip ? "center" : "nearest" });
  }, [sel, doc.scenes.length, strip]);

  const faces = sceneFaces(doc);
  const at = doc.scenes.findIndex((s) => s.key === sel);
  const add = () => onAdd(at < 0 ? undefined : at + 1);
  const adding = addLabel(faces[at]);
  const rows = doc.scenes.map((scene, i): RowProps => ({
    scene,
    was: scene.origin === null ? undefined : base.scenes[scene.origin - 1],
    marks,
    num: faces[i].num,
    active: scene.key === sel,
    shot: scene.origin !== null && shots.has(scene.origin),
    onPick,
  }));

  if (strip) {
    const plus = (
      <Button variant="outline" aria-label={adding} title={adding} onClick={add} className={cn("h-11 shrink-0 border-dashed", at < 0 ? "px-3" : "w-11 px-0")}>
        <Plus className="h-4 w-4" aria-hidden />
        {at < 0 ? "Сцена" : null}
      </Button>
    );
    return (
      <nav ref={boxRef} aria-label="Сцены" className="scrollbar-thin flex shrink-0 gap-2 overflow-x-auto border-b border-border px-3 py-2.5">
        {hasIntro ? (
          <button
            type="button"
            aria-current={sel === null || undefined}
            onClick={() => onPick(null)}
            className={cn(
              "h-11 shrink-0 rounded-[5px] border border-border bg-background px-3 text-[13px] text-muted-foreground",
              sel === null && "text-foreground ring-2 ring-foreground/70"
            )}
          >
            {doc.scenes.length ? "Начало" : "Текст"}
          </button>
        ) : null}
        {rows.map((r) => (
          <Fragment key={r.scene.key}>
            <Chip {...r} />
            {r.active ? plus : null}
          </Fragment>
        ))}
        {at < 0 ? plus : null}
      </nav>
    );
  }

  function step(e: React.KeyboardEvent) {
    if (e.altKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const list = [...(boxRef.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])];
    const next = list[list.findIndex((el) => el === document.activeElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
    onPick(next.dataset.scene || null);
  }

  function drop(e: DragEndEvent) {
    const to = doc.scenes.findIndex((s) => s.key === e.over?.id);
    if (to >= 0 && e.active.id !== e.over?.id) onMove(String(e.active.id), to);
  }

  return (
    <nav ref={boxRef} aria-label="Сцены" onKeyDown={step} className="flex min-h-0 flex-col border-r border-border">
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-2">
        {hasIntro ? (
          <button
            type="button"
            data-scene=""
            aria-current={sel === null || undefined}
            onClick={() => onPick(null)}
            className={cn(
              "mb-1 flex h-9 w-full items-center rounded-lg px-2 text-left text-[13px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              sel === null ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60"
            )}
          >
            {doc.scenes.length ? "Начало, до сцен" : "Текст задания"}
          </button>
        ) : null}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
          <SortableContext items={doc.scenes.map((s) => s.key)} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col gap-0.5">
              {rows.map((r) => (
                <Row key={r.scene.key} {...r} />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      </div>
      <div className="border-t border-border p-2">
        <Button variant="outline" size="sm" className="w-full border-dashed [@media(pointer:coarse)]:h-11" title={adding} onClick={add}>
          <Plus className="h-4 w-4 shrink-0" aria-hidden />
          <span className="truncate">{adding}</span>
        </Button>
      </div>
    </nav>
  );
}
