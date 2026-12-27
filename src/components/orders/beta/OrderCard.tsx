import type { KeyboardEvent, ReactNode } from "react";
import { ArrowRight, ChevronRight, Clock3, Hand, Inbox, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { RandomModeChooser } from "@/components/orders/RandomModeChooser";
import { cn } from "@/utils/cn";
import { orderClaimScope, WORK_ORDER_URGENCY_LABELS, type WorkOrder } from "@/types";
import type { OrdersBetaModel } from "./types";
import { ClaimForPicker } from "./ClaimForPicker";
import { ClaimRequestButton, ClaimRequestsBadge } from "./ClaimRequestBits";
import { claimantsOf, DEADLINE_TONE, deadlineInfo, orderMeta, orderPrice, orderStatusLabel, osMemberOf, plural, sheetTag, STATUS_DOT } from "./orderBits";

/** Кнопка карточки: на телефоне ≥ 44 px, на ПК компактнее. */
export const ACT_BTN = "h-auto min-h-11 gap-1.5 px-3 sm:min-h-9";

/** Клик по кнопке внутри карточки не открывает панель. */
function Stop({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

export function UrgencyChip({ order }: { order: WorkOrder }) {
  if (!order.urgency || order.urgency === "normal") return null;
  const fire = order.urgency === "fire";
  return (
    <span
      className={cn(
        "ob-emo inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold",
        fire ? "border-destructive/50 bg-destructive/10 text-destructive" : "border-warning/45 bg-warning/10 text-warning"
      )}
      data-ob-emo-before={fire ? "🔥" : "⚡"}
    >
      {WORK_ORDER_URGENCY_LABELS[order.urgency]}
    </span>
  );
}

export function DeadlineChip({ order, full = false }: { order: WorkOrder; full?: boolean }) {
  const info = deadlineInfo(order.deadline);
  if (!info) return null;
  // В истории срок уже не горит — без цвета.
  const quiet = order.status === "taken" || order.status === "cancelled";
  return (
    <span
      title={`Дедлайн: ${info.date}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
        quiet ? "border-border text-muted-foreground" : DEADLINE_TONE[info.tone]
      )}
    >
      <Clock3 className="h-3 w-3" aria-hidden />
      {full || quiet ? `до ${info.date}` : info.rel}
    </span>
  );
}

interface OrderCardProps {
  order: WorkOrder;
  model: OrdersBetaModel;
  onOpen: () => void;
  /** Индекс — для лёгкого каскада появления. */
  index: number;
}

/**
 * Компактная карточка: клиент, срочность, срок, сумма моно, ОС → технарь или
 * отклики аватарками, и ОДНА главная кнопка по роли и состоянию. Всё остальное —
 * в панели заказа (клик по карточке).
 */
export function OrderCard({ order, model, onOpen, index }: OrderCardProps) {
  const { uid, members, nameOf } = model;
  const busy = model.busyId === order.id;
  const canManage = model.canManage(order);
  const isAssignee = order.assignedUid === uid;
  const claimed = Boolean(order.claims[uid]);
  const claimants = claimantsOf(order);
  const price = orderPrice(order);
  const meta = orderMeta(order);
  const os = osMemberOf(order, members);
  const osName = order.osLabel?.trim() || null;
  const assignee = order.assignedUid ? (members.find((m) => m.uid === order.assignedUid) ?? null) : null;
  const myBlock = model.myClaimBlock(order);
  // «+ за технаря» прямо на карточке — у руководства (Owner / Тимлид / Тимлид+).
  const claimForList = order.status === "open" && model.fullAccess ? model.notClaimedCandidates(order) : [];
  // «Запросить отклик»: мой запрос (технарь) и сколько просят (руководство).
  const myRequest = order.status === "open" && model.claimRequestsOn && model.canClaim ? model.myClaimRequest(order) : null;
  const requestCount = order.status === "open" && model.claimRequestsOn && model.fullAccess ? model.claimRequestsFor(order).length : 0;

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen();
    }
  };

  // Одна главная кнопка (или пара «Выдать + Рандом» у выдающего) — по тем же
  // условиям, что и в прежнем виде.
  let main: ReactNode = null;
  if (order.status === "open") {
    if (canManage) {
      // Тот, кто и выдаёт, и сам откликается (Owner со столом, ОС + Технарь), —
      // «Откликнуться» прямо на карточке, по тем же условиям, что у технаря.
      const selfClaim = model.canClaim ? (
        myBlock && !claimed ? (
          <span
            title={`Отклик закрыт: ${myBlock}`}
            className="inline-flex min-h-11 max-w-full items-center truncate rounded-lg border border-warning/40 bg-warning/[0.08] px-2.5 text-[11px] text-warning sm:min-h-9"
          >
            Отклик закрыт: {myBlock}
          </span>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className={cn(ACT_BTN, claimed && "border-primary/50 text-primary")}
            disabled={busy}
            onClick={() => model.toggleClaim(order, claimed)}
          >
            <Hand className="h-3.5 w-3.5" /> {claimed ? "Отозвать" : "Откликнуться"}
          </Button>
        )
      ) : null;
      main = (
        <Stop className="ob-acts flex min-w-0 flex-wrap items-center gap-1.5">
          <Button size="sm" className={ACT_BTN} disabled={busy} onClick={() => model.openAssign(order)}>
            <UserCheck className="h-3.5 w-3.5" /> Выдать
          </Button>
          <div className="ob-random">
            <RandomModeChooser
              disabled={busy}
              busy={busy}
              studio={model.studio}
              statsOf={() => model.randomStatsOf(order)}
              onPick={(mode) => model.randomPick(order, mode)}
            />
          </div>
          {selfClaim}
        </Stop>
      );
    } else if (model.canClaim) {
      main =
        myBlock && !claimed ? (
          <Stop className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex min-h-9 items-center rounded-lg border border-warning/40 bg-warning/[0.08] px-2.5 text-[11px] text-warning">
              Отклик закрыт: {myBlock}
            </span>
            {model.claimRequestsOn && (
              <ClaimRequestButton
                request={myRequest}
                busy={busy || (myRequest ? model.claimRequestBusy(myRequest) : false)}
                onRequest={() => model.requestClaim(order)}
                onCancel={model.cancelClaimRequest}
              />
            )}
          </Stop>
        ) : (
          <Stop>
            <Button
              size="sm"
              variant={claimed ? "outline" : "default"}
              className={ACT_BTN}
              disabled={busy}
              onClick={() => model.toggleClaim(order, claimed)}
            >
              <Hand className="h-3.5 w-3.5" /> {claimed ? "Отозвать отклик" : "Откликнуться"}
            </Button>
          </Stop>
        );
    }
  } else if (order.status === "assigned") {
    // Столы в Google-таблице — класть заказ некуда, выдача сама отмечает его взятым.
    if (isAssignee && !order.osSource && !model.finOnly) {
      main = (
        <Stop>
          <Button
            size="sm"
            className={ACT_BTN}
            disabled={busy || !model.hasMyDesk || model.myDeskClosed}
            title={!model.hasMyDesk ? "У вас нет своего стола — заказ некуда положить" : model.myDeskClosed ? "Стол закрыт Owner — заказ положит Owner" : undefined}
            onClick={() => void model.take(order)}
          >
            <Inbox className="h-3.5 w-3.5" /> {model.hasMyDesk ? "Забрать в стол" : "Нет своего стола"}
          </Button>
        </Stop>
      );
    } else if (canManage) {
      main = (
        <Stop>
          <Button size="sm" variant="outline" className={ACT_BTN} disabled={busy} onClick={() => model.openAssign(order)}>
            <UserCheck className="h-3.5 w-3.5" /> Переназначить
          </Button>
        </Stop>
      );
    }
  }

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`Заказ ${order.client}`}
      onClick={onOpen}
      onKeyDown={onKey}
      style={{ ["--ob-i" as string]: Math.min(index, 12) }}
      className={cn(
        "ob-card group relative flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border bg-card p-3 text-left transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        isAssignee && order.status === "assigned" ? "border-primary/60" : "border-border"
      )}
      data-status={order.status}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", STATUS_DOT[order.status])} aria-hidden />
          <span className="truncate">{orderStatusLabel(order)}</span>
        </span>
        <Stop className="-my-1 -ml-1 flex shrink-0 empty:hidden">{model.ownerPick(order)}</Stop>
        {isAssignee && order.status === "assigned" && (
          <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary">вам</span>
        )}
        {order.sheetSource && (
          <span className="min-w-0 truncate rounded-md border border-border px-1.5 py-0.5 text-[10.5px] text-muted-foreground">{sheetTag(order.sheetSource)}</span>
        )}
        <span className="ml-auto flex min-w-0 shrink items-center gap-1.5">
          <UrgencyChip order={order} />
          <DeadlineChip order={order} />
        </span>
      </div>

      <p className="truncate text-[15px] font-semibold leading-tight">{order.client || "Без имени"}</p>

      {(price || meta) && (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          {price && <span className="font-mono text-[17px] font-medium leading-tight tabular-nums">{price}</span>}
          {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
        </p>
      )}

      <div className="flex min-h-7 min-w-0 items-center gap-2">
        {osName || os ? (
          <MemberAvatar
            id={os?.uid ?? order.osValue ?? order.createdBy}
            name={os?.name ?? osName ?? ""}
            photoURL={os?.photoURL}
            className="h-6 w-6 shrink-0"
          />
        ) : null}
        {(osName || os) && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" aria-hidden />}
        {order.assignedUid && (order.status === "assigned" || order.status === "taken") ? (
          <>
            <MemberAvatar id={order.assignedUid} name={assignee?.name ?? order.assignedName ?? ""} photoURL={assignee?.photoURL} className="h-6 w-6 shrink-0" />
            <span className="min-w-0 truncate text-[12.5px] font-medium text-foreground/85">{nameOf(order.assignedUid, order.assignedName)}</span>
          </>
        ) : order.status === "open" && claimants.length > 0 ? (
          <>
            <span className="flex shrink-0 -space-x-1.5">
              {claimants.slice(0, 4).map((c) => {
                const m = members.find((x) => x.uid === c.uid);
                return <MemberAvatar key={c.uid} id={c.uid} name={m?.name ?? c.name} photoURL={m?.photoURL} className="h-6 w-6 ring-2 ring-card" />;
              })}
            </span>
            {claimants.length > 4 && <span className="text-[11px] text-muted-foreground">+{claimants.length - 4}</span>}
            <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">
              {claimants.length} {plural(claimants.length, "отклик", "отклика", "откликов")}
            </span>
          </>
        ) : order.status === "open" ? (
          <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">ждёт отклика</span>
        ) : null}
        {claimForList.length > 0 && (
          <Stop className="shrink-0">
            <ClaimForPicker
              compact
              candidates={claimForList}
              disabled={busy}
              studio={model.studio}
              onPick={(who) => model.claimFor(order, who)}
            />
          </Stop>
        )}
        <ClaimRequestsBadge count={requestCount} />
        {order.status === "open" && orderClaimScope(order) === "all" && !model.studio && (
          <span className="ml-auto shrink-0 rounded-md border border-sky-400/40 bg-sky-400/10 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-300">все</span>
        )}
      </div>

      {main ? (
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">{main}</div>
      ) : (
        <span className="mt-0.5 inline-flex items-center gap-1 self-end text-xs text-muted-foreground transition-colors group-hover:text-foreground">
          Подробнее <ChevronRight className="h-3.5 w-3.5" />
        </span>
      )}
    </article>
  );
}
