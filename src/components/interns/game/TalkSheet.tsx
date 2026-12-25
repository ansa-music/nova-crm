import { useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowDown, MessageCircle, MessageCircleQuestion, SendHorizontal, X } from "lucide-react";
import { GameButton } from "@/components/interns/game/GameUi";
import { HudButton } from "@/components/interns/game/Hud";
import { LEVEL_META } from "@/components/interns/game/levelMeta";
import { playGame } from "@/components/interns/game/gameSound";
import {
  AskMentorContext,
  aboutLabels,
  lastSeenId,
  readTalkText,
  splitLinks,
  talkDays,
  talkProblem,
  talkTime,
  useGrowingField,
  useTalkView,
  writeTalkText,
  type AboutLabel,
  type MyTalk,
  type OutMessage,
  type TalkAbout,
  type TalkItem,
} from "@/components/interns/game/useMyTalk";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useCanHover, useIsMobile } from "@/hooks/useMediaQuery";
import { MESSAGE_MAX } from "@/services/internDeskService";
import type { InternTask } from "@/services/internService";
import { cn } from "@/utils/cn";

/**
 * Окно «Ответственный» в игре: спросить и прочитать ответ, не выходя из
 * уровня. Рядом — кнопка для верхней панели (`TalkButton`) и «Спросить про эту
 * сцену» для кадра (`AskAboutScene`).
 */

const STARTERS = ["Не получается сцена", "Можно другой промпт?", "Когда будет следующее задание?"];
const RING = "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[color:var(--game-ink)]";

/** «Сцена 5» → «Про сцену 5»; у раздела без номера склонять нечего. */
const aboutTitle = (label: string) => (/^Сцена \d/.test(label) ? label.replace("Сцена", "Про сцену") : `Про: ${label}`);

export function TalkSheet({
  open = true,
  talk,
  about,
  tasks = [],
  onClearAbout,
  onClose,
}: {
  open?: boolean;
  talk: MyTalk;
  /** О какой сцене спрашивают; null — просто сообщение. */
  about: TalkAbout | null;
  /** Задания стажёра — чтобы назвать сцену в подписи. */
  tasks?: readonly InternTask[];
  onClearAbout: () => void;
  onClose: () => void;
}) {
  const mobile = useIsMobile();
  const canHover = useCanHover();
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <Sheet open={open && talk.available} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side={mobile ? "bottom" : "right"}
        hideClose
        hideHandle
        onOpenAutoFocus={(e) => {
          // На телефоне клавиатура закрыла бы ответ, ради которого окно открыли.
          if (!canHover && !about) return;
          e.preventDefault();
          field.current?.focus();
        }}
        className={cn(
          "ig-root flex flex-col gap-0 overflow-hidden p-0 pb-0",
          mobile
            ? "h-[88dvh] max-h-[88dvh] rounded-t-[26px] border-t-2 border-t-[color:var(--game-ink)] bg-background"
            : "w-[min(28rem,92vw)] max-w-none border-l-2 border-l-[color:var(--game-ink)] bg-background"
        )}
      >
        <div className="relative shrink-0 bg-[color:var(--game-ink)] py-4 pl-5 pr-16 text-white">
          <SheetTitle className="ig-display text-[1.2rem] font-bold leading-tight text-white">Ответственный</SheetTitle>
          <SheetDescription className="mt-1 text-[14px] leading-snug text-white/75">Спросите, если что-то не получается.</SheetDescription>
          <SheetClose className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-white">
            <X className="h-5 w-5" aria-hidden />
            <span className="sr-only">Закрыть</span>
          </SheetClose>
        </div>
        <TalkBody key={talk.draftKey} talk={talk} about={about} tasks={tasks} onClearAbout={onClearAbout} field={field} canHover={canHover} />
      </SheetContent>
    </Sheet>
  );
}

