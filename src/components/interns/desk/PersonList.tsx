import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronDown, Copy, Loader2, Search } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { HeroBadge } from "@/components/interns/desk/HeroBadge";
import { countSections } from "@/components/interns/InternParts";
import { levelVars, lvBg, lvSoft } from "@/components/interns/desk/DeskUi";
import { useDesk } from "@/components/interns/desk/deskContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { InternTalkInfo } from "@/services/internDeskService";
import { copyText } from "@/services/promptService";
import {
  addIntern,
  durationLabel,
  internLabel,
  internStateOf,
  openTaskOf,
  sortInterns,
  stageLabel,
  type Intern,
  type InternStage,
  type InternState,
} from "@/services/internService";
import { cn } from "@/utils/cn";
import { EMPTY_GAME, levelsOf, type InternGameData, type InternHero } from "@/utils/internGame";
import { matchesPersonQuery } from "@/utils/weekTemplate";

/**
 * Левая панель пульта: кто есть и что с кем сейчас. Строка отвечает на три
 * вопроса — ждёт ли человек вас, сколько уже длится, на каком он уровне;
 * остальное видно справа, когда строку открыли.
 */

type DeskFilter = "all" | "you" | "working";

const FILTERS: ReadonlyArray<{ key: DeskFilter; label: string }> = [
  { key: "all", label: "Все" },
  { key: "you", label: "Ждут вас" },
  { key: "working", label: "В работе" },
];

/** До стольких человек список виден целиком — искать и отбирать нечего. */
const SEARCH_FROM = 7;
const FILTER_FROM = 4;
const FOLLOW_MS = 180;

type Talks = Record<string, InternTalkInfo> | null;

/** Последним бывает и «спасибо!»: через сутки ответа на прочитанное уже не ждут. */
const ANSWER_MS = 24 * 3_600_000;

/** Переписка, где последнее слово за стажёром: не прочитано или прочитано, но ответа нет. */
function questionOf(intern: Intern, talks: Talks): InternTalkInfo | null {
  // Без подтверждённого входа переписка закрыта: ответить нельзя, и вопрос висел бы вечно.
  const talk = intern.approvedAt ? talks?.[intern.id] : undefined;
  if (!talk) return null;
  return talk.unread > 0 || (talk.lastFrom === "intern" && Date.now() - (talk.lastAt ?? 0) < ANSWER_MS) ? talk : null;
}

/** После «Нового кода» задание открыто, а входа нет: это не работа, а ожидание входа. */
function stateOf(intern: Intern): InternState {
  const s = internStateOf(intern);
  return !intern.uid && (s === "working" || s === "returned") ? "invited" : s;
}

/** Дальше без ответственного не сдвинется: проверить, подтвердить, выдать, решить. */
function needsMentor(intern: Intern): boolean {
  const s = stateOf(intern);
  return s === "review" || s === "confirm" || s === "done" || s === "waiting";
}

/** Ждёт ответственного: дело встало или вопрос без ответа. */
export function waitsForYou(intern: Intern, talks: Talks): boolean {
  return needsMentor(intern) || questionOf(intern, talks) !== null;
}

function matchesFilter(intern: Intern, filter: DeskFilter, talks: Talks): boolean {
  if (filter === "all") return true;
  if (filter === "you") return waitsForYou(intern, talks);
  const s = stateOf(intern);
  return s === "working" || s === "returned";
}

/** Порядок пульта: сначала те, чьё дело стоит без вас, за ними — вопросы, дальше как в `sortInterns`. */
export function deskOrder(interns: readonly Intern[], talks: Talks): Intern[] {
  const rank = (i: Intern) => (needsMentor(i) ? 0 : questionOf(i, talks) ? 1 : 2);
  return sortInterns(interns).sort((a, b) => rank(a) - rank(b));
}

// ---------------------------------------------------------------------
// Что пишем в строке.
// ---------------------------------------------------------------------

type Tone = "you" | "quiet";

interface RowData {
  id: string;
  label: string;
  /** Имя, если в списке стоит ник. */
  name: string | null;
  hero: InternHero | null;
  phrase: string;
  tone: Tone;
  age: string;
  levels: Array<{ stage: InternStage; at: "done" | "now" | "locked" }>;
  unread: number;
  /** Что написал стажёр, пока ему не ответили. */
  question: string;
  aria: string;
}

