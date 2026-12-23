import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Gift, Loader2, Search, X } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useDirtyClose } from "@/hooks/useDirtyClose";
import { useIsMobile } from "@/hooks/useMediaQuery";
import {
  MOTIVATION_AMOUNTS,
  MOTIVATION_MAX,
  MOTIVATION_NOTE_MAX,
  almatyToday,
  formatTenge,
  type Motivation,
} from "@/services/motivationService";
import type { WorkspaceMember } from "@/types";
import { cn } from "@/utils/cn";
import { displayNameOf } from "@/utils/displayName";

export interface MotivationDraft {
  recipientUid: string;
  amount: number;
  note: string;
  onDate: string;
}

/** Что окно знает о форме: изменено ли что-то и идёт ли запись. */
interface DraftState {
  dirty: boolean;
  saving: boolean;
}

/** Начала слов имени/ника — как поиск людей в других разделах. */
function matches(member: WorkspaceMember, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [displayNameOf(member), member.name, member.nickname ?? ""].join(" ").toLowerCase();
  return hay.split(/[\s.,_-]+/).some((w) => w.startsWith(q)) || hay.includes(q);
}

/**
 * Окно «Мотивашка» — для ответственного, максимально быстро: технарь (поиск,
 * частые сверху) → сумма чипом → за что → Enter. На телефоне — лист снизу,
 * на ПК — окно. Ctrl+Enter сохраняет из любого поля.
 */
export function MotivationEditor({
  open,
  onOpenChange,
  editing,
  technicians,
  frequentUids,
  frequentNotes = [],
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Правка существующей записи; null — новая. */
  editing: Motivation | null;
  technicians: WorkspaceMember[];
  /** uid по убыванию «частоты» — они наверху списка. */
  frequentUids: string[];
  /** Частые причины — чипами под полем. */
  frequentNotes?: string[];
  onSave: (draft: MotivationDraft) => Promise<boolean>;
}) {
  const mobile = useIsMobile();
  // Поля живут в EditorBody, а окно закрывают здесь — тело сообщает, что изменено.
  const [draft, setDraft] = useState<DraftState>({ dirty: false, saving: false });
  const guard = useDirtyClose(draft.dirty, () => onOpenChange(false), draft.saving);
  const title = editing ? "Исправить мотивашку" : "Мотивашка";
  const body = (
    <EditorBody
      key={editing?.id ?? "new"}
      editing={editing}
      technicians={technicians}
      frequentUids={frequentUids}
      frequentNotes={frequentNotes}
      onSave={onSave}
      onCancel={() => onOpenChange(false)}
      onDraft={setDraft}
    />
  );
  if (mobile) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="motiv-editor flex max-h-[92dvh] flex-col gap-0 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3" {...guard}>
          <SheetTitle className="flex items-center gap-2 pr-12 font-serif text-[22px] font-light">
            <Gift className="h-5 w-5 text-[hsl(var(--warning))]" aria-hidden />
            {title}
          </SheetTitle>
          <SheetDescription className="sr-only">Кому, сколько и за что</SheetDescription>
          {body}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="motiv-editor flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col gap-0 overflow-x-hidden" {...guard}>
        <DialogTitle className="flex items-center gap-2 pr-10 font-serif text-[24px] font-light">
          <Gift className="h-5 w-5 text-[hsl(var(--warning))]" aria-hidden />
          {title}
        </DialogTitle>
        <DialogDescription className="sr-only">Кому, сколько и за что</DialogDescription>
        {body}
      </DialogContent>
    </Dialog>
  );
}

function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="eyebrow mb-1.5 block">
      {children}
    </label>
  );
}

