import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, MoreHorizontal, Pencil, Reply, Search, Smile, Trash2, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/utils/cn";
import { formatMessageWrittenAt } from "@/utils/date";
import type { ChatMessage } from "@/types";
import { usePersonName } from "@/hooks/usePersonName";
import { confirmDialog } from "@/utils/appDialog";

const EMOJI = ["😀", "😂", "❤️", "👍", "👎", "🎉", "🔥", "😢", "😮", "🙏", "👏", "✅"];

export interface MentionableUser {
  uid: string;
  name: string;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  currentUid: string;
  onSend: (text: string, replyTo: ChatMessage | null, mentionedUids: string[]) => Promise<void>;
  onEdit: (id: string, text: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  emptyMessage?: string;
  /** Enables @mention autocomplete + highlighting + notifying the mentioned person. */
  mentionableUsers?: MentionableUser[];
  /** Показаны не все сообщения — кнопка «Показать ранние» наверху ленты. */
  hasEarlier?: boolean;
  onLoadEarlier?: () => void;
}

/**
 * One combined alternation, LONGEST name first, so "@Bob Smith" can never
 * also match a shorter "Bob" that happens to be a prefix of it — matching
 * independently per-name (as extractMentionedUids used to) would match
 * BOTH names on that text and notify the wrong person too.
 */
function buildMentionPattern(mentionableUsers: MentionableUser[]): RegExp | null {
  if (mentionableUsers.length === 0) return null;
  const names = mentionableUsers.map((u) => u.name).sort((a, b) => b.length - a.length);
  // Конец имени — «дальше не буква и не цифра» по Unicode: `\b` знает только
  // латиницу, и кириллический «@Аян» не находился никогда.
  return new RegExp(`@(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}_])`, "gu");
}

/** Недописанное «@слово» прямо перед курсором — буквы любого алфавита. */
const MENTION_AT_CARET = /@([\p{L}\p{N}_]*)$/u;

function mentionQueryAt(text: string, caret: number): string | null {
  return text.slice(0, caret).match(MENTION_AT_CARET)?.[1] ?? null;
}

/** Renders message text with "@Name" occurrences (matching a known mentionable user) highlighted. */
function renderTextWithMentions(text: string, mentionableUsers: MentionableUser[]) {
  const pattern = buildMentionPattern(mentionableUsers);
  if (!pattern) return text;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    parts.push(
      <span key={key++} className="rounded bg-primary/15 px-1 font-medium text-primary">
        @{match[1]}
      </span>
    );
    lastIndex = match.index + match[0].length;
  }
  parts.push(text.slice(lastIndex));
  return parts;
}

/** Extracts the uids of every mentionable user whose "@Name" appears in the text. */
function extractMentionedUids(text: string, mentionableUsers: MentionableUser[]): string[] {
  const pattern = buildMentionPattern(mentionableUsers);
  if (!pattern) return [];
  const byName = new Map(mentionableUsers.map((u) => [u.name, u.uid]));
  const uids = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const uid = byName.get(match[1]);
    if (uid) uids.add(uid);
  }
  return Array.from(uids);
}

