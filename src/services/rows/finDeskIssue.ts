import { fetchSheetOrder, OrderSheetDuplicateError } from "@/services/orderStore";
import { announceRecoveredOrder } from "@/services/orderService";
import type { OsDeskKeys } from "@/services/osDeskService";
import { addOsDeskOrderRow, fetchOsDeskTabRows, openOsDeskCurrentTab, osDeskRowState, type NewOsOrderInput } from "@/services/rows/osDeskIssue";
import { settleDeskRowOrder } from "@/services/rows/osExchange";
import { sbPatchRow } from "@/services/rows/supabaseRowStore";
import { titleKey } from "@/utils/deskOriginal";
import { finContactOf } from "@/utils/finDesk";
import { osRowGross } from "@/utils/payment";
import { parseOptionalNumber } from "@/utils/quickOrder";
import type { PageRow, StatusOption, WorkOrder, WorkOrderSheetSource, WorkspacePage } from "@/types";

const text = (row: PageRow, key: string) => String(row.cells[key] ?? "").trim();

/** Кто клиент: номер или ник, а без них — имя. */
const whoOf = (phone: string, client: string) => finContactOf(phone, client).key ?? `name:${titleKey(client)}`;

/**
 * Та же сделка среди строк стола. `row` — её ещё можно выдать; `busy` — такая же
 * строка с той же суммой уже выдана или в работе, вторую рядом не заводим. Сумму
 * сверяем, потому что у клиента бывает и второй, новый заказ.
 */
export function findDeskRowForDeal(
  rows: readonly PageRow[],
  keys: OsDeskKeys,
  deal: { client: string; phone: string; price: string },
  live: { orderIds: ReadonlySet<string> | null; rowIds: ReadonlySet<string> },
  statusOptions: readonly StatusOption[]
): { row: PageRow | null; busy: boolean } {
  const who = whoOf(deal.phone, deal.client);
  const price = parseOptionalNumber(deal.price) || null;
  const samePrice = (row: PageRow) => {
    const gross = osRowGross(row, keys) || null;
    return price === null || gross === null || gross === price;
  };
  const same = rows
    .map((row) => ({ row, state: osDeskRowState(row, keys, live.orderIds, statusOptions) }))
    .filter(({ row, state }) => state !== "none" && whoOf(text(row, keys.phone), text(row, keys.client)) === who)
    .map((x) => ({ ...x, free: x.state === "issuable" && !live.rowIds.has(x.row.id) }));
  const free = same.filter((x) => x.free).map((x) => x.row);
  // Одна свободная строка — это она и есть: сумму в ней могли вписать за вычетом комиссии.
  const row = free.find(samePrice) ?? (free.length === 1 ? free[0] : null);
  return { row, busy: !row && same.some((x) => !x.free && samePrice(x.row)) };
}

/**
 * Сделка из финки до месяца «только Финстол» (просьба Nurba 29.12.2026: «уже
 * сейчас выдавать, выбирая с Финстола»). Касса и KPI ОС ещё считаются по «Своей»,
 * поэтому свою НОВУЮ сделку ОС выставляет строкой своего стола: такая там уже
 * есть — её, нет — заводим. Дальше всё как у заказа со стола: ник технаря встанет
 * в строку сам. Остатки и апсейлы идут без строки — это заказы, которые на столе
 * уже были.
 */
export async function issueFinDealFromDesk(input: {
  workspaceId: string;
  uid: string;
  /** Имя для нового стола — ник ОС или имя. */
  name: string;
  osDesks: readonly WorkspacePage[];
  statusOptions: readonly StatusOption[];
  /** Что сейчас на «Заказах»: номера заказов (null — ещё читаются) и строки столов, с которых их выставили. */
  live: { orderIds: ReadonlySet<string> | null; rowIds: ReadonlySet<string> };
  /** Номер будущего заказа: по нему повтор после обрыва узнаёт свой же. */
  id: string;
  source: WorkOrderSheetSource;
  order: NewOsOrderInput;
  send: (row: { row: PageRow; pageId: string; tabId: string | null; keys: OsDeskKeys }) => Promise<WorkOrder>;
}): Promise<WorkOrder> {
  const { workspaceId, statusOptions, order } = input;
  // До строки: отказ базы пришёл бы уже после неё, и на столе остался бы лишний заказ.
  const before = await fetchSheetOrder(workspaceId, input.source.key);
  if (before && before.id !== input.id) {
    throw new OrderSheetDuplicateError(
      before.status === "taken" ? `Этот заказ уже выдан: ${before.assignedName || "технарю"}` : `Этот заказ уже на «Заказах»: ${before.client || "без имени"}`
    );
  }
  const tab = await openOsDeskCurrentTab({ workspaceId, uid: input.uid, name: input.name, osDesks: input.osDesks, createIfMissing: true });
  if (!tab) throw new Error("Стол ОС не открылся");
  const at = { pageId: tab.page.id, tabId: tab.tabId, keys: tab.keys };
  const rows = await fetchOsDeskTabRows(tab);
  if (before) {
    // Прошлая попытка дошла, потерялся только ответ: доводим её строку и зовём технарей.
    const own = rows.find((r) => r.id === before.osSource?.rowId);
    const settled = own ? await settleDeskRowOrder({ workspaceId, ...at, row: own, statusOptions }) : null;
    if (!settled) await announceRecoveredOrder(before);
    return settled ?? before;
  }

  const found = findDeskRowForDeal(rows, tab.keys, order, input.live, statusOptions);
  if (found.busy) {
    throw new Error("Этот клиент с той же суммой уже есть на вашем столе, и заказ там не на утверждении — проверьте, не выдан ли он. Второй заказ заведите через «Со своего стола».");
  }
  let row = found.row;
  if (row) {
    // Технарю уедет строка, поэтому вписанное в форму — в неё.
    const extras = {
      ...row.extras,
      ...(order.note.trim() ? { note: order.note.trim() } : {}),
      ...(order.deadline ? { deadline: order.deadline } : {}),
      ...(order.persons ? { persons: order.persons } : {}),
      ...(order.minutes ? { minutes: order.minutes } : {}),
    };
    const link = order.link.trim() && !text(row, tab.keys.link) ? { [tab.keys.link]: order.link.trim() } : null;
    if (link || JSON.stringify(extras) !== JSON.stringify(row.extras ?? {})) {
      await sbPatchRow(workspaceId, at.pageId, at.tabId, row.id, { extras, ...(link ? { cells: link } : {}) });
      row = { ...row, extras, cells: { ...row.cells, ...link } };
    }
  } else row = await addOsDeskOrderRow({ tab, rows, order, statusOptions });
  return input.send({ row, ...at });
}
