import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { Copy, ExternalLink, Hand, Inbox, Link2, Pencil, Phone, Trash2, Undo2, UserCheck, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { RandomModeChooser } from "@/components/orders/RandomModeChooser";
import { toast } from "@/components/ui/sonner";
import { copyText } from "@/services/promptService";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { cn } from "@/utils/cn";
import { timeAgo } from "@/utils/date";
import { parseHttpUrl } from "@/utils/httpUrl";
import { parseStudioOrderNote } from "@/utils/quickOrder";
import { NO_NICK_LABEL } from "@/utils/displayName";
import { deskFromLocation, deskNavState, deskRowHref } from "@/utils/deskLinks";
import { orderClaimScope, WORK_ORDER_CLAIM_SCOPE_LABELS, type WorkOrder } from "@/types";
import type { OrdersBetaModel } from "./types";
import { ACT_BTN, DeadlineChip, UrgencyChip } from "./OrderCard";
import { ClaimForPicker } from "./ClaimForPicker";
import { ClaimRequestButton, ClaimRequestsList } from "./ClaimRequestBits";
import { claimantsOf, deadlineInfo, finTaken, orderMeta, orderPrice, orderStatusLabel, osMemberOf, sheetTag, STATUS_DOT, STATUS_TEXT } from "./orderBits";

interface OrderDetailsSheetProps {
  order: WorkOrder | null;
  model: OrdersBetaModel;
  /** Заказ только что ушёл с биржи, а куда — ещё не прочитали: кнопки ждут. */
  leaving: boolean;
  onClose: () => void;
  /** Действие удалось — закрыть панель, если в ней всё ещё этот заказ. */
  onDone: (orderId: string) => void;
}

function Box({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-border px-3 py-2.5", className)}>
      {title && <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground">{title}</h3>}
      {children}
    </section>
  );
}

function fullTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/**
 * Панель заказа: на ПК — справа, на телефоне — лист снизу. Все поля, все
 * действия (по тем же правам, что и прежний вид) и история по отметкам заказа.
 */
export function OrderDetailsSheet({ order, model, leaving, onClose, onDone }: OrderDetailsSheetProps) {
  const mobile = useIsMobile();
  return (
    <Sheet open={Boolean(order)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={mobile ? "bottom" : "right"}
        className={cn("ob-sheet flex flex-col gap-0 p-0", mobile ? "max-h-[88dvh] pb-[env(safe-area-inset-bottom)] pt-2" : "w-[min(26rem,100vw)] max-w-[26rem] overflow-y-auto")}
        hideClose
      >
        {order && <OrderDetails order={order} model={model} leaving={leaving} onClose={onClose} onDone={onDone} />}
      </SheetContent>
    </Sheet>
  );
}

function OrderDetails({ order, model, leaving, onClose, onDone }: OrderDetailsSheetProps & { order: WorkOrder }) {
  const { uid, members, nameOf, studio, sectionTitle } = model;
  const location = useLocation();
  const busy = model.busyId === order.id || leaving;
  const canManage = model.canManage(order);
  const isAssignee = order.assignedUid === uid;
  const claimed = Boolean(order.claims[uid]);
  const claimants = claimantsOf(order);
  const claimScope = orderClaimScope(order);
  const myBlock = model.myClaimBlock(order);
  const price = orderPrice(order);
  const meta = orderMeta(order);
  const deadline = deadlineInfo(order.deadline);
  const os = osMemberOf(order, members);
  const osName = order.osLabel?.trim() ?? "";
  const author = nameOf(order.createdBy, order.createdByName);
  const authorIsOs =
    osName !== "" && (author === NO_NICK_LABEL || author.trim().toLocaleLowerCase("ru") === osName.toLocaleLowerCase("ru"));
  const link = parseHttpUrl(order.link);
  const fin = finTaken(order);
  const takenDesk = model.takenDeskHref(order);
  // «Назад» со стола — на тот же адрес, с той же вкладкой заказов.
  const back = deskNavState({ ...deskFromLocation(location), label: sectionTitle });
  const sbEditable = canManage && model.sbOrders && order.source !== "fs" && !studio;
  const notClaimed = order.status === "open" && model.fullAccess ? model.notClaimedCandidates(order) : [];
  // «Просят отклик» — ожидающие запросы занятых технарей (только руководству, только открытый заказ).
  const claimRequests = order.status === "open" && model.fullAccess && model.claimRequestsOn ? model.claimRequestsFor(order) : [];

  /** Окна выдачи и барабан — поверх страницы, панель закрываем. */
  const thenClose = (fn: () => void) => () => {
    onClose();
    fn();
  };

  /** Отказ базы и «передумал» панель не закрывают: человек остаётся у заказа. */
  const closeWhenDone = (action: (order: WorkOrder) => Promise<boolean>) => async () => {
    if (await action(order)) onDone(order.id);
  };

  // ── История: по отметкам самого заказа (отдельного журнала у заказа нет). ──
  type Ev = { at: number; text: string; dot: string };
  const events: Ev[] = [];
  events.push({ at: order.createdAt, text: `Создан${authorIsOs ? "" : ` · ${author}`}${osName ? ` · ОС ${osName}` : ""}`, dot: "bg-primary" });
  for (const c of claimants) events.push({ at: c.at, text: `Отклик · ${nameOf(c.uid, c.name)}`, dot: "bg-primary/60" });
  if (order.assignedAt && order.assignedUid) {
    const by = order.assignedBy ? nameOf(order.assignedBy, null) : null;
    events.push({
      at: order.assignedAt,
      text: `Выдан → ${nameOf(order.assignedUid, order.assignedName)}${by && by !== "—" ? ` · ${by}` : ""}`,
      dot: "bg-warning",
    });
  }
  // Без строки в столе «выдан» и «взят» — один миг: вторая строка была бы повтором.
  if (order.takenAt && !fin) events.push({ at: order.takenAt, text: `В столе · ${nameOf(order.assignedUid, order.assignedName)}`, dot: "bg-success" });
  if (order.cancelledAt && order.status === "cancelled") events.push({ at: order.cancelledAt, text: "Отменён", dot: "bg-muted-foreground/60" });
  events.sort((a, b) => b.at - a.at);

  // ── Действия: те же условия, что у кнопок прежнего вида. ──
  const actions: ReactNode[] = [];
  if (order.status === "open" && model.canClaim) {
    if (myBlock && !claimed) {
      actions.push(
        <span key="block" className="inline-flex min-h-9 items-center rounded-lg border border-warning/40 bg-warning/[0.08] px-2.5 text-xs text-warning">
          Отклик закрыт: {myBlock}
        </span>
      );
      if (model.claimRequestsOn) {
        const mine = model.myClaimRequest(order);
        actions.push(
          <ClaimRequestButton
            key="ask"
            request={mine}
            busy={busy || (mine ? model.claimRequestBusy(mine) : false)}
            onRequest={() => model.requestClaim(order)}
            onCancel={model.cancelClaimRequest}
          />
        );
      }
    } else {
      actions.push(
        <Button key="claim" size="sm" variant={claimed ? "outline" : "default"} className={ACT_BTN} disabled={busy} onClick={() => model.toggleClaim(order, claimed)}>
          <Hand className="h-3.5 w-3.5" /> {claimed ? "Отозвать отклик" : "Откликнуться"}
        </Button>
      );
    }
  }
  if (order.status === "assigned" && order.osSource && !model.finOnly) {
    actions.push(
      <p key="os-src" className="w-full text-xs text-muted-foreground">
        {isAssignee ? "Приедет в ваш стол от ОС" : "Уедет к технарю от ОС"}
        {order.createdByName ? ` (${nameOf(order.createdBy, order.createdByName)})` : ""}, как только тот будет в сети
      </p>
    );
  }
  if (order.status === "assigned" && isAssignee && !order.osSource && !model.finOnly) {
    actions.push(
      <Button
        key="take"
        size="sm"
        className={ACT_BTN}
        disabled={busy || !model.hasMyDesk || model.myDeskClosed}
        title={!model.hasMyDesk ? "У вас нет своего стола — заказ некуда положить" : model.myDeskClosed ? "Стол закрыт Owner — заказ положит Owner" : undefined}
        onClick={() => void closeWhenDone(model.take)()}
      >
        <Inbox className="h-3.5 w-3.5" /> {model.hasMyDesk ? "Забрать в стол" : "Нет своего стола"}
      </Button>
    );
  }
  if (canManage && order.status === "open") {
    actions.push(
      <Button key="assign" size="sm" className={ACT_BTN} disabled={busy} onClick={thenClose(() => model.openAssign(order))}>
        <UserCheck className="h-3.5 w-3.5" /> Выдать…
      </Button>,
      <div key="random" className="ob-random">
        <RandomModeChooser
          disabled={busy}
          busy={busy}
          studio={studio}
          statsOf={() => model.randomStatsOf(order)}
          onPick={(mode) => {
            onClose();
            model.randomPick(order, mode);
          }}
        />
      </div>
    );
  }
  if (canManage && order.status === "assigned") {
    actions.push(
      <Button key="reassign" size="sm" variant="outline" className={ACT_BTN} disabled={busy} onClick={thenClose(() => model.openAssign(order))}>
        <UserCheck className="h-3.5 w-3.5" /> Переназначить
      </Button>,
      <Button key="unassign" size="sm" variant="ghost" className={ACT_BTN} disabled={busy} onClick={() => model.unassign(order)}>
        <Undo2 className="h-3.5 w-3.5" /> Перевыдать
      </Button>
    );
  }
  if (sbEditable && (order.status === "open" || order.status === "assigned")) {
    actions.push(
      <Button key="edit" size="sm" variant="ghost" className={cn(ACT_BTN, "text-muted-foreground")} disabled={busy} onClick={thenClose(() => model.edit(order))}>
        <Pencil className="h-3.5 w-3.5" /> Изменить
      </Button>
    );
  }
  if (canManage && (order.status === "open" || order.status === "assigned")) {
    actions.push(
      <Button key="cancel" size="sm" variant="ghost" className={cn(ACT_BTN, "text-muted-foreground")} disabled={busy} onClick={() => void closeWhenDone(model.cancel)()}>
        <XCircle className="h-3.5 w-3.5" /> Отменить
      </Button>
    );
  }
  if (canManage && order.status === "cancelled") {
    actions.push(
      <Button key="restore" size="sm" variant="outline" className={ACT_BTN} disabled={busy} onClick={() => model.restore(order)}>
        <Undo2 className="h-3.5 w-3.5" /> Вернуть в открытые
      </Button>
    );
  }
  if (sbEditable && order.status === "taken" && (!order.osSource || fin)) {
    actions.push(
      <Button key="reissue" size="sm" variant="outline" className={ACT_BTN} disabled={busy} onClick={() => model.reissue(order)}>
        <Undo2 className="h-3.5 w-3.5" /> Перевыдать
      </Button>
    );
  }
  if (canManage && order.status === "taken" && order.osSource && !fin) {
    actions.push(
      <Button key="reissue-os" asChild size="sm" variant="outline" className={ACT_BTN}>
        <Link
          to={deskRowHref(order.osSource.pageId, order.osSource.tabId, order.osSource.rowId)}
          state={back}
          title="Заказ выдан со стола ОС: там снимите технаря и нажмите «Всем технарям — на „Заказы“»"
        >
          <Undo2 className="h-3.5 w-3.5" /> Перевыдать на столе ОС
        </Link>
      </Button>
    );
  }
  if (canManage && (order.status === "cancelled" || order.status === "taken")) {
    actions.push(
      <Button key="delete" size="sm" variant="ghost" className={cn(ACT_BTN, "text-muted-foreground hover:text-destructive")} disabled={busy} onClick={() => void closeWhenDone(model.remove)()}>
        <Trash2 className="h-3.5 w-3.5" /> Удалить
      </Button>
    );
  }

  const note = order.note ? parseStudioOrderNote(order.note) : null;

  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-inherit px-4 py-2">
        <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", STATUS_TEXT[order.status])}>
          <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[order.status])} aria-hidden />
          {orderStatusLabel(order)}
        </span>
        {isAssignee && order.status === "assigned" && <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary">выдан вам</span>}
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex min-w-0 flex-col gap-3.5 px-4 pb-6 pt-3">
        <div className="min-w-0">
          <SheetTitle className="break-words text-[17px] font-semibold leading-snug">{order.client || "Без имени"}</SheetTitle>
          <SheetDescription className="sr-only">Подробности заказа</SheetDescription>
          {price && <p className="mt-1 font-mono text-xl font-medium tabular-nums">{price}</p>}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {order.sheetSource && (
            <span className="inline-flex items-center rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">{sheetTag(order.sheetSource)}</span>
          )}
          <UrgencyChip order={order} />
          <DeadlineChip order={order} />
          {deadline && order.status !== "taken" && order.status !== "cancelled" && (
            <span className="inline-flex items-center rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">до {deadline.date}</span>
          )}
          {meta && <span className="inline-flex items-center rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">{meta}</span>}
          {order.status === "open" && claimScope === "all" && !studio && (
            <span
              className="inline-flex items-center rounded-md border border-sky-400/40 bg-sky-400/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-300"
              title={`Откликнуться могут все ${model.techMany}, даже с заказом в работе`}
            >
              откликаются все
            </span>
          )}
        </div>

        {actions.length > 0 && <div className="ob-acts flex min-w-0 flex-wrap items-center gap-1.5">{actions}</div>}
        {/* Своё действие объяснять не надо — панель сейчас закроется. */}
        {leaving && model.busyId !== order.id && (
          <p role="status" className="text-xs text-muted-foreground">
            Заказ только что забрали или отменили.
          </p>
        )}

        {/* «Свободные / Все» — у Owner, Тимлида и всех ОС, у каждого открытого заказа; в студии нет. */}
        {model.canIssue && order.status === "open" && !studio && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Кто откликается</span>
            <div
              role="radiogroup"
              aria-label="Кто может откликнуться"
              title={`Кто может откликнуться: только свободные (без заказа в работе) или все ${model.techMany}`}
              className="inline-flex items-center rounded-lg border border-border bg-background/40 p-0.5"
            >
              {(["free", "all"] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  role="radio"
                  aria-checked={claimScope === scope}
                  disabled={busy}
                  onClick={() => model.setScope(order, scope)}
                  className={cn(
                    "min-h-10 rounded-md px-3 text-[12.5px] font-medium transition-colors disabled:opacity-60 sm:min-h-8",
                    claimScope === scope
                      ? scope === "all"
                        ? "bg-sky-400/15 text-sky-300"
                        : "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {WORK_ORDER_CLAIM_SCOPE_LABELS[scope]}
                </button>
              ))}
            </div>
          </div>
        )}

        {order.status === "open" && (
          <Box title={`Откликнувшиеся${claimants.length ? ` · ${claimants.length}` : ""}`}>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-claimants>
              {claimants.length === 0 && notClaimed.length === 0 && (
                <p className="py-1 text-xs text-muted-foreground">Откликов пока нет</p>
              )}
              {claimants.map((c) => {
                const m = members.find((x) => x.uid === c.uid);
                const name = nameOf(c.uid, c.name);
                // Руководство (Owner, Тимлид, Тимлид+) снимает чужой отклик — с тем же подтверждением.
                const removable = model.fullAccess && c.uid !== uid;
                return (
                  <span
                    key={c.uid}
                    title={`${name} · откликнулся ${timeAgo(c.at)}`}
                    className={cn(
                      "inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border bg-background/40 py-0.5 pl-0.5 text-[12.5px] sm:min-h-8",
                      c.uid === uid ? "border-primary/50" : "border-border",
                      removable ? "pr-0.5" : "pr-3"
                    )}
                  >
                    <MemberAvatar id={c.uid} name={m?.name ?? c.name} photoURL={m?.photoURL} className="h-7 w-7 shrink-0" />
                    <span className="min-w-0 truncate font-medium">{c.uid === uid ? `${name} (вы)` : name}</span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">{timeAgo(c.at)}</span>
                    {removable && (
                      <button
                        type="button"
                        title={`Снять отклик: ${name}`}
                        aria-label={`Снять отклик: ${name}`}
                        disabled={busy}
                        onClick={() => model.unclaimFor(order, { uid: c.uid, name })}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive disabled:opacity-50 sm:h-7 sm:w-7"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                );
              })}
              {notClaimed.length > 0 && (
                <ClaimForPicker
                  candidates={notClaimed}
                  disabled={busy}
                  studio={studio}
                  onPick={(who) => model.claimFor(order, who)}
                />
              )}
            </div>
            {claimRequests.length > 0 && (
              <ClaimRequestsList
                className="mt-3"
                requests={claimRequests}
                members={members}
                nameOf={nameOf}
                inWorkOf={model.inWorkOf}
                busy={(r) => busy || model.claimRequestBusy(r)}
                onDecide={model.decideClaimRequest}
              />
            )}
          </Box>
        )}

        {(order.phone || order.link || takenDesk || fin) && (
          <Box>
            {order.phone && (
              <div className="flex min-h-11 items-center gap-2.5">
                <a
                  href={`tel:${order.phone.replace(/[^\d+]/g, "")}`}
                  aria-label={`Позвонить ${order.phone}`}
                  title="Позвонить"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:h-9 sm:w-9"
                >
                  <Phone className="h-4 w-4" />
                </a>
                <span className="min-w-0 flex-1 truncate font-mono text-sm tabular-nums">{order.phone}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className={ACT_BTN}
                  onClick={async () => {
                    if (await copyText(order.phone)) toast.success("Номер скопирован", { description: order.phone, duration: 2500 });
                    else toast.error("Не удалось скопировать — выделите номер вручную");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> Копировать
                </Button>
              </div>
            )}
            {link ? (
              <div className="flex min-h-11 items-center gap-2.5">
                <Link2 className="mx-3 h-4 w-4 shrink-0 text-muted-foreground sm:mx-2.5" />
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{link.host}</span>
                <Button asChild size="sm" variant="outline" className={ACT_BTN}>
                  <a href={link.toString()} target="_blank" rel="noreferrer noopener">
                    <ExternalLink className="h-3.5 w-3.5" /> Открыть
                  </a>
                </Button>
              </div>
            ) : order.link ? (
              <div className="flex min-h-11 items-center gap-2.5 text-sm text-muted-foreground" title={order.link}>
                <Link2 className="mx-3 h-4 w-4 shrink-0 sm:mx-2.5" /> ссылка без https
              </div>
            ) : null}
            {(takenDesk || fin) && (
              <div className="flex min-h-11 items-center gap-2.5">
                <Inbox className="mx-3 h-4 w-4 shrink-0 text-success sm:mx-2.5" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {fin ? "Выдан:" : "Стол ·"} {nameOf(order.assignedUid, order.assignedName)}
                </span>
                {takenDesk && (
                  <Button asChild size="sm" variant="outline" className={ACT_BTN}>
                    <Link to={takenDesk} state={back}>
                      <ExternalLink className="h-3.5 w-3.5" /> {fin ? "Стол технаря" : "Открыть стол"}
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </Box>
        )}

        {order.note && note && (
          <Box title="Пожелания">
            {studio && (note.workType || note.topic) ? (
              <div className="flex flex-col gap-1 text-sm">
                <p className="flex flex-wrap items-center gap-1.5">
                  {note.workType && (
                    <span className="rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{note.workType}</span>
                  )}
                  {note.topic && <span className="min-w-0 font-medium">{note.topic}</span>}
                </p>
                {note.rest && <p className="whitespace-pre-line text-muted-foreground">{note.rest}</p>}
              </div>
            ) : (
              <p className="whitespace-pre-line break-words text-sm text-foreground/85">{order.note}</p>
            )}
          </Box>
        )}

        <Box title="Люди">
          {(osName || os) && (
            <div className="flex min-h-11 items-center gap-2.5">
              <MemberAvatar id={os?.uid ?? order.osValue} name={os?.name ?? osName} photoURL={os?.photoURL} className="h-8 w-8 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{osName || (os ? nameOf(os.uid, os.name) : "")}</span>
                <span className="block text-xs text-muted-foreground">ОС{authorIsOs ? " · выдал заказ" : ""}</span>
              </span>
            </div>
          )}
          {!authorIsOs && (
            <div className="flex min-h-11 items-center gap-2.5">
              <MemberAvatar id={order.createdBy} name={members.find((m) => m.uid === order.createdBy)?.name ?? author} photoURL={members.find((m) => m.uid === order.createdBy)?.photoURL} className="h-8 w-8 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{author}</span>
                <span className="block text-xs text-muted-foreground">выдал заказ · {timeAgo(order.createdAt)}</span>
              </span>
            </div>
          )}
          {order.assignedUid && (order.status === "assigned" || order.status === "taken") && (
            <div className="flex min-h-11 items-center gap-2.5">
              <MemberAvatar
                id={order.assignedUid}
                name={members.find((m) => m.uid === order.assignedUid)?.name ?? order.assignedName ?? ""}
                photoURL={members.find((m) => m.uid === order.assignedUid)?.photoURL}
                className="h-8 w-8 shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{nameOf(order.assignedUid, order.assignedName)}</span>
                <span className="block text-xs text-muted-foreground">
                  {studio ? "Менеджер" : "Технарь"}
                  {order.status === "assigned" && order.assignedAt ? ` · выдан ${timeAgo(order.assignedAt)}` : ""}
                </span>
              </span>
            </div>
          )}
        </Box>

        <Box title="История">
          <ol className="ob-timeline flex flex-col">
            {events.map((e, i) => (
              <li key={i} className="relative flex gap-2.5 pb-2 text-[12.5px] text-foreground/85">
                <span className={cn("mt-1.5 h-[7px] w-[7px] shrink-0 rounded-full", e.dot)} aria-hidden />
                <span className="min-w-0 flex-1 break-words">{e.text}</span>
                <span className="shrink-0 pl-2 font-mono text-[11px] text-muted-foreground" title={fullTime(e.at)}>
                  {fullTime(e.at)}
                </span>
              </li>
            ))}
          </ol>
        </Box>
      </div>
    </>
  );
}
