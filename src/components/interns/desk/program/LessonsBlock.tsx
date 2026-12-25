import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, ExternalLink, Eye, EyeOff, GripVertical, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { PaneTitle } from "@/components/interns/desk/DeskUi";
import { EmptyBlock, Frame, PlainText, errorText, tap, useBusy, wideHint } from "@/components/interns/desk/program/bits";
import type { LessonsState } from "@/components/interns/desk/program/useLessons";
import { printOf } from "@/components/interns/desk/editor/source";
import { StarterOffer } from "@/components/interns/desk/program/StarterOffer";
import { LessonSheet } from "@/components/interns/LessonSheet";
import { readDraft, writeDraft } from "@/components/interns/drafts";
import { safeHref } from "@/components/interns/game/taskText";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  deleteInternLesson,
  fetchInternGameStaff,
  orderInternLessons,
  saveInternLesson,
  type InternGameStaff,
  type InternLessonDraft,
} from "@/services/internGameService";
import { internLabel, type Intern } from "@/services/internService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { pluralRu } from "@/utils/format";
import { lessonStageLabel, lessonsOf, type InternLesson, type InternLessonStage } from "@/utils/internGame";

type Editing = {
  draftKey: string;
  initial: InternLessonDraft;
  title: string;
  lesson: InternLesson | null;
  /** Отпечаток урока, от которого правим: сменился — правил кто-то ещё. */
  base?: string;
};

const draftOf = (l: InternLesson): InternLessonDraft => ({
  id: l.id,
  stage: l.stage,
  title: l.title,
  body: l.body,
  videoUrl: l.videoUrl ?? "",
  quiz: l.quiz,
  published: l.published,
});
/** «Скрыт» сюда не входит: его меняют отдельно от текста. */
const lessonPrint = (d: InternLessonDraft) => printOf(JSON.stringify([d.stage, d.title, d.body, d.videoUrl, d.quiz]));

/** Уровень стажёру уже открыт. */
function hasStage(intern: Intern, stage: InternLessonStage): boolean {
  if (!intern.approvedAt) return false;
  return stage === "start" || intern.tasks.some((t) => t.stage === stage && t.status !== "queued" && t.status !== "cancelled");
}

/** Уроки уровня: что стажёр проходит до съёмки. */
export function LessonsBlock({
  stage,
  onStage,
  lessons,
}: {
  stage: InternLessonStage;
  onStage: (stage: InternLessonStage) => void;
  lessons: LessonsState & { retry: () => void };
}) {
  if (lessons.status === "ready") return <Lessons stage={stage} onStage={onStage} game={lessons.game} />;
  return (
    <section aria-label="Уроки" className="flex flex-col gap-2">
      <PaneTitle>Уроки</PaneTitle>
      {lessons.status === "error" ? (
        <Alert
          tone="error"
          title="Уроки не загрузились"
          action={
            <Button size="sm" variant="outline" className={tap} onClick={lessons.retry}>
              Повторить
            </Button>
          }
        >
          Проверьте сеть. Остальное на этой странице работает.
        </Alert>
      ) : (
        <div role="status" aria-label="Загружаю уроки" className="flex flex-col gap-2">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      )}
    </section>
  );
}

