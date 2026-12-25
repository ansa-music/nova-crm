import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, SendHorizontal } from "lucide-react";
import { levelVars, lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { useDesk } from "@/components/interns/desk/deskContext";
import { sceneProgress } from "@/components/interns/desk/LevelRail";
import {
  aboutLabels,
  lastSeenId,
  splitLinks,
  talkDays,
  talkProblem,
  talkTime,
  useGrowingField,
  useTalk,
  useTalkView,
  type AboutLabel,
  type OutMessage,
  type TalkAbout,
  type TalkItem,
} from "@/components/interns/game/useMyTalk";
import { readDraft, writeDraft } from "@/components/interns/drafts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanHover } from "@/hooks/useMediaQuery";
import { MESSAGE_MAX, fetchInternTalk, readInternTalk, sendInternMessage } from "@/services/internDeskService";
import { internLabel, internStateOf, openTaskOf, type Intern, type InternState } from "@/services/internService";
import { useAuthStore } from "@/store/authStore";
import { cn } from "@/utils/cn";
import { USER_TIMEZONE } from "@/utils/date";
import { personLabel } from "@/utils/peopleDesks";

/**
 * Переписка ответственного со стажёром. Занимает высоту родителя, заголовка у
 * неё нет — его даёт место, куда она встала (колонка или вкладка).
 */

const POLL_MS = 15_000;

/** Кому писать нельзя — и почему: поле с отказом базы вместо объяснения хуже, чем его отсутствие. */
function closedReason(intern: Intern): string | null {
  if (intern.promotedAt) return "Уже в команде. Пишите в «Сообщениях», как всем.";
  if (intern.archived) return "Стажёр в архиве, новых сообщений не увидит.";
  if (!intern.uid) return "По приглашению ещё не вошли. Писать можно, когда будет вход и вы его подтвердите.";
  if (!intern.approvedAt) return "Сначала подтвердите вход, тогда можно писать.";
  return null;
}

const readLater = () => undefined;

/** С чего начать: своё для каждого положения дел. `scene` — до какой сцены дошли, «Сцена 6». */
function openers(intern: Intern, scene: string | null): string[] {
  const state: InternState = internStateOf(intern);
  if (state === "review") return ["Смотрю вашу работу, скоро отвечу.", "Что было самым трудным?"];
  if (state === "returned") return ["Получается исправить?", "Если что-то непонятно, спрашивайте."];
  if (state === "working") return ["Как идёт съёмка?", ...(scene ? [`Дальше ${scene.toLowerCase()}. Всё понятно?`] : []), "Если застрянете, напишите мне."];
  if (state === "done") return ["Вы прошли все уровни, поздравляю!", "Скоро расскажу, что дальше."];
  if (!intern.tasks.length) return ["Добро пожаловать! Скоро дам первое задание.", "Начните с уроков на старте."];
  return ["Скоро дам новое задание.", "Как вам прошлое задание?"];
}

interface TalkPanelProps {
  intern: Intern;
  /** Стажёра открыл не человек: показываем, но прочитанным не отмечаем. */
  glance?: boolean;
  className?: string;
}

export function TalkPanel(props: TalkPanelProps) {
  const { talks } = useDesk();
  if (!talks) return null;
  return <Talk key={props.intern.id} {...props} />;
}

function Talk({ intern, glance = false, className }: TalkPanelProps) {
  const { ws, game, byUid, refreshTalks, openEditor } = useDesk();
  const me = useAuthStore((s) => s.firebaseUser?.uid ?? null);
  const canHover = useCanHover();
  const name = internLabel(intern);
  const closed = closedReason(intern);

  // Ни разу не входил — переписки быть не может.
  const feed = useTalk(
    intern.uid ? `staff:${ws}:${intern.id}:${me ?? ""}` : null,
    {
      side: "staff",
      uid: me,
      load: async () => {
        const messages = await fetchInternTalk(ws, intern.id);
        return { messages, unread: messages.filter((m) => m.from === "intern" && !m.readAt).length };
      },
      post: (text, about) => sendInternMessage(ws, intern.id, text, about ?? {}),
      read: () => readInternTalk(ws, intern.id),
      onChange: () => void refreshTalks(),
    },
    POLL_MS
  );
  const { messages, outbox, status } = feed;
  const view = useTalkView(glance ? { ...feed, markRead: readLater } : feed, "staff");
  const days = useMemo(() => talkDays(messages, outbox, "staff", me, USER_TIMEZONE), [messages, outbox, me]);
  const seenId = useMemo(() => lastSeenId(messages, "staff"), [messages]);
  const about = useMemo(() => aboutLabels(intern.tasks), [intern.tasks]);

  const draftKey = `talk:${intern.id}`;
  const [text, setText] = useState(() => {
    const saved = readDraft<unknown>(draftKey);
    return typeof saved === "string" ? saved : "";
  });
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useGrowingField(field, text, 160);
  useEffect(() => writeDraft(draftKey, text.trim() ? text : null), [draftKey, text]);

  function change(value: string) {
    setText(value);
    setProblem(null);
  }

  function submit() {
    const wrong = talkProblem(text);
    field.current?.focus();
    if (wrong) return setProblem(wrong);
    feed.send(text);
    change("");
    view.onSent();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // На телефоне Enter — новая строка: там отправляют кнопкой.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || !canHover) return;
    e.preventDefault();
    submit();
  }

  /** Текст в поле, курсор в конец: дописать или поправить. */
  function fill(value: string) {
    change(value);
    window.requestAnimationFrame(() => {
      const el = field.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  }

  function takeBack(o: OutMessage) {
    feed.drop(o.key);
    fill(text.trim() ? `${o.text}\n${text}` : o.text);
  }

  function openScene(a: TalkAbout, found: AboutLabel) {
    if (found.task) openEditor({ kind: "task", intern, task: found.task, ...(found.found && a.scene ? { scene: a.scene } : {}) });
  }

  /** Первая неснятая сцена, если съёмка уже идёт и сцены в задании пронумерованы. */
  function sceneAhead(): string | null {
    const task = openTaskOf(intern.tasks);
    const shots = task ? sceneProgress(task, game?.interns[intern.id] ?? null) : null;
    if (!task || !shots?.done.size) return null;
    const next = Array.from({ length: shots.total }, (_, i) => i + 1).find((n) => !shots.done.has(n));
    const label = next ? about({ taskId: task.id, scene: next }).label : "";
    return /^Сцена \d/.test(label) ? label : null;
  }

  const empty = days.length === 0;
  const waiting = Boolean(intern.uid) && status === "loading";
  const length = text.trim().length;

  return (
    <section aria-label={`Переписка: ${name}`} className={cn("flex h-full min-h-0 flex-col", className)}>
      <div className="relative min-h-0 flex-1">
        <div
          ref={view.box}
          onScroll={view.onScroll}
          role="log"
          aria-label={`Сообщения: ${name}`}
          tabIndex={0}
          className="h-full overflow-y-auto overscroll-contain px-4 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="mx-auto flex min-h-full max-w-[44rem] flex-col justify-end py-3">
            {waiting && empty ? (
              <Loading />
            ) : status === "error" && empty ? (
              <div className="my-auto flex flex-col items-center gap-3 px-2 py-6 text-center">
                <p className="text-sm text-muted-foreground">Переписка не открылась. Проверьте интернет.</p>
                <Button variant="outline" className="[@media(pointer:coarse)]:h-11" onClick={() => void feed.refresh()}>
                  Повторить
                </Button>
              </div>
            ) : empty ? (
              closed ? (
                <p className="mx-auto my-auto max-w-[17rem] py-6 text-center text-sm text-muted-foreground">{closed}</p>
              ) : (
                <div className="my-auto flex flex-col items-center gap-3 px-2 py-6 text-center">
                  <p className="max-w-[17rem] text-sm text-muted-foreground">Сообщений пока нет. Ваши придут прямо в игру.</p>
                  <div className="flex flex-col items-center gap-2">
                    {openers(intern, sceneAhead()).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => fill(s)}
                        className="min-h-9 rounded-2xl border border-border px-3.5 py-1.5 text-[13px] leading-snug transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [@media(pointer:coarse)]:min-h-11"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )
            ) : (
              days.map((day) => (
                <div key={day.key} className="flex flex-col gap-3 pt-3 first:pt-0">
                  <p className="text-center text-[12px] text-muted-foreground">{day.label}</p>
                  {day.groups.map((g) => {
                    const mine = g.from === "staff";
                    // Справа стоят и Owner, и ответственный: чужой ответ подписываем.
                    const author = mine && g.authorUid && g.authorUid !== me ? personLabel(byUid.get(g.authorUid)) || "Кто-то из команды" : null;
                    return (
                      <div key={g.key} className={cn("flex flex-col gap-1", mine ? "items-end" : "items-start")}>
                        {author ? <p className="max-w-full truncate px-1 text-[12px] font-medium text-muted-foreground">{author}</p> : null}
                        {g.items.map((item, i) => (
                          <Bubble
                            key={item.key}
                            item={item}
                            mine={mine}
                            fresh={item.id !== null && item.id === view.fresh}
                            last={i === g.items.length - 1}
                            seen={item.id !== null && item.id === seenId}
                            label={item.about ? about(item.about) : null}
                            onScene={openScene}
                            onRetry={feed.retry}
                            onTakeBack={takeBack}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
            <div ref={view.endRef} aria-hidden className="h-px shrink-0" />
          </div>
        </div>
        {view.missed ? (
          <Button
            variant="outline"
            size="sm"
            onClick={view.toFresh}
            className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border-primary/40 bg-popover text-primary shadow-lg active:translate-y-0 [@media(pointer:coarse)]:h-11"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
            Новые сообщения
          </Button>
        ) : null}
      </div>

      {closed ? (
        empty ? null : <p className="shrink-0 border-t border-border px-4 py-3 text-[13px] leading-snug text-muted-foreground">{closed}</p>
      ) : (
        <form
          className="shrink-0 border-t border-border px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="mx-auto max-w-[44rem]">
            <div className="flex items-end gap-2">
              <Textarea
                ref={field}
                rows={1}
                value={text}
                onChange={(e) => change(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Сообщение"
                aria-label={`Сообщение: ${name}`}
                aria-invalid={Boolean(problem)}
                aria-describedby={problem ? `${draftKey}-problem` : undefined}
                enterKeyHint={canHover ? "send" : "enter"}
                className="min-h-9 min-w-0 flex-1 resize-none py-[7px] leading-5 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:py-[11px]"
              />
              <Button
                type="submit"
                variant="outline"
                size="icon"
                aria-label="Отправить"
                title={canHover ? "Отправить: Enter. Новая строка: Shift+Enter" : "Отправить"}
                className={cn("shrink-0", length > 0 && "border-primary/50 text-primary")}
              >
                <SendHorizontal className="h-4 w-4" aria-hidden />
              </Button>
            </div>
            {problem ? (
              <p id={`${draftKey}-problem`} role="alert" className="mt-1.5 text-[13px] text-destructive">
                {problem}
              </p>
            ) : length > MESSAGE_MAX * 0.9 ? (
              <p className={cn("mt-1.5 text-[12px] tabular-nums", length > MESSAGE_MAX ? "text-destructive" : "text-muted-foreground")}>
                {length} из {MESSAGE_MAX}
              </p>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-3" role="status" aria-label="Загружаем переписку">
      <Skeleton className="h-9 w-3/5 rounded-2xl" />
      <Skeleton className="h-14 w-4/5 rounded-2xl" />
      <Skeleton className="h-9 w-1/2 self-end rounded-2xl" />
    </div>
  );
}

function Bubble({
  item,
  mine,
  fresh,
  last,
  seen,
  label,
  onScene,
  onRetry,
  onTakeBack,
}: {
  item: TalkItem;
  mine: boolean;
  /** Перед ним — черта «Новые». */
  fresh: boolean;
  /** Последнее в группе: под ним время. */
  last: boolean;
  seen: boolean;
  label: AboutLabel | null;
  onScene: (about: TalkAbout, label: AboutLabel) => void;
  onRetry: (key: string) => void;
  onTakeBack: (o: OutMessage) => void;
}) {
  const { out, about } = item;
  const failed = out?.error ?? null;
  const time = talkTime(item.at, USER_TIMEZONE);
  // Отменённое задание уже не правят.
  const canOpen = Boolean(label?.task && label.task.status !== "cancelled");
  return (
    <>
      {fresh ? (
        <div data-fresh className="mb-1 flex w-full items-center gap-2 self-stretch text-[12px] font-medium text-primary">
          <span aria-hidden className="h-px flex-1 bg-primary/30" />
          Новые
          <span aria-hidden className="h-px flex-1 bg-primary/30" />
        </div>
      ) : null}
      <div
        className={cn(
          "min-w-0 max-w-[88%] rounded-2xl px-3 py-2 text-sm leading-5",
          mine ? "bg-primary/[0.14]" : "bg-muted",
          last && (mine ? "rounded-br-md" : "rounded-bl-md"),
          out && !failed && "opacity-70",
          failed && "bg-destructive/10"
        )}
      >
        {about && label ? <AboutChip label={label} onOpen={canOpen ? () => onScene(about, label) : null} /> : null}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {splitLinks(item.text).map((part, i) =>
            part.href ? (
              <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="underline decoration-foreground/40 underline-offset-2 hover:decoration-foreground">
                {part.text}
              </a>
            ) : (
              part.text
            )
          )}
        </p>
      </div>
      {failed && out ? (
        <div className="flex max-w-[88%] flex-col items-end px-1 text-right">
          <p role="alert" className="text-[12px] leading-snug text-destructive">
            {failed}
          </p>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" className="px-2 [@media(pointer:coarse)]:h-11" onClick={() => onTakeBack(out)}>
              Изменить
            </Button>
            <Button variant="ghost" size="sm" className="px-2 text-primary [@media(pointer:coarse)]:h-11" onClick={() => onRetry(out.key)}>
              Повторить
            </Button>
          </div>
        </div>
      ) : last || seen ? (
        <p className="px-1 text-[12px] leading-4 tabular-nums text-muted-foreground">
          {time}
          {seen ? ", прочитано" : out ? <Sending /> : null}
        </p>
      ) : null}
    </>
  );
}

/** Обычно уходит мгновенно — слово показываем, только если задержалось. */
function Sending() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 900);
    return () => window.clearTimeout(t);
  }, []);
  return slow ? ", отправляется…" : null;
}

/** О какой сцене речь; нажатие открывает её в редакторе. Цвет — уровня задания. */
function AboutChip({ label, onOpen }: { label: AboutLabel; onOpen: (() => void) | null }) {
  const body = (
    <>
      <span className="shrink-0">{label.label}</span>
      {label.title ? <span className="min-w-0 truncate font-normal">{label.title}</span> : null}
    </>
  );
  const look = cn(
    "mb-1 flex w-fit max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[12px] font-semibold leading-5",
    label.task ? cn(lvSoft, lvText) : "bg-foreground/[0.07] text-muted-foreground"
  );
  const style = label.task ? levelVars(label.task.stage) : undefined;
  if (!onOpen) {
    return (
      <p className={look} style={style}>
        {body}
      </p>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      style={style}
      title="Открыть в задании"
      aria-label={`${label.label}${label.title ? `, ${label.title}` : ""}: открыть в задании`}
      // Под палец цель больше самой плашки.
      className={cn(look, "relative underline-offset-2 after:absolute after:-inset-x-2 after:-bottom-1.5 after:-top-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {body}
    </button>
  );
}
