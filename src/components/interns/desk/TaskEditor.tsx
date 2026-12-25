import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Eye, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CloseOnBack, Dialog, DialogOverlay, DialogPortal, keepOpenUnderPopup } from "@/components/ui/dialog";
import type { TaskDraft } from "@/components/interns/drafts";
import { useDesk, type EditorRequest } from "@/components/interns/desk/deskContext";
import { levelVars, lvBorder, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { AboutPane } from "@/components/interns/desk/editor/AboutPane";
import { askInPlace } from "@/components/interns/desk/editor/ask";
import { BodyEditor } from "@/components/interns/desk/editor/BodyEditor";
import { changeWords, noteScene } from "@/components/interns/desk/editor/notify";
import { Preview } from "@/components/interns/desk/editor/Preview";
import { SceneList } from "@/components/interns/desk/editor/SceneList";
import { ScenePane } from "@/components/interns/desk/editor/ScenePane";
import { aboutRequest, formPrint, lf, sameText, sourceOf, taskForm, templateForm, willQueue } from "@/components/interns/desk/editor/source";
import { TextPane } from "@/components/interns/desk/editor/TextPane";
import { UndoBar } from "@/components/interns/desk/editor/UndoBar";
import { useTaskForm, type EditorView } from "@/components/interns/desk/editor/useTaskForm";
import { useCanHover, useIsTablet } from "@/hooks/useMediaQuery";
import {
  InternTaskChangedError,
  addTemplateOnce,
  fetchInternStaffNow,
  giveTaskOnce,
  rereadInternStaff,
  saveInternTask,
  sendInternMessage,
} from "@/services/internDeskService";
import { internLabel, refreshInternStaff, returnInternTask, saveInternTemplate, stageLabel, taskTitle } from "@/services/internService";
import { cn } from "@/utils/cn";
import { adoptText, changesOf, faceName, openPrompt, sceneFaces, sceneText } from "@/utils/taskScenes";

const SCENARIO_MAX = 100_000;
const HINT_MAX = 50_000;
const NO_SHOTS: ReadonlySet<number> = new Set();

const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message.replace(/([^.!?])$/, "$1.") : "Нет ответа от базы.");

/** Второй шаг после записи: окно уже закрыто, поэтому о сбое тост ждёт, пока не повторят. */
async function secondStep(run: () => Promise<unknown>, done: string | null, failed: string) {
  try {
    await run();
    if (done) toast.success(done);
  } catch (e) {
    toast.error(`${failed}: ${errorText(e)}`, {
      duration: Infinity,
      closeButton: true,
      action: { label: "Повторить", onClick: () => void secondStep(run, done, failed) },
    });
  }
}

const isField = (t: EventTarget | null) => t instanceof HTMLElement && Boolean(t.closest("input, textarea, select, [contenteditable]"));

/**
 * Редактор задания — один на весь пульт: выдать новое, изменить выданное,
 * собрать готовое. Черновик общий для вида «По сценам» и «Одним текстом».
 */
