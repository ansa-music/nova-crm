import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { onSheetChange } from "@/services/osSheetRing";
import { isSbMissingError } from "@/services/sb/sbCollections";

/**
 * Рейтинг по грязной кассе из Google-таблицы (SQL 20261082, `fin_gross`): заказы,
 * апсейлы и остатки последнего месяца, что есть в копии. Считает база; сюда приходят
 * только люди и суммы, без клиентов. Таблица не менялась — ответ в пару байт.
 */
export type GrossKind = "tech" | "os";

export interface GrossParts {
  /** «Грязная касса» листа «оформление». */
  orderSum: number;
  /** «Сумма апсейла». */
  upsellSum: number;
  /** «Оплаты в …» листа остатков: сколько по старым заказам заплатили в этом месяце. */
  restSum: number;
}

export interface GrossRow extends GrossParts {
  uid: string;
  /** Всё вместе — по нему место. */
  sum: number;
  orders: number;
  upsells: number;
  rests: number;
}

export interface GrossRating extends GrossParts {
  /** Месяц листа, «2026-12». */
  month: string;
  /** Когда таблица прислала последнюю правку. */
  pushedAt: number | null;
  rows: GrossRow[];
  /** Заказ на двоих здесь один раз — сумма строк бывает больше. */
  total: number;
  /** Строки, чьё имя ни с кем не связано; приходит только руководству. */
  unnamed: { orders: number; sum: number; names: string[] } | null;
}

/** `none` — листа «оформление» в копии нет (или SQL не вставлен), `hidden` — Owner скрыл суммы. */
export type GrossStatus = "loading" | "ok" | "none" | "hidden" | "error";

/** Правка таблицы приходит звонком; опрос — если канал не поднялся. */
const REFRESH_MS = 20_000;
const cache = new Map<string, { stamp: string; rating: GrossRating }>();

const num = (v: unknown) => Number(v) || 0;
const partsOf = (r: Record<string, unknown>): GrossParts => ({ orderSum: num(r.orderSum), upsellSum: num(r.upsellSum), restSum: num(r.restSum) });

export function parseGross(raw: unknown): GrossRating {
  const row = (raw ?? {}) as Record<string, unknown>;
  const un = row.unnamed as Record<string, unknown> | undefined;
  return {
    month: String(row.month ?? ""),
    pushedAt: row.pushedAt ? num(row.pushedAt) : null,
    rows: (Array.isArray(row.rows) ? (row.rows as Array<Record<string, unknown> | null>) : []).flatMap((r) =>
      typeof r?.uid === "string"
        ? [{ uid: r.uid, sum: num(r.sum), orders: num(r.orders), upsells: num(r.upsells), rests: num(r.rests), ...partsOf(r) }]
        : []
    ),
    total: num(row.total),
    ...partsOf(row),
    unnamed: un ? { orders: num(un.orders), sum: num(un.sum), names: Array.isArray(un.names) ? un.names.map(String) : [] } : null,
  };
}

/** Рейтинг, пока он на экране: перечитываем, как только поправили таблицу, раз в 20 секунд и при возврате на вкладку. `uid` — в ключе: другому вошедшему чужой ответ не достанется. */
export function useFinGross(ws: string | null, uid: string, kind: GrossKind, enabled: boolean) {
  const key = `${uid}|${ws}|${kind}`;
  const [state, setState] = useState<{ key: string; status: GrossStatus; rating: GrossRating | null }>({ key: "", status: "loading", rating: null });
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!ws) return;
    const id = ++request.current;
    const put = (status: GrossStatus, rating: GrossRating | null) => {
      if (id === request.current) setState({ key, status, rating });
    };
    try {
      const known = cache.get(key);
      const { data, error } = await supabaseRows.rpc("fin_gross", { p_workspace: ws, p_kind: kind, p_stamp: known?.stamp ?? null });
      if (error) throw error;
      const answer = (data ?? {}) as { ready?: boolean; hidden?: boolean; same?: boolean; stamp?: string; pushedAt?: number };
      if (!answer.ready) {
        cache.delete(key);
        put(answer.hidden ? "hidden" : "none", null);
      } else if (answer.same && known) {
        put("ok", { ...known.rating, pushedAt: answer.pushedAt ?? known.rating.pushedAt });
      } else {
        const rating = parseGross(data);
        cache.set(key, { stamp: String(answer.stamp ?? ""), rating });
        put("ok", rating);
      }
    } catch (error) {
      if (isSbMissingError(error)) return put("none", null);
      console.error("fin_gross failed:", error);
      // Обрыв связи: цифры, что уже на экране, остаются.
      if (id === request.current) setState((prev) => (prev.key === key && prev.status === "ok" ? prev : { key, status: "error", rating: null }));
    }
  }, [ws, kind, key]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    const stopRing = ws ? onSheetChange(ws, tick) : null;
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      request.current += 1;
      stopRing?.();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled, load, ws]);

  if (state.key === key) return { status: state.status, rating: state.rating, reload: load };
  const known = cache.get(key);
  return { status: (known ? "ok" : "loading") as GrossStatus, rating: known?.rating ?? null, reload: load };
}