function nowOf(intern: Intern, game: InternGameData | null): { phrase: string; tone: Tone; since: number | null } {
  const open = openTaskOf(intern.tasks);
  const graded = intern.tasks.reduce((max, t) => Math.max(max, t.gradedAt ?? 0), 0);
  switch (stateOf(intern)) {
    case "confirm":
      return { phrase: "Подтвердите вход", tone: "you", since: intern.joinedAt };
    case "review":
      return { phrase: "Оцените работу", tone: "you", since: open?.submittedAt ?? null };
    case "done":
      return { phrase: "Всё пройдено", tone: "you", since: graded || null };
    case "waiting":
      return { phrase: "Нужно задание", tone: "you", since: graded || intern.approvedAt };
    case "invited":
      // Код сменили — сколько ждём нового входа, база не помнит.
      return { phrase: "Входа ещё нет", tone: "quiet", since: open ? null : intern.createdAt };
    case "returned":
      return { phrase: "На доработке", tone: "quiet", since: open?.returnedAt ?? open?.issuedAt ?? null };
    default: {
      const shots = open && game ? game.shots[open.id] : undefined;
      const total = open && game ? shots?.total || countSections(open.scenario) : 0;
      // Один раздел — это не «сцены»: так же считает и сама игра.
      const phrase = total > 1 ? `Снято ${Math.min(total, new Set(shots?.scenes).size)} из ${total}` : "В работе";
      return { phrase, tone: "quiet", since: open?.issuedAt ?? null };
    }
  }
}

