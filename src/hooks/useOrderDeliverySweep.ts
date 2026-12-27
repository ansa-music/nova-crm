import { useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useFinOnly } from "@/hooks/useCurrentPeriodKey";
import { useSiteConfig } from "@/config/siteTerms";
import { isModuleEnabled } from "@/types/siteConfig";
import { sbDeliverOrder, subscribeLiveOrdersFeed, useOrdersBackend } from "@/services/orderStore";
import type { WorkOrder } from "@/types";

/** Столько ждём после выдачи: обычно заказ кладёт сам выдающий той же секундой. */
const GRACE_MS = 6_000;
const RETRY_MS = 60_000;

/**
 * Подметальщик выдач: заказ выдан, но в столе его нет — вкладку выдающего
 * закрыли на полуслове, пропала связь, «Рандом» записал победителя в базе, а
 * показать не успел. Сессии руководства и ОС-автора просят базу доложить его
 * (`order_deliver` — повтор безопасен). Свои заказы технарь забирает сам
 * (useOrderAutoPickup), заказы со стола ОС везёт useOsExchangeHandoff — кроме
 * финского периода: строк нет, и базе всё равно, откуда заказ.
 *
 * Отдельного слушателя нет: читает общий поток живых заказов вкладки.
 */
export function useOrderDeliverySweep() {
  const { profile } = useAuth();
  const permissions = usePermissions();
  const { activeWorkspaceId } = useWorkspace();
  const ordersOn = isModuleEnabled(useSiteConfig(), "orders");
  const backend = useOrdersBackend(activeWorkspaceId);
  const uid = profile?.uid ?? "";
  const finOnly = useFinOnly();
  const lead = permissions.upkeepRetire;
  const enabled = Boolean(
    ordersOn && activeWorkspaceId && uid && permissions.isResolved && backend === "supabase" && (lead || permissions.hasRole("os"))
  );
  const leadRef = useRef(lead);
  leadRef.current = lead;

  useEffect(() => {
    if (!enabled || !activeWorkspaceId) return;
    const ws = activeWorkspaceId;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let waiting: WorkOrder[] = [];
    /** id выдачи (заказ + кому + когда) → раньше какого времени не трогать. */
    const pausedUntil = new Map<string, number>();
    const keyOf = (o: WorkOrder) => `${o.id}:${o.assignedUid}:${o.assignedAt ?? 0}`;

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (stopped || waiting.length === 0) return;
      const now = Date.now();
      const next = Math.min(...waiting.map((o) => pausedUntil.get(keyOf(o)) ?? now));
      timer = setTimeout(() => void sweep(), Math.max(500, next - now));
    };

    const sweep = async () => {
      if (stopped || running) return;
      running = true;
      try {
        for (const order of [...waiting]) {
          if (stopped) return;
          const key = keyOf(order);
          if ((pausedUntil.get(key) ?? 0) > Date.now()) continue;
          pausedUntil.set(key, Date.now() + RETRY_MS);
          try {
            const res = await sbDeliverOrder(ws, order.id);
            // «Раскладывает браузер технаря» и «завести стол нельзя» от повтора
            // не изменятся — не стучимся в базу каждую минуту.
            if (res && (res.state === "client" || res.state === "no_desk" || res.state === "os")) {
              pausedUntil.set(key, Date.now() + 15 * 60_000);
            }
          } catch (error) {
            console.warn("[orders] выданный заказ пока не лёг в стол — повторим", error);
          }
        }
      } finally {
        running = false;
        schedule();
      }
    };

    const stop = subscribeLiveOrdersFeed(
      ws,
      (orders, fromCache) => {
        if (fromCache) return;
        waiting = orders.filter(
          (o) =>
            o.status === "assigned" &&
            Boolean(o.assignedUid) &&
            o.assignedUid !== uid &&
            (finOnly || !o.osSource) &&
            (leadRef.current || o.createdBy === uid)
        );
        const alive = new Set(waiting.map(keyOf));
        for (const key of pausedUntil.keys()) if (!alive.has(key)) pausedUntil.delete(key);
        for (const o of waiting) if (!pausedUntil.has(keyOf(o))) pausedUntil.set(keyOf(o), Date.now() + GRACE_MS);
        schedule();
      },
      (error) => console.error("Выданные заказы не прочитаны:", error)
    );
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stop();
    };
  }, [enabled, activeWorkspaceId, uid, finOnly]);
}