function Lessons({ stage, onStage, game }: { stage: InternLessonStage; onStage: (stage: InternLessonStage) => void; game: InternGameStaff }) {
  const { ws, data, refreshGame } = useDesk();
  const [editing, setEditing] = useState<Editing | null>(null);
  // Порядок, который ещё пишется: переставляют несколько раз подряд, ждать базу незачем.
  const [order, setOrder] = useState<string[] | null>(null);
  const writesRef = useRef<Promise<void>>(Promise.resolve());
  const orderSeqRef = useRef(0);

  const interns = useMemo(() => data.interns.filter((i) => !i.archived), [data.interns]);
  const passedBy = (l: InternLesson) => interns.filter((i) => game.interns[i.id]?.done.some((d) => d.lessonId === l.id));

  const list = useMemo(() => {
    const base = lessonsOf(game.lessons, stage);
    if (!order) return base;
    const at = new Map(order.map((id, i) => [id, i]));
    return [...base].sort((a, b) => (at.get(a.id) ?? 1e6) - (at.get(b.id) ?? 1e6));
  }, [game.lessons, stage, order]);

  function reorder(ids: string[]) {
    setOrder(ids);
    const seq = ++orderSeqRef.current;
    // По одной записи: ответы не обгоняют друг друга, а промежуточные порядки не пишем вовсе.
    writesRef.current = writesRef.current.then(async () => {
      if (seq !== orderSeqRef.current) return;
      try {
        await orderInternLessons(ws, stage, ids);
      } catch (e) {
        toast.error(errorText(e, "Не удалось переставить уроки"));
      }
      await refreshGame();
      if (seq === orderSeqRef.current) setOrder(null);
    });
  }

  function moveTo(id: string, to: number) {
    const ids = list.map((l) => l.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    reorder(arrayMove(ids, from, to));
  }

  /** Урок, как он сейчас в базе: на экране он мог отстать. null — его уже удалили. */
  async function freshLesson(id: string): Promise<InternLesson | null> {
    const now = await fetchInternGameStaff(ws);
    if (now.status !== "ready") throw new Error("Нет связи — не удалось проверить, что сейчас в базе.");
    return now.data.lessons.find((l) => l.id === id) ?? null;
  }

  async function remove(l: InternLesson): Promise<boolean> {
    const passed = passedBy(l).length;
    const ok = await confirmDialog({
      title: `Удалить урок «${l.title}»?`,
      description: passed
        ? `Его ${pluralRu(passed, ["прошёл", "прошли", "прошли"])} ${passed} ${pluralRu(passed, ["стажёр", "стажёра", "стажёров"])} — опыт за урок пропадёт. Если урок просто не нужен новым, лучше скрыть его.`
        : "Вернуть нельзя. Если урок ещё пригодится, лучше скрыть его.",
      confirmLabel: "Удалить",
      destructive: true,
    });
    if (!ok) return false;
    try {
      await deleteInternLesson(ws, l.id);
      await refreshGame();
      toast.success("Урок удалён");
      return true;
    } catch (e) {
      toast.error(errorText(e, "Не удалось удалить урок"));
      return false;
    }
  }

  async function togglePublished(l: InternLesson) {
    try {
      const now = await freshLesson(l.id);
      if (!now) {
        await refreshGame();
        toast.error("Этот урок уже удалили");
        return;
      }
      await saveInternLesson(ws, { ...draftOf(now), published: !l.published });
      await refreshGame();
      toast.success(l.published ? "Урок скрыт от стажёров" : "Стажёры видят урок");
    } catch (e) {
      toast.error(errorText(e, "Не удалось изменить урок"));
    }
  }

  function openEdit(l: InternLesson) {
    const draftKey = `${ws}:lesson:${l.id}`;
    const baseKey = `${draftKey}:base`;
    const now = lessonPrint(draftOf(l));
    // Лежит черновик — он написан от того урока, что был тогда.
    const base = (readDraft<object>(draftKey) ? readDraft<string>(baseKey) : null) ?? now;
    writeDraft(baseKey, base);
    setEditing({ draftKey, initial: draftOf(l), title: "Изменить урок", lesson: l, base });
  }

  /** Записать урок, не затерев чужую правку молча. Бросает — форма останется открытой. */
  async function save(d: InternLessonDraft, from: Editing) {
    let draft = d;
    if (d.id) {
      const now = await freshLesson(d.id);
      const there = now && lessonPrint(draftOf(now));
      if (!now) {
        const again = await confirmDialog({
          title: "Этот урок уже удалили",
          description: "Ваш текст цел: можно сохранить его как новый урок.",
          confirmLabel: "Сохранить как новый",
          cancelLabel: "Вернуться к правке",
        });
        if (!again) throw new Error("Урока уже нет в базе. Его можно сохранить как новый.");
        draft = { ...d, id: null };
      } else if (there !== from.base && there !== lessonPrint(d)) {
        const mine = await confirmDialog({
          title: "Урок изменили, пока вы его правили",
          description: "Если сохранить ваш вариант, чужая правка пропадёт.",
          confirmLabel: "Сохранить мой",
          cancelLabel: "Не сохранять",
        });
        if (!mine) {
          void refreshGame();
          throw new Error("Урок изменил кто-то ещё. Новый вариант виден в списке уроков, а ваш останется черновиком.");
        }
      }
      // Скрыли или показали не мы — оставляем как в базе.
      if (now && d.published === from.initial.published) draft = { ...draft, published: now.published };
    }
    await saveInternLesson(ws, draft);
    writeDraft(`${from.draftKey}:base`, null);
    await refreshGame();
    toast.success(draft.id ? "Урок сохранён" : `Урок добавлен в «${lessonStageLabel(d.stage)}»`);
    if (d.stage !== stage) onStage(d.stage);
  }

  const openNew = () =>
    setEditing({
      draftKey: `${ws}:lesson:new:${stage}`,
      initial: { id: null, stage, title: "", body: "", videoUrl: "", quiz: [], published: true },
      title: "Новый урок",
      lesson: null,
    });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const place = (id: unknown) => list.findIndex((l) => l.id === id) + 1;
  const titleOf = (id: unknown) => list.find((l) => l.id === id)?.title ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Урок «${titleOf(active.id)}» взят, место ${place(active.id)}`,
    onDragOver: ({ over }) => (over ? `Место ${place(over.id)} из ${list.length}` : undefined),
    onDragEnd: ({ active, over }) => `Урок «${titleOf(active.id)}» теперь на месте ${place(over?.id ?? active.id)}`,
    onDragCancel: ({ active }) => `Урок «${titleOf(active.id)}» остался на месте ${place(active.id)}`,
  };

  return (
    <section aria-label="Уроки" className="flex flex-col gap-2">
      <PaneTitle
        hint={wideHint(stage === "start" ? "открыты с первого дня" : "открываются с первым заданием уровня")}
        action={
          list.length ? (
            <Button variant="outline" size="sm" className={tap} onClick={openNew}>
              <Plus className="h-4 w-4" aria-hidden />
              Урок
            </Button>
          ) : null
        }
      >
        Уроки
      </PaneTitle>

      {list.length ? (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
            onDragEnd={({ active, over }: DragEndEvent) => {
              if (over) moveTo(String(active.id), place(over.id) - 1);
            }}
            accessibility={{
              announcements,
              screenReaderInstructions: { draggable: "Пробел — взять урок, стрелки вверх и вниз — переставить, пробел — оставить, Escape — отменить." },
            }}
          >
            <SortableContext items={list.map((l) => l.id)} strategy={verticalListSortingStrategy}>
              <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                {list.map((l, i) => (
                  <LessonRow
                    key={l.id}
                    lesson={l}
                    index={i}
                    total={list.length}
                    passed={passedBy(l)}
                    reached={interns.filter((x) => hasStage(x, l.stage)).length}
                    onMove={(by) => moveTo(l.id, i + by)}
                    onEdit={() => openEdit(l)}
                    onCopy={() =>
                      setEditing({
                        draftKey: `${ws}:lesson:copy:${l.id}`,
                        initial: { ...draftOf(l), id: null, title: `${l.title.slice(0, 110)} — копия` },
                        title: "Копия урока",
                        lesson: null,
                      })
                    }
                    onToggle={() => togglePublished(l)}
                    onDelete={() => remove(l)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        </>
      ) : (
        <EmptyBlock
          title={game.lessons.length ? "Уроков пока нет" : "Уроков пока нет — стажёры начнут без них"}
          action={
            <>
              {game.lessons.length ? null : (
                // Предложение рассчитано на середину страницы, а здесь всё по левому краю.
                <div className="[&>div]:items-start">
                  <StarterOffer ws={ws} lessons={game.lessons} refresh={refreshGame} />
                </div>
              )}
              <Button variant="outline" size="sm" className={tap} onClick={openNew}>
                <Plus className="h-4 w-4" aria-hidden />
                Написать свой
              </Button>
            </>
          }
        >
          {!game.lessons.length
            ? "Урок — короткий текст или видео и пара вопросов. Возьмите готовый набор о роликах по сценам: он разложится по всем уровням, а вы поправите под себя."
            : stage === "start"
              ? "Начните с урока о том, как проходит стажировка."
              : "Без уроков стажёр на этом уровне сразу перейдёт к заданию."}
        </EmptyBlock>
      )}

      {game.lessons.length ? (
        <StarterOffer ws={ws} lessons={game.lessons} refresh={refreshGame} hint="Есть готовые уроки о роликах по сценам, ваши останутся как были." />
      ) : null}

      {editing ? (
        <LessonSheet
          key={editing.draftKey}
          title={editing.title}
          description={editing.lesson && passedBy(editing.lesson).length ? "Кто уже прошёл урок, проходить заново не будет." : undefined}
          draftKey={editing.draftKey}
          initial={editing.initial}
          onSave={(d) => save(d, editing)}
          onDelete={editing.lesson ? () => remove(editing.lesson as InternLesson) : undefined}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function LessonRow({
  lesson,
  index,
  total,
  passed,
  reached,
  onMove,
  onEdit,
  onCopy,
  onToggle,
  onDelete,
}: {
  lesson: InternLesson;
  index: number;
  total: number;
  passed: Intern[];
  /** Скольким стажёрам уровень уже открыт. */
  reached: number;
  onMove: (by: -1 | 1) => void;
  onEdit: () => void;
  onCopy: () => void;
  onToggle: () => Promise<void>;
  onDelete: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, run] = useBusy();
  const calm = useMediaQuery("(prefers-reduced-motion: reduce)");
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: lesson.id,
    ...(calm ? { transition: null } : {}),
  });

  const inside = [
    lesson.videoUrl ? "видео" : "",
    lesson.quiz.length ? `тест на ${lesson.quiz.length} ${pluralRu(lesson.quiz.length, ["вопрос", "вопроса", "вопросов"])}` : "",
  ].filter(Boolean);
  const facts = inside.length ? inside.join(", ") : "только текст";
  // Скрыли или вернули на доработку — прошедших может быть больше, чем тех, кому уровень открыт сейчас.
  const seen = Math.max(reached, passed.length);
  const progress = seen ? `прошли ${passed.length} из ${seen}` : "никому ещё не открыт";
  const video = safeHref(lesson.videoUrl);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      aria-busy={busy}
      className={cn("relative bg-card", busy && "opacity-60", isDragging && "z-10 shadow-lg ring-1 ring-ring")}
    >
      <div className="flex items-center gap-1 pr-2">
        {total > 1 ? (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-roledescription="перетаскивание"
            aria-label={`Переставить урок «${lesson.title}»`}
            title="Перетащите, чтобы переставить"
            className="-mr-2 ml-1 hidden h-9 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing sm:flex [@media(pointer:coarse)]:hidden"
          >
            <GripVertical className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          className="group flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <Frame off={!lesson.published}>{index + 1}</Frame>
          <span className="min-w-0 flex-1">
            <span className={cn("line-clamp-2 break-words text-sm font-medium leading-5", !lesson.published && "text-muted-foreground")}>{lesson.title}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] leading-5 text-muted-foreground">
              {!lesson.published ? (
                <span className="inline-flex items-center gap-1 font-medium text-warning">
                  <EyeOff className="h-3.5 w-3.5" aria-hidden />
                  скрыт от стажёров
                </span>
              ) : null}
              <span>{facts}</span>
              <span className="tabular-nums">{progress}</span>
            </span>
          </span>
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground motion-reduce:transition-none", open && "rotate-180")}
            aria-hidden
          />
        </button>
        <Button variant="outline" size="sm" className={cn(tap, "hidden sm:inline-flex")} aria-label={`Изменить урок «${lesson.title}»`} onClick={onEdit}>
          Изменить
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`Ещё: урок «${lesson.title}»`} disabled={busy}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8} className="[@media(pointer:coarse)]:[&_[role=menuitem]]:min-h-11">
            <DropdownMenuItem className="sm:hidden" onSelect={onEdit}>
              <Pencil className="h-4 w-4" />
              Изменить
            </DropdownMenuItem>
            {total > 1 ? (
              <>
                <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(-1)}>
                  <ArrowUp className="h-4 w-4" />
                  Поставить выше
                </DropdownMenuItem>
                <DropdownMenuItem disabled={index === total - 1} onSelect={() => onMove(1)}>
                  <ArrowDown className="h-4 w-4" />
                  Поставить ниже
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuItem onSelect={() => void run(onToggle)}>
              {lesson.published ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              {lesson.published ? "Скрыть от стажёров" : "Показать стажёрам"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onCopy}>
              <Copy className="h-4 w-4" />
              Сделать копию
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void run(onDelete)}>
              <Trash2 className="h-4 w-4" />
              Удалить
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {open ? (
        <div className="flex flex-col gap-4 border-t border-border px-4 py-4">
          {video ? (
            <a
              href={video}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(tap, "inline-flex max-w-full items-center gap-2 self-start rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
            >
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
              <span className="shrink-0">Открыть видео</span>
              <span className="min-w-0 truncate text-[12px] font-normal text-muted-foreground">{video.replace(/^https?:\/\//, "")}</span>
            </a>
          ) : null}
          {lesson.body ? <PlainText text={lesson.body} /> : null}
          {lesson.quiz.length ? (
            <div className="border-t border-border pt-3">
              <h4 className="text-sm font-semibold">Тест</h4>
              <ol className="mt-2 flex flex-col gap-3">
                {lesson.quiz.map((q, i) => (
                  <li key={i} className="text-sm">
                    <p className="font-medium">
                      {i + 1}. {q.q}
                    </p>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {q.options.map((o, k) => (
                        <li key={k} className={cn("flex gap-1.5 text-[13px] leading-5", q.answer === k ? "font-medium text-success" : "text-muted-foreground")}>
                          {q.answer === k ? <Check className="mt-0.5 h-4 w-4 shrink-0" aria-label="Верный ответ" /> : <span className="w-4 shrink-0" aria-hidden />}
                          <span className="min-w-0 break-words">{o}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {passed.length ? <p className="text-[13px] text-muted-foreground">Прошли: {passed.map(internLabel).join(", ")}</p> : null}
        </div>
      ) : null}
    </li>
  );
}
