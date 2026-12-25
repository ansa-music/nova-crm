import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { readDraft, writeDraft, type TaskDraft } from "@/components/interns/drafts";
import { isStage, lf, printOf, restPrint, sameText, scenesCount, type EditorSource, type StoredDraft } from "@/components/interns/desk/editor/source";
import type { InternStage } from "@/services/internService";
import {
  adoptText,
  blankScene,
  chainTimes,
  copyOfScene,
  dropEmptyPrompts,
  faceName,
  insertScene,
  joinTask,
  matchScenes,
  moveScene,
  numbering,
  readHead,
  rebase,
  removeScene,
  resplit,
  sceneFaces,
  splitTask,
  timesChained,
  type DocScene,
  type TaskDoc,
} from "@/utils/taskScenes";

export type EditorView = "about" | "scenes" | "text";

interface FormState {
  stage: InternStage;
  title: string;
  instructions: string;
  doc: TaskDoc;
  /** Правим одним полем: что в нём сейчас. null — правим по сценам. */
  raw: string | null;
  /** Открытая сцена; null — вступление. */
  sel: string | null;
  /** Снятые сцены, которые просим переснять. */
  again: ReadonlySet<string>;
  /** Время сцены, которое не разобрали, — как написано: само оно в задание не попадёт. */
  unclear: ReadonlyMap<string, string>;
}

interface Base {
  form: TaskDraft;
  doc: TaskDoc;
}

export interface EditorNotice {
  id: number;
  text: string;
  undo: () => void;
  /** Предложение рядом с «Вернуть»: выровнять тайм-коды. */
  extra: { label: string; run: () => void } | null;
}

interface Undo {
  id: number;
  text: string;
  /** Состояние сразу после действия: не трогали — возвращаем точь-в-точь. */
  after: FormState;
  before: FormState;
  /** Успели поправить другое — отменяем только само действие; null — отменить уже нельзя, и то, что было до него, тоже. */
  reverse: ((cur: FormState) => FormState) | null;
  chain: boolean;
}

const UNDO_MAX = 20;
const DRAFT_MS = 500;

const baseOf = (form: TaskDraft): Base => ({ form, doc: splitTask(form.scenario) });

/** Разобранный текст поля; само поле пока не трогали — сцены как были. */
function docOf(s: FormState, base: Base): TaskDoc {
  if (s.raw === null || s.raw === lf(joinTask(s.doc))) return s.doc;
  return adoptText(s.doc, s.doc.eol === "\r\n" ? s.raw.replace(/\n/g, "\r\n") : s.raw, base.doc);
}

/** «## », вписанное в поле сцены, — уже отдельная сцена: счёт должен совпасть с текстом. */
export function settle(doc: TaskDoc): TaskDoc {
  if (splitTask(joinTask(doc)).scenes.length === doc.scenes.length) return doc;
  return [null, ...doc.scenes.map((s) => s.key)].reduce<TaskDoc>((d, key) => resplit(d, key), doc);
}

const scenarioOf = (s: FormState) => (s.raw === null ? joinTask(s.doc) : s.raw);

/** Сменили вид или открытую сцену — это не правка: отмена всё ещё вернёт точь-в-точь. */
const untouched = (a: FormState, b: FormState) =>
  a === b || (a.stage === b.stage && a.title === b.title && a.instructions === b.instructions && lf(scenarioOf(a)) === lf(scenarioOf(b)));

function stateFrom(form: TaskDraft, doc: TaskDoc, again: ReadonlySet<string> = new Set(), unclear: ReadonlyMap<string, string> = new Map()): FormState {
  return { stage: form.stage, title: form.title, instructions: form.instructions, doc, raw: null, sel: doc.scenes[0]?.key ?? null, again, unclear };
}

const withBody = (doc: TaskDoc, key: string | null, body: string): TaskDoc =>
  key === null ? { ...doc, intro: body } : { ...doc, scenes: doc.scenes.map((x) => (x.key === key ? { ...x, body } : x)) };
const bodyOf = (doc: TaskDoc, key: string | null) => (key === null ? doc.intro : (doc.scenes.find((x) => x.key === key)?.body ?? ""));

/** Чужой текст на месте прежнего: знакомые сцены остаются собой, счёт — уже от него. */
const settled = (prev: TaskDoc, text: string): TaskDoc => {
  const doc = adoptText(prev, text);
  return { ...doc, scenes: doc.scenes.map((s, i) => ({ ...s, origin: i + 1 })) };
};

