import { memo, useId, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, Copy, Phone, Store } from "lucide-react";
import { money } from "@/components/ossheet/DeskOriginalTotals";
import { HighlightText } from "@/components/table/HighlightText";
import { StatusBadge } from "@/components/table/StatusBadge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { copyText } from "@/services/promptService";
import { cn } from "@/utils/cn";
import { ymdPartsInTimeZone } from "@/utils/date";
import { finIssueSource } from "@/utils/finIssue";
import type { DeskOriginalKind } from "@/utils/deskOriginal";
import { FIN_KIND_LABELS, FIN_STAGE_LABELS, firstPhone, type FinClient, type FinContact, type FinDeal, type FinKind, type FinLine, type FinStage } from "@/utils/finDesk";

/*
 * Строка клиента «Финстола» и её раскрытие. Раскладку решает ширина СПИСКА, а
 * не окна: часть экрана занимает меню сайта. Разметка на все ширины одна.
 *
 * Диапазоны `[@container(…)]` у одного элемента не должны пересекаться: Tailwind
 * ставит такие правила по алфавиту, и «от 640» перебило бы «от 1120».
 */

/** Сделки стола ОС, которые можно выставить на «Заказы»; ключ — `finIssueSource`. */
export interface FinIssue {
  free: ReadonlySet<string>;
  /** Уже на «Заказах»: второй раз не выставляют. */
  live: ReadonlySet<string>;
  onIssue: (key: string) => void;
}

/** Цвет статуса по смыслу. Запас — для «Космоса», там `--fin-*` нет. Красного нет: отказ — конец, а не тревога. */
const TONES: Record<FinStage, string> = {
  prep: "var(--fin-prep, 40 30% 62%)",
  work: "var(--fin-work, 210 90% 65%)",
  wait: "var(--warning)",
  none: "var(--muted-foreground)",
  other: "var(--muted-foreground)",
  done: "var(--success)",
  lost: "var(--muted-foreground)",
};

const PLAIN_TAG = "border-muted-foreground/40";
const TAG_STYLES: Record<FinKind, string> = {
  new: PLAIN_TAG,
  other: PLAIN_TAG,
  rest: "border-dashed border-muted-foreground/70 text-muted-foreground",
  // Чистый --secondary на светлой карточке бледнее нормы.
  upsell: "border-secondary/40 bg-secondary/10 text-[color:color-mix(in_srgb,hsl(var(--secondary))_70%,hsl(var(--foreground)))]",
};

const TAG_HINTS: Partial<Record<FinKind, string>> = {
  new: "Заказ этого месяца",
  rest: "Заказ прошлых месяцев: доделывают или доплачивают",
  upsell: "Допродажа к заказу",
};

const sideLabel = (kind: DeskOriginalKind) => (kind === "os" ? "Технарь" : "ОС");
const badText = ({ bad }: FinClient) => `Не число: ${bad.join(", ")} — в сумму не вошло`;
const peopleText = (people: string[]) => people.join(", ") || <span className="text-muted-foreground">не вписан</span>;
const statusText = (deal: FinDeal) => deal.status || FIN_STAGE_LABELS.none;
const sumText = (minor: number | null) => (minor === null ? "—" : money(minor));

/** В таблице номера без «+», а без него телефон наберёт иностранный номер как местный. */
function telHref(text: string): string {
  const digits = firstPhone(text) || text.replace(/\D/g, "");
  // «+» в ячейке — код страны уже вписан; «+8 7…» — описка вместо «8 7…». Короче 10 цифр — городской, как есть.
  const plus = /^\D*\+/.test(text);
  if ((!plus && (digits.length < 10 || /^8\d{10}$/.test(digits))) || /^8[79]\d{9}$/.test(digits)) return `tel:${digits}`;
  return `tel:+${!plus && digits.length === 10 ? "7" : ""}${digits}`;
}

// Дни — строки «2026-12-14», разбираем по частям: через `Date` они съехали бы на сутки.
const dayText = (day: string | null, text: string) => (day ? day.split("-").reverse().join(".") : text);

function shortDay(day: string): string {
  const [year, month, date] = day.split("-");
  return Number(year) === ymdPartsInTimeZone(Date.now()).year ? `${date}.${month}` : `${date}.${month}.${year.slice(2)}`;
}

