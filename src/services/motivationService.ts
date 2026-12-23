import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { listenTopic, ringTopic } from "@/services/sb/topicDoorbell";
import { sendNotification } from "@/services/notificationService";

/**
 * «Мотивашки» (SQL 20261063_motivations.sql). Ответственный (его назначает
 * Owner), Тимлиды и Owner записывают технарю мотивашку — сумма, за что, дата;
 * смотрят все участники. Это НЕ касса и НЕ KPI: ни дашборд, ни отчёты, ни
 * «Фортуна» этих данных не читают.
 *
 * Таблицы закрыты целиком, всё — через RPC. Нет SQL (42P01 / PGRST202 /
 * PGRST205) — `available: false`, страница говорит «раздел ещё не включён».
 * Живость — звонок `nova:{ws}:motiv` (звонит и база, и своя запись) + опрос
 * 60 с на виду; записей за месяц единицы-десятки, по звонку перечитываем
 * месяц целиком.
 */

export interface Motivation {
  id: string;
  recipientUid: string;
  recipientName: string;
  amount: number;
  note: string;
  /** YYYY-MM-DD (дата мотивашки, по умолчанию — сегодня по Алматы). */
  onDate: string;
  paid: boolean;
  paidAt: number | null;
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt: number;
}

export interface MotivationSettings {
  responsibleUid: string | null;
  updatedAt: number;
  updatedBy: string | null;
}

export interface MotivationsData {
  settings: MotivationSettings;
  canWrite: boolean;
  items: Motivation[];
}

export interface MotivationInput {
  id?: string;
  recipientUid: string;
  recipientName: string;
  amount: number;
  note: string;
  onDate: string;
  authorName: string;
}

/** Быстрые суммы (₸). */
export const MOTIVATION_AMOUNTS = [5_000, 10_000, 15_000, 20_000, 50_000] as const;
export const MOTIVATION_MAX = 10_000_000;
export const MOTIVATION_NOTE_MAX = 200;

const POLL_MS = 60_000;
const RING_SETTLE_MS = 250;

const CODE_TEXT: Record<string, string> = {
  NV420: "Получатель — не технарь этого workspace",
  NV421: "Слишком часто — подождите пару минут",
  NV422: "Себе мотивашку записать нельзя",
  P0002: "Записи уже нет — обновите страницу",
  "42501": "Записывают только ответственный, Тимлиды и Owner",
  "22023": "Проверьте сумму, дату и текст",
};

export class MotivationsMissing extends Error {}

export function motivationsTopic(workspaceId: string) {
  return `nova:${workspaceId}:motiv`;
}

function fail(error: { code?: string; message?: string }): Error {
  if (isSbMissingError(error)) return new MotivationsMissing("«Мотивашки» ещё не включены в базе");
  const code = error.code ?? "";
  return Object.assign(new Error(CODE_TEXT[code] ?? (error.message || "Нет связи с базой")), { code: code || "unavailable" });
}

async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseRows.rpc(name, params);
  if (error) throw fail(error);
  return (typeof data === "string" ? JSON.parse(data) : data) as T;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toMotivation(raw: Record<string, unknown>): Motivation {
  return {
    id: String(raw.id ?? ""),
    recipientUid: String(raw.recipientUid ?? ""),
    recipientName: String(raw.recipientName ?? ""),
    amount: num(raw.amount),
    note: String(raw.note ?? ""),
    onDate: String(raw.onDate ?? ""),
    paid: Boolean(raw.paid),
    paidAt: raw.paidAt == null ? null : num(raw.paidAt),
    createdBy: String(raw.createdBy ?? ""),
    createdByName: String(raw.createdByName ?? ""),
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt),
  };
}

function toData(raw: Record<string, unknown> | null): MotivationsData {
  const s = (raw?.settings ?? {}) as Record<string, unknown>;
  const items = Array.isArray(raw?.items) ? (raw!.items as Record<string, unknown>[]) : [];
  return {
    settings: {
      responsibleUid: typeof s.responsibleUid === "string" && s.responsibleUid ? s.responsibleUid : null,
      updatedAt: num(s.updatedAt),
      updatedBy: typeof s.updatedBy === "string" ? s.updatedBy : null,
    },
    canWrite: Boolean(raw?.canWrite),
    items: items.map(toMotivation),
  };
}

export async function fetchMotivations(workspaceId: string, month: string): Promise<MotivationsData> {
  return toData(await rpc<Record<string, unknown> | null>("motivations_get", { p_workspace: workspaceId, p_month: month }));
}

export async function setMotivationResponsible(workspaceId: string, uid: string | null): Promise<void> {
  await rpc("motivation_set_responsible", { p_workspace: workspaceId, p_uid: uid });
  ringTopic(motivationsTopic(workspaceId));
}

/**
 * Новая запись или правка. Новой — уведомление ОДНОМУ получателю (больше
 * никого): «Вам мотивашка 10 000 ₸» / «за …». Уведомление — best-effort:
 * запись уже легла, сбой рассылки её не откатывает.
 */