/** «10 мин», «5 ч», «3 дн» — в узкой строке хватает крупной единицы. */
function shortAge(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "сейчас";
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ч`;
  const d = Math.floor(h / 24);
  return d < 60 ? `${d} дн` : `${Math.floor(d / 30)} мес`;
}

function messagesWord(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return "новое сообщение";
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? "новых сообщения" : "новых сообщений";
}

function rowOf(intern: Intern, game: InternGameData | null, talks: Talks, now: number): RowData {
  const { phrase, tone, since } = nowOf(intern, game);
  const label = internLabel(intern);
  const levels = levelsOf(intern.tasks).map((l) => ({
    stage: l.stage,
    at: l.status === "done" ? ("done" as const) : l.status === "locked" ? ("locked" as const) : ("now" as const),
  }));
  const talk = questionOf(intern, talks);
  const unread = talk?.unread ?? 0;
  const question = talk?.lastFrom === "intern" ? talk.lastText : "";
  const done = levels.filter((l) => l.at === "done").map((l) => stageLabel(l.stage));
  const current = levels.find((l) => l.at === "now");
  return {
    id: intern.id,
    label,
    name: label !== intern.name ? intern.name : null,
    hero: game?.hero ?? null,
    phrase,
    tone,
    age: since ? shortAge(now - since) : "",
    levels,
    unread,
    question,
    aria: [
      label,
      `${phrase}${since ? `, ${durationLabel(now - since)}` : ""}`,
      done.length ? `Пройдено: ${done.join(", ")}` : "",
      current ? `Идёт ${stageLabel(current.stage)}` : "",
      unread ? `${unread} ${messagesWord(unread)}` : question ? "Ждёт ответа" : "",
    ]
      .filter(Boolean)
      .join(". "),
  };
}

const PHRASE_TONE: Record<Tone, string> = {
  you: "font-medium text-warning",
  quiet: "text-muted-foreground",
};

/** Четыре уровня — четыре кадра той же плёнки, что у сцен задания. */
function LevelFrames({ levels }: { levels: RowData["levels"] }) {
  return (
    <span aria-hidden className="flex shrink-0 gap-[3px]">
      {levels.map((l) => (
        <span
          key={l.stage}
          style={levelVars(l.stage)}
          className={cn(
            "h-2.5 w-4 rounded-[2px]",
            l.at === "done" ? lvBg : l.at === "now" ? cn("border-[1.5px] border-[var(--lv-l)] dark:border-[var(--lv-d)]", lvSoft) : "bg-muted-foreground/20"
          )}
        />
      ))}
    </span>
  );
}

const rowClass = (selected: boolean) =>
  cn(
    "relative flex min-h-[52px] w-full scroll-my-2 items-center gap-3 rounded-lg px-3 py-1.5 text-left outline-none transition-colors [@media(pointer:coarse)]:min-h-[60px]",
    "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    selected
      ? "bg-primary/[0.07] before:absolute dark:bg-primary/12 before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-primary before:content-['']"
      : "hover:bg-accent/60"
  );

const PersonRow = memo(
  function PersonRow({ row, selected, stop, onPick }: { row: RowData; selected: boolean; stop: boolean; onPick: (id: string) => void }) {
    return (
      <button
        type="button"
        data-person={row.id}
        aria-current={selected || undefined}
        aria-label={row.aria}
        tabIndex={stop ? 0 : -1}
        onClick={() => onPick(row.id)}
        className={rowClass(selected)}
      >
        {row.hero ? <HeroBadge hero={row.hero} size={36} /> : <MemberAvatar id={row.id} name={row.name ?? row.label} className="h-9 w-9 shrink-0" />}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium leading-5">
              {row.label}
              {row.name ? <span className="ml-1.5 font-normal text-muted-foreground">{row.name}</span> : null}
            </span>
            <span className="shrink-0 text-[12px] tabular-nums leading-5 text-muted-foreground">{row.age}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-[13px] leading-5", PHRASE_TONE[row.tone])}>{row.phrase}</span>
            <LevelFrames levels={row.levels} />
          </span>
          {row.unread ? (
            <span className="mt-0.5 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground/80">{row.question ? `«${row.question}»` : "Новое сообщение"}</span>
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground">
                {row.unread > 99 ? "99+" : row.unread}
              </span>
            </span>
          ) : row.question ? (
            <span className="mt-0.5 block truncate text-[13px] leading-5 text-muted-foreground">Ждёт ответа: «{row.question}»</span>
          ) : null}
        </span>
      </button>
    );
  },
  (a, b) => a.selected === b.selected && a.stop === b.stop && a.onPick === b.onPick && (a.row === b.row || JSON.stringify(a.row) === JSON.stringify(b.row))
);

// ---------------------------------------------------------------------
// Список.
// ---------------------------------------------------------------------

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Порядок пульта, но пока мышь над списком, строки стоят: иначе опрос базы подставит под клик соседа. */
function useSteadyOrder(interns: readonly Intern[], talks: Talks, hold: boolean): Intern[] {
  const last = useRef<string[]>([]);
  return useMemo(() => {
    const sorted = deskOrder(interns, talks);
    if (hold) {
      const at = new Map(last.current.map((id, i) => [id, i]));
      sorted.sort((a, b) => (at.get(a.id) ?? sorted.length) - (at.get(b.id) ?? sorted.length));
    }
    last.current = sorted.map((i) => i.id);
    return sorted;
  }, [interns, talks, hold]);
}

export interface PersonListProps {
  interns: readonly Intern[];
  archived: readonly Intern[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Стрелки сразу открывают человека — когда он показан рядом со списком. */
  follow: boolean;
  /** На телефоне список прячется под открытым стажёром, но живёт: поиск, фильтр и место прокрутки остаются. */
  hidden?: boolean;
  /** Форма «Новый стажёр» над строками. */
  top?: ReactNode;
  /** Вместо строк, когда стажёров нет. */
  empty?: ReactNode;
  /** Разовая подсказка: приколота снизу, стажёров не сдвигает. */
  hint?: ReactNode;
  className?: string;
}

export function PersonList({ interns, archived, selectedId, onSelect, follow, hidden = false, top, empty, hint, className }: PersonListProps) {
  const { game, talks } = useDesk();
  const [filter, setFilter] = useState<DeskFilter>("all");
  const [query, setQuery] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [hold, setHold] = useState(false);
  const now = useNow(30_000);
  const ordered = useSteadyOrder(interns, talks, hold);
  const boxRef = useRef<HTMLDivElement>(null);
  const archiveId = useId();

  const searchable = interns.length >= SEARCH_FROM;
  const q = searchable ? query.trim() : "";
  const counts = useMemo(
    () => new Map(FILTERS.map((f) => [f.key, interns.filter((i) => matchesFilter(i, f.key, talks)).length])),
    [interns, talks]
  );
  const shown = ordered.filter((i) =>
    q
      ? matchesPersonQuery(q, [i.name, i.nick, i.accountName, i.accountEmail])
      : matchesFilter(i, filter, talks) || (follow && i.id === selectedId)
  );
  const archiveOpen = showArchive || archived.some((i) => i.id === selectedId);
  const stopId = [...shown, ...(archiveOpen ? archived : [])].some((i) => i.id === selectedId) ? selectedId : (shown[0]?.id ?? archived[0]?.id ?? null);

  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const pending = useRef(0);
  const pick = useCallback((id: string) => {
    window.clearTimeout(pending.current);
    selectRef.current(id);
  }, []);
  useEffect(() => () => window.clearTimeout(pending.current), []);

  function chooseFilter(next: DeskFilter) {
    const to = next === filter ? "all" : next;
    setFilter(to);
    const current = interns.find((i) => i.id === selectedId);
    if (!follow || to === "all" || (current && matchesFilter(current, to, talks))) return;
    const first = ordered.find((i) => matchesFilter(i, to, talks));
    if (first) onSelect(first.id);
  }

  // Оценили работу — строка уехала вниз; выбранный остаётся на глазах.
  const selectedAt = shown.findIndex((i) => i.id === selectedId);
  useEffect(() => {
    if (!selectedId || hidden) return;
    boxRef.current?.querySelector(`[data-person="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, selectedAt, hidden]);

  // Телефон: вернулись от стажёра — список там же, фокус на его строке.
  const topRef = useRef(0);
  const wasHidden = useRef(hidden);
  const lastOpened = useRef<string | null>(null);
  if (hidden && selectedId) lastOpened.current = selectedId;
  useLayoutEffect(() => {
    const returned = wasHidden.current && !hidden;
    wasHidden.current = hidden;
    const box = boxRef.current;
    if (!returned || !box) return;
    box.scrollTop = topRef.current;
    if (lastOpened.current) box.querySelector<HTMLElement>(`[data-person="${CSS.escape(lastOpened.current)}"]`)?.focus({ preventScroll: true });
  }, [hidden]);

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    const typing = target.tagName === "INPUT";
    if (typing && !target.hasAttribute("data-person-search")) return;
    const rows = [...(boxRef.current?.querySelectorAll<HTMLElement>("[data-person]") ?? [])];
    if (!rows.length) return;
    const at = rows.indexOf(target);
    const next =
      e.key === "ArrowDown"
        ? rows[typing ? 0 : at + 1]
        : e.key === "ArrowUp" && !typing
          ? rows[at - 1]
          : e.key === "Home" && at >= 0
            ? rows[0]
            : e.key === "End" && at >= 0
              ? rows[rows.length - 1]
              : e.key === "Enter" && typing
                ? rows[0]
                : null;
    if (!next || (at < 0 && !typing)) return;
    e.preventDefault();
    next.focus();
    const id = next.dataset.person ?? "";
    if (e.key === "Enter") pick(id);
    else if (follow) {
      // Открываем, когда остановились: пролистанные мимо люди не мелькают, а их сообщения не становятся прочитанными.
      window.clearTimeout(pending.current);
      pending.current = window.setTimeout(() => selectRef.current(id), FOLLOW_MS);
    }
  }

  return (
    <aside aria-label="Список стажёров" onKeyDown={onKeyDown} className={cn("min-h-0 flex-col", hidden ? "hidden" : "flex", className)}>
      {top}
      {interns.length >= FILTER_FROM && (follow || !top) ? (
        <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-3">
          {searchable ? (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                data-person-search
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || !query) return;
                  e.stopPropagation();
                  setQuery("");
                }}
                placeholder="Найти стажёра"
                aria-label="Найти стажёра"
                className="pl-8 [@media(pointer:coarse)]:h-11"
              />
            </div>
          ) : null}
          {q ? null : (
            <div role="group" aria-label="Кого показать" className="grid grid-cols-[minmax(3.75rem,0.7fr)_1fr_1fr] gap-1.5">
              {FILTERS.map((f) => {
                const count = counts.get(f.key) ?? 0;
                const on = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => chooseFilter(f.key)}
                    className={cn(
                      "flex h-8 items-center justify-between gap-1.5 rounded-md border px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:text-[13px]",
                      on ? "border-primary/30 bg-primary/12 text-primary" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <span className="truncate">{f.label}</span>
                    <span className={cn("tabular-nums", !on && (count && f.key === "you" ? "text-warning" : count ? "text-foreground" : ""))}>{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      <div
        ref={boxRef}
        onScroll={(e) => {
          // Спрятанный список браузер сам отматывает к началу — это не человек листал.
          if (!hidden && e.currentTarget.clientHeight) topRef.current = e.currentTarget.scrollTop;
        }}
        // relative: иначе скрытые подписи (sr-only) считаются от страницы, и у неё появляется своя прокрутка.
        className="scrollbar-thin relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 py-1"
      >
        {interns.length === 0 ? empty : null}
        <ul
          aria-label="Стажёры"
          className="flex flex-col gap-0.5"
          onPointerEnter={(e) => e.pointerType === "mouse" && setHold(true)}
          onPointerLeave={() => setHold(false)}
        >
          {shown.map((intern) => (
            <li key={intern.id}>
              <PersonRow
                row={rowOf(intern, game?.interns[intern.id] ?? (game ? EMPTY_GAME : null), talks, now)}
                selected={intern.id === selectedId}
                stop={intern.id === stopId}
                onPick={pick}
              />
            </li>
          ))}
        </ul>

        {interns.length > 0 && shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-3 py-8 text-center text-sm text-muted-foreground">
            <p>{q ? `«${q}» — никого не нашли.` : "Сейчас здесь никого."}</p>
            <Button
              variant="outline"
              size="sm"
              className="[@media(pointer:coarse)]:min-h-11"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Показать всех
            </Button>
          </div>
        ) : null}

        <div className="mt-auto flex flex-col pt-3">
          {archived.length ? (
            <section>
              <button
                type="button"
                className="flex h-9 w-full items-center gap-1.5 rounded-lg px-3 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(pointer:coarse)]:h-11"
                aria-expanded={archiveOpen}
                aria-controls={archiveId}
                onClick={() => setShowArchive(!archiveOpen)}
              >
                Архив
                <span className="tabular-nums">{archived.length}</span>
                <ChevronDown className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", archiveOpen && "rotate-180")} aria-hidden />
              </button>
              {archiveOpen ? (
                <ul id={archiveId} aria-label="Архив" className="flex flex-col gap-0.5 pb-1">
                  {archived.map((intern) => (
                    <li key={intern.id}>
                      <button
                        type="button"
                        data-person={intern.id}
                        aria-current={intern.id === selectedId || undefined}
                        tabIndex={intern.id === stopId ? 0 : -1}
                        onClick={() => pick(intern.id)}
                        className={cn(rowClass(intern.id === selectedId), "min-h-11 py-1.5")}
                      >
                        <MemberAvatar id={intern.id} name={intern.name} className="h-7 w-7 shrink-0 opacity-60" />
                        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{internLabel(intern)}</span>
                        {intern.promotedAt ? <span className="shrink-0 text-[12px] font-medium text-success">в команде</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
          <PortalLine />
        </div>
      </div>
      {top ? null : hint}
    </aside>
  );
}

/** Адрес кабинета: стажёр потерял ссылку — продиктовать или скопировать. */
function PortalLine() {
  const url = `${window.location.origin}/intern`;
  return (
    <button
      type="button"
      title="Скопировать адрес"
      className="group flex min-h-9 w-full items-center gap-1.5 rounded-lg px-3 text-left text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
      onClick={async () => {
        if (await copyText(url)) toast.success("Адрес для стажёров скопирован");
        else toast.error("Не удалось скопировать");
      }}
    >
      <span className="min-w-0 flex-1 truncate">
        Вход для стажёров: <span className="text-foreground">{url.replace(/^https?:\/\//, "")}</span>
      </span>
      <span className="sr-only">Скопировать</span>
      <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden />
    </button>
  );
}

// ---------------------------------------------------------------------
// Новый стажёр.
// ---------------------------------------------------------------------

export function AddInternForm({
  ws,
  onAdded,
  onCancel,
  className,
}: {
  ws: string;
  onAdded: (intern: Intern) => void;
  /** Нет — форма стоит на экране постоянно (стажёров ещё ни одного). */
  onCancel?: () => void;
  className?: string;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  // На телефоне форма, которая стоит всегда, не должна сама поднимать клавиатуру.
  const eager = Boolean(onCancel);
  useEffect(() => {
    if (eager) inputRef.current?.focus();
  }, [eager]);

  async function submit() {
    if (busy) return;
    if (!name.trim()) {
      setError("Впишите имя стажёра.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const intern = await addIntern(ws, name.trim());
      toast.success("Стажёр добавлен. Теперь отправьте приглашение.");
      onAdded(intern);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось добавить стажёра.");
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      className={cn("flex flex-col gap-2", className)}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !onCancel) return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        Как зовут стажёра
      </label>
      <Input
        ref={inputRef}
        id={id}
        data-new-intern
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        placeholder="Имя, можно с фамилией"
        maxLength={80}
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="[@media(pointer:coarse)]:h-11"
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[13px] font-medium text-warning">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          // Рядом со списком залитая кнопка уже есть — в «Сейчас»; второй такой на экране не нужно.
          variant={onCancel ? "outline" : "default"}
          aria-disabled={busy}
          className="flex-1 [@media(pointer:coarse)]:min-h-11"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Добавить
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel} className="[@media(pointer:coarse)]:min-h-11">
            Отмена
          </Button>
        ) : null}
      </div>
    </form>
  );
}
