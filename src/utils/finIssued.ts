/**
 * Выданные заказы, которых ещё нет в Google-таблице под именем технаря, — для
 * панели над «Финстолом» (`FinIssuedPanel`). Чистый модуль: без React и сети.
 */

import type { WorkOrder } from "@/types";
import { ymdInTimeZone } from "@/utils/date";
import { titleKey } from "@/utils/deskOriginal";
import { isOpenStage } from "@/utils/finDesk";
import { findFinItem, findFinItemByPhone, type FinIssueItem } from "@/utils/finIssue";

const DAY_MS = 86_400_000;
/** Дольше не держим: за три недели имя либо вписали, либо оно уже не нужно. */
export const FIN_ISSUED_DAYS = 21;
/** Дата сделки бывает раньше дня заказа: взяли в понедельник, выставили в пятницу. Старее — прошлый заказ этого же клиента. */
const DEAL_BEFORE_DAYS = 7;

const isRecent = (order: WorkOrder, now: number) =>
  order.status === "taken" && (order.takenVia === "fin" || Boolean(order.sheetSource)) && (order.takenAt ?? 0) >= now - FIN_ISSUED_DAYS * DAY_MS;

/** Сумма заказа и сделки сходится; не вписана у одного из них — не спорим. */
const samePrice = (order: WorkOrder, item: FinIssueItem) => order.price === null || item.price === null || item.price === order.price;

/**
 * Сделка заказа среди сделок стола. У клиента бывает прошлый заказ или апсейл
 * того же технаря: где имя уже вписано, похожей сделке верим только при той же сумме.
 */
function dealOf(order: WorkOrder, all: readonly FinIssueItem[], now: number): FinIssueItem | null {
  const { sheetSource } = order;
  const day = sheetSource ? sheetSource.day : ymdInTimeZone(order.createdAt);
  // Закончена раньше дня заказа — прошлая сделка того же клиента. Выставленный вручную бывает и позже своей
  // сделки: про него так говорим только первые сутки. То же правило в базе (`issued` в fin_loads_refresh).
  const maybePast = Boolean(sheetSource) || (order.takenAt ?? 0) > now - DAY_MS;
  const isPast = ({ stage, source }: FinIssueItem) => maybePast && !isOpenStage(stage) && source.day !== null && day !== null && source.day < day;
  const items = all
    .filter((i) => i.source.key === sheetSource?.key || (!isPast(i) && (i.techs.length === 0 || samePrice(order, i))))
    .sort((a, b) => Number(samePrice(order, b)) - Number(samePrice(order, a)));
  if (sheetSource) return findFinItem(items, sheetSource, order.client);
  const since = ymdInTimeZone(order.createdAt - DEAL_BEFORE_DAYS * DAY_MS);
  return findFinItemByPhone(
    items.filter(({ source }) => source.day === null || source.day >= since),
    order.phone,
    day
  );
}

/** Стол технаря: выданные ему, пока строки с его именем на столе нет. */
export function finIssuedToTech(orders: readonly WorkOrder[], items: readonly FinIssueItem[], now: number): WorkOrder[] {
  return orders.filter((order) => isRecent(order, now) && !dealOf(order, items, now));
}

export interface FinIssuedByOs {
  order: WorkOrder;
  /** Сделка в таблице; null — такой строки на столе ОС ещё нет. */
  item: FinIssueItem | null;
  /** Кто вписан вместо него, как в таблице; пусто — столбец технаря пуст. */
  others: string[];
}

/** В одной ячейке бывает несколько имён — делим так же, как база (`os_sheet_mine`); ник с «/» внутри — целиком. */
const namesIn = (tech: string) => [tech, ...tech.split(/[,;/+\n]/)].map(titleKey);

/**
 * Стол ОС: выданные заказы, где технарь в таблицу не вписан или вписан другой.
 * `namesOf` — как технаря могут звать в таблице; `uid` и `osValue` — чей это стол.
 */
export function finIssuedByOs(
  orders: readonly WorkOrder[],
  items: readonly FinIssueItem[],
  { uid, osValue, namesOf, now }: { uid: string; osValue: string; namesOf: (order: WorkOrder) => readonly string[]; now: number }
): FinIssuedByOs[] {
  return orders.flatMap((order) => {
    if (!isRecent(order, now)) return [];
    const wanted = new Set(namesOf(order).map(titleKey));
    const entered = (item: FinIssueItem) => item.techs.flatMap(namesIn).some((name) => wanted.has(name));
    // По номеру находится и доплата, и апсейл: сначала — где технарь уже вписан, потом — где пусто.
    const groups = order.sheetSource ? [items] : [items.filter(entered), items.filter((i) => i.techs.length === 0), items];
    let item: FinIssueItem | null = null;
    for (const group of groups) item ??= dealOf(order, group, now);
    if (item && entered(item)) return [];
    // Выставил за другого ОС, и на этом столе сделки нет — напомнит стол того ОС.
    const his = order.osValue ? order.osValue === osValue : order.createdBy === uid;
    if (!item && !his) return [];
    return [{ order, item, others: item?.techs ?? [] }];
  });
}

/** Чем помечаем спрятанное: новая выдача и новое чужое имя в ячейке покажутся снова. */
export const finIssuedHideKey = (order: WorkOrder, others: readonly string[] = []): string =>
  [order.id, order.assignedAt ?? 0, ...others.map(titleKey)].join(":");
