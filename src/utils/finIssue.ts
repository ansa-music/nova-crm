/**
 * Заказы «на Фортуну» из Google-таблицы ОС («финка»): какие сделки можно
 * выставить и как узнать ту же сделку потом — на столе ОС, у технаря и в базе.
 *
 * Своего номера у строки таблицы нет, а порядковый сдвигается, поэтому сделку
 * узнаём по ключу «вид + контакт + дата + ОС». Одна сделка бывает несколькими
 * строками (две оплаты, два технаря) — их уже собрал `buildFinDesk`.
 * Чистый модуль: без React и сети.
 */

import type { WorkOrderSheetSource } from "@/types";
import { titleKey } from "@/utils/deskOriginal";
import { firstPhone, isOpenStage, type FinClient, type FinDeal, type FinDesk, type FinKind, type FinStage } from "@/utils/finDesk";

/** Сделка таблицы одной карточкой: что показать в списке и что уедет в заказ. */
export interface FinIssueItem {
  source: WorkOrderSheetSource;
  client: string;
  /** Как в таблице. */
  phone: string;
  kind: FinKind;
  sheet: string;
  /** Дата словами таблицы. */
  dateText: string;
  status: string;
  stage: FinStage;
  /** Полная цена в тенге; null — цены нет или она не число. */
  price: number | null;
  /** «Длительность» и «Дата сдачи», если вписаны. */
  length: string;
  due: string;
  os: string;
  /** Имена в столбце технаря; пусто — ещё никому. */
  techs: string[];
}

const kindOf = (deal: FinDeal): WorkOrderSheetSource["kind"] => (deal.kind === "upsell" ? "upsell" : "order");

/** Короче, чем принимает база (`order_write`): длинное имя вместо контакта режем одинаково везде. */
const cut = (s: string) => s.slice(0, 120);

export function finIssueSource(client: FinClient, deal: FinDeal): WorkOrderSheetSource {
  const [line] = deal.lines;
  const contact = cut(client.contact.key ?? "");
  const who = contact || `name:${cut(titleKey(client.name))}`;
  // Два апсейла одного дня — две сделки: различают их заказ и сумма (`dealsOf` в finDesk.ts, `fin_deals` в базе).
  const upsell = deal.kind === "upsell" ? [deal.orderDay ?? titleKey(deal.orderDateText).slice(0, 10), line?.price ?? ""] : [];
  return {
    tab: deal.sheet.slice(0, 100),
    row: line?.rowNo ?? null,
    key: [kindOf(deal), who, deal.day ?? cut(titleKey(deal.dateText)), ...upsell, cut(titleKey(line?.os ?? ""))].join("|"),
    contact,
    day: deal.day,
    kind: kindOf(deal),
  };
}

function itemOf(client: FinClient, deal: FinDeal): FinIssueItem {
  return {
    source: finIssueSource(client, deal),
    client: client.name || client.contact.text,
    phone: client.contact.text,
    kind: deal.kind,
    sheet: deal.sheet,
    dateText: deal.dateText,
    status: deal.status,
    stage: deal.stage,
    price: deal.price === null ? null : Math.round(deal.price / 100),
    length: deal.length,
    due: deal.due,
    os: deal.lines[0]?.os ?? "",
    techs: [...new Set(deal.lines.map((l) => l.tech).filter(Boolean))],
  };
}

/** Все сделки стола — заказы и апсейлы. Строку, которую уже ведут на листе нового месяца, второй раз не берём. */
export function finIssueItems(desk: FinDesk): FinIssueItem[] {
  return desk.clients.flatMap((client) => {
    const deals = [...client.orders, ...client.loose, ...client.orders.flatMap((o) => o.upsells)];
    return deals.filter((d) => !d.old).map((d) => itemOf(client, d));
  });
}

/** Можно выставить: технарь не вписан, заказ не закончен и не сорвался. */
export const isIssuable = (item: FinIssueItem): boolean => item.techs.length === 0 && isOpenStage(item.stage);

const DAY_MS = 86_400_000;
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/**
 * Та же сделка среди сделок стола. Точный ключ; не нашёлся — тот же контакт и
 * вид с датой не дальше трёх дней: дату или имя ОС в таблице могли поправить.
 */
export function findFinItem(items: readonly FinIssueItem[], source: WorkOrderSheetSource, client = ""): FinIssueItem | null {
  const exact = items.find((i) => i.source.key === source.key);
  if (exact) return exact;
  const near = items.filter(
    ({ source: s }) => source.contact !== "" && s.kind === source.kind && s.contact === source.contact && (s.day === null || source.day === null || daysApart(s.day, source.day) <= 3)
  );
  if (near.length > 0) return near.length === 1 ? near[0] : null;
  // Номер в таблице дописали или поправили — ключ сменился: узнаём по имени, дню, виду и ОС.
  const name = titleKey(client);
  const os = source.key.slice(source.key.lastIndexOf("|") + 1);
  const named = items.filter(
    (i) => name !== "" && titleKey(i.client) === name && source.day !== null && i.source.day === source.day && i.source.kind === source.kind && cut(titleKey(i.os)) === os
  );
  return named.length === 1 ? named[0] : null;
}

/**
 * Для заказа, выставленного формой без строки таблицы: ищем по номеру.
 * `phone` — как в заказе; `since` — день заказа, старее на месяц не берём.
 */
export function findFinItemByPhone(items: readonly FinIssueItem[], phone: string, since: string | null): FinIssueItem | null {
  const digits = firstPhone(phone);
  if (digits.length < 7) return null;
  const contact = `phone:${digits.slice(-10)}`;
  const near = items.filter(({ source: s }) => s.contact === contact && (s.day === null || since === null || daysApart(s.day, since) <= 31));
  return near.length > 0 ? near[0] : null;
}
