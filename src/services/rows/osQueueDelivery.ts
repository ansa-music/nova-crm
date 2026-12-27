import { addOsDeskOrderRow, fetchOsDeskTabRows, openOsDeskCurrentTab } from "@/services/rows/osDeskIssue";
import { findOsDeskOf } from "@/services/osDeskService";
import {
  claimIssue,
  errorCode,
  markIssueDelivered,
  releaseIssue,
  renewIssueClaim,
  type OsQueueIssue,
} from "@/services/osQueueService";
import { finOnlyOf } from "@/services/periodService";
import { findPaymentMethod, osRowTotal, paymentPatch } from "@/utils/payment";
import { parseDateInput } from "@/utils/osDates";
import { tranchePatch } from "@/utils/osTranche";
import { OS_QUEUE_ISSUE_KEY } from "@/utils/reservedCellKeys";
import type { PaymentMethod, StatusOption, WorkspacePage } from "@/types";

/**
 * Строка заказа из «Очереди ОС» — на стол получателя. Тем же путём, что
 * «Новый заказ» с «Заказов» и «Новый клиент» с «Общей таблицы»
 * (`openOsDeskCurrentTab` + `addOsDeskOrderRow`): вкладка текущего месяца,
 * первый пустой слот или вниз, статус «Утверждение», дата получения —
 * сегодня, янтарная подсветка «НОВЫЙ». Столбцы стола — по `resolveOsDeskKeys`
 * (ключи по умолчанию → тип → название), как у всего остального кода.
 *
 *   Имя, Номер        — клиент и телефон;
 *   Цена              — общая сумма (+ способ оплаты со снимком комиссии);
 *   Итого             — считаем сразу (`osRowTotal`), как `addLead`;
 *   2-й транш         — остаток, если была предоплата (личная пометка ОС);
 *   Примечание        — заметка ОС: предоплата/рубли, ОП, лид, источник…;
 *   визитка           — минуты, персонажи, дедлайн, пожелания (видит технарь).
 *
 * Пишет строку КЛИЕНТ: база не знает ключей столбцов и хранилища строк
 * (Firestore или Supabase). Двойной записи нет: сначала захват в базе
 * (`os_queue_claim`, одна сессия за раз — даже вторая вкладка того же
 * человека получает отказ, у каждой сессии свой токен), перед записью захват
 * продлевается (`os_queue_renew`), а повтор после сбоя сперва ищет строку с
 * меткой `osQueueIssue` = id выдачи. Захват перехватила другая сессия (наш
 * протух) — молча «skipped»: она найдёт нашу строку по метке.
 *
 * Столы ведутся по таблице ОС (`finOnlyOf`) — строки нет: только захват и
 * отметка «выдан». Заказ ОС видит карточкой на «Очереди ОС».
 */
export class DeliveryProblem extends Error {}

/** Захват уже не наш — не ошибка, а проигранная гонка: тоста нет, release не нужен. */
class LostClaim extends Error {}

/** Выдача без строки на столе: захватили и отметили. */
async function handOver(workspaceId: string, issueId: string): Promise<{ status: "delivered" | "cancelled" | "skipped" }> {
  const got = await claimIssue(workspaceId, issueId);
  if (!got) return { status: "skipped" };
  try {
    const done = await markIssueDelivered(workspaceId, issueId, got.token, null);
    return { status: done.status === "cancelled" ? "cancelled" : "delivered" };
  } catch (error) {
    const code = errorCode(error);
    if (code === "42501") return { status: "skipped" };
    await releaseIssue(workspaceId, issueId, got.token, error instanceof Error ? error.message : String(error)).catch(() => undefined);
    // База ещё требует адрес строки (сайт обновился раньше неё): выдача ждёт, пауза — от базы.
    if (code === "22023") return { status: "skipped" };
    throw error;
  }
}