export function TaskEditor({ request, onClose }: { request: EditorRequest; onClose: () => void }) {
  const desk = useDesk();
  const { ws, data, game, talks } = desk;
  const narrow = useIsTablet();
  const canHover = useCanHover();
  const formId = useId();

  const [source] = useState(() => sourceOf(ws, request));
  const form = useTaskForm(source, {
    scene: request.kind === "task" ? request.scene : undefined,
    start: (scenes, blank) => {
      if (blank || (request.kind === "give" && !request.from)) return "about";
      return scenes ? "scenes" : "text";
    },
  });
  const { state, doc, view, dirty, changed } = form;

  const [peek, setPeek] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blank, setBlank] = useState(false);
  const [tellChoice, setTell] = useState<boolean | null>(null);
  const [backChoice, setBack] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [alsoTemplate, setAlsoTemplate] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const clashRef = useRef<HTMLDivElement>(null);

  // --- задание, как оно сейчас в базе -----------------------------------

  const task = request.kind === "task" ? request.task : null;
  const person = request.kind === "template" ? null : request.intern;
  const live = useMemo(() => (task ? (data.interns.flatMap((i) => i.tasks).find((t) => t.id === task.id) ?? null) : null), [data.interns, task]);
  const now = live ?? task;
  const tpl = request.kind === "template" && !request.copy ? request.template : null;
  const liveTpl = useMemo(() => (tpl ? (data.templates.find((t) => t.id === tpl.id) ?? null) : null), [data.templates, tpl]);
  /** Задания больше нет: сохранять правки некуда. */
  const gone = task ? !live || (live.status === "cancelled" && task.status !== "cancelled") : Boolean(tpl && !liveTpl);
  /** Стажёр сдал работу, пока её правили. */
  const handed = task?.status === "active" && live?.status === "submitted";
  const shotList = task && request.kind === "task" ? game?.interns[request.intern.id]?.shots[task.id]?.scenes : undefined;
  const shots = useMemo<ReadonlySet<number>>(() => (shotList ? new Set(shotList) : NO_SHOTS), [shotList]);
  const running = now?.status === "active";

  // --- чужая правка -----------------------------------------------------

  const [staleDraft, setStaleDraft] = useState(form.stale);
  /** Вариант из отказа базы: общий список до него ещё не дочитали. */
  const [news, setNews] = useState<TaskDraft | null>(null);
  /** Прежние варианты: список, где задание ещё такое, просто отстал. */
  const past = useRef(new Set<string>());
  /** Что отправляли: ответ мог не дойти, и «чужая» правка окажется своей. */
  const sent = useRef(new Set<string>());
  const listed = useMemo(() => (live ? taskForm(live) : liveTpl ? templateForm(liveTpl) : null), [live, liveTpl]);
  const theirs = listed && news && past.current.has(formPrint(listed)) ? news : listed;
  const theirPrint = useMemo(() => (theirs ? formPrint(theirs) : ""), [theirs]);
  const basePrint = useMemo(() => formPrint(form.base.form), [form.base]);
  const moved = Boolean(theirs) && theirPrint !== basePrint;
  const follow = form.follow;
  const quiet = moved && !changed && !saving && !gone;
  useEffect(() => {
    if (quiet && theirs) follow(theirs);
  }, [quiet, theirs, follow]);
  const clash = !saving && !gone && changed && ((moved && !sent.current.has(theirPrint)) || staleDraft);

  const theirWords = useMemo(() => {
    if (!clash || !moved || !theirs) return "";
    const was = form.base.form;
    const doc = adoptText(form.base.doc, theirs.scenario);
    return [
      changeWords(changesOf(form.base.doc, doc), [], !sameText(theirs.instructions, was.instructions), sceneFaces(doc)),
      theirs.stage === was.stage ? "" : `Уровень теперь «${stageLabel(theirs.stage)}».`,
      theirs.title.trim() === was.title.trim() ? "" : `Название теперь «${theirs.title.trim()}».`,
    ]
      .filter(Boolean)
      .join(" ");
  }, [clash, moved, theirs, form.base]);

  function takeTheirs() {
    const next = theirs ?? form.base.form;
    form.rebaseOn(next);
    form.replaceAll(next, "Взяли новый вариант.");
    form.forgetRestored();
    setStaleDraft(false);
    setError(null);
  }

  async function keepMine() {
    if (moved && theirs) form.rebaseOn(theirs);
    setStaleDraft(false);
    await save(true);
  }

  // --- что изменилось — для сообщения стажёру ----------------------------

  const slowDoc = useDeferredValue(doc);
  const slowHint = useDeferredValue(state.instructions);
  const note = useMemo(() => {
    if (!task || !changed) return null;
    const c = changesOf(form.base.doc, slowDoc);
    const again = slowDoc.scenes.flatMap((s, i) => (state.again.has(s.key) ? [i + 1] : []));
    const words = changeWords(c, again, !sameText(slowHint, form.base.form.instructions), sceneFaces(slowDoc));
    return words
      ? {
          text: `Задание изменилось. ${words}`,
          scene: noteScene(c, again),
        }
      : null;
  }, [task, changed, form.base, slowDoc, slowHint, state.again]);
  const canTell = Boolean(note && running && talks && !gone);
  // Стажёр уже снимает: о правке он узнаёт, если ответственный сам не снял галочку.
  const tell = canTell && (tellChoice ?? true);
  const canReturn = Boolean(note && handed && !gone);
  const giveBack = canReturn && (backChoice ?? state.again.size > 0);

  // --- сохранить --------------------------------------------------------

  const canKeep = request.kind === "give" && Boolean(form.scenario.trim()) && !data.templates.some((t) => sameText(t.scenario, form.scenario));
  const saveLabel =
    request.kind === "give"
      ? willQueue(request.intern)
        ? "Добавить в очередь"
        : "Выдать задание"
      : gone
        ? task
          ? "Выдать как новое"
          : "Сохранить как новое"
        : giveBack
          ? "Сохранить и вернуть"
          : "Сохранить";

  async function save(settled = false): Promise<void> {
    if (saving) return;
    setError(null);
    if (clash && !settled) {
      setError("Сначала выберите, чей вариант оставить.");
      clashRef.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    // Прошлая запись дошла, а ответ нет — дальше правим уже от неё.
    if (moved && theirs && sent.current.has(theirPrint)) form.rebaseOn(theirs);
    const f = form.final();
    const unread = f.doc.scenes.findIndex((s) => state.unclear.has(s.key));
    if (unread >= 0) {
      const { key } = f.doc.scenes[unread];
      setPeek(false);
      form.setView("scenes");
      form.select(key);
      setError(`${faceName(sceneFaces(f.doc)[unread])}: время «${state.unclear.get(key)}» непонятно. Напишите так: 0:20–0:27.`);
      window.setTimeout(() => document.getElementById(`scene-${key}-c`)?.focus(), 50);
      return;
    }
    if (!f.text) {
      setBlank(true);
      setPeek(false);
      if (view === "scenes") form.setView("text");
      window.setTimeout(() => textRef.current?.focus(), 0);
      return;
    }
    if (f.text.length > SCENARIO_MAX)
      return setError(`Задание слишком длинное: ${f.text.length.toLocaleString("ru")} знаков, помещается ${SCENARIO_MAX.toLocaleString("ru")}.`);
    if (f.form.instructions.length > HINT_MAX) return setError(`Подсказка слишком длинная: помещается ${HINT_MAX.toLocaleString("ru")} знаков.`);
    if ((task || tpl) && !gone && !changed) {
      toast.success("Всё уже сохранено");
      return onClose();
    }
    const kept = new Set(f.doc.scenes.map((s) => s.origin));
    const lost = task && !gone && (running || handed) ? sceneFaces(f.base.doc).filter((_, i) => shots.has(i + 1) && !kept.has(i + 1)) : [];
    if (lost.length) {
      const many = lost.length > 1;
      const sure = await askInPlace(
        {
          title: many ? `Убрать снятые сцены (${lost.length})?` : "Убрать снятую сцену?",
          description: `Стажёр ${many ? "их уже снял, а в новом тексте их" : "её уже снял, а в новом тексте её"} нет: ${lost.map(faceName).join(", ")}.`,
          confirmLabel: "Убрать",
          cancelLabel: "Продолжить правку",
          destructive: true,
        },
        boxRef.current
      );
      if (!sure) return;
    }

    const title = request.kind === "template" ? f.form.title || taskTitle(f.text, 120) || "Задание" : "";
    const mine: TaskDraft = { stage: f.form.stage, title, scenario: f.text, instructions: f.form.instructions };
    const print = formPrint(mine);
    /** В базе уже другой вариант: показываем его и спрашиваем, чей оставить. */
    const refuse = (next: TaskDraft) => {
      setSaving(false);
      if (sent.current.has(formPrint(next))) {
        form.rebaseOn(next);
        return save(true);
      }
      past.current.add(formPrint(f.base.form));
      setNews(next);
      void rereadInternStaff(ws);
    };

    setSaving(true);
    try {
      if (person && (!task || gone)) {
        const intern = data.interns.find((i) => i.id === person.id) ?? person;
        const where = await giveTaskOnce(ws, intern, mine);
        toast.success(where === "queued" ? "Добавлено в очередь" : `${internLabel(intern)}: задание выдано`);
      } else if (task) {
        sent.current.add(print);
        // Просьба переснять снимает отметку, только пока сцену и правда будут снимать.
        const redo = running || giveBack ? f.again : [];
        await saveInternTask(ws, task.id, {
          stage: mine.stage,
          scenario: mine.scenario,
          instructions: mine.instructions,
          map: f.doc.scenes.map((s, i) => (s.origin !== null && redo.includes(i + 1) ? -s.origin : s.origin)),
          base: f.base.form.scenario,
          was: f.base.form,
        });
      } else if (tpl && !gone) {
        const saved = (await fetchInternStaffNow(ws)).templates.find((t) => t.id === tpl.id);
        if (!saved) throw new Error("Это готовое задание уже удалили.");
        const there = formPrint(templateForm(saved));
        if (there !== print && there !== formPrint(f.base.form)) return refuse(templateForm(saved));
        sent.current.add(print);
        if (there !== print) await saveInternTemplate(ws, { id: tpl.id, ...mine });
        toast.success(mine.stage === tpl.stage ? "Сохранено" : `Сохранено в «${stageLabel(mine.stage)}»`);
      } else {
        await addTemplateOnce(ws, mine, data.templates);
        toast.success(`Добавлено в «${stageLabel(mine.stage)}»`);
      }
    } catch (e) {
      const changedTo = e instanceof InternTaskChangedError ? e.task : null;
      // Прошлый раз ответ не дошёл, а задание записалось: в базе уже наш текст.
      if (!changedTo || formPrint(taskForm(changedTo)) !== print) {
        if (changedTo) return refuse(taskForm(changedTo));
        // Удалили или отменили — плашка появится со свежим списком.
        void refreshInternStaff(ws);
        const why = e instanceof InternTaskChangedError ? "Задание изменил кто-то ещё, а прочитать новый вариант не вышло." : errorText(e);
        setError(`${why} Текст на месте — нажмите ещё раз.`);
        setSaving(false);
        return;
      }
    }

    form.dropDraft();
    onClose();
    // Главное уже записано: остальное окно не держит, о сбое скажет тост.
    if (request.kind === "task" && !gone) {
      const { task: edited, intern } = request;
      if (giveBack && note) {
        const text = note.text;
        await secondStep(() => returnInternTask(ws, edited.id, text), "Задание изменено, работа вернулась на доработку", "Задание изменено, но работа не вернулась");
      } else if (tell && note) {
        const { text, scene } = note;
        await secondStep(
          () => sendInternMessage(ws, intern.id, text, { taskId: edited.id, scene }).then(() => void desk.refreshTalks()),
          "Задание изменено, стажёр получит сообщение",
          "Задание изменено, но сообщение стажёру не ушло"
        );
      } else {
        toast.success("Задание изменено");
      }
    }
    if (request.kind === "give" && alsoTemplate && canKeep) {
      const copy = { ...mine, title: taskTitle(f.text, 120) || "Задание" };
      await secondStep(() => addTemplateOnce(ws, copy, data.templates), null, "Задание выдано, но в готовые не сохранилось");
    }
    // Готовое переехало на другой уровень — «Программа» идёт за ним.
    if (request.kind === "template" && mine.stage !== request.stage) desk.openProgram(mine.stage);
    void desk.refreshGame();
  }

  // Задания уже нет — «нажмите ещё раз» больше не к месту.
  useEffect(() => {
    if (gone) setError(null);
  }, [gone]);

  // Текст появился — ошибка «пусто» больше не к месту.
  const hasText = Boolean(form.scenario.trim());
  useEffect(() => {
    if (hasText) setBlank(false);
  }, [hasText]);

  // --- закрыть ----------------------------------------------------------

  const asking = useRef(false);
  async function close() {
    if (saving || asking.current) return;
    if (dirty) {
      asking.current = true;
      const ok = await askInPlace(
        {
          title: "Закрыть без сохранения?",
          description: gone
            ? "Задания уже нет, поэтому открыть его снова не выйдет — ваш текст пропадёт."
            : "Правки останутся черновиком на этом устройстве: откроете задание снова — продолжите с того же места.",
          confirmLabel: "Закрыть",
          cancelLabel: "Продолжить правку",
          destructive: gone,
        },
        boxRef.current
      );
      asking.current = false;
      if (!ok) return;
    }
    if (gone) form.dropDraft();
    onClose();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === "KeyZ") {
      if (form.undoLast(isField(e.target))) e.preventDefault();
    } else if (e.altKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && view === "scenes" && state.sel) {
      const at = state.doc.scenes.findIndex((s) => s.key === state.sel);
      const to = at + (e.key === "ArrowUp" ? -1 : 1);
      e.preventDefault();
      if (to >= 0 && to < state.doc.scenes.length) form.shiftScene(state.sel, to);
    }
  }

  // --- вид --------------------------------------------------------------

  const about = aboutRequest(request, live, shots.size);
  const at = state.doc.scenes.findIndex((s) => s.key === state.sel);
  const scene = at >= 0 ? state.doc.scenes[at] : null;
  const face = scene ? sceneFaces(state.doc)[at] : null;
  const slowText = useDeferredValue(form.scenario);
  const open = useMemo(() => openPrompt(slowText), [slowText]);
  const openAt = open?.scene ? sceneFaces(doc)[open.scene - 1] : null;
  const oneScene = view === "scenes" ? (scene ? sceneText(scene) : state.doc.intro) : null;
  const previewText = useDeferredValue(oneScene ?? form.scenario);
  const tabs: Array<{ key: EditorView | "peek"; label: string }> = narrow
    ? [
        { key: "about", label: "Задание" },
        { key: "scenes", label: "Сцены" },
        { key: "text", label: "Текст" },
        { key: "peek", label: "Просмотр" },
      ]
    : [
        { key: "about", label: "О задании" },
        { key: "scenes", label: "По сценам" },
        { key: "text", label: "Одним текстом" },
      ];
  const tab = narrow && peek ? "peek" : view;

  function openTab(key: EditorView | "peek") {
    if (key === "peek") return setPeek(true);
    setPeek(false);
    if (key !== view) form.setView(key, view === "text" ? textRef.current?.selectionStart : undefined);
  }

  // Сменили сцену — её начало, а не то место, куда долистали прошлую.
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0 });
  }, [state.sel, view, peek]);

  // Справа — та же сцена, на которой стоит курсор в общем тексте.
  const previewRef = useRef<HTMLDivElement>(null);
  const showSection = useCallback((n: number) => {
    const box = previewRef.current;
    const section = box?.querySelectorAll<HTMLElement>("section")[n - 1];
    if (!box) return;
    if (!section) return box.scrollTo({ top: 0 });
    const top = section.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 0 || top > box.clientHeight - 120) box.scrollTo({ top: box.scrollTop + top - 8 });
  }, []);

  const preview = (
    <Preview
      text={previewText}
      hint={oneScene === null ? slowHint : ""}
      empty={view === "scenes" && scene ? "В этой сцене пока пусто." : "Здесь появится задание — так, как его увидит стажёр."}
    />
  );

  async function copyText() {
    try {
      await navigator.clipboard.writeText(lf(form.scenario).trim());
      setCopied(true);
    } catch {
      toast.error("Скопировать не вышло — выделите текст вручную");
    }
  }

  const choice = (
    <>
      <Button variant="outline" size="sm" className="border-foreground/25 [@media(pointer:coarse)]:h-11" onClick={takeTheirs}>
        Взять их вариант
      </Button>
      <Button variant="outline" size="sm" className="border-foreground/25 [@media(pointer:coarse)]:h-11" onClick={() => void keepMine()}>
        Сохранить мой
      </Button>
    </>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && void close()}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          ref={boxRef}
          tabIndex={-1}
          aria-describedby={`${formId}-note`}
          // Тосты уходят в левый угол (index.css): справа внизу — главная кнопка.
          data-sheet-side="right"
          style={levelVars(state.stage)}
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(e) => {
            // На телефоне фокус в поле открыл бы клавиатуру; клавишам окна хватает фокуса на нём самом.
            e.preventDefault();
            if (canHover && view === "about" && state.raw !== null) textRef.current?.focus();
            else if (view !== "text" || !canHover) boxRef.current?.focus();
          }}
          onInteractOutside={(e) => {
            keepOpenUnderPopup(e);
            e.preventDefault();
          }}
          className="nova-vv-fit fixed inset-0 z-[310] flex flex-col overflow-hidden bg-popover text-popover-foreground focus:outline-none lg:inset-4 lg:rounded-xl lg:border lg:border-border lg:shadow-lg"
        >
          <CloseOnBack />

          <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] lg:flex-nowrap lg:px-4 lg:py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <DialogPrimitive.Title className="min-w-0 truncate text-[15px] font-semibold leading-6">{about.title}</DialogPrimitive.Title>
                <button
                  type="button"
                  title="Сменить уровень"
                  aria-label={`Уровень: ${stageLabel(state.stage)}. Сменить`}
                  onClick={() => openTab("about")}
                  className={cn(
                    "relative shrink-0 rounded-md border px-2 py-0.5 text-[12px] font-medium leading-5 after:absolute after:-inset-2.5",
                    lvSoft,
                    lvBorder,
                    lvText
                  )}
                >
                  {stageLabel(state.stage)}
                </button>
              </div>
              <p id={`${formId}-note`} className="truncate text-[12px] leading-5 text-muted-foreground">
                {about.note}
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Вид"
              className="order-last grid w-full grid-flow-col auto-cols-fr gap-1 rounded-lg bg-muted/60 p-1 lg:order-none lg:w-auto lg:auto-cols-auto"
            >
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => openTab(t.key)}
                  className={cn(
                    "h-8 rounded-md px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 max-lg:px-1",
                    tab === t.key ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex flex-1 justify-end max-lg:flex-none">
              <Button variant="ghost" size="icon" aria-label="Закрыть" title="Закрыть (Esc)" onClick={() => void close()}>
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </header>

          {gone ? (
            <div className="shrink-0 border-b border-border px-3 py-2 lg:px-4">
              <Alert
                tone="warning"
                title={live ? "Это задание отменили" : task ? "Это задание удалили" : "Это готовое задание удалили"}
                action={
                  hasText ? (
                    <Button variant="outline" size="sm" className="border-foreground/25 [@media(pointer:coarse)]:h-11" onClick={() => void copyText()}>
                      {copied ? "Скопировано" : "Скопировать текст"}
                    </Button>
                  ) : undefined
                }
              >
                {task ? "Сохранять правки уже некуда, но текст цел: можно выдать его как новое задание." : "Текст цел: можно сохранить его как новое."}
              </Alert>
            </div>
          ) : clash ? (
            <div ref={clashRef} className="shrink-0 border-b border-border px-3 py-2 lg:px-4">
              <Alert
                tone="warning"
                title={staleDraft && !moved ? "Пока черновик лежал, задание изменили" : "Это задание только что изменил кто-то ещё"}
                action={narrow ? undefined : choice}
              >
                {theirWords} Возьмёте их вариант — свой ещё можно будет вернуть.
                {narrow ? <div className="mt-2 flex flex-wrap gap-2">{choice}</div> : null}
              </Alert>
            </div>
          ) : handed ? (
            <div className="shrink-0 border-b border-border px-3 py-2 lg:px-4">
              <Alert tone="info" title="Работу уже сдали">
                Пока вы правили, стажёр всё отправил. Правки сохранятся, но переснимать он будет, только если вернуть работу на доработку.
              </Alert>
            </div>
          ) : form.restored ? (
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 border-b border-border bg-muted/40 px-3 text-[13px] lg:px-4">
              <span className="min-w-0 flex-1 py-2">Вернули то, что вы не успели сохранить.</span>
              <Button
                variant="link"
                size="sm"
                className="px-0 [@media(pointer:coarse)]:h-11"
                onClick={() => {
                  form.replaceAll(form.base.form, "Черновик убран.");
                  form.forgetRestored();
                }}
              >
                Начать заново
              </Button>
              <Button variant="ghost" size="icon" aria-label="Скрыть" className="-mr-2" onClick={form.forgetRestored}>
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          ) : null}

          {open ? (
            <div className="shrink-0 border-b border-border px-3 py-2 lg:px-4">
              <Alert
                tone="warning"
                title={`Промпт ${!openAt ? "в начале задания" : openAt.num !== null ? `в сцене ${openAt.num}` : `в разделе ${openAt.title ? faceName(openAt) : "без названия"}`} не закрыт`}
                action={
                  <Button variant="outline" size="sm" className="border-foreground/25 [@media(pointer:coarse)]:h-11" onClick={() => form.closePrompt(open.fixed)}>
                    Закрыть здесь
                  </Button>
                }
              >
                Поэтому сцен, которые идут дальше, не видно: они стали частью промпта.
              </Alert>
            </div>
          ) : null}

          <div
            className={cn(
              "grid min-h-0 flex-1",
              narrow
                ? "grid-cols-1 grid-rows-[minmax(0,1fr)]"
                : view === "scenes"
                  ? "grid-cols-[clamp(236px,20%,320px)_minmax(0,1fr)_minmax(280px,30%)] grid-rows-[minmax(0,1fr)]"
                  : "grid-cols-[minmax(0,1fr)_minmax(300px,38%)] grid-rows-[minmax(0,1fr)]"
            )}
          >
            {narrow && peek ? (
              <div ref={paneRef} className="scrollbar-thin overflow-y-auto px-3 py-4">
                {view === "scenes" && face ? <p className="mb-2 text-[13px] text-muted-foreground">{faceName(face)} глазами стажёра</p> : null}
                {preview}
              </div>
            ) : view === "scenes" ? (
              <div className="contents max-lg:flex max-lg:min-h-0 max-lg:flex-col">
                <SceneList
                  doc={state.doc}
                  base={form.base.doc}
                  sel={state.sel}
                  shots={shots}
                  marks={request.kind === "task" || (request.kind === "template" && Boolean(request.template) && !request.copy)}
                  strip={narrow}
                  onPick={form.select}
                  onAdd={form.addScene}
                  onMove={form.shiftScene}
                />
                <div ref={paneRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3 py-4 lg:px-5">
                  <div className="mx-auto max-w-3xl">
                    {scene && face ? (
                      <ScenePane
                        key={scene.key}
                        form={form}
                        scene={scene}
                        index={at}
                        face={face}
                        narrow={narrow}
                        shot={scene.origin !== null && shots.has(scene.origin)}
                        canAsk={running}
                      />
                    ) : (
                      <div className="flex flex-col gap-3">
                        <div>
                          <h3 className="text-base font-semibold">{state.doc.scenes.length ? "Начало, до первой сцены" : "Текст задания"}</h3>
                          <p className="text-[13px] text-muted-foreground">
                            {state.doc.scenes.length
                              ? "Общее для всего ролика: стиль, герои, формат."
                              : "Сцен пока нет. Добавьте первую — стажёр будет отмечать их по одной."}
                          </p>
                        </div>
                        <BodyEditor
                          body={state.doc.intro}
                          eol={state.doc.eol}
                          label="Начало задания"
                          placeholder="Например: ролик 9:16, стиль — тёплый мультфильм"
                          onChange={(body) => form.editBody(null, body)}
                          onDrop={(body, text, back) => form.swapBody(null, body, text, back)}
                          onSettle={(was) => form.settleNow(null, was)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : view === "text" ? (
              <div className="min-h-0 p-3 lg:p-4">
                <TextPane form={form} invalid={blank} textRef={textRef} onCaret={showSection} />
              </div>
            ) : (
              <div ref={paneRef} className="scrollbar-thin min-h-0 overflow-y-auto px-3 py-4 lg:px-5">
                <AboutPane form={form} request={request} templates={data.templates} invalid={blank} textRef={textRef} />
              </div>
            )}

            {narrow ? null : (
              <aside aria-label="Как увидит стажёр" className="flex min-h-0 flex-col border-l border-border bg-background/60">
                <p className="flex h-10 shrink-0 items-center gap-2 px-4 text-[12px] font-medium text-muted-foreground">
                  <Eye className="h-3.5 w-3.5" aria-hidden />
                  {oneScene !== null && face ? `${faceName(face)} глазами стажёра` : "Глазами стажёра"}
                </p>
                <div ref={previewRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                  {preview}
                </div>
              </aside>
            )}
          </div>

          <footer className="relative shrink-0 border-t border-border px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 lg:px-4">
            {error ? (
              <Alert tone="error" className="mb-2.5">
                <span className="text-foreground">{error}</span>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:gap-4">
              {form.notice && !clash ? <UndoBar notice={form.notice} onHide={form.hideNotice} className="lg:order-1 lg:max-w-[62%]" /> : null}
              <div className="contents max-lg:flex max-lg:flex-col max-lg:gap-2.5 sm:max-lg:flex-row sm:max-lg:items-center">
                <div className="min-w-0 flex-1 text-[13px]">
                  {canReturn && note ? (
                    <label className="flex cursor-pointer items-start gap-2.5 py-1">
                      <Checkbox checked={giveBack} onCheckedChange={(v) => setBack(v === true)} className="mt-0.5 border-muted-foreground/60" />
                      <span className="min-w-0">
                        <span className="font-medium">Вернуть на доработку с этим замечанием</span>
                        <span className="line-clamp-2 text-[12px] leading-4 text-muted-foreground">{note.text}</span>
                      </span>
                    </label>
                  ) : canTell && note ? (
                    <label className="flex cursor-pointer items-start gap-2.5 py-1">
                      <Checkbox checked={tell} onCheckedChange={(v) => setTell(v === true)} className="mt-0.5 border-muted-foreground/60" />
                      <span className="min-w-0">
                        <span className="font-medium">Сообщить стажёру</span>
                        <span className="line-clamp-2 text-[12px] leading-4 text-muted-foreground">{note.text}</span>
                      </span>
                    </label>
                  ) : canKeep ? (
                    <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2.5 [@media(pointer:coarse)]:min-h-11">
                      <Checkbox checked={alsoTemplate} onCheckedChange={(v) => setAlsoTemplate(v === true)} className="border-muted-foreground/60" />
                      Сохранить и в готовые задания
                    </label>
                  ) : null}
                </div>
                <Button
                  aria-busy={saving || undefined}
                  title="Ctrl+Enter"
                  onClick={() => void save()}
                  className="h-10 min-w-40 shrink-0 lg:order-2 [@media(pointer:coarse)]:h-12 max-sm:w-full"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
                  {saving ? "Сохраняем…" : saveLabel}
                </Button>
              </div>
            </div>
          </footer>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
