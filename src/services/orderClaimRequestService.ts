import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { listenTopic, ringTopic } from "@/services/sb/topicDoorbell";
import { applySbOrderResult } from "@/services/orderStore";

/**
 * «Запросить отклик» (SQL 20261061_order_claim_requests.sql). Технарь, у
 * которого отклик закрыт занятостью («уже есть заказ в работе»), просит
 * руководство; Owner / Тимлид / Тимлид+ принимают (= «Отклик за технаря»,
 * та же `order_claim_for` внутри базы), отклоняют или не трогают.
 *
 * Только для заказов в Supabase. Таблицы ещё нет (42P01 / PGRST205) —
 * `available: false`, кнопки и блоки просто не рисуются, канал не открывается.
 * Живость — звонок `nova:{ws}:claimreq` (его шлёт и база, и своя запись) +
 * опрос на виду: ожидающих запросов единицы, поэтому по звонку перечитываем
 * их целиком, без курсора.
 */

export type ClaimRequestStatus = "pending" | "approved" | "declined" | "cancelled";

export interface ClaimRequest {
  id: string;
  orderId: string;
  techUid: string;
  techName: string;
  status: ClaimRequestStatus;
  decidedBy: string | null;
  decidedAt: number | null;
  createdAt: number;
}

const TABLE = "order_claim_requests";
const COLUMNS = "id,order_id,tech_uid,tech_name,status,decided_by,decided_at,created_at";
const POLL_MS = 45_000;
const RING_SETTLE_MS = 250;

/** Отказы функций базы — по-человечески. */
const CODE_TEXT: Record<string, string> = {
  NV410: "Заказ уже выдан или закрыт",
  NV411: "Заказ открыт всем — откликнитесь сами",
  NV412: "Отклик на этот заказ уже есть",
  NV413: "Запрос уже отправлен",
  NV414: "Запрос уже рассмотрен",
  P0002: "Запроса или заказа уже нет — обновите страницу",
  "42501": "Недостаточно прав",
};

export class ClaimRequestsMissing extends Error {}

function topicOf(workspaceId: string) {
  return `nova:${workspaceId}:claimreq`;
}

function fail(error: { code?: string; message?: string }): Error {
  if (isSbMissingError(error)) return new ClaimRequestsMissing("Запросы отклика ещё не включены в базе");
  const code = error.code ?? "";
  return Object.assign(new Error(CODE_TEXT[code] ?? (error.message || "Нет связи с базой")), { code: code || "unavailable" });
}

interface Row {
  id: string;
  order_id: string;
  tech_uid: string;
  tech_name: string | null;
  status: string;
  decided_by: string | null;
  decided_at: number | string | null;
  created_at: number | string;
}

function rowToRequest(row: Row): ClaimRequest {
  return {
    id: row.id,
    orderId: row.order_id,
    techUid: row.tech_uid,
    techName: row.tech_name ?? "",
    status: row.status as ClaimRequestStatus,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at == null ? null : Number(row.decided_at),
    createdAt: Number(row.created_at) || 0,
  };
}

/** Ожидающие запросы, которые мне видны (технарю — свои, руководству — все). */
export async function fetchPendingClaimRequests(workspaceId: string): Promise<ClaimRequest[]> {
  const { data, error } = await supabaseRows
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", workspaceId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw fail(error);
  return ((data ?? []) as Row[]).map(rowToRequest).reverse(); // свежие 500, показ — по порядку подачи
}

async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseRows.rpc(name, params);
  if (error) throw fail(error);
  return (typeof data === "string" ? JSON.parse(data) : data) as T;
}

export async function requestClaim(workspaceId: string, orderId: string, name: string): Promise<void> {
  await rpc("order_claim_request", { p_workspace: workspaceId, p_order: orderId, p_args: { name } });
  ringTopic(topicOf(workspaceId));
}

export async function cancelClaimRequest(workspaceId: string, id: string): Promise<void> {
  await rpc("order_claim_request_cancel", { p_workspace: workspaceId, p_id: id });
  ringTopic(topicOf(workspaceId));
}

/** Принять = «Отклик за технаря» в базе; заказ из ответа сразу ложится в ленту. */
export async function decideClaimRequest(workspaceId: string, id: string, approve: boolean): Promise<void> {
  const res = await rpc<{ request: unknown; order: unknown } | null>("order_claim_request_decide", {
    p_workspace: workspaceId,
    p_id: id,
    p_approve: approve,
  });
  if (approve && res?.order) applySbOrderResult(workspaceId, res.order);
  ringTopic(topicOf(workspaceId));
}

export interface ClaimRequestsState {
  /** null — ещё не знаем, false — таблицы нет (или выключено), true — работает. */
  available: boolean | null;
  requests: ClaimRequest[];
  refresh: () => void;
}

/**
 * Живой список ожидающих запросов. `enabled` — биржа в Supabase и человек
 * вообще может просить или решать. Канал открывается только после того, как
 * первое чтение показало, что таблица есть.
 */
export function useClaimRequests(workspaceId: string | null, enabled: boolean): ClaimRequestsState {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [requests, setRequests] = useState<ClaimRequest[]>([]);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    setRequests([]);
    setAvailable(null);
    if (!workspaceId || !enabled) {
      setAvailable(false);
      return;
    }
    const ws = workspaceId;
    let stopped = false;
    let inFlight = false;
    let again = false;
    let unlisten: (() => void) | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let ringTimer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      if (stopped) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      try {
        const list = await fetchPendingClaimRequests(ws);
        if (stopped) return;
        setRequests(list);
        setAvailable(true);
        if (!unlisten) {
          unlisten = listenTopic(topicOf(ws), () => {
            if (ringTimer) clearTimeout(ringTimer);
            ringTimer = setTimeout(() => void load(), RING_SETTLE_MS);
          });
          pollTimer = setInterval(() => {
            if (document.visibilityState === "visible") void load();
          }, POLL_MS);
        }
      } catch (error) {
        if (stopped) return;
        if (error instanceof ClaimRequestsMissing) {
          // Таблицы нет — тихо выключаемся до следующего захода на страницу.
          setAvailable(false);
          setRequests([]);
          stop();
          return;
        }
        // Временный сбой — прежний список остаётся, опрос повторит.
        console.error("claim requests load failed:", error);
      } finally {
        inFlight = false;
        if (again && !stopped) {
          again = false;
          void load();
        }
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const stop = () => {
      unlisten?.();
      unlisten = null;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
      if (ringTimer) clearTimeout(ringTimer);
      ringTimer = null;
      document.removeEventListener("visibilitychange", onVisible);
    };

    refreshRef.current = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    void load();
    return () => {
      stopped = true;
      refreshRef.current = () => {};
      stop();
    };
  }, [workspaceId, enabled]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { available, requests, refresh };
}
