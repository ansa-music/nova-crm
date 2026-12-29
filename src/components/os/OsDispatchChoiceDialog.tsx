import { useState } from "react";
import { Loader2, Store, UserCheck } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TechPickerSheet } from "@/components/os/TechPickerSheet";
import { useFinOnly } from "@/hooks/useCurrentPeriodKey";
import { useRecentOrders } from "@/hooks/useRecentOrders";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useSendOsRowToExchange } from "@/hooks/useSendOsRowToExchange";
import { OS_DESK_KEYS, type OsDeskKeys } from "@/services/osDeskService";
import { sbPatchRow } from "@/services/rows/supabaseRowStore";
import { bigOrderRowKey, bigQueueView, isBigCheck, noteBigQueuePick, useBigOrderQueue } from "@/services/bigOrderQueueService";
import { repeatOf, repeatText } from "@/utils/orderRepeat";
import { osRowGross } from "@/utils/payment";
import {
  DEFAULT_STATUS_OPTIONS,
  ensureApprovalStatus,
  ensureDoneStatus,
  findInProgressStatusOption,
  isApprovalStatusValue,
} from "@/utils/columnOptions";
import { firestoreErrorText } from "@/utils/dbError";
import type { PageRow } from "@/types";

/**
 * «Как выдать заказ?» — один вопрос на выдачу со стола ОС (просьба Nurba
 * 23.09.2026, слова — 24.09.2026):
 * - «Всем технарям» — на биржу «Заказы»; отклики видны в столбце «Технарь»,
 *   там же ОС выбирает, кому отдать;
 * - «Одному технарю» — сразу в его стол (это увидят Тимлид и Owner во
 *   «Выдачах ОС»).
 * Открывается кнопкой «Выдать…» в ячейке «Технарь» / карточке строки
 * (`reason="button"`) или сам, когда ОС сменил статус с «Утверждения» у
 * невыданного заказа (`reason="status"`). Сам диалог только пишет строку
 * стола ОС (ник технаря и «В работе») или выставляет заказ на биржу —
 * доставку технарю делает проход стола (useOsDeskDispatch).
 *
 * Столы ведутся по таблице ОС — строка здесь из прошлого месяца, а новую в
 * стол технаря Nova уже не кладёт: остаются «Заказы» (и для 300к+: технаря из
 * очереди выберут там же).
 */