function restore(source: EditorSource, base: Base): { state: FormState; stale: boolean } | null {
  const saved = readDraft<StoredDraft>(source.draftKey);
  if (!saved || typeof saved.scenario !== "string") return null;
  const form: TaskDraft = {
    stage: isStage(saved.stage) ? saved.stage : source.initial.stage,
    title: typeof saved.title === "string" ? saved.title : source.initial.title,
    scenario: saved.scenario,
    instructions: typeof saved.instructions === "string" ? saved.instructions : source.initial.instructions,
  };
  const same = (Object.keys(form) as Array<keyof TaskDraft>).every((k) => sameText(form[k], source.initial[k]));
  if (same && !saved.times?.length) {
    // Это уже в базе: иначе после чужой правки он всплыл бы как «несохранённое».
    writeDraft(source.draftKey, null);
    return null;
  }
  const moved = saved.base !== undefined && saved.base !== printOf(source.initial.scenario);
  const stale = Boolean(source.stored) && (moved || (saved.rest !== undefined && saved.rest !== restPrint(source.initial)));
  let doc = adoptText(base.doc, form.scenario);
  if (saved.map?.length === doc.scenes.length) {
    const map = saved.map;
    // Номера в черновике — от прежнего текста: на новый их переносим только по самому тексту сцены.
    const now = moved ? matchScenes(base.doc.scenes, doc.scenes, "text") : [];
    doc = {
      ...doc,
      scenes: doc.scenes.map((s, i) => {
        const n = map[i];
        const at = typeof n !== "number" ? null : moved ? now[i] : n - 1;
        const known = at === null ? undefined : base.doc.scenes[at];
        return known ? { ...s, key: known.key, origin: known.origin } : { ...s, key: `d${i}`, origin: null };
      }),
    };
  }
  const again = new Set((saved.again ?? []).flatMap((n) => (doc.scenes[n - 1] ? [doc.scenes[n - 1].key] : [])));
  const unclear = new Map((saved.times ?? []).flatMap(([n, text]) => (doc.scenes[n - 1] ? [[doc.scenes[n - 1].key, text] as const] : [])));
  return { state: stateFrom(form, doc, again, unclear), stale };
}

/** На какой сцене стоит курсор (с единицы, 0 — до первой). Строка заголовка — уже её. */
export function sceneAt(text: string, caret: number): number {
  const end = text.indexOf("\n", caret);
  return splitTask(end < 0 ? text : text.slice(0, end)).scenes.length;
}

/** Где в общем поле начинается сцена. */
export function offsetOf(doc: TaskDoc, key: string | null): number {
  const at = doc.scenes.findIndex((s) => s.key === key);
  return at < 0 ? 0 : lf(joinTask({ ...doc, scenes: doc.scenes.slice(0, at) }) + "\n").length - 1;
}

/**
 * Вся правка одного задания: сцены, общий текст, форма, черновик и отмена.
 * Черновик один на оба вида; правда — текст, поэтому виды не расходятся.
 */
