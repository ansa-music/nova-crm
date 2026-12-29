/**
 * «Этот клиент уже есть»: заказ вписывают вручную или отдают со стола, а он уже
 * стоит на «Заказах» или у технаря (просьба Nurba 29.12.2026). Сделку из финки
 * второй раз не пускает база; у вписанного вручную узнать повтор можно только по
 * номеру, и второй заказ у клиента бывает настоящий — поэтому предупреждаем, а
 * не запрещаем. Чистый модуль: без React и сети.
 */

import { timeAgo } from "@/utils/date";
import { finContactOf } from "@/utils/finDesk";

export interface RecentOrder {
  id: string;
  client: string;
  phone: string;
  /** Ещё никому не отдан. */
  open: boolean;
  /** Кому отдан. */
  tech: string;
  createdAt: number;
  /** Строка стола ОС, с которой его выставили. */
  rowId: string | null;
}

/** Старше месяца — почти наверняка новый заказ того же клиента. */
export const REPEAT_DAYS = 31;

/** Самый свежий заказ с этим же номером (или ником). `rowId` — своя строка стола: её же заказ не повтор. */
export function repeatOf(recent: readonly RecentOrder[], { phone, client, rowId }: { phone: string; client: string; rowId?: string }): RecentOrder | null {
  const key = finContactOf(phone, client).key;
  if (!key) return null;
  return recent.find((o) => (!rowId || o.rowId !== rowId) && finContactOf(o.phone, o.client).key === key) ?? null;
}

export function repeatText(order: RecentOrder): string {
  const who = order.open ? `уже на «Заказах»: ${order.client || "без имени"}` : `уже выдан: ${order.tech || "технарю"}`;
  return `Заказ с этим номером ${who}, ${timeAgo(order.createdAt)}`;
}
