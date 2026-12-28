import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchFinOsStats, type FinOsStats } from "@/services/osDeskStatsService";
import { onSheetChange } from "@/services/osSheetRing";

const REFRESH_MS = 5 * 60_000;
/** Сводка тяжелее рейтинга: в серии правок — не чаще. */
const RING_GAP_MS = 4_000;
/** Вернулись на вкладку, а цифры старше — перечитать. */
const BACK_MS = 60_000;

/** `none` — данных нет (листов месяца или SQL), `error` — не прочиталось: на экране это разные слова. */
export type FinOsStatsStatus = "loading" | "ok" | "none" | "error";

/** Сводки ОС за период, который ведут по Google-таблице: одно чтение на экран вместо строк каждого стола ОС. */
export function useFinOsStats(workspaceId: string | null, periodKey: string, enabled: boolean) {
  const [state, setState] = useState<{ status: FinOsStatsStatus; rows: FinOsStats[] }>({ status: "loading", rows: [] });
  // Номер последнего запроса: ответ про прошлый период или ушедший экран не показываем.
  const request = useRef(0);

  const load = useCallback(
    async (force: boolean, quiet = false) => {
      if (!workspaceId) return;
      const id = ++request.current;
      try {
        const rows = await fetchFinOsStats(workspaceId, periodKey, force);
        if (id === request.current) setState(rows ? { status: "ok", rows } : { status: "none", rows: [] });
      } catch (error) {
        console.error("fetchFinOsStats failed:", error);
        // Тихое обновление не удалось — прежние цифры на экране лучше ошибки.
        if (id === request.current) setState((prev) => (quiet && prev.status === "ok" ? prev : { status: "error", rows: [] }));
      }
    },
    [workspaceId, periodKey]
  );

  useEffect(() => {
    if (!enabled) return;
    setState({ status: "loading", rows: [] });
    void load(false);
    return () => {
      request.current += 1;
    };
  }, [enabled, load]);

  // Таблицу поправили — сразу; раз в пять минут — на случай, если звонок не дошёл.
  useEffect(() => {
    if (!enabled || !workspaceId) return;
    let at = Date.now();
    const read = () => {
      at = Date.now();
      void load(true, true);
    };
    const onBack = () => {
      if (document.visibilityState === "visible" && Date.now() - at > BACK_MS) read();
    };
    const stopRing = onSheetChange(workspaceId, read, RING_GAP_MS);
    const timer = window.setInterval(onBack, REFRESH_MS);
    document.addEventListener("visibilitychange", onBack);
    return () => {
      stopRing();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [enabled, load, workspaceId]);

  const byUid = useMemo(() => new Map(state.rows.map((r) => [r.uid, r])), [state.rows]);
  /** Перечитать мимо кэша («Обновить», «Повторить»). */
  const reload = useCallback(() => load(true), [load]);
  return { status: state.status, byUid, reload };
}
