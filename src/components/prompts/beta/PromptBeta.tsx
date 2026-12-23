import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, Copy, Hand, Lock, Pencil, Search, Trash2, Undo2, User, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { copyText, deletePrompt, requestPromptAccess, type Prompt, type PromptStub } from "@/services/promptService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import "./promptsBeta.css";

/** Оттенок миниатюры — стабильный по id, чтобы карточки различались на глаз. */
function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

/**
 * Вкладки «Мои / Общие» и поиск — новый вид. Состояние и смысл те же, что у
 * старой строки (страница держит `?v=` и запрос).
 */
export function PromptsTabsBeta({
  tab,
  onTab,
  mineTotal,
  sharedTotal,
  asking,
  query,
  onQuery,
  canWriteShared,
}: {
  tab: "mine" | "shared";
  onTab: (tab: "mine" | "shared") => void;
  mineTotal: number;
  sharedTotal: number;
  asking: number;
  query: string;
  onQuery: (q: string) => void;
  canWriteShared: boolean;
}) {
  return (
    <div className="pb-tools">
      <label className="pb-search">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="sr-only">Найти промт</span>
        <input
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.preventDefault();
            onQuery("");
          }}
          placeholder="Название, «для чего» или текст"
          autoComplete="off"
        />
        {query ? (
          <button type="button" className="pb-icon-btn" onClick={() => onQuery("")} aria-label="Очистить поиск">
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </label>
      <div className="pb-tabs" role="tablist" aria-label="Промты">
        <button type="button" role="tab" aria-selected={tab === "mine"} className={cn("pb-tab", tab === "mine" && "pb-tab-on")} onClick={() => onTab("mine")}>
          <User className="h-3.5 w-3.5" aria-hidden />
          Мои <span className="pb-tab-n">{mineTotal}</span>
          {asking ? <span className="pb-ask">просят {asking}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={tab === "shared"} className={cn("pb-tab", tab === "shared" && "pb-tab-on")} onClick={() => onTab("shared")}>
          <Users className="h-3.5 w-3.5" aria-hidden />
          Общие <span className="pb-tab-n">{sharedTotal}</span>
        </button>
      </div>
      <p className="pb-tip">
        Нажмите на карточку — текст сразу в буфере.{" "}
        {canWriteShared ? "Вы пишете и личные, и общие промты." : "Общие пишут Owner и те, кого он выбрал; вы пишете личные."}
      </p>
    </div>
  );
}

/**
 * Карточка промта — новый вид. Нажатие по карточке копирует текст
 * («Скопировано ✓»), стрелка раскрывает предпросмотр. Права — те же:
 * `canEdit` считает страница по прежнему правилу (автор; общий — ещё Owner).
 */
export function PromptCardBeta({
  prompt,
  ws,
  mineAuthor,
  canEdit,
  authorName,
  onEdit,
  accessSlot,
}: {
  prompt: Prompt;
  ws: string;
  mineAuthor: boolean;
  canEdit: boolean;
  authorName: string | null;
  onEdit: (p: Prompt) => void;
  /** Кому открыт личный — только автору (прежний список доступа). */
  accessSlot?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    []
  );

  const copy = async () => {
    const ok = await copyText(prompt.body);
    if (!ok) {
      toast.error("Не удалось скопировать — раскройте промт и выделите текст.");
      return;
    }
    setCopied(true);
    toast.success(`Скопировано: ${prompt.title}`, { duration: 1500 });
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: "Удалить промт?",
      description: `«${prompt.title}» пропадёт у всех, кому он виден.`,
      confirmLabel: "Удалить",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deletePrompt(ws, prompt);
      toast.success("Промт удалён");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось удалить");
    }
  };

  const showAuthor = (prompt.granted || (prompt.kind === "shared" && !mineAuthor)) && authorName;

  return (
    <div
      className="pb-card"
      data-open={open ? "" : undefined}
      data-copied={copied ? "" : undefined}
      data-prompt={prompt.id}
      style={{ ["--pb-h" as string]: hueOf(prompt.id) }}
    >
      <button
        type="button"
        className="pb-main"
        onClick={() => void copy()}
        title="Нажмите — промт скопирован"
        aria-label={`Скопировать промт «${prompt.title}»`}
      >
        <span className="pb-thumb" aria-hidden>
          {prompt.photoUrl ? <img src={prompt.photoUrl} alt="" loading="lazy" /> : <span>{prompt.title.trim().charAt(0).toUpperCase() || "•"}</span>}
        </span>
        <span className="pb-txt">
          <span className="flex min-w-0 items-center gap-1.5">
            <b>{prompt.title}</b>
            {prompt.kind === "personal" && mineAuthor ? <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="личный" /> : null}
            {prompt.kind === "shared" && mineAuthor ? <span className="pb-kind">общий</span> : null}
          </span>
          {prompt.purpose || showAuthor ? (
            <span className="pb-meta">
              {prompt.purpose}
              {showAuthor ? <span className="opacity-70">{prompt.purpose ? " · " : ""}{authorName}</span> : null}
            </span>
          ) : null}
        </span>
        <span className="pb-cp" aria-live="polite">
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
          <span className="pb-cp-l">{copied ? "Скопировано" : "Копировать"}</span>
        </span>
      </button>
      <button
        type="button"
        className="pb-exp"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? "Свернуть предпросмотр" : "Предпросмотр"}
        title={open ? "Свернуть" : "Предпросмотр"}
      >
        <ChevronDown className="h-4 w-4" />
      </button>

      {open ? (
        <div className="pb-body">
          {prompt.photoUrl ? (
            <button type="button" className="pb-photo" onClick={() => setZoom(true)} aria-label="Открыть фото крупно">
              <img src={prompt.photoUrl} alt={`Результат: ${prompt.title}`} loading="lazy" />
            </button>
          ) : null}
          <pre className="pb-pre">{prompt.body}</pre>
          <div className="pb-info">
            <span className="pb-chip">
              {prompt.kind === "shared" ? <Users className="h-3 w-3" /> : <User className="h-3 w-3" />}
              {prompt.kind === "shared" ? "общий" : "личный"}
            </span>
            <span>
              {authorName && !mineAuthor ? `автор: ${authorName} · ` : mineAuthor ? "ваш · " : ""}
              {prompt.body.length.toLocaleString("ru-RU")} симв.
            </span>
          </div>
          <div className="pb-acts">
            <Button size="sm" className="pb-btn" onClick={() => void copy()}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Скопировано" : "Копировать"}
            </Button>
            {canEdit ? (
              <>
                <Button size="sm" variant="outline" className="pb-btn" onClick={() => onEdit(prompt)}>
                  <Pencil className="h-3.5 w-3.5" /> Изменить
                </Button>
                <Button size="sm" variant="ghost" className="pb-btn text-destructive hover:text-destructive" onClick={() => void remove()}>
                  <Trash2 className="h-3.5 w-3.5" /> Удалить
                </Button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground">
                <Lock className="h-3 w-3" /> править может {prompt.kind === "shared" ? "автор или Owner" : "только автор"}
              </span>
            )}
          </div>
          {accessSlot}
        </div>
      ) : null}

      {zoom && prompt.photoUrl ? (
        <Dialog open onOpenChange={(v) => !v && setZoom(false)}>
          <DialogContent className="max-w-3xl p-2">
            <DialogTitle className="sr-only">{prompt.title}</DialogTitle>
            <img src={prompt.photoUrl} alt={`Результат: ${prompt.title}`} className="max-h-[80dvh] w-full rounded-md object-contain" />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Чужой личный: только название и автор, «Запросить доступ». Текста тут нет — его и не присылает база. */
export function PromptStubBeta({
  ws,
  stub,
  authorName,
  sender,
}: {
  ws: string;
  stub: PromptStub;
  authorName: string;
  sender: { uid: string; name: string };
}) {
  const [busy, setBusy] = useState(false);
  const pending = stub.request === "pending";
  return (
    <div className="pb-card pb-card-locked">
      <div className="pb-main pb-main-static" aria-disabled="true">
        <span className="pb-thumb pb-thumb-lock" aria-hidden>
          <Lock className="h-4 w-4" />
        </span>
        <span className="pb-txt">
          <b>{stub.title}</b>
          <span className="pb-meta">личный · {authorName}</span>
        </span>
      </div>
      <div className="pb-side">
        <Button
          size="sm"
          variant={pending ? "ghost" : "outline"}
          className="pb-btn"
          disabled={busy || pending}
          onClick={async () => {
            setBusy(true);
            try {
              await requestPromptAccess(ws, stub, sender);
              toast.success("Запрос отправлен автору");
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Не удалось отправить запрос");
            } finally {
              setBusy(false);
            }
          }}
        >
          {pending ? <Check className="h-3.5 w-3.5" /> : stub.request === "rejected" ? <Undo2 className="h-3.5 w-3.5" /> : <Hand className="h-3.5 w-3.5" />}
          {pending ? "Запрошено" : stub.request === "rejected" ? "Отказали · ещё раз" : "Запросить доступ"}
        </Button>
      </div>
    </div>
  );
}
