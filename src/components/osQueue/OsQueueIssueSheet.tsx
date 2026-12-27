import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, ClipboardPaste, Loader2, Send } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { formChanged, useDirtyClose } from "@/hooks/useDirtyClose";
import { useIsMobile } from "@/hooks/useMediaQuery";
import type { OsQueuePayload } from "@/services/osQueueService";
import type { PaymentMethod } from "@/types";
import { cn } from "@/utils/cn";
import {
  EMPTY_PARSED_ORDER,
  formatTengeShort,
  matchPayMethod,
  osNoteOf,
  parseMoney,
  parseQueueOrder,
  type ParsedQueueOrder,
} from "@/utils/osQueueParse";

export interface QueueCandidate {
  uid: string;
  name: string;
  photoURL?: string | null;
  paused: boolean;
}

export type IssueResult = "ok" | "conflict" | "error";

/** Поля предпросмотра — строками, как в полях ввода. */
interface Form {
  client: string;
  phone: string;
  total: string;
  prepay: string;
  rest: string;
  minutes: string;
  persons: string;
  deadline: string;
  payMethodId: string;
  wishes: string;
  osNote: string;
}

type FieldKey = keyof Form;

/** Что окно знает о форме: введено ли что-то и идёт ли выдача. */
interface DraftState {
  dirty: boolean;
  saving: boolean;
}

function moneyText(n: number | null): string {
  return n === null ? "" : String(n);
}

function formFrom(p: ParsedQueueOrder, methods: readonly PaymentMethod[]): Form {
  const method = p.payMethod ? matchPayMethod(p.payMethod, methods) : null;
  return {
    client: p.client,
    phone: p.phone,
    total: moneyText(p.total),
    prepay: moneyText(p.prepay),
    rest: moneyText(p.rest),
    minutes: p.minutes === null ? "" : String(p.minutes).replace(".", ","),
    persons: p.persons === null ? "" : String(p.persons),
    deadline: p.deadline,
    payMethodId: method?.id ?? "",
    wishes: p.wishes,
    osNote: osNoteOf(p, { payMatched: Boolean(method) }),
  };
}

function numOf(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t.replace(/\s/g, "").replace(",", "."));
  if (Number.isFinite(n) && n > 0) return n;
  return parseMoney(t);
}

/**
 * «Выдать заказ» из «Очереди ОС»: вставка текста заказа → предпросмотр
 * распознанных полей (всё можно поправить) → кому (по умолчанию следующий)
 * → «Выдать» или Ctrl+Enter. На телефоне — лист снизу, на ПК — окно.
 */