export function useTaskForm(source: EditorSource, opts: { scene?: number; start: (scenes: number, blank: boolean) => EditorView }) {
  const [base, setBase] = useState<Base>(() => baseOf(source.initial));
  const [found] = useState(() => restore(source, base));
  const [restored, setRestored] = useState(Boolean(found));
  const [state, setState] = useState<FormState>(() => {
    const s = found?.state ?? stateFrom(source.initial, base.doc);
    const asked = opts.scene ? s.doc.scenes.find((x) => x.origin === opts.scene) : undefined;
    const view = opts.start(s.doc.scenes.length, !joinTask(s.doc).trim());
    return { ...s, sel: asked?.key ?? s.sel, raw: view === "scenes" ? null : fieldText(s.doc, view) };
  });
  const [view, setViewState] = useState<EditorView>(() => opts.start(state.doc.scenes.length, !joinTask(state.doc).trim()));
  /** Подставленное готовое задание: само по себе оно ещё не правка, если не легло поверх своего текста (`over`). */
  const [picked, setPicked] = useState<{ id: string; form: TaskDraft; over: boolean } | null>(null);
  const [undos, setUndos] = useState<Undo[]>([]);
  const [hidden, setHidden] = useState(0);
  const undoId = useRef(0);

  const stateRef = useRef(state);
  stateRef.current = state;
  const baseRef = useRef(base);
  baseRef.current = base;
  const viewRef = useRef(view);
  viewRef.current = view;

  const put = useCallback((next: FormState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  const edit = useCallback((fn: (s: FormState) => FormState) => put(fn(stateRef.current)), [put]);

  // Разбор большого текста ждёт паузы в печати: поле не должно тормозить.
  const slowRaw = useDeferredValue(state.raw);
  const doc = useMemo(() => docOf({ ...state, raw: slowRaw }, base), [state, slowRaw, base]);
  const scenario = useMemo(() => scenarioOf(state), [state]);

  const same = (f: TaskDraft) =>
    state.stage === f.stage && state.title.trim() === f.title.trim() && sameText(state.instructions, f.instructions) && sameText(scenario, f.scenario);
  const changed = !same(base.form) || doc.scenes.some((s) => state.unclear.has(s.key));
  const own = changed && !(picked && same(picked.form));
  const dirty = own || Boolean(changed && picked?.over);

  // --- черновик ---------------------------------------------------------

  // Черновик на задание один, а вкладок бывает две: чужой не стираем.
  const wrote = useRef(Boolean(found));
  const saveDraft = useCallback(() => {
    const s = stateRef.current;
    const b = baseRef.current;
    const text = scenarioOf(s);
    const d = docOf(s, b);
    const times = d.scenes.flatMap((x, i): Array<[number, string]> => (s.unclear.has(x.key) ? [[i + 1, s.unclear.get(x.key) ?? ""]] : []));
    const clean =
      !times.length && s.stage === b.form.stage && s.title === b.form.title && sameText(s.instructions, b.form.instructions) && sameText(text, b.form.scenario);
    if (clean) {
      if (wrote.current) writeDraft(source.draftKey, null);
      wrote.current = false;
      return;
    }
    const draft: StoredDraft = {
      stage: s.stage,
      title: s.title,
      scenario: text,
      instructions: s.instructions,
      base: printOf(b.form.scenario),
      rest: restPrint(b.form),
      map: d.scenes.map((x) => x.origin),
      again: d.scenes.flatMap((x, i) => (s.again.has(x.key) ? [i + 1] : [])),
      times,
    };
    wrote.current = true;
    writeDraft(source.draftKey, draft);
  }, [source.draftKey]);

  const closed = useRef(false);
  useEffect(() => {
    const t = window.setTimeout(saveDraft, DRAFT_MS);
    return () => window.clearTimeout(t);
  }, [state, base, saveDraft]);
  useEffect(() => {
    const flush = () => {
      if (!closed.current) saveDraft();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, [saveDraft]);
  /** Сохранили в базу — черновик больше не нужен. */
  const dropDraft = useCallback(() => {
    closed.current = true;
    if (wrote.current) writeDraft(source.draftKey, null);
  }, [source.draftKey]);

  /** Правка одной сцены (или вступления, `key` null). */
  const editBody = useCallback(
    (key: string | null, body: string) => edit((s) => ({ ...s, doc: withBody(s.doc, key, body) })),
    [edit]
  );

  // --- отмена -----------------------------------------------------------

  const remember = useCallback((before: FormState, after: FormState, text: string, reverse: Undo["reverse"], chain = false) => {
    const id = ++undoId.current;
    setUndos((list) => [...list, { id, text, before, after, reverse, chain }].slice(-UNDO_MAX));
  }, []);

  /** `exact` — только если после действия ничего не печатали: иначе отмена — дело самого поля. */
  const undoLast = useCallback((exact = false) => {
    const last = undos[undos.length - 1];
    const cur = stateRef.current;
    if (!last || (exact && !untouched(cur, last.after))) return false;
    const shown = (s: FormState): FormState => {
      const d = settle(docOf(s, baseRef.current));
      return { ...s, doc: d, raw: fieldText(d, viewRef.current) };
    };
    if (untouched(cur, last.after)) put(shown(last.before));
    else if (last.reverse) put(shown(last.reverse({ ...cur, doc: settle(docOf(cur, baseRef.current)), raw: null })));
    else return false;
    setUndos((list) => list.filter((u) => u.id !== last.id));
    return true;
  }, [undos, put]);

  /** Действие со сценами: одна запись отмены и пометка о сдвинутых номерах. */
  const act = useCallback(
    (op: (doc: TaskDoc) => TaskDoc, say: (doc: TaskDoc, was: TaskDoc) => string, sel: (doc: TaskDoc) => string | null, reverse: (doc: TaskDoc) => TaskDoc) => {
      const before = stateRef.current;
      const from = settle(before.doc);
      const next = op(from);
      if (next === from) return;
      const after = { ...before, doc: next, sel: sel(next) };
      put(after);
      const nums = (d: TaskDoc) => new Map(d.scenes.map((s) => [s.key, readHead(s.head).num]));
      const was = nums(from);
      const shifted = [...nums(next)].some(([key, n]) => was.has(key) && was.get(key) !== n);
      const text = say(next, from);
      remember(
        before,
        after,
        shifted ? `${text} Номера сцен поправлены.` : text,
        (cur) => {
          const d = reverse(cur.doc);
          return { ...cur, doc: d, sel: d.scenes.some((s) => s.key === cur.sel) ? cur.sel : (d.scenes[0]?.key ?? null) };
        },
        timesChained(from) && !timesChained(next)
      );
    },
    [put, remember]
  );

  const addScene = useCallback(
    (at?: number) => {
      let key = "";
      act(
        (d) => {
          const pos = at ?? d.scenes.length;
          const s = blankScene(d, pos);
          key = s.key;
          return insertScene(d, pos, s);
        },
        (d) => `${nameIn(d, key)} добавлена.`,
        () => key,
        (d) => removeScene(d, key)
      );
    },
    [act]
  );

  const copyScene = useCallback(
    (key: string) => {
      let made = "";
      act(
        (d) => {
          const at = d.scenes.findIndex((s) => s.key === key);
          if (at < 0) return d;
          const s = copyOfScene(d.scenes[at]);
          made = s.key;
          return insertScene(d, at + 1, s);
        },
        () => "Копия стоит следом.",
        () => made,
        (d) => removeScene(d, made)
      );
    },
    [act]
  );

  const dropScene = useCallback(
    (key: string) => {
      const at = stateRef.current.doc.scenes.findIndex((s) => s.key === key);
      const gone: DocScene | undefined = stateRef.current.doc.scenes[at];
      if (!gone) return;
      act(
        (d) => removeScene(d, key),
        (_, was) => `${nameIn(was, key)} ${isPart(was, key) ? "удалён" : "удалена"}.`,
        (d) => (d.scenes[at] ?? d.scenes[at - 1])?.key ?? null,
        (d) => insertScene(d, at, gone)
      );
    },
    [act]
  );

  const shiftScene = useCallback(
    (key: string, to: number) => {
      const from = stateRef.current.doc.scenes.findIndex((s) => s.key === key);
      if (from < 0) return;
      act(
        (d) => moveScene(d, from, to),
        (d, was) => {
          const n = faceOf(d, key)?.num;
          if (isPart(was, key)) return `${nameIn(was, key)} переставлен.`;
          return n === faceOf(was, key)?.num ? `${nameIn(was, key)} переставлена.` : `${nameIn(was, key)} теперь ${n}-я.`;
        },
        () => key,
        (d) =>
          moveScene(
            d,
            d.scenes.findIndex((s) => s.key === key),
            Math.min(from, d.scenes.length - 1)
          )
      );
    },
    [act]
  );

  /** Поменять всё разом (готовое задание, чужой вариант, «начать заново») — отменить можно, пока не правили дальше. */
  const replaceAll = useCallback(
    (form: TaskDraft, text: string, doc?: TaskDoc) => {
      const before = stateRef.current;
      const next = stateFrom(form, doc ?? splitTask(form.scenario));
      const after = { ...next, raw: fieldText(next.doc, viewRef.current) };
      put(after);
      if (scenarioOf(before).trim()) remember(before, after, text, null);
    },
    [put, remember]
  );

  /** Промпт удаляется одним нажатием — вернуть его можно так же, даже если текст уже правили (`back`). */
  const swapBody = useCallback(
    (key: string | null, body: string, text: string, back: (body: string) => string) => {
      const before = stateRef.current;
      editBody(key, body);
      remember(before, stateRef.current, text, (cur) => ({ ...cur, doc: withBody(cur.doc, key, back(bodyOf(cur.doc, key))) }));
    },
    [editBody, remember]
  );

  /** Из поля сцены ушли: вписанные «## » становятся сценами. `was` — что в поле было до вставки. */
  const settleNow = useCallback(
    (key: string | null, was?: string) => {
      const cur = stateRef.current;
      const doc = settle(cur.doc);
      if (doc === cur.doc) return;
      const after = { ...cur, doc };
      put(after);
      const old = new Set(cur.doc.scenes.map((s) => s.key));
      const fresh = doc.scenes.filter((s) => !old.has(s.key)).map((s) => s.key);
      if (!fresh.length) return;
      const left = bodyOf(doc, key);
      remember({ ...cur, doc: withBody(cur.doc, key, was ?? left) }, after, `Добавлено: ${scenesCount(fresh.length)}.`, (c) => {
        const d = fresh.reduce(removeScene, c.doc);
        const back = was !== undefined && bodyOf(d, key) === left ? withBody(d, key, was) : d;
        return { ...c, doc: back, sel: back.scenes.some((s) => s.key === c.sel) ? c.sel : key };
      });
    },
    [put, remember]
  );

  /** Незакрытый промпт прятал сцены: `fixed` — тот же текст, где он закрыт. */
  const closePrompt = useCallback(
    (fixed: string) => {
      const before = stateRef.current;
      const doc = before.raw === null ? adoptText(before.doc, fixed, baseRef.current.doc) : before.doc;
      const after = { ...before, doc, raw: before.raw === null ? null : fixed };
      put(after);
      remember(before, after, "Промпт закрыт, сцены снова на месте.", null);
    },
    [put, remember]
  );

  const last = undos[undos.length - 1];
  const live = last && last.id !== hidden && (last.reverse || untouched(state, last.after)) ? last : null;
  const notice: EditorNotice | null = live
    ? {
        id: live.id,
        text: live.text,
        undo: () => void undoLast(),
        extra:
          // Второй правкой подряд цепочку уже не «рвут» — но она всё ещё не такая, как была.
          (live.chain || timesChained(base.doc)) && !timesChained(state.doc)
            ? {
                label: "Выровнять тайм-коды",
                run: () => {
                  const before = stateRef.current;
                  const after = { ...before, doc: chainTimes(before.doc) };
                  put(after);
                  const heads = (d: TaskDoc) => new Map(d.scenes.map((s) => [s.key, s.head]));
                  const [was, now] = [heads(before.doc), heads(after.doc)];
                  remember(before, after, "Тайм-коды снова идут подряд.", (cur) => ({
                    ...cur,
                    doc: { ...cur.doc, scenes: cur.doc.scenes.map((s) => (s.head === now.get(s.key) ? { ...s, head: was.get(s.key) ?? s.head } : s)) },
                  }));
                },
              }
            : null,
      }
    : null;

  // --- виды -------------------------------------------------------------

  const setView = useCallback(
    (next: EditorView, caret?: number) => {
      const s = stateRef.current;
      const d = settle(docOf(s, baseRef.current));
      let sel = s.raw !== null && caret !== undefined ? (d.scenes[sceneAt(lf(joinTask(d)), caret) - 1]?.key ?? null) : s.sel;
      if (sel !== null && !d.scenes.some((x) => x.key === sel)) sel = d.scenes[0]?.key ?? null;
      // Сцен до этого не было — открываем первую, а не вступление.
      if (sel === null && (!d.intro.trim() || !s.doc.scenes.length)) sel = d.scenes[0]?.key ?? null;
      put({ ...s, doc: d, sel, raw: next === "scenes" ? null : fieldText(d, next) });
      setViewState(next);
    },
    [put]
  );

  return {
    base,
    /** Своих правок нет, а задание в базе сменилось — показываем новое. */
    follow: useCallback(
      (form: TaskDraft) => {
        const { doc: was, sel } = stateRef.current;
        const doc = settled(was, form.scenario);
        const next = { form, doc };
        baseRef.current = next;
        setBase(next);
        setUndos([]);
        // Открытая сцена остаётся открытой: убрали её — ближайшая на том же месте.
        const at = was.scenes.findIndex((s) => s.key === sel);
        const kept = sel === null || doc.scenes.some((s) => s.key === sel) ? sel : (doc.scenes[Math.min(at, doc.scenes.length - 1)]?.key ?? null);
        put({ ...stateFrom(form, doc), sel: kept, raw: fieldText(doc, viewRef.current) });
      },
      [put]
    ),
    /** Оставить свой текст поверх чужой правки: сцены считаем от нового. */
    rebaseOn: useCallback(
      (form: TaskDraft) => {
        const next = baseOf(form);
        const s = stateRef.current;
        const was = baseRef.current;
        const mine = <K extends "stage" | "title" | "instructions">(k: K): FormState[K] => (sameText(s[k], was.form[k]) ? (form[k] as FormState[K]) : s[k]);
        // Чего здесь не трогали, остаётся по-ихнему.
        const doc = sameText(scenarioOf(s), was.form.scenario) ? settled(s.doc, form.scenario) : rebase(docOf(s, was), was.doc, next.doc);
        // Прежние состояния считали сцены от старого текста — к ним уже не вернуться.
        setUndos([]);
        put({ ...s, stage: mine("stage"), title: mine("title"), instructions: mine("instructions"), doc, raw: s.raw === null ? null : lf(joinTask(doc)) });
        baseRef.current = next;
        setBase(next);
      },
      [put]
    ),
    state,
    doc,
    scenario,
    changed,
    dirty,
    /** На экране свой текст, а не подставленный целиком. */
    own: own && Boolean(scenario.trim()),
    restored,
    stale: Boolean(found?.stale),
    forgetRestored: useCallback(() => setRestored(false), []),
    picked,
    setPicked,
    edit,
    view,
    setView,
    select: useCallback((sel: string | null) => edit((s) => ({ ...s, doc: settle(s.doc), sel })), [edit]),
    editBody,
    swapBody,
    editHead: useCallback(
      (key: string, head: string) => edit((s) => ({ ...s, doc: { ...s.doc, scenes: s.doc.scenes.map((x) => (x.key === key ? { ...x, head } : x)) } })),
      [edit]
    ),
    setAgain: useCallback(
      (key: string, on: boolean) =>
        edit((s) => {
          const again = new Set(s.again);
          if (on) again.add(key);
          else again.delete(key);
          return { ...s, again };
        }),
      [edit]
    ),
    /** Время, которое не разобрали; null — разобрали или стёрли. */
    setUnclear: useCallback(
      (key: string, text: string | null) =>
        edit((s) => {
          if ((s.unclear.get(key) ?? null) === text) return s;
          const unclear = new Map(s.unclear);
          if (text === null) unclear.delete(key);
          else unclear.set(key, text);
          return { ...s, unclear };
        }),
      [edit]
    ),
    settleNow,
    closePrompt,
    addScene,
    copyScene,
    dropScene,
    shiftScene,
    replaceAll,
    notice,
    hideNotice: useCallback((id: number) => setHidden(id), []),
    undoLast,
    /** Текст и сцены для записи: без пустых промптов и с тем же счётом сцен, что у базы. */
    final: useCallback(() => finalOf(stateRef.current, baseRef.current), []),
    dropDraft,
  };
}

export type TaskForm = ReturnType<typeof useTaskForm>;

const faceOf = (doc: TaskDoc, key: string) => sceneFaces(doc)[doc.scenes.findIndex((s) => s.key === key)];
/** Раздел без номера («Подготовка») — не сцена: и род другой. */
const isPart = (doc: TaskDoc, key: string) => faceOf(doc, key)?.num === null;
function nameIn(doc: TaskDoc, key: string): string {
  const face = faceOf(doc, key);
  if (!face) return "Сцена";
  return face.num === null && face.title ? `Раздел ${faceName(face)}` : faceName(face);
}

/** Поле «всё сразу»: в «О задании» оно есть, только пока задание пустое. */
function fieldText(doc: TaskDoc, view: EditorView): string | null {
  const text = lf(joinTask(doc));
  return view === "text" || !text.trim() ? text : null;
}

function finalOf(s: FormState, base: Base): { text: string; doc: TaskDoc; again: number[]; base: Base; form: Omit<TaskDraft, "scenario"> } {
  let doc = settle(docOf(s, base));
  doc = {
    ...doc,
    scenes: doc.scenes.map((x, i) => {
      const old = x.origin === null ? undefined : base.doc.scenes[x.origin - 1];
      const body = old?.body === x.body ? x.body : dropEmptyPrompts(x.body, doc.eol);
      // Пробел на конце текста база обрежет, и «## » без слов перестанет быть сценой.
      const bare = i === doc.scenes.length - 1 && !body.trim() && !x.head.replace(/^#+/, "").trim();
      return bare ? { ...x, head: `## Сцена ${(numbering(doc) ?? 1) + i}`, body } : body === x.body ? x : { ...x, body };
    }),
  };
  const text = joinTask(doc).trim();
  // Отступ перед первым «## » тоже обрежется, и сцен станет на одну больше.
  if (splitTask(text).scenes.length !== doc.scenes.length) doc = adoptText(doc, text, base.doc);
  return {
    text,
    doc,
    again: doc.scenes.flatMap((x, i) => (s.again.has(x.key) ? [i + 1] : [])),
    base,
    form: { stage: s.stage, title: s.title.trim(), instructions: s.instructions.trim() },
  };
}