export function ChatPanel({
  messages,
  currentUid,
  onSend,
  onEdit,
  onDelete,
  emptyMessage,
  mentionableUsers = [],
  hasEarlier = false,
  onLoadEarlier,
}: ChatPanelProps) {
  // Автор — по нику участника сейчас, а не строкой, записанной в сообщение.
  const nameOf = usePersonName();
  const [draft, setDraft] = useState("");
  /** Где курсор в черновике: у самого поля его во время рендера не спросить — там ещё прошлое место. */
  const [caret, setCaret] = useState(0);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Starts true so the very first load still lands at the bottom. Updated
  // on every scroll (see the container's onScroll below), NOT computed
  // inside the messages.length effect itself — by the time that effect
  // runs, the DOM already reflects the new message, so scrollHeight
  // already includes it and can't tell "was already at the bottom" from
  // "just scrolled up to read something."
  const isNearBottomRef = useRef(true);
  const lastMessage = messages[messages.length - 1];
  const lastId = lastMessage?.id ?? null;
  /** Последнее сообщение, за которым лента уже спустилась вниз. */
  const seenLastIdRef = useRef<string | null>(null);
  /** После «Показать ранние»: сколько от верха окна до низа ленты — столько же и оставляем. null — не нажимали. */
  const keepFromBottomRef = useRef<number | null>(null);
  /** Куда ленту вернули мы сами: событие этой прокрутки — не человек. */
  const restoredTopRef = useRef<number | null>(null);

  // До отрисовки, чтобы лента не мигала чужим местом.
  useLayoutEffect(() => {
    // Лента на миг пустеет, пока переподписка дочитывает, — это не «новое сообщение».
    if (lastId === null) return;
    const el = scrollContainerRef.current;
    const isFirst = seenLastIdRef.current === null;
    const isNew = seenLastIdRef.current !== lastId;
    seenLastIdRef.current = lastId;
    // A new message while the user has scrolled up to read older ones
    // must NOT yank them back down to the bottom — only auto-follow when
    // they were already there, or it's their own outgoing message (they'd
    // want to see that land regardless of where they'd scrolled to).
    const follow = isNew
      ? isNearBottomRef.current || lastMessage?.authorUid === currentUid
      : keepFromBottomRef.current === null && isNearBottomRef.current;
    if (follow) {
      keepFromBottomRef.current = null;
      // Первое открытие — сразу внизу: плавную прокрутку сбивали бы дочитанные сверху ранние.
      bottomRef.current?.scrollIntoView({ behavior: isFirst ? "auto" : "smooth" });
      return;
    }
    if (!el || keepFromBottomRef.current === null) return;
    if (isNew) {
      // Новое легло ниже — место в ленте то же, до низа стало дальше.
      keepFromBottomRef.current = el.scrollHeight - el.scrollTop;
      return;
    }
    // Сверху легли ранние (иногда двумя порциями) — читаемое остаётся под глазами.
    el.scrollTop = el.scrollHeight - keepFromBottomRef.current;
    restoredTopRef.current = el.scrollTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, lastId]);

  function showEarlier() {
    const el = scrollContainerRef.current;
    if (el) keepFromBottomRef.current = el.scrollHeight - el.scrollTop;
    restoredTopRef.current = null;
    onLoadEarlier?.();
  }

  // Mention autocomplete: look at the text right before the cursor for an
  // unclosed "@word" and, if found, offer matching mentionable users.
  const mentionQuery = useMemo(() => mentionQueryAt(draft, caret), [draft, caret]);

  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return mentionableUsers.filter((u) => u.name.toLowerCase().startsWith(q)).slice(0, 6);
  }, [mentionQuery, mentionableUsers]);

  /** Кого подставит Enter: первого в списке. Имя уже набрано целиком — никого, Enter отправит. */
  function mentionForEnter(query: string | null): MentionableUser | null {
    if (query === null || mentionableUsers.some((u) => u.name === query)) return null;
    return mentionMatches[0] ?? null;
  }

  function insertMention(user: MentionableUser) {
    const caret = textareaRef.current?.selectionStart ?? draft.length;
    const upToCaret = draft.slice(0, caret);
    const replaced = upToCaret.replace(MENTION_AT_CARET, () => `@${user.name} `);
    setDraft(replaced + draft.slice(caret));
    setCaret(replaced.length);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(replaced.length, replaced.length);
    });
  }

  async function handleSend() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    const wasReplying = replyTo;
    setReplyTo(null);
    try {
      await onSend(text, wasReplying, extractMentionedUids(text, mentionableUsers));
    } catch (error) {
      // Не ушло — возвращаем написанное; уже начатое новое не затираем.
      setDraft((d) => (d.trim() ? d : text));
      setReplyTo((r) => r ?? wasReplying);
      toast.error(error instanceof Error ? error.message : "Не удалось отправить сообщение");
    }
  }

  async function handleSaveEdit(id: string) {
    const text = editValue.trim();
    if (!text) return;
    try {
      await onEdit(id, text);
      setEditingId(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось изменить сообщение");
    }
  }

  async function handleDelete(id: string) {
    if (!(await confirmDialog({ title: "Удалить сообщение?", description: "Сообщение исчезнет у всех участников чата.", destructive: true }))) return;
    try {
      await onDelete(id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось удалить сообщение");
    }
  }

  const displayedMessages = search.trim()
    ? messages.filter((m) => !m.deleted && m.text.toLowerCase().includes(search.trim().toLowerCase()))
    : messages;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <button
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setSearch("");
          }}
          className={cn(
            "flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            searchOpen && "bg-accent text-foreground"
          )}
        >
          <Search className="h-3.5 w-3.5" /> Поиск
        </button>
        {searchOpen && (
          <Input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по сообщениям..."
            className="h-7 flex-1 text-sm"
          />
        )}
        {search.trim() && (
          <span className="shrink-0 text-xs text-muted-foreground">{displayedMessages.length} найдено</span>
        )}
      </div>
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto scrollbar-thin p-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          isNearBottomRef.current = el.scrollHeight - (el.scrollTop + el.clientHeight) < 120;
          if (keepFromBottomRef.current !== null && el.scrollTop !== restoredTopRef.current) {
            keepFromBottomRef.current = el.scrollHeight - el.scrollTop;
          }
        }}
      >
        {hasEarlier && onLoadEarlier && !search.trim() && (
          <div className="mb-3 flex justify-center">
            <button
              type="button"
              onClick={showEarlier}
              className="min-h-11 rounded-full border border-border px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground sm:min-h-0 sm:py-1"
            >
              Показать ранние сообщения
            </button>
          </div>
        )}
        {displayedMessages.length === 0 && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {search.trim() ? "Ничего не найдено" : emptyMessage ?? "Сообщений пока нет"}
          </p>
        )}
        <div className="flex flex-col gap-1.5">
          {displayedMessages.map((m, index) => {
            const isMine = m.authorUid === currentUid;
            const isEditing = editingId === m.id;
            const prev = displayedMessages[index - 1];
            const stacked = Boolean(prev && prev.authorUid === m.authorUid);
            const showAvatar = !stacked;
            return (
              <div key={m.id} className={cn("group flex items-start gap-2.5", stacked ? "mt-0" : "mt-2 first:mt-0")}>
                {showAvatar ? (
                  <Avatar className="h-8 w-8 shrink-0">
                    <AvatarImage src={m.authorPhotoURL ?? undefined} />
                    <AvatarFallback>{nameOf(m.authorUid, m.authorName)[0]?.toUpperCase()}</AvatarFallback>
                  </Avatar>
                ) : (
                  <div className="h-8 w-8 shrink-0" aria-hidden />
                )}
                <div className="min-w-0 flex-1">
                  {showAvatar ? (
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-medium">{nameOf(m.authorUid, m.authorName)}</span>
                      <span className="text-[10px] text-muted-foreground">{formatMessageWrittenAt(m.createdAt)}</span>
                      {m.editedAt && !m.deleted && (
                        <span className="text-[10px] text-muted-foreground">(изменено)</span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-baseline gap-2">
                      <span className="text-[10px] text-muted-foreground">{formatMessageWrittenAt(m.createdAt)}</span>
                      {m.editedAt && !m.deleted && (
                        <span className="text-[10px] text-muted-foreground">(изменено)</span>
                      )}
                    </div>
                  )}

                  {m.replyToId && !m.deleted && (
                    <div className="mt-0.5 rounded border-l-2 border-primary/40 bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
                      <span className="font-medium">{m.replyToAuthorName}: </span>
                      {m.replyToText}
                    </div>
                  )}

                  {isEditing ? (
                    <div className="mt-1 flex flex-col gap-1.5">
                      <Textarea
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        rows={2}
                        autoFocus
                        data-chat-edit
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleSaveEdit(m.id);
                          }
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setEditingId(null);
                          }
                        }}
                      />
                      <div className="flex gap-1.5">
                        <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => handleSaveEdit(m.id)}>
                          <Check className="h-3 w-3" /> Сохранить
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setEditingId(null)}>
                          <X className="h-3 w-3" /> Отмена
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p
                      className={cn(
                        "whitespace-pre-wrap text-sm",
                        m.deleted && "italic text-muted-foreground",
                        isMine &&
                          !m.deleted &&
                          "rounded-2xl border border-primary/55 bg-primary/[0.04] px-3 py-1.5 [border-color:hsl(var(--primary)/0.45)] shadow-[0_0_10px_hsl(var(--primary)/0.16)]"
                      )}
                    >
                      {m.deleted ? "Сообщение удалено" : renderTextWithMentions(m.text, mentionableUsers)}
                    </p>
                  )}
                </div>

                {!isEditing && !m.deleted && (
                  // Ряд под мышь: появляется наведением (или фокусом с клавиатуры).
                  // На таче наведения нет — там ряд не рендерится вовсе, иначе
                  // невидимые кнопки ловили бы случайные касания; вход — «⋯» ниже.
                  // data-compact: тач-блок иначе раздул бы 24px-иконки до 44.
                  <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:hidden">
                    <Button variant="ghost" size="icon" data-compact className="h-6 w-6" title="Ответить" onClick={() => setReplyTo(m)}>
                      <Reply className="h-3 w-3" />
                    </Button>
                    {isMine && (
                      <>
                        <Button
                          variant="ghost"
                          size="icon"
                          data-compact
                          className="h-6 w-6"
                          title="Редактировать"
                          onClick={() => {
                            setEditingId(m.id);
                            setEditValue(m.text);
                          }}
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          data-compact
                          className="h-6 w-6 text-destructive"
                          title="Удалить"
                          onClick={() => handleDelete(m.id)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </>
                    )}
                  </div>
                )}
                {!isEditing && !m.deleted && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      {/* Тач-вход в те же действия: 44×44, но -my-2 не даёт
                          кнопке раздувать короткие строки подряд идущих сообщений. */}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="-my-2 -mr-2 hidden h-11 w-11 shrink-0 text-muted-foreground [@media(hover:none)]:inline-flex"
                        aria-label="Действия с сообщением"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-44">
                      <DropdownMenuItem className="min-h-11" onSelect={() => setReplyTo(m)}>
                        <Reply className="h-4 w-4" /> Ответить
                      </DropdownMenuItem>
                      {isMine && (
                        <>
                          <DropdownMenuItem
                            className="min-h-11"
                            onSelect={() => {
                              setEditingId(m.id);
                              setEditValue(m.text);
                            }}
                          >
                            <Pencil className="h-4 w-4" /> Изменить
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11 text-destructive focus:text-destructive"
                            onSelect={() => void handleDelete(m.id)}
                          >
                            <Trash2 className="h-4 w-4" /> Удалить
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            );
          })}
        </div>
        <div ref={bottomRef} />
      </div>

      <div className="relative border-t border-border p-3">
        {mentionMatches.length > 0 && (
          <div className="absolute bottom-full left-3 mb-1 w-56 rounded-lg border border-border bg-popover p-1 shadow-popover">
            {mentionMatches.map((u) => (
              <button
                key={u.uid}
                onClick={() => insertMention(u)}
                className={cn(
                  "flex w-full items-center rounded px-2 py-1.5 text-left text-sm hover:bg-accent",
                  // Отмечен тот, кого подставит Enter.
                  mentionForEnter(mentionQuery)?.uid === u.uid && "bg-accent"
                )}
              >
                @{u.name}
              </button>
            ))}
          </div>
        )}
        {replyTo && (
          <div className="mb-2 flex items-center justify-between rounded-lg bg-muted/50 px-3 py-1.5 text-xs">
            <span className="truncate text-muted-foreground">
              Ответ <span className="font-medium">{nameOf(replyTo.authorUid, replyTo.authorName)}</span>: {replyTo.text.slice(0, 80)}
            </span>
            <button onClick={() => setReplyTo(null)} className="shrink-0 text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="shrink-0" title="Emoji">
                <Smile className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="grid w-56 grid-cols-6 gap-1 p-2">
              {EMOJI.map((e) => (
                <button
                  key={e}
                  onClick={() => setDraft((d) => d + e)}
                  className="rounded p-1 text-lg hover:bg-accent"
                >
                  {e}
                </button>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setCaret(e.target.selectionStart);
            }}
            placeholder={mentionableUsers.length > 0 ? "Написать сообщение... (@ для упоминания)" : "Написать сообщение..."}
            rows={1}
            className="max-h-32 min-h-9 flex-1 resize-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                const pick = mentionForEnter(mentionQueryAt(draft, e.currentTarget.selectionStart));
                if (pick) insertMention(pick);
                else handleSend();
              }
            }}
          />
          <Button onClick={handleSend} disabled={!draft.trim()} className="shrink-0">
            Отправить
          </Button>
        </div>
      </div>
    </div>
  );
}