export function OsQueueIssueSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shiftLabel: string;
  candidates: QueueCandidate[];
  nextUid: string | null;
  methods: readonly PaymentMethod[];
  today: string;
  /** Строка на стол не ляжет: ОС получит данные и впишет заказ в таблицу. */
  finOnly: boolean;
  onIssue: (payload: OsQueuePayload, recipientUid: string) => Promise<IssueResult>;
}) {
  const mobile = useIsMobile();
  // Поля живут в IssueBody, а окно закрывают здесь — тело сообщает, что введено.
  const [draft, setDraft] = useState<DraftState>({ dirty: false, saving: false });
  const guard = useDirtyClose(draft.dirty, () => props.onOpenChange(false), draft.saving);
  const title = (
    <>
      <Send className="h-5 w-5 text-primary" aria-hidden />
      Выдать заказ · {props.shiftLabel.toLowerCase()} смена
    </>
  );
  const body = <IssueBody key={props.open ? "open" : "closed"} {...props} onDraft={setDraft} />;
  if (mobile) {
    return (
      <Sheet open={props.open} onOpenChange={props.onOpenChange}>
        <SheetContent side="bottom" className="osq-sheet flex max-h-[94dvh] flex-col gap-0 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3" {...guard}>
          <SheetTitle className="flex items-center gap-2 pr-12 font-serif text-[21px] font-light">{title}</SheetTitle>
          <SheetDescription className="sr-only">Вставьте текст заказа, проверьте поля и выдайте следующему по очереди</SheetDescription>
          {body}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="osq-sheet flex max-h-[calc(100dvh-2rem)] max-w-3xl flex-col gap-0 overflow-y-auto overflow-x-hidden" {...guard}>
        <DialogTitle className="flex items-center gap-2 pr-10 font-serif text-[23px] font-light">{title}</DialogTitle>
        <DialogDescription className="sr-only">Вставьте текст заказа, проверьте поля и выдайте следующему по очереди</DialogDescription>
        {body}
      </DialogContent>
    </Dialog>
  );
}

function Label({ children, htmlFor, hint }: { children: ReactNode; htmlFor?: string; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 flex items-baseline justify-between gap-2">
      <span className="eyebrow">{children}</span>
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

const inputCls =
  "h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-[14px] text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary";

function IssueBody({
  onOpenChange,
  candidates,
  nextUid,
  methods,
  today,
  finOnly,
  onIssue,
  onDraft,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shiftLabel: string;
  candidates: QueueCandidate[];
  nextUid: string | null;
  methods: readonly PaymentMethod[];
  today: string;
  finOnly: boolean;
  onIssue: (payload: OsQueuePayload, recipientUid: string) => Promise<IssueResult>;
  onDraft: (draft: DraftState) => void;
}) {
  const [text, setText] = useState("");
  const [form, setForm] = useState<Form>(() => formFrom(EMPTY_PARSED_ORDER, methods));
  const [emptyForm] = useState(form);
  const edited = useRef(new Set<FieldKey>());
  /** null — «следующий по очереди» (меняется вместе с очередью). */
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [clipError, setClipError] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const firstNext = useRef(nextUid);

  const recipientUid = picked ?? nextUid ?? "";
  const recipient = candidates.find((c) => c.uid === recipientUid) ?? null;
  const nextName = candidates.find((c) => c.uid === nextUid)?.name ?? "";
  const nextChanged = picked === null && firstNext.current !== null && nextUid !== firstNext.current;

  useEffect(() => {
    const t = window.setTimeout(() => textRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  const dirty = Boolean(text.trim()) || formChanged(form, emptyForm);
  useEffect(() => {
    onDraft({ dirty, saving: busy });
  }, [dirty, busy, onDraft]);

  // Текст → поля; поправленное руками не трогаем.
  const applyText = (value: string) => {
    setText(value);
    const parsed = formFrom(parseQueueOrder(value, today), methods);
    setForm((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(parsed) as FieldKey[]) if (!edited.current.has(k)) next[k] = parsed[k];
      return next;
    });
  };

  const setField = (k: FieldKey, v: string) => {
    edited.current.add(k);
    setForm((prev) => ({ ...prev, [k]: v }));
  };

  const pasteFromClipboard = async () => {
    setClipError(false);
    try {
      const value = await navigator.clipboard.readText();
      if (value) applyText(value);
      textRef.current?.focus();
    } catch {
      setClipError(true);
      textRef.current?.focus();
    }
  };

  const total = numOf(form.total);
  const prepay = numOf(form.prepay);
  const rest = numOf(form.rest);
  const minutes = numOf(form.minutes);
  const persons = numOf(form.persons);
  const moneyBad = (raw: string, n: number | null) => Boolean(raw.trim()) && n === null;
  const missing = !form.client.trim()
    ? "Нет имени клиента"
    : !recipientUid
      ? "В смене нет никого, кому выдать"
      : moneyBad(form.total, total) || moneyBad(form.prepay, prepay) || moneyBad(form.rest, rest)
        ? "Суммы — только цифры"
        : null;
  const sumMismatch = total !== null && prepay !== null && rest !== null && Math.abs(prepay + rest - total) > 1;

  const submit = async () => {
    if (busy || missing) return;
    setBusy(true);
    setConflict(null);
    const payload: OsQueuePayload = {
      client: form.client.trim(),
      phone: form.phone.trim(),
      total,
      prepay,
      rest,
      minutes,
      persons: persons === null ? null : Math.round(persons),
      deadline: /^\d{4}-\d{2}-\d{2}$/.test(form.deadline) ? form.deadline : "",
      wishes: form.wishes.trim(),
      osNote: form.osNote.trim(),
      payMethodId: form.payMethodId,
    };
    const res = await onIssue(payload, recipientUid);
    setBusy(false);
    if (res === "ok") {
      onOpenChange(false);
      return;
    }
    if (res === "conflict") {
      setConflict(
        picked === null
          ? "Очередь изменилась, пока вы заполняли. Проверьте получателя и нажмите «Выдать» ещё раз."
          : "Очередь изменилась. Получатель прежний — нажмите «Выдать» ещё раз."
      );
      firstNext.current = nextUid;
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  const ordered = useMemo(() => {
    const list = [...candidates];
    list.sort((a, b) => Number(b.uid === nextUid) - Number(a.uid === nextUid));
    return list;
  }, [candidates, nextUid]);

  const field = (k: FieldKey, label: string, opts?: { hint?: string; inputMode?: "numeric" | "decimal" | "tel"; type?: string; placeholder?: string }) => (
    <div className="min-w-0">
      <Label htmlFor={`osq-${k}`} hint={opts?.hint}>
        {label}
      </Label>
      <input
        id={`osq-${k}`}
        type={opts?.type ?? "text"}
        inputMode={opts?.inputMode}
        value={form[k]}
        placeholder={opts?.placeholder}
        onChange={(e) => setField(k, e.target.value)}
        className={cn(inputCls, k === "client" && !form.client.trim() && text.trim() && "border-[hsl(var(--warning))]")}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-4 pt-3" onKeyDown={onKey}>
      {/* Вставка. */}
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label htmlFor="osq-text" className="eyebrow">
            Текст заказа
          </label>
          <button
            type="button"
            onClick={() => void pasteFromClipboard()}
            className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-accent sm:min-h-9"
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden />
            Вставить из буфера
          </button>
        </div>
        <textarea
          id="osq-text"
          ref={textRef}
          value={text}
          onChange={(e) => applyText(e.target.value)}
          rows={6}
          placeholder={"1. ФИО: …\n2. Номер: …\n3. Предоплата: …\n…\nВставьте заказ целиком — поля заполнятся сами."}
          className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 font-mono text-[13px] leading-5 text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        {clipError && (
          <p className="mt-1 text-[12px] text-muted-foreground">Браузер не дал прочитать буфер — вставьте в поле сами (Ctrl+V или долгое нажатие).</p>
        )}
      </div>

      {/* Предпросмотр — всё правится. */}
      <section aria-label="Распознанные поля" className="osq-preview rounded-xl border border-border p-3">
        <p className="mb-2 text-[12px] text-muted-foreground">Проверьте поля — {finOnly ? "с этими данными ОС впишет заказ в таблицу" : "так заказ ляжет на стол ОС"}. Поправленное руками вставка больше не трогает.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field("client", "Имя клиента *")}
          {field("phone", "Номер", { inputMode: "tel" })}
          {field("total", "Общая сумма, ₸", { inputMode: "numeric", hint: total !== null ? formatTengeShort(total) : undefined })}
          <div className="grid min-w-0 grid-cols-2 gap-3">
            {field("prepay", "Предоплата", { inputMode: "numeric" })}
            {field("rest", "Остаток", { inputMode: "numeric", hint: finOnly ? undefined : "2-й транш" })}
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-3">
            {field("minutes", "Минут", { inputMode: "decimal" })}
            {field("persons", "Персонажей", { inputMode: "numeric" })}
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-3">
            {field("deadline", "Дата сдачи", { type: "date" })}
            <div className="min-w-0">
              <Label htmlFor="osq-pay">Оплата</Label>
              <select id="osq-pay" value={form.payMethodId} onChange={(e) => setField("payMethodId", e.target.value)} className={inputCls}>
                <option value="">—</option>
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.commissionPct ? ` (−${m.commissionPct}%)` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <Label htmlFor="osq-wishes" hint={finOnly ? undefined : "увидит технарь"}>
              Пожелания
            </Label>
            <textarea
              id="osq-wishes"
              value={form.wishes}
              onChange={(e) => setField("wishes", e.target.value)}
              rows={3}
              className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-[14px] leading-5 text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <Label htmlFor="osq-osnote" hint={finOnly ? "только ОС" : "столбец «Примечание» · только ОС"}>
              Заметка ОС
            </Label>
            <textarea
              id="osq-osnote"
              value={form.osNote}
              onChange={(e) => setField("osNote", e.target.value)}
              rows={2}
              className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-[13px] leading-5 text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>
        </div>
        {sumMismatch && (
          <p className="mt-2 flex items-center gap-1.5 text-[12px] text-[hsl(var(--warning))]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Предоплата + остаток ≠ общей сумме — проверьте цифры.
          </p>
        )}
      </section>

      {/* Кому. */}
      <section aria-label="Кому">
        <p className="eyebrow mb-1.5">Кому</p>
        {ordered.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">В этой смене никого нет — сначала добавьте ОС в очередь.</p>
        ) : (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Получатель">
            {ordered.map((c) => {
              const on = c.uid === recipientUid;
              const isNext = c.uid === nextUid;
              return (
                <button
                  key={c.uid}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPicked(isNext ? null : c.uid)}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-[13px] transition-colors",
                    on ? "border-primary bg-primary/12 text-foreground" : "border-border text-foreground hover:bg-accent"
                  )}
                >
                  <MemberAvatar id={c.uid} name={c.name} photoURL={c.photoURL ?? undefined} className="h-8 w-8" />
                  <span className="max-w-[10rem] truncate">{c.name}</span>
                  {isNext && <span className="rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">следующий</span>}
                  {c.paused && <span className="text-[11px] text-muted-foreground">пауза</span>}
                </button>
              );
            })}
          </div>
        )}
        {nextChanged && !conflict && (
          <p className="mt-2 text-[12px] text-[hsl(var(--warning))]" role="status">
            Очередь сдвинулась: следующий теперь {nextName || "—"}.
          </p>
        )}
      </section>

      {conflict && (
        <p className="flex items-start gap-2 rounded-lg border border-[hsl(var(--warning)/0.5)] bg-[hsl(var(--warning)/0.1)] px-3 py-2 text-[13px] text-foreground" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--warning))]" aria-hidden />
          {conflict}
        </p>
      )}

      <div className="sticky bottom-0 -mx-1 flex flex-col gap-2 bg-background/95 px-1 pb-1 pt-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-[12px] text-muted-foreground">
          {missing ?? (recipient ? `${finOnly ? "Получит" : "Ляжет на стол"}: ${recipient.name}` : "")}
          <span className="hidden sm:inline"> · Ctrl+Enter — выдать</span>
        </span>
        <button
          type="button"
          disabled={Boolean(missing) || busy}
          onClick={() => void submit()}
          className="osq-cta flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-[15px] font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
          {recipient ? `Выдать · ${recipient.name}` : "Выдать"}
        </button>
      </div>
    </div>
  );
}