async function copyContact({ kind, text }: FinContact): Promise<void> {
  const what = kind === "nick" ? "Ник" : "Номер";
  if (await copyText(text)) toast.success(`${what} скопирован`, { description: text, duration: 2500 });
  else toast.error(`Не удалось скопировать — выделите ${what.toLowerCase()} вручную`);
}

/** Метка — прямоугольник без точки, чтобы не путать с пилюлей статуса. */
function Tag({ kind, title, children }: { kind: FinKind; title?: string; children: ReactNode }) {
  return (
    <span className={cn("whitespace-nowrap rounded border px-1.5 text-[11.5px] leading-[18px] tabular-nums", TAG_STYLES[kind])} title={title}>
      {children}
    </span>
  );
}

function Status({ deal }: { deal: FinDeal }) {
  return (
    <StatusBadge
      value="status"
      options={[{ value: "status", label: statusText(deal), color: TONES[deal.stage] }]}
      variant="plain"
      muteDone={deal.stage === "done"}
      className={cn(
        // Заливка темы гуще (12–15%), и на ней «Ждём оплату» в светлой читается хуже нормы.
        "![background:color-mix(in_srgb,currentColor_6%,transparent)]",
        // `muteDone` узнаёт готовое по своим словам, и просто «Завершено» осталось бы зелёным.
        deal.stage === "done" && "!text-muted-foreground"
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Строка.

/** Столбцы широкого списка — общие у шапки и строк. */
const WIDE_COLUMNS =
  "[@container(min-width:1120px)]:grid-cols-[16px_minmax(150px,1fr)_176px_minmax(170px,0.8fr)_112px_180px_104px_96px] [@container(min-width:1120px)]:gap-x-3";

const ROW = cn(
  "relative grid cursor-pointer items-center px-3 transition-colors hover:bg-accent/40",
  // Телефон — три линии.
  "grid-cols-[minmax(0,1fr)_fit-content(45%)_16px] gap-x-2 gap-y-1.5 py-2.5",
  "[grid-template-areas:'name_cash_chevron'_'status_debt_debt'_'tags_people_people']",
  // Две линии: под именем номер, под метками люди, под кассой долг.
  "[@container(min-width:640px)_and_(max-width:1119.9px)]:grid-cols-[16px_minmax(0,1.6fr)_minmax(150px,1fr)_minmax(166px,1fr)_minmax(120px,0.7fr)]",
  "[@container(min-width:640px)_and_(max-width:1119.9px)]:gap-x-3 [@container(min-width:640px)_and_(max-width:1119.9px)]:gap-y-0.5 [@container(min-width:640px)_and_(max-width:1119.9px)]:py-[7px]",
  // Метки легли в две строки — имя всё равно держится у своего номера.
  "[@container(min-width:640px)_and_(max-width:1119.9px)]:items-end",
  "[@container(min-width:640px)_and_(max-width:1119.9px)]:[grid-template-areas:'chevron_name_tags_status_cash'_'chevron_contact_people_status_debt']",
  WIDE_COLUMNS,
  "[@container(min-width:1120px)]:min-h-11 [@container(min-width:1120px)]:gap-y-0 [@container(min-width:1120px)]:py-1",
  "[@container(min-width:1120px)]:[grid-template-areas:'chevron_name_contact_tags_people_status_cash_debt']"
);

/**
 * Названия столбцов — только у широкого списка; уже подписи стоят в самих
 * строках. Там шапка не `hidden`, а нулевой высоты и на пиксель вверх: черту
 * над первой строкой `divide-y` рисует и под скрытой шапкой, край карточки двоился бы.
 */
export function FinClientHead({ kind }: { kind: DeskOriginalKind }) {
  return (
    <div
      className={cn(
        "invisible sticky top-0 z-20 -mb-px grid h-0 items-center overflow-hidden bg-card px-3 text-xs text-muted-foreground",
        // Тень — черта под прилипшей шапкой: своя у первой строки уезжает вместе с ней.
        "[@container(min-width:1120px)]:visible [@container(min-width:1120px)]:mb-0 [@container(min-width:1120px)]:h-9 [@container(min-width:1120px)]:overflow-visible [@container(min-width:1120px)]:shadow-[0_1px_0_hsl(var(--border))]",
        WIDE_COLUMNS
      )}
      aria-hidden
    >
      <span className="col-start-2">Клиент</span>
      <span>Номер</span>
      <span>Заказы</span>
      <span>{sideLabel(kind)}</span>
      <span>Статус</span>
      <span className="text-right">Касса</span>
      <span className="text-right">Долг</span>
    </div>
  );
}

export const FinClientRow = memo(function FinClientRow({
  client,
  kind,
  query,
  open,
  onToggle,
  issue,
}: {
  client: FinClient;
  /** Чей стол: у ОС вторая сторона — технарь, у технаря — ОС. */
  kind: DeskOriginalKind;
  query: string;
  open: boolean;
  onToggle: (key: string) => void;
  issue: FinIssue | null;
}) {
  const id = useId();
  const { name, contact, main, orders, upsells, people, debt } = client;
  // Заказа нет — уточнять нечего: метка «Апсейл» рядом, и статусу хватает места.
  const byUpsell = main.kind === "upsell" && orders.length > 0 ? "· апсейл" : "";
  return (
    <div data-fin-client={client.key} data-fin-stage={client.stage}>
      {/* Нажатие ловит вся строка, а не кнопка: ячейки с подсказками лежат поверх её растянутой зоны.
          Enter и пробел на кнопке — тоже нажатие, оно всплывает сюда. */}
      <div className={ROW} onClick={() => onToggle(client.key)}>
        <ChevronDown className={cn("h-4 w-4 self-center text-muted-foreground transition-transform [grid-area:chevron]", open && "rotate-180")} aria-hidden />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          // Отступ прокрутки — чтобы с клавиатуры строка не вставала под прилипшую шапку.
          className="flex min-w-0 scroll-my-14 flex-col text-left [@container(min-width:640px)]:flex-row text-sm font-medium [grid-area:name] before:absolute before:inset-0 before:rounded-xl focus-visible:shadow-none focus-visible:outline-none focus-visible:before:ring-2 focus-visible:before:ring-inset focus-visible:before:ring-ring"
        >
          {/* Раскрыли — имя целиком: на телефоне подсказки по наведению нет. */}
          <span className={cn("relative", open ? "[overflow-wrap:anywhere]" : "truncate", !name && "font-normal text-muted-foreground")} title={name || undefined} data-fin-cell="name">
            {name ? <HighlightText text={name} query={query} /> : "Без имени"}
          </span>
          {/* В узком списке номера в строке нет — кроме случаев, когда без него не понять, кто это. */}
          {contact.kind !== "none" && (!name || (contact.kind === "nick" ? query !== "" : query.replace(/\D/g, "").length >= 3)) && (
            <span className="relative truncate text-[13px] font-normal leading-5 tabular-nums text-muted-foreground [@container(min-width:640px)]:hidden" data-fin-cell="contact-narrow">
              <HighlightText text={contact.text} query={query} />
            </span>
          )}
        </button>
        <div className="hidden min-w-0 items-center gap-1 text-[13px] leading-5 text-muted-foreground [grid-area:contact] [@container(min-width:640px)]:flex">
          <span className="relative truncate tabular-nums" title={contact.kind === "none" ? undefined : contact.text} data-fin-cell="contact">
            {contact.kind === "none" ? "номер не вписан" : <HighlightText text={contact.text} query={query} />}
          </span>
          {contact.kind !== "none" && (
            <Button
              size="icon"
              variant="ghost"
              data-compact
              className="relative z-10 -my-0.5 h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-2.5"
              aria-label={`Скопировать ${contact.text}`}
              title="Скопировать"
              onClick={(e) => {
                e.stopPropagation();
                void copyContact(contact);
              }}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
            </Button>
          )}
        </div>
        <div className="relative flex min-w-0 flex-wrap items-center gap-1 [grid-area:tags]" data-fin-cell="tags">
          {orders.slice(0, 2).map((deal) => (
            <Tag key={deal.key} kind={deal.kind} title={deal.kind === "other" ? deal.sheet : TAG_HINTS[deal.kind]}>
              {FIN_KIND_LABELS[deal.kind]}
              {deal.day && ` ${shortDay(deal.day)}`}
            </Tag>
          ))}
          {orders.length > 2 && <span className="text-xs text-muted-foreground">+{orders.length - 2}</span>}
          {upsells > 0 && <Tag kind="upsell" title={TAG_HINTS.upsell}>{upsells > 1 ? `${FIN_KIND_LABELS.upsell} ${upsells}` : FIN_KIND_LABELS.upsell}</Tag>}
        </div>
        <div className="relative flex min-w-0 max-w-full items-baseline gap-1 justify-self-end text-[13px] leading-5 [grid-area:people] [@container(min-width:640px)]:justify-self-start">
          <span className="text-[11px] text-muted-foreground [@container(min-width:1120px)]:sr-only">{sideLabel(kind)}</span>
          <span className="truncate" title={people.join(", ") || undefined} data-fin-cell="people">
            {peopleText(people)}
          </span>
        </div>
        <div className="relative flex min-w-0 items-center gap-1.5 self-center [grid-area:status]" title={`${statusText(main)} ${byUpsell}`.trim()} data-fin-cell="status">
          <Status deal={main} />
          {byUpsell && <span className="shrink-0 text-xs text-muted-foreground">{byUpsell}</span>}
        </div>
        <div className="relative whitespace-nowrap text-right text-sm font-semibold tabular-nums [grid-area:cash]" title={client.cashUnclear ? badText(client) : undefined} data-fin-cell="cash">
          {client.cashUnclear && <AlertTriangle className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-warning" aria-label="Посчитано не всё" />}
          {client.cash !== null && <span className="text-[11px] font-normal text-muted-foreground [@container(min-width:1120px)]:hidden">касса </span>}
          {sumText(client.cash)}
        </div>
        <div className="relative text-right text-[13px] leading-5 tabular-nums [grid-area:debt]" title={client.debtUnclear ? badText(client) : undefined} data-fin-cell="debt">
          {debt > 0 || client.debtUnclear ? (
            <>
              <span className="text-muted-foreground [@container(min-width:1120px)]:hidden">долг </span>
              {debt > 0 && money(debt)}
              {client.debtUnclear && <span className="text-warning">{debt > 0 ? " + ?" : "не посчитан"}</span>}
            </>
          ) : (
            <span className="hidden text-muted-foreground [@container(min-width:1120px)]:inline">—</span>
          )}
        </div>
      </div>
      {open && <Details id={id} client={client} kind={kind} issue={issue} />}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Раскрытие: от 820 px — таблица, уже — «подпись … число» в столько колонок, сколько влезет.

const TABLE_COLUMNS =
  "[@container(min-width:820px)]:grid-cols-[minmax(150px,1.7fr)_repeat(4,minmax(76px,0.7fr))_minmax(84px,1fr)_minmax(104px,1.6fr)_minmax(64px,0.8fr)] [@container(min-width:820px)]:gap-x-2.5";

const TABLE_ROW = cn("grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-x-8 gap-y-0.5", TABLE_COLUMNS);

/** Место поля в таблице. Пустых ячеек не ставим: в узком виде они стали бы пустыми строками. */
const AT = {
  price: "[@container(min-width:820px)]:col-start-2",
  paid: "[@container(min-width:820px)]:col-start-3",
  debt: "[@container(min-width:820px)]:col-start-4",
  cash: "[@container(min-width:820px)]:col-start-5",
  // Отступ — от чисел «В кассу»: они прижаты вправо, вплотную к этому столбцу.
  method: "[overflow-wrap:anywhere] [@container(min-width:820px)]:col-start-6 [@container(min-width:820px)]:pl-3 [@container(min-width:820px)]:text-left",
  status: "[@container(min-width:820px)]:col-start-7 [@container(min-width:820px)]:text-left",
  people: "[overflow-wrap:anywhere] [@container(min-width:820px)]:col-start-8 [@container(min-width:820px)]:text-left",
};

/** «Подпись … значение». В таблице подпись видна только программе чтения с экрана: глазам хватает шапки. */
function Field({ label, at, children }: { label: string; at: keyof typeof AT; children: ReactNode }) {
  return (
    <div className={cn("relative flex min-w-0 justify-between gap-3 text-right", AT[at])}>
      <dt className="shrink-0 text-muted-foreground [@container(min-width:820px)]:sr-only">{label}</dt>
      <dd className="min-w-0 flex-1 tabular-nums">{children}</dd>
    </div>
  );
}

function dealTitle({ kind, sheet, day, dateText }: FinDeal): string {
  const date = dayText(day, dateText);
  if (kind === "rest") return date ? `Остаток · заказ от ${date}` : "Остаток";
  const what = kind === "new" ? "Новый заказ" : kind === "upsell" ? "Апсейл" : sheet;
  return date ? `${what} · ${date}` : what;
}

function gapText({ gap, orderDay, orderDateText }: FinDeal): string {
  if (gap === "nodate") return "Дата заказа не вписана — не понять, к какому заказу апсейл";
  // Стол видит только свои строки: про чужие и про «на листах» он судить не может.
  return `Заказ от ${dayText(orderDay, orderDateText)}${gap === "past" ? " (прошлых месяцев)" : ""} — на этом столе его нет`;
}

const rowText = ({ rowNo }: FinLine) => (rowNo === null ? "" : `строка ${rowNo} в таблице`);

function Deal({ client, deal, kind, issue }: { client: FinClient; deal: FinDeal; kind: DeskOriginalKind; issue: FinIssue | null }) {
  const { lines, extra, people } = deal;
  // Ключ бывает общим у двух сделок одного дня — вписан ли технарь, смотрим у самой сделки.
  const issueKey = issue && !deal.old && !lines.some((l) => l.tech) ? finIssueSource(client, deal).key : null;
  // Апсейл без своего заказа стоит наравне с заказами.
  const nested = deal.kind === "upsell" && !deal.gap;
  const notes = [
    deal.old && "есть и на листе нового месяца — долг и статус берём оттуда",
    extra !== null && extra > 0 && `доплата этого месяца ${money(extra)}`,
    deal.length && `Длительность: ${deal.length}`,
    deal.due && `Дата сдачи: ${deal.due}`,
    lines.length === 1 && rowText(lines[0]),
  ].filter(Boolean);
  return (
    <div
      className={cn(
        "py-2",
        nested ? "ml-1 border-l-2 border-border pl-3 [@container(min-width:820px)]:ml-0 [@container(min-width:820px)]:border-l-0 [@container(min-width:820px)]:pl-0" : "border-t border-border"
      )}
      data-fin-deal={deal.kind}
    >
      <div className={TABLE_ROW}>
        <p className={cn("col-span-full font-medium [@container(min-width:820px)]:col-span-1", nested && "[@container(min-width:820px)]:pl-4")}>{dealTitle(deal)}</p>
        <dl className="contents">
          <Field label="Цена" at="price">{sumText(deal.price)}</Field>
          <Field label="Оплачено" at="paid">{sumText(deal.paid)}</Field>
          <Field label="Долг" at="debt">{deal.debtUnclear ? <span className="text-warning">не посчитан</span> : sumText(deal.debt || null)}</Field>
          <Field label="В кассу" at="cash">{sumText(deal.cash)}</Field>
          <Field label="Как платил" at="method">{[...new Set(lines.map((l) => l.method).filter(Boolean))].join(", ") || "—"}</Field>
          <Field label="Статус" at="status">
            <span className="inline-flex max-w-full align-top" title={statusText(deal)}>
              <Status deal={deal} />
            </span>
          </Field>
          <Field label={sideLabel(kind)} at="people">{peopleText(people)}</Field>
        </dl>
        {(notes.length > 0 || deal.gap) && (
          // В таблице — под названием, но на всю ширину: в его столбце слова ломались бы по одному.
          <div className={cn("col-span-full text-xs text-muted-foreground", nested && "[@container(min-width:820px)]:pl-4")}>
            {deal.gap && <p data-fin-gap>{gapText(deal)}</p>}
            {notes.length > 0 && <p>{notes.join(" · ")}</p>}
          </div>
        )}
        {issue && issueKey && issue.free.has(issueKey) && (
          <div className={cn("col-span-full mt-1.5", nested && "[@container(min-width:820px)]:pl-4")}>
            {issue.live.has(issueKey) ? (
              <p className="text-xs font-medium text-success" data-fin-issue="live">
                Уже на «Заказах» — ждёт технаря
              </p>
            ) : (
              <Button size="sm" variant="outline" className="[@media(pointer:coarse)]:h-11" onClick={() => issue.onIssue(issueKey)} data-fin-issue="free">
                <Store className="h-3.5 w-3.5" aria-hidden />
                На «Заказы»
              </Button>
            )}
          </div>
        )}
      </div>
      {lines.length > 1 &&
        lines.map((line, i) => (
          <div
            key={i}
            className={cn(
              TABLE_ROW,
              "ml-1 mt-1.5 border-l-2 border-border pl-3 text-muted-foreground [@container(min-width:820px)]:ml-0 [@container(min-width:820px)]:border-l-0 [@container(min-width:820px)]:pl-0"
            )}
            data-fin-line
          >
            <p className={cn("col-span-full [@container(min-width:820px)]:col-span-1", nested ? "[@container(min-width:820px)]:pl-8" : "[@container(min-width:820px)]:pl-4")}>
              {/* Разные технари — это не разные оплаты, а доли: подписываем именами. */}
              {(people.length > 1 && (kind === "os" ? line.tech : line.os)) || `Оплата ${i + 1}`}
              <span className="ml-1.5 text-xs [@container(min-width:820px)]:ml-0 [@container(min-width:820px)]:block">{rowText(line)}</span>
            </p>
            <dl className="contents">
              <Field label="Цена" at="price">{sumText(line.price)}</Field>
              <Field label="Оплачено" at="paid">{sumText(line.paid)}</Field>
              <Field label="В кассу" at="cash">{sumText(line.cash)}</Field>
              <Field label="Как платил" at="method">{line.method || "—"}</Field>
            </dl>
          </div>
        ))}
    </div>
  );
}

/** На телефоне две кнопки делят строку пополам, номер стоит над ними. */
const CONTACT_BUTTON = "grow [@container(min-width:640px)]:grow-0 [@media(pointer:coarse)]:h-11";

function Details({ id, client, kind, issue }: { id: string; client: FinClient; kind: DeskOriginalKind; issue: FinIssue | null }) {
  const { contact, otherNames } = client;
  const deals = [...client.orders.flatMap((order) => [order, ...order.upsells]), ...client.loose];
  const afterFee = deals.some(({ paid, cash }) => paid !== null && cash !== null && paid !== cash);
  // У остатков касса — это «Чистая касса», то есть само «Оплачено».
  const restGross = deals.some(({ kind: k, paid, cash }) => k === "rest" && cash !== null && cash > 0 && cash === paid);
  const notes = [
    afterFee && `в кассу — после комиссии${restGross ? "; у остатков комиссия не вычтена" : ""}`,
    client.bad.length > 0 && badText(client),
  ].filter(Boolean);
  return (
    <div id={id} className="border-t border-border bg-muted/30 p-3 text-[13px] leading-5 [@container(min-width:1120px)]:pl-10" data-fin-details>
      <div className="flex flex-wrap items-center gap-2">
        {contact.kind === "none" ? (
          <span className="text-muted-foreground">номер не вписан</span>
        ) : (
          <>
            <span className="mr-1 w-full tabular-nums [overflow-wrap:anywhere] [@container(min-width:640px)]:w-auto">{contact.text}</span>
            <Button size="sm" variant="outline" className={CONTACT_BUTTON} onClick={() => void copyContact(contact)}>
              <Copy className="h-3.5 w-3.5" aria-hidden />
              Скопировать
            </Button>
          </>
        )}
        {contact.kind === "phone" && (
          <Button asChild size="sm" variant="outline" className={CONTACT_BUTTON}>
            <a href={telHref(contact.text)}>
              <Phone className="h-3.5 w-3.5" aria-hidden />
              Позвонить
            </a>
          </Button>
        )}
      </div>
      {otherNames.length > 0 && <p className="mt-2 text-muted-foreground">В таблице записан и как: {otherNames.join(", ")}</p>}

      <p className="mb-1.5 mt-3 text-xs font-medium text-muted-foreground">Из чего сложилась сумма</p>
      <div className={cn(TABLE_ROW, "hidden pb-1.5 text-xs text-muted-foreground [@container(min-width:820px)]:grid")} aria-hidden>
        <span>Что</span>
        <span className="text-right">Цена</span>
        <span className="text-right">Оплачено</span>
        <span className="text-right">Долг</span>
        <span className="text-right">В кассу</span>
        <span className={AT.method}>Как платил</span>
        <span>Статус</span>
        <span>{sideLabel(kind)}</span>
      </div>
      {deals.map((deal) => (
        <Deal key={deal.key} client={client} deal={deal} kind={kind} issue={issue} />
      ))}
      <div className={cn("flex justify-between gap-3 border-t border-border pt-2 font-semibold [@container(min-width:820px)]:grid", TABLE_COLUMNS)} data-fin-sum>
        <span>В кассу</span>
        <span className={cn("text-right tabular-nums", AT.cash)}>{sumText(client.cash)}</span>
      </div>
      {notes.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{notes.join(" · ")}</p>}
    </div>
  );
}
