import { useEffect, useMemo, useState, type JSX, type ReactNode } from "react";
import { AlertTriangle, Copy, ExternalLink } from "lucide-react";
import { deadlineInfo, DEADLINE_TONE, orderMeta, orderPrice } from "@/components/orders/beta/orderBits";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { useAmountsHidden } from "@/hooks/useAmountsHidden";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/hooks/useWorkspace";
import { subscribeFinTakenOrders, useOrdersBackend, type FinTakenOwner } from "@/services/orderStore";
import { copyText } from "@/services/promptService";
import { WORK_ORDER_URGENCY_LABELS, type WorkOrder, type WorkspacePage } from "@/types";
import { cn } from "@/utils/cn";
import { FIN_ISSUED_DAYS, finIssuedByOs, finIssuedHideKey, finIssuedToTech, type FinIssuedByOs } from "@/utils/finIssued";
import type { FinIssueItem } from "@/utils/finIssue";
import { parseHttpUrl } from "@/utils/httpUrl";
import { techIdentityOfUid } from "@/utils/techIdentity";

/** Кнопка под палец. */
const TOUCH = "[@media(pointer:coarse)]:h-11";
/** Больше — под «Показать ещё»: ниже список клиентов, и за ним сюда и пришли. */
const SHOWN = 3;
const HIDDEN_LIMIT = 300;
const hiddenStoreKey = (uid: string) => `nova:fin-issued-hidden:${uid}`;

function readHidden(uid: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(hiddenStoreKey(uid)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

async function copy(text: string, done: string) {
  if (await copyText(text)) toast.success(done, { description: text, duration: 2500 });
  else toast.error("Не удалось скопировать — выделите вручную");
}

/** Недавно выданные заказы этого стола; null — ещё не прочитаны. */
function useFinTaken(workspaceId: string, kind: "tech" | "os", uid: string, osValue: string) {
  const backend = useOrdersBackend(workspaceId);
  const [orders, setOrders] = useState<WorkOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setOrders(null);
    setFailed(false);
    if (!uid || backend !== "supabase") return;
    const owner: FinTakenOwner = kind === "tech" ? { kind, uid } : { kind, uid, osValue };
    return subscribeFinTakenOrders(
      workspaceId,
      owner,
      FIN_ISSUED_DAYS * 86_400_000,
      (next) => {
        setOrders(next);
        setFailed(false);
      },
      () => setFailed(true)
    );
  }, [workspaceId, kind, uid, osValue, backend]);
  return { orders, failed };
}

/**
 * Над клиентами «Финстола»: заказы, которые в Nova уже выданы, а в таблице имени
 * технаря ещё нет. Технарю — сам заказ целиком (другого места у него нет), ОС —
 * кого и куда вписать. Вписали — карточка уходит сама.
 */
export function FinIssuedPanel({
  page,
  kind,
  items,
  sheetClosed = false,
}: {
  page: WorkspacePage;
  /** Чей стол: технаря или ОС. */
  kind: "tech" | "os";
  /** Сделки этого стола; null — таблица ещё читается. */
  items: FinIssueItem[] | null;
  /** Таблица этому человеку закрыта (суммы скрыты, выключена): сделок не видно, это не «не вписал». */
  sheetClosed?: boolean;
}): JSX.Element | null {
  const { profile } = useAuth();
  const { activeWorkspace, members } = useWorkspace();
  const uid = page.responsibleUserId ?? "";
  const mine = Boolean(uid) && uid === profile?.uid;
  const osValue = members.find((m) => m.uid === uid)?.osNickValue ?? "";
  const { orders, failed } = useFinTaken(page.workspaceId, kind, uid, osValue);
  const amountsHidden = useAmountsHidden();
  const [hidden, setHidden] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    setHidden(mine ? readHidden(uid) : []);
    setAll(false);
  }, [mine, uid]);

  const techNickOptions = activeWorkspace?.techNickOptions;
  const nickOf = (order: WorkOrder) =>
    techIdentityOfUid(order.assignedUid, order.assignedName, members, techNickOptions)?.label ?? "технаря";

  const cards = useMemo((): FinIssuedByOs[] => {
    if (!orders || !items) return [];
    const now = Date.now();
    if (kind === "tech") return finIssuedToTech(orders, items, now).map((order) => ({ order, item: null, others: [] }));
    return finIssuedByOs(orders, items, {
      uid,
      osValue,
      now,
      namesOf: ({ assignedUid, assignedName }) =>
        [
          techIdentityOfUid(assignedUid, assignedName, members, techNickOptions)?.label,
          members.find((m) => m.uid === assignedUid)?.techNick,
          assignedName,
        ].filter((name): name is string => Boolean(name)),
    });
  }, [orders, items, kind, uid, osValue, members, techNickOptions]);

  if (failed) {
    return (
      <p className="shrink-0 rounded-lg border border-border px-3 py-2 text-[13px] text-muted-foreground" data-fin-issued-failed>
        Выданные заказы не прочитались — попробуем ещё раз через минуту.
      </p>
    );
  }
  const visible = cards.filter(({ order, others }) => !hidden.includes(finIssuedHideKey(order, others)));
  if (visible.length === 0) return null;

  const hide = ({ order, others }: FinIssuedByOs) => {
    const next = [...readHidden(uid), finIssuedHideKey(order, others)].slice(-HIDDEN_LIMIT);
    setHidden(next);
    try {
      localStorage.setItem(hiddenStoreKey(uid), JSON.stringify(next));
    } catch {
      /* приватный режим — спрячется до перезагрузки */
    }
  };
  const shown = all ? visible : visible.slice(0, SHOWN);
  const tech = kind === "tech";

  return (
    <section
      className={cn(
        "shrink-0 rounded-xl border p-3",
        tech ? "border-success/40 bg-success/[0.06]" : "border-warning/40 bg-warning/[0.06]"
      )}
      aria-label={tech ? "Выданные заказы" : "Впишите технаря в таблицу"}
      data-fin-issued={kind}
    >
      <h3 className="text-sm font-semibold">
        {tech ? (mine ? "Выданы вам" : "Выданы технарю") : "Впишите технаря в таблицу"}
        <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{visible.length}</span>
      </h3>
      <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
        {tech && sheetClosed
          ? "Таблицу сейчас не видно — здесь всё, что выдано за три недели."
          : tech
          ? `ОС ещё не вписал ${mine ? "вас" : "его"} в таблицу — заказ появится ниже сам.`
          : "Заказ выдан, а в столбце технаря его имени нет. Впишете — отсюда уйдёт само, до минуты."}
      </p>
      <ul className="mt-2 space-y-2">
        {shown.map((card) => (
          <li key={card.order.id} className="rounded-lg border border-border bg-card p-3" data-fin-issued-card>
            {tech ? (
              <TechCard order={card.order} price={amountsHidden ? null : orderPrice(card.order)}>
                {mine && (
                  <Button size="sm" variant="ghost" className={cn("text-muted-foreground", TOUCH)} onClick={() => hide(card)}>
                    Убрать
                  </Button>
                )}
              </TechCard>
            ) : (
              <OsCard card={card} nick={nickOf(card.order)}>
                {mine && (
                  <Button size="sm" variant="ghost" className={cn("text-muted-foreground", TOUCH)} onClick={() => hide(card)}>
                    Уже вписал
                  </Button>
                )}
              </OsCard>
            )}
          </li>
        ))}
      </ul>
      {visible.length > SHOWN && (
        <Button size="sm" variant="ghost" className={cn("mt-1 text-muted-foreground", TOUCH)} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Свернуть" : `Показать ещё ${visible.length - SHOWN}`}
        </Button>
      )}
    </section>
  );
}

