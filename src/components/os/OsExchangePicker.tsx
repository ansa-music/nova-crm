import { useRef, useState } from "react";
import { AssignOrderDialog } from "@/components/orders/AssignOrderDialog";
import { RandomWheelDialog, type WheelCandidate } from "@/components/orders/RandomWheelDialog";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/useAuth";
import { useOrderAssignment } from "@/hooks/useOrderAssignment";
import { useWorkspace } from "@/hooks/useWorkspace";
import { assignOrder, OrderAlreadyIssuedError, RANDOM_MODE_LABELS, type OrderCandidate } from "@/services/orderService";
import { firestoreErrorText } from "@/utils/dbError";
import { myDisplayName } from "@/utils/displayName";
import type { WorkOrder } from "@/types";

/**
 * «Кому отдать» прямо со стола ОС (просьба Nurba 24.09.2026: «выдача со
 * стола на общее — чтобы откликались, а потом выбрать технаря»). Тот же диалог,
 * те же кандидаты, отклики, занятость и «Рандом» с барабаном, что на
 * «Заказах» (`useOrderAssignment`), — только открывается из ячейки «Технарь».
 *
 * Выдача — обычный `assignOrder`: дальше заказ везёт к технарю сессия ОС
 * (`useOsExchangeHandoff`), как если бы его отдали на «Заказах».
 * `order` — ЖИВОЙ снимок (из подписки стола): отклики, пришедшие уже после
 * открытия окна, видны сразу, и «Рандом» тянет из них.
 */
export function OsExchangePicker({ order, onClose }: { order: WorkOrder | null; onClose: () => void }) {
  const { profile } = useAuth();
  const { activeWorkspaceId, members } = useWorkspace();
  const assignment = useOrderAssignment(Boolean(order));
  const [wheel, setWheel] = useState<{ order: WorkOrder; pool: WheelCandidate[]; winner: OrderCandidate; among: string } | null>(null);
  const myName = myDisplayName(profile, members);
  /** Барабаны, закрытые до ответа базы: итог их записи говорит тост, а не окно. */
  const closedEarly = useRef(new WeakSet<object>());

  async function assign(target: WorkOrder, candidate: OrderCandidate, silent = false) {
    if (!activeWorkspaceId || !profile) throw new Error("Нет входа в workspace");
    let delivery: Awaited<ReturnType<typeof assignOrder>> = null;
    try {
      delivery = await assignOrder({
        workspaceId: activeWorkspaceId,
        order: target,
        technician: { uid: candidate.uid, name: candidate.name },
        actorUid: profile.uid,
        actorName: myName,
      });
    } catch (error) {
      // «Заказ уже выдан: <имя>» — кто-то успел раньше (база держит выдачу под замком).
      if (error instanceof OrderAlreadyIssuedError) toast.error(error.message);
      throw error;
    }
    if (!silent) {
      toast.success(`«${target.client}» — ${candidate.name}`, {
        description: delivery?.fin
          ? "Впишите его имя в столбец технаря в таблице."
          : target.osSource
            ? "Заказ едет в его стол: у вас в строке появится ник технаря."
            : "Заказ уже в его столе.",
      });
    }
  }

  return (
    <>
      <AssignOrderDialog
        order={wheel ? null : order}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        candidates={order ? assignment.candidatesFor(order) : []}
        onAssign={async (candidate) => {
          if (order) await assign(order, candidate);
        }}
        randomPoolFor={assignment.randomPoolFor}
        onRandom={async (request) => {
          if (!order) return;
          const draw = await assignment.drawRandom(order, request);
          if (!draw.ok) throw new Error(draw.reason);
          setWheel({
            order,
            pool: draw.pool,
            winner: draw.winner,
            among: draw.mode === "custom" ? "своя рулетка" : RANDOM_MODE_LABELS[draw.mode].among,
          });
        }}
      />
      <RandomWheelDialog
        pool={wheel?.pool ?? []}
        winnerUid={wheel?.winner.uid ?? null}
        orderClient={wheel?.order.client ?? ""}
        modeLabel={wheel?.among ?? null}
        onAssign={async () => {
          if (!wheel) return;
          try {
            await assign(wheel.order, wheel.winner, true);
          } catch (error) {
            if (closedEarly.current.has(wheel) && !(error instanceof OrderAlreadyIssuedError)) {
              toast.error(`Заказ «${wheel.order.client}» не выдан`, { description: firestoreErrorText(error, "База не ответила") });
            }
            throw error;
          }
          if (closedEarly.current.has(wheel)) toast.success(`Заказ «${wheel.order.client}» выдан: ${wheel.winner.name}`);
        }}
        onClose={(pending) => {
          if (pending && wheel) closedEarly.current.add(wheel);
          setWheel(null);
          onClose();
        }}
      />
    </>
  );
}