function EditorBody({
  editing,
  technicians,
  frequentUids,
  frequentNotes,
  onSave,
  onCancel,
  onDraft,
}: {
  editing: Motivation | null;
  technicians: WorkspaceMember[];
  frequentUids: string[];
  frequentNotes: string[];
  onSave: (draft: MotivationDraft) => Promise<boolean>;
  onCancel: () => void;
  onDraft: (draft: DraftState) => void;
}) {
  const [recipientUid, setRecipientUid] = useState<string>(editing?.recipientUid ?? "");
  const [query, setQuery] = useState("");
  const [amountText, setAmountText] = useState<string>(editing ? String(editing.amount) : "");
  const [note, setNote] = useState(editing?.note ?? "");
  const [onDate, setOnDate] = useState(editing?.onDate ?? almatyToday());
  const [saving, setSaving] = useState(false);
  /** Снимок на открытии: в правке непочатая запись — не «изменено». */
  const [opened] = useState({ recipientUid, amountText, note, onDate });
  const dirty = recipientUid !== opened.recipientUid || amountText !== opened.amountText || note !== opened.note || onDate !== opened.onDate;
  useEffect(() => {
    onDraft({ dirty, saving });
  }, [dirty, saving, onDraft]);
  const searchRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);

  const amount = Number(amountText.replace(/[^\d]/g, "")) || 0;
  const recipient = technicians.find((m) => m.uid === recipientUid) ?? null;
  const amountOk = amount >= 1 && amount <= MOTIVATION_MAX;
  // Причина обязательна (просьба владельца 16.12.2026: «пишется причина и дата»).
  const noteOk = note.trim().length > 0 && note.length <= MOTIVATION_NOTE_MAX;
  const canSave = Boolean(recipientUid) && amountOk && noteOk && !saving;
  const [triedSave, setTriedSave] = useState(false);

  const ordered = useMemo(() => {
    const rank = new Map(frequentUids.map((uid, i) => [uid, i]));
    return technicians
      .filter((m) => matches(m, query))
      .sort((a, b) => {
        const ra = rank.get(a.uid) ?? 1e6;
        const rb = rank.get(b.uid) ?? 1e6;
        if (ra !== rb) return ra - rb;
        return displayNameOf(a).localeCompare(displayNameOf(b), "ru");
      });
  }, [technicians, frequentUids, query]);
  const frequentCount = useMemo(() => {
    const set = new Set(frequentUids);
    return query.trim() ? 0 : ordered.filter((m) => set.has(m.uid)).length;
  }, [ordered, frequentUids, query]);

  // Новая запись без выбранного — сразу в поиск (Radix ставит фокус на
  // первое поле, но на телефоне клавиатура сразу не нужна).
  useEffect(() => {
    if (!editing && !recipientUid && window.matchMedia?.("(pointer: fine)").matches) searchRef.current?.focus();
    // только при открытии
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (uid: string) => {
    setRecipientUid(uid);
    setQuery("");
    // Дальше обычно сумма чипом — фокус на «за что», чтобы Enter сохранял.
    requestAnimationFrame(() => noteRef.current?.focus({ preventScroll: true }));
  };

  const submit = async () => {
    if (!canSave) {
      setTriedSave(true);
      if (recipientUid && amountOk && !note.trim()) noteRef.current?.focus();
      return;
    }
    setSaving(true);
    const ok = await onSave({ recipientUid, amount, note: note.trim(), onDate });
    setSaving(false);
    if (!ok) return;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // e.code: на русской раскладке e.key у Enter тот же, но держим правило проекта.
    if ((e.code === "Enter" || e.code === "NumpadEnter") && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <div className="mt-4 flex min-h-0 flex-col gap-5" onKeyDown={onKeyDown}>
      {/* Кому */}
      <section>
        <Label htmlFor="motiv-search">Кому</Label>
        {recipient ? (
          <div className="flex min-h-14 items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2">
            <MemberAvatar id={recipient.uid} name={recipient.name} photoURL={recipient.photoURL} className="h-10 w-10 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium text-foreground">{displayNameOf(recipient)}</p>
              <p className="text-[12px] text-muted-foreground">технарь</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setRecipientUid("");
                requestAnimationFrame(() => searchRef.current?.focus());
              }}
              className="min-h-11 rounded-lg px-3 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              Сменить
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                id="motiv-search"
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.code === "Enter" || e.code === "NumpadEnter") && !e.ctrlKey && !e.metaKey && ordered[0]) {
                    e.preventDefault();
                    pick(ordered[0].uid);
                  }
                }}
                placeholder="Найти технаря…"
                autoComplete="off"
                className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-[14px] outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
            <div role="listbox" aria-label="Технари" className="flex max-h-[min(40dvh,18rem)] flex-col overflow-y-auto rounded-xl border border-border">
              {ordered.length === 0 ? (
                <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">Никого не нашли</p>
              ) : (
                ordered.map((m, i) => (
                  <div key={m.uid}>
                    {i === 0 && frequentCount > 0 && <p className="eyebrow px-3 pb-1 pt-2">Частые</p>}
                    {i === frequentCount && frequentCount > 0 && <p className="eyebrow border-t border-border px-3 pb-1 pt-2">Все</p>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => pick(m.uid)}
                      className="flex min-h-12 w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    >
                      <MemberAvatar id={m.uid} name={m.name} photoURL={m.photoURL} className="h-8 w-8 shrink-0" />
                      <span className="min-w-0 flex-1 truncate text-[14px] text-foreground">{displayNameOf(m)}</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* Сколько */}
      <section>
        <Label htmlFor="motiv-amount">Сколько</Label>
        <div className="flex flex-wrap gap-2">
          {MOTIVATION_AMOUNTS.map((value) => {
            const on = amount === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={on}
                onClick={() => setAmountText(String(value))}
                className={cn(
                  "motiv-amount-chip min-h-11 rounded-full border px-4 font-mono text-[14px] tabular-nums transition-colors",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-primary/50"
                )}
              >
                {value / 1000}к
              </button>
            );
          })}
          <div className="relative min-w-[9rem] flex-1">
            <input
              id="motiv-amount"
              inputMode="numeric"
              value={amountText ? Number(amountText.replace(/[^\d]/g, "") || 0).toLocaleString("ru-RU") : ""}
              onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, "").slice(0, 8))}
              placeholder="Своя сумма"
              aria-invalid={amountText !== "" && !amountOk}
              className="h-11 w-full rounded-full border border-border bg-background pl-4 pr-8 font-mono text-[14px] tabular-nums outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[13px] text-muted-foreground">₸</span>
          </div>
        </div>
        {amountText !== "" && !amountOk && <p className="mt-1.5 text-[12px] text-destructive">От 1 до 10 000 000 ₸</p>}
      </section>

      {/* Причина + дата */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto]">
        <div className="min-w-0">
          <Label htmlFor="motiv-note">
            Причина
          </Label>
          <input
            id="motiv-note"
            ref={noteRef}
            value={note}
            maxLength={MOTIVATION_NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if ((e.code === "Enter" || e.code === "NumpadEnter") && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="за скорость, за отзыв клиента…"
            autoComplete="off"
            aria-invalid={triedSave && !note.trim()}
            className={cn(
              "h-11 w-full rounded-lg border border-border bg-background px-3 text-[14px] outline-none focus:border-primary focus:ring-1 focus:ring-primary",
              triedSave && !note.trim() && "border-destructive"
            )}
          />
          {triedSave && !note.trim() && <p className="mt-1 text-[12px] text-destructive">Напишите, за что мотивашка</p>}
          {frequentNotes.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Частые причины">
              {frequentNotes.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={note.trim() === n}
                  onClick={() => {
                    setNote(n);
                    noteRef.current?.focus({ preventScroll: true });
                  }}
                  className={cn(
                    "min-h-9 max-w-full truncate rounded-full border px-3 text-[13px] transition-colors",
                    note.trim() === n ? "border-primary bg-primary/12 text-primary" : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          {note.length > MOTIVATION_NOTE_MAX - 40 && (
            <p className="mt-1 text-right font-mono text-[11px] text-muted-foreground">
              {note.length}/{MOTIVATION_NOTE_MAX}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="motiv-date">Дата</Label>
          <input
            id="motiv-date"
            type="date"
            value={onDate}
            max={almatyToday()}
            onChange={(e) => e.target.value && setOnDate(e.target.value)}
            className="h-11 w-full rounded-lg border border-border bg-background px-3 text-[14px] outline-none focus:border-primary focus:ring-1 focus:ring-primary sm:w-40"
          />
        </div>
      </section>

      {/* Действия */}
      <div className="sticky bottom-0 -mx-1 flex items-center gap-2 bg-popover px-1 pb-1 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex min-h-12 items-center gap-1.5 rounded-xl px-4 text-[14px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" aria-hidden />
          Отмена
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving}
          aria-disabled={!canSave}
          className="motiv-save flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-medium text-primary-foreground transition-opacity hover:bg-primary/90 disabled:opacity-50 aria-disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : editing ? <Check className="h-4 w-4" aria-hidden /> : <Gift className="h-4 w-4" aria-hidden />}
          <span className="truncate">
            {editing ? "Сохранить" : amountOk ? `Записать ${formatTenge(amount)}` : "Записать"}
            {recipient && !editing ? ` · ${displayNameOf(recipient)}` : ""}
          </span>
        </button>
      </div>
      <p className="hidden text-center text-[11px] text-muted-foreground sm:block">Enter в «Причине» или Ctrl+Enter — записать</p>
    </div>
  );
}
