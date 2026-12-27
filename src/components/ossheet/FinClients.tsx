import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { FinClientHead, FinClientRow, type FinIssue } from "@/components/ossheet/FinClientRow";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { cn } from "@/utils/cn";
import { monthWord, type DeskOriginalKind } from "@/utils/deskOriginal";
import { FIN_STAGE_LABELS, FIN_STAGE_ORDER, filterFinClients, searchFinClients, type FinDesk, type FinFilter } from "@/utils/finDesk";
import { formatCount, formatNumber } from "@/utils/format";

const FILTER_LABELS: Record<FinFilter, string> = {
  all: "Все",
  open: "Не закончено",
  ...FIN_STAGE_LABELS,
  debt: "С долгом",
  upsell: "С апсейлом",
};

/** До черты клиент стоит в одном этапе, за чертой — признаки поверх этапов. */
const STAGE_FILTERS: readonly FinFilter[] = ["all", "open", ...FIN_STAGE_ORDER];
const MARK_FILTERS: readonly FinFilter[] = ["debt", "upsell"];

/** Здесь пусто — хорошая новость, а не «не нашли». */
const EMPTY_TITLES: Partial<Record<FinFilter, string>> = { open: "Всё закончено", debt: "Никто не должен" };

/** «Декабрь · 40 клиентов · 27 не закончено» — всегда по всем клиентам стола. */
function countText({ month, counts }: FinDesk): string {
  const name = month ? monthWord(month) : "";
  return [
    name.charAt(0).toUpperCase() + name.slice(1),
    formatCount(counts.all, ["клиент", "клиента", "клиентов"]),
    counts.open > 0 && `${formatNumber(counts.open)} не закончено`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** «Нет заказа?» — почему клиента может не быть в списке и что с этим делать. */
function MissingHelp({ kind, only, pastSince }: { kind: DeskOriginalKind; only: boolean; pastSince: string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const listRef = useRef<HTMLOListElement>(null);

  // Кнопка — последняя в прокрутке: ответ раскрылся бы ниже края, и казалось бы, что ничего не произошло.
  useEffect(() => {
    if (open) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  return (
    // Отступ — под кольцо фокуса: у края прокрутки его срезает.
    <div className="p-1">
      <Button
        size="sm"
        variant="ghost"
        className="px-2 text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        data-fin-missing
      >
        Нет заказа?
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} aria-hidden />
      </Button>
      {open && (
        <ol ref={listRef} id={id} className="list-decimal space-y-1 pb-1 pl-7 pr-2 pt-1 text-[13px] leading-5 text-muted-foreground">
          <li>Ник не вписан в строку таблицы — {kind === "os" ? "впишите его в «Таблице ОС»" : "попросите ОС"}.</li>
          <li>Только что вписали — появится сам, до минуты.</li>
          {!only && <li>Заказ старый и закрыт или выдан только в Nova — он в «Своей».</li>}
          {only && pastSince && <li>Заказ был до {pastSince} и закрыт — он в «⋯» → «Прошлые месяцы».</li>}
        </ol>
      )}
    </div>
  );
}

/**
 * «Клиенты» Финстола: счёт, поиск, отбор и список. Отбор, поиск и раскрытые
 * карточки живут в оболочке — переживают уход в «Листы». Возвращает два соседних
 * элемента без обёртки: список сжимается, только пока он прямой ребёнок колонки.
 */
export function FinClients({
  desk,
  kind,
  filter,
  onFilter,
  query,
  onQuery,
  opened,
  onToggle,
  only,
  pastSince,
  issue,
}: {
  /** Клиенты есть: пустой стол рисует оболочка. */
  desk: FinDesk;
  /** "os" — стол ОС, "tech" — стол технаря. */
  kind: DeskOriginalKind;
  filter: FinFilter;
  onFilter: (filter: FinFilter) => void;
  query: string;
  onQuery: (query: string) => void;
  opened: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Стол ведут только по таблице — «Своей» рядом нет. */
  only: boolean;
  /** «января» — с какого месяца; null — «Прошлых месяцев» у стола нет. */
  pastSince: string | null;
  /** Выставить сделку на «Заказы»; null — не с этого стола. */
  issue: FinIssue | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Одни пробелы — ещё не поиск.
  const wanted = query.trim();
  const searching = wanted !== "";
  // Ищем по всем, а не внутри отбора: иначе клиент «пропадал» бы из-за забытого чипа.
  const shown = useMemo(
    () => (searching ? searchFinClients(desk.clients, wanted) : filterFinClients(desk.clients, filter)),
    [desk.clients, searching, wanted, filter]
  );
  const count = useMemo(() => countText(desk), [desk]);

  // Список стал другим — показываем его с начала.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [filter, wanted]);

  // Вернулись из «Листов» — выбранный чип мог остаться за краем ленты. «Все» — всегда первый:
  // ради него незачем, а короткий телефон открылся бы прокрученным мимо «Подключения».
  useEffect(() => {
    if (filter !== "all") chipsRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [filter]);

  // Нажатая кнопка исчезает вместе с причиной — фокус отдаём соседу, иначе он уйдёт в начало страницы.
  const clear = () => {
    onQuery("");
    inputRef.current?.focus();
  };
  const showAll = () => {
    onFilter("all");
    chipsRef.current?.querySelector<HTMLElement>('[data-fin-filter="all"]')?.focus();
  };
  const pick = (next: FinFilter) => {
    // Пока идёт поиск, отбор не действует: без очистки нажатие ничего бы не меняло.
    if (query) onQuery("");
    onFilter(next);
  };

  const visible = (f: FinFilter) => f === "all" || f === filter || desk.counts[f] > 0;
  const chip = (f: FinFilter) => (
    <Chip key={f} count={desk.counts[f]} active={!searching && f === filter} onClick={() => pick(f)} data-fin-filter={f}>
      {FILTER_LABELS[f]}
    </Chip>
  );
  const marks = MARK_FILTERS.filter(visible);

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-[13px] font-medium tabular-nums" data-fin-count>
            {count}
          </p>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder="Имя или номер"
              aria-label="Имя или номер"
              autoComplete="off"
              spellCheck={false}
              className="pl-8 pr-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:pr-11"
              data-fin-search
            />
            {query && (
              <button
                type="button"
                aria-label="Очистить"
                title="Очистить"
                onClick={clear}
                className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(pointer:coarse)]:w-11"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
        </div>
        {/* На телефоне — лента до краёв экрана; отступ сверху и снизу — под кольцо фокуса. */}
        <div
          ref={chipsRef}
          role="group"
          aria-label="Отбор клиентов"
          className={cn(
            "-mx-3 -my-1 flex items-center gap-1.5 overflow-x-auto scroll-px-3 px-3 py-1 transition-opacity [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden",
            searching && "opacity-60"
          )}
        >
          {STAGE_FILTERS.filter(visible).map(chip)}
          {/* Одним куском: перенос не отрывает признаки от черты и друг от друга. */}
          {marks.length > 0 && (
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden />
              {marks.map(chip)}
            </div>
          )}
        </div>
      </div>

      {/* От ширины этого элемента строки считают свою раскладку: экран врёт — его часть занимает меню сайта.
          Запас высоты: на телефоне полосы сверху и итоги снизу сжали бы список в ноль. На широком строки ниже — там
          и запас меньше: три клиента занимают его целиком. Один-два — в свой рост: иначе найденного сплющило бы до нуля. */}
      <div ref={scrollRef} className={cn("overflow-y-auto [container-type:inline-size]", shown.length > 2 ? "min-h-60 sm:min-h-52" : "shrink-0")}>
        {shown.length > 0 ? (
          // clip, а не hidden: hidden стал бы своей прокруткой, и шапка столбцов перестала бы прилипать.
          <div className="divide-y divide-border overflow-clip rounded-xl border border-border bg-card" data-fin-list>
            <FinClientHead kind={kind} />
            {shown.map((client) => (
              <FinClientRow
                key={client.key}
                client={client}
                kind={kind}
                query={searching ? wanted : ""}
                open={opened.has(client.key)}
                onToggle={onToggle}
                issue={issue}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            bordered
            // Запрос бывает длинным и без пробелов — переносим, а не выталкиваем страницу вбок.
            className="[overflow-wrap:anywhere]"
            title={searching ? `По «${wanted}» никого нет` : (EMPTY_TITLES[filter] ?? "Таких клиентов нет")}
            action={
              <Button size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" onClick={searching ? clear : showAll}>
                {searching ? "Очистить" : "Показать всех"}
              </Button>
            }
          />
        )}
        <MissingHelp kind={kind} only={only} pastSince={pastSince} />
      </div>
    </>
  );
}
