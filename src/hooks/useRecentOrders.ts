import { useEffect, useState } from "react";
import { fetchRecentOrders } from "@/services/orderStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import type { RecentOrder } from "@/utils/orderRepeat";

/** Пока форма открыта, заказ с тем же номером мог выставить кто-то другой. */
const REFRESH_MS = 20_000;
const NONE: RecentOrder[] = [];

/** Заказы последнего месяца — для предупреждения о повторе. Не прочитались — молчим: выдаче это не мешает. */
export function useRecentOrders(on: boolean): RecentOrder[] {
  const ws = useWorkspaceStore((s) => s.activeWorkspaceId);
  const [orders, setOrders] = useState<RecentOrder[]>(NONE);
  useEffect(() => {
    if (!on || !ws) {
      setOrders(NONE);
      return;
    }
    let stopped = false;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      fetchRecentOrders(ws).then(
        (next) => !stopped && setOrders(next),
        (error) => console.warn("[заказы] повторы не проверены:", error)
      );
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [on, ws]);
  return orders;
}