/** Всё, что нужно, чтобы начать работу: в таблице у технаря этого заказа ещё нет. */
function TechCard({ order, price, children }: { order: WorkOrder; price: string | null; children: ReactNode }) {
  const deadline = deadlineInfo(order.deadline);
  const link = parseHttpUrl(order.link);
  const facts = [price, orderMeta(order), order.osLabel && `ОС: ${order.osLabel}`].filter(Boolean).join(" · ");
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{order.client}</span>
        {order.urgency && order.urgency !== "normal" && (
          <span
            className={cn(
              "rounded-md border px-1.5 py-0.5 text-[11px] font-semibold",
              order.urgency === "fire" ? "border-destructive/50 bg-destructive/10 text-destructive" : "border-warning/45 bg-warning/10 text-warning"
            )}
          >
            {WORK_ORDER_URGENCY_LABELS[order.urgency]}
          </span>
        )}
        {deadline && (
          <span className={cn("whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium", DEADLINE_TONE[deadline.tone])}>
            до {deadline.date} · {deadline.rel}
          </span>
        )}
      </div>
      {facts && <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{facts}</p>}
      {order.note && <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-5 [overflow-wrap:anywhere]">{order.note}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {order.phone && (
          <Button size="sm" variant="outline" className={TOUCH} onClick={() => void copy(order.phone, "Номер скопирован")}>
            <Copy className="h-3.5 w-3.5" aria-hidden /> Скопировать номер
          </Button>
        )}
        {link && (
          <Button asChild size="sm" variant="outline" className={TOUCH}>
            <a href={link.href} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Открыть ссылку
            </a>
          </Button>
        )}
        {children}
      </div>
    </>
  );
}

/** Одно действие: вписать ник. Лист и строка — чтобы не искать сделку глазами. */
function OsCard({ card: { order, item, others }, nick, children }: { card: FinIssuedByOs; nick: string; children: ReactNode }) {
  const place = item && [`лист «${item.sheet}»`, item.source.row !== null && `строка ${item.source.row}`].filter(Boolean).join(", ");
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-semibold [overflow-wrap:anywhere]">{order.client}</p>
        {others.length > 0 ? (
          <p className="mt-0.5 flex items-start gap-1.5 text-[13px] leading-5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              В таблице вписан <b className="font-semibold">{others.join(", ")}</b>, а заказ выдан <b className="font-semibold">{nick}</b>. Это он же —
              нажмите «Уже вписал», другой человек — исправьте столбец технаря.
            </span>
          </p>
        ) : (
          <p className="mt-0.5 text-[13px] leading-5 [overflow-wrap:anywhere]">
            {item ? "Впишите " : "Этого заказа в таблице не видно. Внесите его и впишите "}
            <b className="font-semibold">{nick}</b> в столбец технаря
          </p>
        )}
        {place && <p className="mt-0.5 text-xs text-muted-foreground">{place}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" className={TOUCH} onClick={() => void copy(nick, "Ник скопирован")}>
          <Copy className="h-3.5 w-3.5" aria-hidden /> Скопировать ник
        </Button>
        {children}
      </div>
    </div>
  );
}
