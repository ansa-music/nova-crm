import { Check, Hand, MessageSquarePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { cn } from "@/utils/cn";
import type { ClaimRequest } from "@/services/orderClaimRequestService";
import type { WorkspaceMember } from "@/types";

/**
 * «Запросить отклик» (SQL 20261061): кусочки вида, общие для нового вида
 * «Заказов» и прежнего. Всё решает страница (`OrdersPage`) — здесь только
 * кнопки и чипы.
 */

/** Технарь: «Запросить отклик» → «Запрос отправлен · отменить». */
export function ClaimRequestButton({
  request,
  busy,
  onRequest,
  onCancel,
  className,
}: {
  request: ClaimRequest | null;
  busy: boolean;
  onRequest: () => void;
  onCancel: (request: ClaimRequest) => void;
  className?: string;
}) {
  if (request) {
    return (
      <span
        className={cn(
          "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/[0.08] px-2.5 text-[11.5px] text-primary",
          className
        )}
        data-claim-request="pending"
      >
        <Hand className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">Запрос отправлен</span>
        <span aria-hidden>·</span>
        <button
          type="button"
          disabled={busy}
          className="shrink-0 font-medium underline underline-offset-2 hover:no-underline disabled:opacity-50"
          onClick={() => onCancel(request)}
        >
          отменить
        </button>
      </span>
    );
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn("h-auto min-h-11 gap-1.5 px-3 sm:min-h-9", className)}
      disabled={busy}
      onClick={onRequest}
      title="Руководство может откликнуть вас на этот заказ, хотя у вас уже есть заказ в работе"
      data-claim-request="ask"
    >
      <MessageSquarePlus className="h-3.5 w-3.5" /> Запросить отклик
    </Button>
  );
}

/** Карточка у руководства: «просят · N». */
export function ClaimRequestsBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-warning/45 bg-warning/10 px-1.5 py-0.5 text-[10.5px] font-medium text-warning"
      title="Технари с заказом в работе просят откликнуть их — решение в панели заказа"
      data-claim-requests-badge={count}
    >
      <MessageSquarePlus className="h-3 w-3" aria-hidden /> просят · {count}
    </span>
  );
}

/** Руководство: блок «Просят отклик» — чипы с «Принять» / «Отклонить». Игнор — ничего не нажимать. */
export function ClaimRequestsList({
  requests,
  members,
  nameOf,
  inWorkOf,
  busy,
  onDecide,
  className,
}: {
  requests: ClaimRequest[];
  members: WorkspaceMember[];
  nameOf: (uid: string | null | undefined, fallback?: string | null) => string;
  inWorkOf: (uid: string) => number;
  busy: (request: ClaimRequest) => boolean;
  onDecide: (request: ClaimRequest, approve: boolean) => void;
  className?: string;
}) {
  if (requests.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-1.5", className)} data-claim-requests>
      <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-warning">Просят отклик · {requests.length}</p>
      <ul className="flex flex-col gap-1.5">
        {requests.map((r) => {
          const m = members.find((x) => x.uid === r.techUid);
          const name = nameOf(r.techUid, r.techName);
          const n = inWorkOf(r.techUid);
          const isBusy = busy(r);
          return (
            <li
              key={r.id}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-warning/35 bg-warning/[0.06] px-2 py-1.5"
            >
              <MemberAvatar id={r.techUid} name={m?.name ?? name} photoURL={m?.photoURL} className="h-6 w-6 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{name}</span>
                <span className="block text-[11px] text-muted-foreground">{n > 0 ? `в работе: ${n}` : "занят"}</span>
              </span>
              <span className="flex shrink-0 gap-1">
                <Button size="sm" className="h-auto min-h-11 gap-1 px-2.5 sm:min-h-8" disabled={isBusy} onClick={() => onDecide(r, true)}>
                  <Check className="h-3.5 w-3.5" /> Принять
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-11 gap-1 px-2.5 sm:min-h-8"
                  disabled={isBusy}
                  onClick={() => onDecide(r, false)}
                >
                  <X className="h-3.5 w-3.5" /> Отклонить
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