function TalkBody({
  talk,
  about,
  tasks,
  onClearAbout,
  field,
  canHover,
}: {
  talk: MyTalk;
  about: TalkAbout | null;
  tasks: readonly InternTask[];
  onClearAbout: () => void;
  field: RefObject<HTMLTextAreaElement | null>;
  canHover: boolean;
}) {
  const { messages, outbox, draftKey } = talk;
  const problemId = useId();
  const view = useTalkView(talk, "intern");
  const zone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const days = useMemo(() => talkDays(messages, outbox, "intern", null, zone), [messages, outbox, zone]);
  const seenId = useMemo(() => lastSeenId(messages, "intern"), [messages]);
  const label = useMemo(() => aboutLabels(tasks), [tasks]);

  const [text, setText] = useState(() => (draftKey ? readTalkText(draftKey) : ""));
  const [problem, setProblem] = useState<string | null>(null);
  /** Вернули в поле неотправленное — вместе с его сценой. */
  const [back, setBack] = useState<TalkAbout | null>(null);
  useEffect(() => {
    if (draftKey) writeTalkText(draftKey, text);
  }, [draftKey, text]);
  useGrowingField(field, text, 168);
  const topic = about ?? back;
  const topicLabel = topic ? label(topic) : null;

  function change(value: string) {
    setText(value);
    setProblem(null);
  }

  function clearTopic() {
    setBack(null);
    onClearAbout();
  }

  function submit() {
    const wrong = talkProblem(text);
    field.current?.focus();
    if (wrong) return setProblem(wrong);
    playGame("click");
    talk.send(text, topic);
    change("");
    clearTopic();
    view.onSent();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // На телефоне Enter — новая строка: там отправляют кнопкой.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || !canHover) return;
    e.preventDefault();
    submit();
  }

  function fill(value: string) {
    change(value);
    window.requestAnimationFrame(() => {
      const el = field.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  }

  function takeBack(o: OutMessage) {
    talk.drop(o.key);
    if (o.about && !about) setBack(o.about);
    fill(text.trim() ? `${o.text}\n${text}` : o.text);
  }

  const length = text.trim().length;

  return (
    <>
      <div className="relative min-h-0 flex-1">
        <div
          ref={view.box}
          onScroll={view.onScroll}
          role="log"
          aria-label="Сообщения"
          tabIndex={0}
          className="h-full overflow-y-auto overscroll-contain px-4 focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-4 focus-visible:outline-[color:var(--game-ink)]"
        >
          <div className="flex min-h-full flex-col justify-end py-4">
            {days.length === 0 ? (
              <div className="my-auto flex flex-col items-center gap-4 py-6 text-center">
                <p className="max-w-[18rem] text-[15px] leading-snug text-muted-foreground">Сообщений пока нет. Напишите, ответ придёт сюда.</p>
                <div className="flex flex-col items-center gap-2">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => fill(s)}
                      className={cn("min-h-11 rounded-2xl border-2 border-[color:var(--game-edge)] bg-white px-4 py-2 text-[14.5px] font-semibold leading-snug text-[color:var(--game-ink)] hover:border-[color:var(--game-ink)]", RING)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              days.map((day) => (
                <div key={day.key} className="flex flex-col gap-3.5 pt-4 first:pt-0">
                  <p className="text-center text-[13px] font-medium text-muted-foreground">{day.label}</p>
                  {day.groups.map((g) => (
                    <div key={g.key} className={cn("flex flex-col gap-1", g.from === "intern" ? "items-end" : "items-start")}>
                      {g.items.map((item, i) => (
                        <Bubble
                          key={item.key}
                          item={item}
                          mine={g.from === "intern"}
                          fresh={item.id !== null && item.id === view.fresh}
                          last={i === g.items.length - 1}
                          seen={item.id !== null && item.id === seenId}
                          label={item.about ? label(item.about) : null}
                          zone={zone}
                          onRetry={talk.retry}
                          onTakeBack={takeBack}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              ))
            )}
            <div ref={view.endRef} aria-hidden className="h-px shrink-0" />
          </div>
        </div>
        {view.missed ? (
          <button
            type="button"
            onClick={view.toFresh}
            className={cn(
              "absolute bottom-3 left-1/2 inline-flex h-11 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border-2 border-[color:var(--game-ink)] bg-[color:var(--game-sun)] px-4 text-[14px] font-bold text-[color:var(--game-ink)]",
              RING
            )}
          >
            <ArrowDown className="h-4 w-4" aria-hidden />
            Новые сообщения
          </button>
        ) : null}
      </div>

      <form
        className="shrink-0 border-t-2 border-[color:var(--game-edge)] bg-white p-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {topicLabel ? (
          <div className="mb-2 flex w-fit max-w-full items-center rounded-xl bg-[color:var(--game-sun)] pl-3 text-[color:var(--game-ink)]">
            <p className="min-w-0 truncate text-[14px]">
              <span className="font-bold">{aboutTitle(topicLabel.label)}</span>
              {topicLabel.title ? <span className="ml-2">{topicLabel.title}</span> : null}
            </p>
            <button type="button" onClick={clearTopic} aria-label="Убрать сцену из сообщения" className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", RING)}>
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <textarea
            ref={field}
            rows={1}
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={topicLabel ? "Что не получается?" : "Сообщение"}
            aria-label="Сообщение ответственному"
            aria-invalid={Boolean(problem)}
            aria-describedby={problem ? problemId : undefined}
            enterKeyHint={canHover ? "send" : "enter"}
            className="block min-h-12 min-w-0 flex-1 resize-none rounded-2xl border-2 border-[color:var(--game-edge)] bg-white px-3.5 py-2.5 text-[16px] leading-6 text-[color:var(--game-ink)] placeholder:text-muted-foreground focus:border-[color:var(--game-ink)] focus:outline-none focus-visible:shadow-none"
          />
          <GameButton type="submit" size="sm" aria-label="Отправить" title="Отправить" className="!min-h-12 w-12 shrink-0 !px-0">
            <SendHorizontal className="h-5 w-5" aria-hidden />
          </GameButton>
        </div>
        {problem ? (
          <p id={problemId} role="alert" className="mt-2 text-[14px] font-medium text-destructive">
            {problem}
          </p>
        ) : length > MESSAGE_MAX * 0.9 ? (
          <p className={cn("mt-2 text-[13px] tabular-nums", length > MESSAGE_MAX ? "font-semibold text-destructive" : "text-muted-foreground")}>
            {length} из {MESSAGE_MAX}
          </p>
        ) : null}
      </form>
    </>
  );
}

function Bubble({
  item,
  mine,
  fresh,
  last,
  seen,
  label,
  zone,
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
  zone: string;
  onRetry: (key: string) => void;
  onTakeBack: (o: OutMessage) => void;
}) {
  const { out } = item;
  const failed = out?.error ?? null;
  const level = label?.task ? LEVEL_META[label.task.stage] : null;
  return (
    <>
      {fresh ? (
        <div data-fresh className="mb-1 flex w-full items-center gap-3 self-stretch text-[13px] font-bold text-[color:var(--game-ink)]">
          <span aria-hidden className="h-0.5 flex-1 rounded-full bg-[color:var(--game-sun)]" />
          Новые
          <span aria-hidden className="h-0.5 flex-1 rounded-full bg-[color:var(--game-sun)]" />
        </div>
      ) : null}
      <div
        className={cn(
          "min-w-0 max-w-[88%] rounded-[18px] border-2 px-3.5 py-2.5 text-[15.5px] leading-[1.45]",
          mine ? "border-[color:var(--game-ink)] bg-[color:var(--game-ink)] text-white" : "border-[color:var(--game-edge)] bg-white text-[color:var(--game-ink)]",
          last && (mine ? "rounded-br-md" : "rounded-bl-md"),
          out && !failed && "opacity-70",
          failed && "border-destructive bg-white text-[color:var(--game-ink)]"
        )}
      >
        {label ? (
          <p
            className="mb-1.5 flex w-fit max-w-full items-center gap-1.5 rounded-lg px-2 py-0.5 text-[13px] font-bold"
            style={level ? { background: level.tint, color: level.accent } : { background: "var(--game-edge)", color: "var(--game-ink)" }}
          >
            <span className="shrink-0">{label.label}</span>
            {label.title ? <span className="min-w-0 truncate font-medium">{label.title}</span> : null}
          </p>
        ) : null}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {splitLinks(item.text).map((part, i) =>
            part.href ? (
              <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="underline decoration-2 underline-offset-2">
                {part.text}
              </a>
            ) : (
              part.text
            )
          )}
        </p>
      </div>
      {failed && out ? (
        <div className="flex max-w-[88%] flex-col items-end text-right">
          <p role="alert" className="px-1 text-[13.5px] leading-snug text-destructive">
            {failed}
          </p>
          <div className="flex gap-2">
            <TextButton onClick={() => onTakeBack(out)}>Изменить</TextButton>
            <TextButton onClick={() => onRetry(out.key)}>Повторить</TextButton>
          </div>
        </div>
      ) : last || seen ? (
        <p className="px-1 text-[13px] leading-5 tabular-nums text-muted-foreground">
          {talkTime(item.at, zone)}
          {seen ? ", прочитано" : out ? ", отправляется…" : ""}
        </p>
      ) : null}
    </>
  );
}

function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("inline-flex min-h-11 items-center rounded-lg px-1.5 text-[14px] font-semibold text-[color:var(--game-ink)] underline decoration-[color:var(--game-edge)] decoration-2 underline-offset-4", RING)}
    >
      {children}
    </button>
  );
}

/** Кнопка для верхней панели игры; непрочитанные — числом. Нет переписки — нет и кнопки. */
export function TalkButton({ talk, compact, onClick }: { talk: MyTalk; /** Рядом открыт уровень: только значок. */ compact: boolean; onClick: () => void }) {
  if (!talk.available) return null;
  const n = talk.unread;
  return (
    <span className="relative inline-flex">
      <HudButton label={n ? `Ответственный, новых сообщений: ${n}` : "Написать ответственному"} wide={compact ? undefined : "Ответственный"} onClick={onClick}>
        <MessageCircle className="h-5 w-5" aria-hidden />
      </HudButton>
      {n ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-1.5 -top-1.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-full border-2 border-[color:var(--game-ink)] bg-[#ff4d5e] px-1 text-[12px] font-bold leading-none tabular-nums text-[color:var(--game-ink)]"
        >
          {n > 99 ? "99+" : n}
        </span>
      ) : null}
    </span>
  );
}

/** «Спросить про эту сцену» в кадре. Без переписки кнопки нет. */
export function AskAboutScene({ taskId, scene }: { taskId: string; scene: number }) {
  const ask = useContext(AskMentorContext);
  if (!ask) return null;
  return (
    <button
      type="button"
      onClick={() => {
        playGame("click");
        ask({ taskId, scene });
      }}
      className={cn("inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg px-1 text-[14px] font-semibold text-[color:var(--game-ink)] underline decoration-[color:var(--game-edge)] decoration-2 underline-offset-4", RING)}
    >
      <MessageCircleQuestion className="h-4 w-4" aria-hidden />
      Спросить про эту сцену
    </button>
  );
}
