import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import { BodyEditor } from "@/components/interns/desk/editor/BodyEditor";
import { FieldLabel } from "@/components/interns/desk/editor/fields";
import { printOf } from "@/components/interns/desk/editor/source";
import { settle } from "@/components/interns/desk/editor/useTaskForm";
import { PlainText, errorText, tap } from "@/components/interns/desk/program/bits";
import { readDraft, writeDraft } from "@/components/interns/drafts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/utils/format";
import { blankScene, insertScene, joinTask, moveScene, removeScene, splitTask, type DocScene, type TaskDoc } from "@/utils/taskScenes";

const markOf = (head: string) => /^#{1,3}\s+/.exec(head)?.[0] ?? "## ";
const titleOf = (s: DocScene) => s.head.slice(markOf(s.head).length);
/** Раздел добавили и не тронули — при сохранении выпадает. */
const textOf = (doc: TaskDoc) => joinTask({ ...doc, scenes: doc.scenes.filter((s) => titleOf(s).trim() || s.body.trim()) });
const print = (text: string) => printOf(textOf(splitTask(text)));

/**
 * Правка памятки и правил: разделы и промпты своими полями, как в задании.
 * Затереть чужую правку нельзя: перед записью сверяемся с базой.
 */
export function NoteEditor({
  draftKey,
  text,
  label,
  placeholder,
  maxLength,
  load,
  onSave,
  onClose,
}: {
  draftKey: string;
  text: string;
  label: string;
  placeholder: string;
  maxLength: number;
  /** Текст, как он сейчас в базе. */
  load: () => Promise<string>;
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const baseKey = `${draftKey}:base`;
  const [start] = useState(() => {
    const draft = readDraft<string>(draftKey);
    const mine = typeof draft === "string" && draft.trim() !== text.trim() ? draft : null;
    return { mine: mine !== null, doc: splitTask(mine ?? text), base: (mine !== null && readDraft<string>(baseKey)) || print(text) };
  });
  const [doc, setDoc] = useState(start.doc);
  /** Отпечаток текста, от которого правим: сменился — правил кто-то ещё. */
  const [base, setBase] = useState(start.base);
  /** Вариант, прочитанный перед записью: общий список до него ещё не дочитали. */
  const [seen, setSeen] = useState<string | null>(null);
  /** Свой текст, отложенный ради чужого. */
  const [kept, setKept] = useState<TaskDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Сколько раз запись упёрлась в чужую правку: плашка о ней — выше полей, к ней надо подняться. */
  const [stopped, setStopped] = useState(0);
  const clashRef = useRef<HTMLDivElement>(null);
  const focusKey = useRef<string | null>(null);

  useEffect(() => setSeen(null), [text]);
  useEffect(() => {
    if (stopped) clashRef.current?.scrollIntoView({ block: "center" });
  }, [stopped]);
  const theirs = seen ?? text;
  const value = useMemo(() => textOf(doc), [doc]);
  const mine = printOf(value);
  const there = useMemo(() => print(theirs), [theirs]);
  const dirty = mine !== base;
  const moved = there !== base;
  const clash = moved && dirty && there !== mine;
  const over = value.trim().length - maxLength;

  // Своих правок нет — просто показываем новое.
  useEffect(() => {
    if (!moved || dirty) return;
    setDoc(splitTask(theirs));
    setBase(there);
  }, [moved, dirty, theirs, there]);

  const wrote = useRef(start.mine);
  useEffect(() => {
    if (!dirty && !wrote.current) return;
    wrote.current = dirty;
    writeDraft(draftKey, dirty ? value : null);
    writeDraft(baseKey, dirty ? base : null);
  }, [draftKey, baseKey, dirty, value, base]);

  useEffect(() => {
    if (!focusKey.current) return;
    const field = document.getElementById(`${id}-${focusKey.current}`);
    field?.focus();
    field?.closest("section")?.scrollIntoView({ block: "nearest" });
    focusKey.current = null;
  }, [doc, id]);

  function takeTheirs() {
    setKept(doc);
    setDoc(splitTask(theirs));
    setBase(there);
    setError(null);
  }

  async function save(from = base) {
    if (busy || over > 0) return;
    if (!dirty) return onClose();
    setBusy(true);
    setError(null);
    try {
      const fresh = await load();
      const now = print(fresh);
      if (now !== from && now !== mine) {
        setSeen(fresh);
        setBase(from);
        setBusy(false);
        setStopped((n) => n + 1);
        return;
      }
      if (now !== mine) await onSave(value);
      writeDraft(draftKey, null);
      writeDraft(baseKey, null);
      onClose();
    } catch (e) {
      setError(errorText(e, "Не удалось сохранить"));
      setBusy(false);
    }
  }

  const setBody = (key: string | null, change: (body: string) => string) =>
    setDoc((d) => (key === null ? { ...d, intro: change(d.intro) } : { ...d, scenes: d.scenes.map((s) => (s.key === key ? { ...s, body: change(s.body) } : s)) }));

  const body = (key: string | null, text: string, name: string) => (
    <BodyEditor
      body={text}
      eol={doc.eol}
      label={name}
      placeholder={key === null ? placeholder : "Текст раздела"}
      onChange={(next) => setBody(key, () => next)}
      onDrop={(next, said, back) => {
        setBody(key, () => next);
        toast(said, { action: { label: "Вернуть", onClick: () => setBody(key, back) } });
      }}
      onSettle={() => setDoc(settle)}
    />
  );

  function addSection() {
    const s = { ...blankScene(doc, doc.scenes.length), head: "## " };
    focusKey.current = s.key;
    setDoc(insertScene(doc, doc.scenes.length, s));
  }

  function dropSection(s: DocScene, at: number) {
    setDoc(removeScene(doc, s.key));
    if (titleOf(s).trim() || s.body.trim()) {
      const name = titleOf(s).trim();
      toast(name ? `Раздел «${name}» удалён.` : "Раздел удалён.", { action: { label: "Вернуть", onClick: () => setDoc((d) => insertScene(d, at, s)) } });
    }
  }

  return (
    <div
      // Отступ прокрутки — на высоту липкого ряда кнопок: иначе поле под ним не видно.
      className="flex flex-col gap-4 [&_input]:scroll-mb-24 [&_section]:scroll-mb-24 [&_textarea]:scroll-mb-24"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void save();
        }
      }}
    >
      {clash ? (
        <Alert ref={clashRef} tone="warning" title={`«${label}» изменили, пока вы правили`}>
          <details>
            <summary className={`${tap} inline-flex cursor-pointer items-center rounded text-primary hover:underline`}>Посмотреть новый вариант</summary>
            <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-border bg-background p-3">
              {theirs.trim() ? <PlainText text={theirs} /> : <p className="text-sm text-muted-foreground">Текст убрали целиком.</p>}
            </div>
          </details>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className={`${tap} border-foreground/25`} disabled={busy} onClick={takeTheirs}>
              Взять новый вариант
            </Button>
            <Button variant="outline" size="sm" className={`${tap} border-foreground/25`} disabled={busy} onClick={() => void save(there)}>
              Сохранить мой
            </Button>
          </div>
        </Alert>
      ) : null}
      {kept ? (
        <p className="flex flex-wrap items-center gap-x-3 text-[13px] text-muted-foreground">
          Ваш текст отложен.
          <button
            type="button"
            className={`${tap} rounded font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring`}
            onClick={() => {
              setDoc(kept);
              setKept(null);
            }}
          >
            Вернуть свой текст
          </button>
        </p>
      ) : null}

      {body(null, doc.intro, label)}
      {doc.scenes.map((s, i) => (
        <section key={s.key} className="flex flex-col gap-2 border-t border-border pt-4">
          <div className="flex items-end gap-1">
            <div className="min-w-0 flex-1">
              <FieldLabel htmlFor={`${id}-${s.key}`}>Раздел</FieldLabel>
              <Input
                id={`${id}-${s.key}`}
                value={titleOf(s)}
                placeholder="Например: Промпты для картинок"
                className="h-10 font-medium [@media(pointer:coarse)]:h-11"
                onChange={(e) => {
                  const head = markOf(s.head) + e.target.value.trimStart();
                  setDoc((d) => ({ ...d, scenes: d.scenes.map((x) => (x.key === s.key ? { ...x, head } : x)) }));
                }}
              />
            </div>
            <Button variant="ghost" size="icon" title="Выше" aria-label={`Раздел ${i + 1}: поставить выше`} disabled={i === 0} onClick={() => setDoc(moveScene(doc, i, i - 1))}>
              <ArrowUp className="h-4 w-4" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Ниже"
              aria-label={`Раздел ${i + 1}: поставить ниже`}
              disabled={i === doc.scenes.length - 1}
              onClick={() => setDoc(moveScene(doc, i, i + 1))}
            >
              <ArrowDown className="h-4 w-4" aria-hidden />
            </Button>
            <Button variant="ghost" size="icon" title="Удалить раздел" aria-label={`Раздел ${i + 1}: удалить`} onClick={() => dropSection(s, i)}>
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          </div>
          {body(s.key, s.body, titleOf(s).trim() || `Раздел ${i + 1}`)}
        </section>
      ))}
      <div>
        <Button variant="outline" size="sm" className={`${tap} border-dashed`} onClick={addSection}>
          <Plus className="h-4 w-4" aria-hidden />
          Раздел
        </Button>
      </div>

      <div className="sticky bottom-0 z-[1] flex flex-col gap-2 border-t border-border bg-background py-3">
        {error ? (
          <Alert tone="error" title="Не сохранилось">
            {error} Текст на месте — нажмите ещё раз.
          </Alert>
        ) : null}
        {over > 0 ? (
          <p role="status" className="text-[13px] font-medium text-warning">
            Слишком длинно: помещается {formatNumber(maxLength)} знаков, лишних — {formatNumber(over)}. Сократите, и можно будет сохранить.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button className={tap} disabled={busy || over > 0} onClick={() => void save()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            {busy ? "Сохраняю…" : "Сохранить"}
          </Button>
          <Button variant="ghost" className={tap} disabled={busy} onClick={onClose}>
            Закрыть
          </Button>
          {dirty && !clash ? (
            <Button variant="ghost" className={tap} disabled={busy} onClick={takeTheirs}>
              Вернуть как было
            </Button>
          ) : null}
          {dirty ? <span className="text-[13px] text-warning">Не сохранено</span> : null}
        </div>
      </div>
    </div>
  );
}
