import { formatCurrency, formatCurrencyAlways } from "@/utils/format";
import { formatOrderDate, ymdInTimeZone } from "@/utils/date";
import { WORK_ORDER_STATUS_LABELS, type WorkOrder, type WorkOrderSheetSource, type WorkOrderStatus, type WorkspaceMember } from "@/types";

/** Шаги «Заказов» — реальные статусы биржи. «Отменённые» — отдельным чипом. */
export const STEPS: { status: WorkOrderStatus; label: string; emoji: string }[] = [
  { status: "open", label: "Открыт", emoji: "📥" },
  { status: "assigned", label: "Выдан", emoji: "📤" },
  { status: "taken", label: "В столе", emoji: "🗂️" },
];

export const CANCELLED_EMOJI = "🚫";

/** Цвет статуса — токены проекта, перекрашиваются темой. */
export const STATUS_DOT: Record<WorkOrderStatus, string> = {
  open: "bg-primary",
  assigned: "bg-warning",
  taken: "bg-success",
  cancelled: "bg-muted-foreground/60",
};

export const STATUS_TEXT: Record<WorkOrderStatus, string> = {
  open: "text-primary",
  assigned: "text-warning",
  taken: "text-success",
  cancelled: "text-muted-foreground",
};

/** Выдан технарю без строки в столе: столы ведут в Google-таблице. */
export const finTaken = (order: WorkOrder): boolean => order.status === "taken" && order.takenVia === "fin";

/** «В столе» — неправда о заказе, которого в столе Nova нет. */
export const orderStatusLabel = (order: WorkOrder): string => WORK_ORDER_STATUS_LABELS[finTaken(order) ? "assigned" : order.status];

/** Метка заказа, выбранного из Google-таблицы ОС. */
export const sheetTag = (source: WorkOrderSheetSource): string => (source.kind === "upsell" ? "апсейл из таблицы" : "из таблицы");

/**
 * Сумма как в прежнем виде: пока заказ раздаётся (открыт / выдан), её видят все
 * («Скрыть суммы» не прячет — по ней технарь решает, откликаться ли); в истории — скрыта.
 */
export function orderPrice(order: WorkOrder): string | null {
  if (order.price == null) return null;
  return order.status === "open" || order.status === "assigned" ? formatCurrencyAlways(order.price) : formatCurrency(order.price);
}

export type DeadlineTone = "late" | "soon" | "ok";

/** Сколько дней до дедлайна по календарю компании и как его покрасить. */
export function deadlineInfo(deadline: number | null, now = Date.now()): { tone: DeadlineTone; rel: string; date: string } | null {
  if (deadline == null) return null;
  const date = formatOrderDate(deadline);
  if (!date) return null;
  const toUtc = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const days = Math.round((toUtc(ymdInTimeZone(deadline)) - toUtc(ymdInTimeZone(now))) / 86_400_000);
  if (!Number.isFinite(days)) return { tone: "ok", rel: `до ${date}`, date };
  const tone: DeadlineTone = days <= 0 ? "late" : days <= 3 ? "soon" : "ok";
  const rel = days < 0 ? "просрочен" : days === 0 ? "сегодня" : days === 1 ? "завтра" : `через ${days} дн`;
  return { tone, rel, date };
}

export const DEADLINE_TONE: Record<DeadlineTone, string> = {
  late: "border-destructive/45 text-destructive",
  soon: "border-warning/45 text-warning",
  ok: "border-success/40 text-success",
};

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

/** Участник-ОС заказа (по нику ОС) — для аватара; не нашёлся — null. */
export function osMemberOf(order: WorkOrder, members: WorkspaceMember[]): WorkspaceMember | null {
  if (!order.osValue) return null;
  return members.find((m) => m.osNickValue === order.osValue) ?? null;
}

export function claimantsOf(order: WorkOrder) {
  return Object.values(order.claims).sort((a, b) => a.at - b.at);
}

/** «2 перс · 3 мин» */
export function orderMeta(order: WorkOrder): string {
  const parts: string[] = [];
  if (order.persons != null) parts.push(`${order.persons} перс`);
  if (order.minutes != null) parts.push(`${order.minutes} мин`);
  return parts.join(" · ");
}
