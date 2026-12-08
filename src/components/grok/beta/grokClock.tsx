import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/utils/cn";

/**
 * Часы страницы «Грок лимит» в новом виде — ОДИН таймер на страницу:
 * раз в секунду обновляет маленький стор, на который подписаны только
 * обратные отсчёты карточек, а «медленное» время страницы (статусы,
 * сортировка) двигает раз в 30 с или сразу, когда чей-то сброс наступил.
 * На свёрнутой вкладке таймер стоит; при возврате — тик сразу.
 */
export interface ClockStore {
  get: () => number;
  subscribe: (cb: () => void) => () => void;
  set: (t: number) => void;
}

function createClockStore(): ClockStore {
  let value = Date.now();
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    set: (t) => {
      value = t;
      for (const l of listeners) l();
    },
  };
}

const SLOW_STEP = 30_000;

export function useGrokPageClock(enabled: boolean, boundaries: readonly number[]): { now: number; store: ClockStore } {
  const store = useMemo(createClockStore, []);
  const [now, setNow] = useState(() => Date.now());
  const boundariesRef = useRef(boundaries);
  const pageNowRef = useRef(now);
  useEffect(() => {
    boundariesRef.current = boundaries;
  }, [boundaries]);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    const tick = () => {
      const t = Date.now();
      store.set(t);
      const last = pageNowRef.current;
      if (t - last >= SLOW_STEP || boundariesRef.current.some((b) => b > last && b <= t)) {
        pageNowRef.current = t;
        setNow(t);
      }
    };
    const start = () => {
      if (timer != null) return;
      tick();
      timer = window.setInterval(tick, 1000);
    };
    const stop = () => {
      if (timer == null) return;
      window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, store]);

  return { now, store };
}

export const GrokClockContext = createContext<ClockStore | null>(null);

// Без провайдера — неподвижное время (снимок обязан быть стабильным).
const fallbackStore: ClockStore = createClockStore();

/** «12:34» до часа, «2 ч 15 мин», «3 д 4 ч» — как в прототипе. */
export function formatLeft(ms: number): string {
  if (ms <= 0) return "сейчас";
  const s = Math.ceil(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const h = Math.floor(s / 3600);
  const d = Math.floor(h / 24);
  if (d >= 1) return `${d} д ${h % 24} ч`;
  return `${h} ч ${Math.floor((s % 3600) / 60)} мин`;
}

/** Живой обратный отсчёт: «через 12:34». Перерисовывается только он сам. */
export function Countdown({ at, warnSoon = false, className }: { at: number; warnSoon?: boolean; className?: string }) {
  const store = useContext(GrokClockContext) ?? fallbackStore;
  const t = useSyncExternalStore(store.subscribe, store.get, store.get);
  const left = at - t;
  return (
    <span className={cn("gb-cd", warnSoon && left > 0 && left < 3_600_000 && "gb-cd-soon", className)}>
      через {formatLeft(left)}
    </span>
  );
}