export async function saveMotivation(
  workspaceId: string,
  input: MotivationInput,
  sender: { uid: string; name: string }
): Promise<Motivation> {
  const saved = toMotivation(
    await rpc<Record<string, unknown>>("motivation_save", {
      p_workspace: workspaceId,
      p_args: {
        ...(input.id ? { id: input.id } : {}),
        recipientUid: input.recipientUid,
        recipientName: input.recipientName,
        amount: input.amount,
        note: input.note.trim(),
        onDate: input.onDate,
        authorName: input.authorName,
      },
    })
  );
  ringTopic(motivationsTopic(workspaceId));
  if (!input.id) {
    const note = saved.note.trim();
    void sendNotification(
      {
        workspaceId,
        title: `Вам мотивашка ${formatTenge(saved.amount)}`,
        body: note ? `за ${note}` : `От ${sender.name}`,
        priority: "normal",
        fromUid: sender.uid,
        fromName: sender.name,
        target: "selected",
        selectedUids: [saved.recipientUid],
        href: "/motivations",
        kind: "motivation",
      },
      [saved.recipientUid]
    ).catch((error) => console.warn("[motivations] уведомление не ушло:", error));
  }
  return saved;
}

export async function setMotivationPaid(workspaceId: string, id: string, paid: boolean): Promise<Motivation> {
  const res = toMotivation(await rpc<Record<string, unknown>>("motivation_set_paid", { p_workspace: workspaceId, p_id: id, p_paid: paid }));
  ringTopic(motivationsTopic(workspaceId));
  return res;
}

export async function deleteMotivation(workspaceId: string, id: string): Promise<void> {
  await rpc("motivation_delete", { p_workspace: workspaceId, p_id: id });
  ringTopic(motivationsTopic(workspaceId));
}

export async function restoreMotivation(workspaceId: string, id: string): Promise<void> {
  await rpc("motivation_restore", { p_workspace: workspaceId, p_id: id });
  ringTopic(motivationsTopic(workspaceId));
}

// ---------------------------------------------------------------------
// Форматирование и даты (Алматы, UTC+5 без перехода на летнее время).
// ---------------------------------------------------------------------

const ALMATY_OFFSET_MS = 5 * 3_600_000;

/** «10 000 ₸» — неразрывные пробелы, без копеек. */
export function formatTenge(amount: number): string {
  return `${Math.round(amount).toLocaleString("ru-RU").replace(/\s/g, " ")} ₸`;
}

export function almatyToday(now = Date.now()): string {
  return new Date(now + ALMATY_OFFSET_MS).toISOString().slice(0, 10);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const MONTHS_NOM = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const name = MONTHS_NOM[m - 1] ?? month;
  return `${name[0].toUpperCase()}${name.slice(1)} ${y}`;
}

/** «Сегодня», «Вчера», «12 декабря». */
export function dayLabel(date: string, today = almatyToday()): string {
  if (date === today) return "Сегодня";
  const prev = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  if (date === prev) return "Вчера";
  const [y, m, d] = date.split("-").map(Number);
  const sameYear = today.slice(0, 4) === String(y);
  return `${d} ${MONTHS_GEN[m - 1] ?? ""}${sameYear ? "" : ` ${y}`}`;
}

// ---------------------------------------------------------------------
// Живой месяц.
// ---------------------------------------------------------------------

export interface MotivationsState {
  /** null — ещё не знаем, false — SQL нет, true — работает. */
  available: boolean | null;
  loading: boolean;
  error: string | null;
  data: MotivationsData | null;
  refresh: () => void;
  /** Своя правка сразу (до звонка). */
  patchLocal: (fn: (items: Motivation[]) => Motivation[]) => void;
}

export function useMotivations(workspaceId: string | null, month: string): MotivationsState {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [data, setData] = useState<MotivationsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    setData(null);
    setError(null);
    setLoading(true);
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    const ws = workspaceId;
    let stopped = false;
    let inFlight = false;
    let again = false;
    let unlisten: (() => void) | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let ringTimer: ReturnType<typeof setTimeout> | null = null;

    const stop = () => {
      unlisten?.();
      unlisten = null;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
      if (ringTimer) clearTimeout(ringTimer);
      ringTimer = null;
      document.removeEventListener("visibilitychange", onVisible);
    };

    // Опрос живёт с первой секунды, а не с первого удачного ответа: упало
    // первое чтение — страница поднимется сама, без F5.
    const startPoll = () => {
      if (pollTimer) return;
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") void load();
      }, POLL_MS);
    };

    const load = async () => {
      if (stopped) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      try {
        const next = await fetchMotivations(ws, month);
        if (stopped) return;
        setData(next);
        setAvailable(true);
        setError(null);
        if (!unlisten) {
          unlisten = listenTopic(motivationsTopic(ws), () => {
            if (ringTimer) clearTimeout(ringTimer);
            ringTimer = setTimeout(() => void load(), RING_SETTLE_MS);
          });
        }
        // После «SQL нет» опрос снят — удачное «Повторить» заводит его снова.
        startPoll();
      } catch (err) {
        if (stopped) return;
        if (err instanceof MotivationsMissing) {
          setAvailable(false);
          stop();
          return;
        }
        setError(err instanceof Error ? err.message : "Нет связи с базой");
      } finally {
        inFlight = false;
        if (!stopped) setLoading(false);
        if (again && !stopped) {
          again = false;
          void load();
        }
      }
    };

    function onVisible() {
      if (document.visibilityState === "visible") void load();
    }

    refreshRef.current = () => {
      // Ни одного ответа ещё не было — «Повторить» снова показывает загрузку.
      if (!unlisten) setLoading(true);
      void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    startPoll();
    void load();
    return () => {
      stopped = true;
      refreshRef.current = () => {};
      stop();
    };
  }, [workspaceId, month]);

  const refresh = useCallback(() => refreshRef.current(), []);
  const patchLocal = useCallback((fn: (items: Motivation[]) => Motivation[]) => {
    setData((prev) => (prev ? { ...prev, items: fn(prev.items) } : prev));
  }, []);
  return { available, loading, error, data, refresh, patchLocal };
}