export function OsDispatchChoiceDialog({
  row,
  pageId,
  subPageId,
  keys = OS_DESK_KEYS,
  reason = "status",
  onClose,
}: {
  row: PageRow;
  pageId: string;
  subPageId: string | null;
  /** Ключи ячеек открытой таблицы стола ОС. */
  keys?: OsDeskKeys;
  /** Кто открыл: кнопка «Выдать…» или смена статуса с «Утверждения». */
  reason?: "button" | "status";
  onClose: () => void;
}) {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const sendToExchange = useSendOsRowToExchange();
  const TECH_KEY = keys.technician;
  const STATUS_KEY = keys.status;
  const finOnly = useFinOnly();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const statusOptions = ensureApprovalStatus(ensureDoneStatus(activeWorkspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS));
  const client = String(row.cells[keys.client] ?? "").trim() || "Заказ";
  // Тот же заказ могли уже выдать мимо стола — из Google-таблицы или без стола.
  const repeated = repeatOf(useRecentOrders(true), { phone: String(row.cells[keys.phone] ?? ""), client, rowId: row.id });
  // «Заказ от 300к+»: не на биржу, а сразу очередь ответственного.
  const bigView = bigQueueView(useBigOrderQueue(activeWorkspaceId));
  const checkTotal = osRowGross(row, keys);
  const bigOrder = Boolean(!finOnly && bigView && bigView.queue.length > 0 && isBigCheck(checkTotal, bigView.threshold));

  /** Статус «Утверждение» снимается: заказ отдают — значит, он в работе. */
  function statusPatch(): Record<string, string> {
    const current = row.cells[STATUS_KEY];
    if (!isApprovalStatusValue(current, statusOptions)) return {};
    const inProgress = findInProgressStatusOption([...statusOptions])?.value;
    return inProgress ? { [STATUS_KEY]: inProgress } : {};
  }

  async function giveToTech(nick: string, name: string, uid: string) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    try {
      await sbPatchRow(activeWorkspaceId, pageId, subPageId, row.id, { cells: { [TECH_KEY]: nick, ...statusPatch() } });
      toast.success(`${client} → ${name}`, { description: "Заказ уедет в его стол через секунду." });
      onClose();
      // Крупный заказ — технарь из очереди «300к+» уходит в группу.
      noteBigQueuePick(activeWorkspaceId, uid, checkTotal, bigOrderRowKey(pageId, row.id));
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось выбрать технаря"));
    } finally {
      setBusy(false);
    }
  }

  async function giveToAll() {
    if (!activeWorkspaceId) return;
    setBusy(true);
    try {
      await sendToExchange({ row, pageId, tabId: subPageId, keys });
      toast.success(`${client} — на «Заказах»`, {
        description: "Технари получили уведомление. Отклики появятся в столбце «Технарь» — нажмите и выберите технаря.",
      });
      onClose();
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось выставить заказ на «Заказы»"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <TechPickerSheet
      open={pickerOpen || bigOrder}
      checkTotal={checkTotal}
      mode="give"
      title={`Кому отдать «${client}»?`}
      description="Заказ сразу уедет в стол выбранного технаря, статус станет «В работе»."
      busy={busy}
      onPick={(tech) => void giveToTech(tech.nick, tech.name, tech.uid)}
      onClose={() => (bigOrder ? onClose() : setPickerOpen(false))}
    />
    <Dialog open={!pickerOpen && !bigOrder} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-lg flex-col">
        <DialogHeader>
          <DialogTitle>Как выдать «{client}»?</DialogTitle>
          <DialogDescription>
            {reason === "button"
              ? "Заказ ещё никому не выдан. Статус станет «В работе»."
              : "Вы сменили статус — заказ пора выдать."}
          </DialogDescription>
        </DialogHeader>

        {repeated ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-warning" data-order-repeat>
            {repeatText(repeated)}. Проверьте, не тот же ли это заказ.
          </p>
        ) : null}

        {checkTotal <= 0 ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
            Цена не указана — технарь получит заказ без суммы. Впишите «Цену» в строке или выдайте как есть.
          </p>
        ) : null}

        {finOnly ? (
          <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12.5px] text-muted-foreground">
            Заказ прошлых месяцев. Сразу в стол технаря его отсюда уже не отдать: столы ведутся по таблице ОС. Выставьте его на
            «Заказы» или впишите технаря в таблицу.
          </p>
        ) : null}

        <div className={finOnly ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
            <button
              type="button"
              disabled={busy}
              onClick={() => void giveToAll()}
              className="flex min-h-24 flex-col items-start gap-1.5 rounded-xl border border-border p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 disabled:opacity-60"
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Store className="h-4 w-4 text-primary" />}
                Всем технарям
              </span>
              <span className="text-xs text-muted-foreground">На «Заказы». Отклики увидите в столбце «Технарь», там же выберете.</span>
            </button>
            {finOnly ? null : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setPickerOpen(true)}
                className="flex min-h-24 flex-col items-start gap-1.5 rounded-xl border border-border p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 disabled:opacity-60"
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <UserCheck className="h-4 w-4 text-primary" />
                  Одному технарю
                </span>
                <span className="text-xs text-muted-foreground">Сразу в его стол. Свободные — сверху. Тимлид и Owner увидят выдачу.</span>
              </button>
            )}
        </div>

        <div className="flex flex-wrap justify-between gap-2 border-t border-border/60 pt-3">
          <span />
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Позже
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