export async function deliverQueueIssue(input: {
  workspaceId: string;
  issue: OsQueueIssue;
  /** Кто довозит: сам получатель — стол можно завести; Owner — только в готовый. */
  meUid: string;
  recipientName: string;
  osDesks: readonly WorkspacePage[];
  statusOptions: readonly StatusOption[];
  methods: readonly PaymentMethod[];
}): Promise<{
  /** nodesk — Owner-страховка: у ОС ещё нет стола, захват не берём вовсе. */
  status: "delivered" | "cancelled" | "skipped" | "nodesk";
  at?: { page: string; tab: string; row: string };
}> {
  const { workspaceId } = input;
  if (finOnlyOf(workspaceId)) return handOver(workspaceId, input.issue.id);
  // Страховка Owner кладёт только в ГОТОВЫЙ стол ОС. Нет стола — не берём
  // захват: иначе захват → сбой → пауза крутились бы без толку.
  if (input.issue.recipientUid !== input.meUid && !findOsDeskOf([...input.osDesks], input.issue.recipientUid)) {
    return { status: "nodesk" };
  }
  const got = await claimIssue(workspaceId, input.issue.id);
  if (!got) return { status: "skipped" };
  const { issue: claimed, token } = got;
  try {
    const p = claimed.payload;
    if (!p || !p.client.trim()) throw new DeliveryProblem("В выдаче нет данных заказа");
    const own = claimed.recipientUid === input.meUid;
    const tab = await openOsDeskCurrentTab({
      workspaceId,
      uid: claimed.recipientUid,
      name: input.recipientName,
      osDesks: input.osDesks,
      createIfMissing: own,
    });
    if (!tab) throw new DeliveryProblem("У ОС ещё нет стола — заказ ляжет, когда ОС откроет Nova");
    // Вкладку могли заводить долго — продлеваем захват перед чтением и записью.
    if (!(await renewIssueClaim(workspaceId, claimed.id, token))) throw new LostClaim();
    const rows = await fetchOsDeskTabRows(tab);
    const already = rows.find((r) => r.cells?.[OS_QUEUE_ISSUE_KEY] === claimed.id);
    let rowId: string;
    if (already) {
      rowId = already.id;
    } else {
      const k = tab.keys;
      const price = p.total !== null && p.total > 0 ? String(Math.round(p.total)) : "";
      const extra: Record<string, string | number | null> = { [OS_QUEUE_ISSUE_KEY]: claimed.id };
      if (p.osNote.trim()) extra[k.note] = p.osNote.trim();
      const method = p.payMethodId ? findPaymentMethod(input.methods, p.payMethodId) : null;
      if (price && method) Object.assign(extra, paymentPatch(k.price, method));
      // Остаток — второй транш, только когда клиент платит в два захода.
      if (p.rest !== null && p.rest > 0 && p.prepay !== null && p.prepay > 0) Object.assign(extra, tranchePatch({ amount: p.rest }));
      const total = osRowTotal({ cells: { ...extra, [k.price]: price } }, { price: k.price, upsell: k.upsell });
      if (total !== null) extra[k.total] = String(total);
      const row = await addOsDeskOrderRow({
        tab,
        rows,
        order: {
          client: p.client.trim(),
          phone: p.phone.trim(),
          price,
          link: "",
          note: p.wishes.trim(),
          persons: p.persons && p.persons > 0 ? Math.round(p.persons) : null,
          minutes: p.minutes && p.minutes > 0 ? p.minutes : null,
          deadline: p.deadline ? parseDateInput(p.deadline) : null,
        },
        statusOptions: input.statusOptions,
        extraCells: extra,
        highlight: true,
      });
      rowId = row.id;
    }
    const at = { page: tab.page.id, tab: tab.tabId ?? "", row: rowId };
    const done = await markIssueDelivered(workspaceId, claimed.id, token, at).catch((error: unknown) => {
      // 42501 от отметки — захват перехватила другая сессия (наш протух): она
      // найдёт нашу строку по метке и отметит сама.
      if (errorCode(error) === "42501") throw new LostClaim();
      throw error;
    });
    return { status: done.status === "cancelled" ? "cancelled" : "delivered", at };
  } catch (error) {
    if (error instanceof LostClaim) return { status: "skipped" };
    const text = error instanceof Error ? error.message : String(error);
    await releaseIssue(workspaceId, claimed.id, token, text).catch(() => undefined);
    throw error;
  }
}
