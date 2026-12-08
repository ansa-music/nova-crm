import { useEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { isGrokResetPassed } from "@/services/grokAccountService";
import type { PoolAccount } from "@/components/grok/GrokPoolRow";

const ALIVE_MS = 1600;

/**
 * «Оживание»: аккаунт ждал сброса, и сброс наступил, пока страница открыта —
 * карточка коротко вспыхивает, тост «ожил». В базу ничего не пишется (как и
 * у «Сброс прошёл → доступен»); только то, что человек и так видит.
 */
export function useGrokAlive(enabled: boolean, entries: readonly PoolAccount[], now: number): ReadonlySet<string> {
  const waitingRef = useRef<Map<string, boolean> | null>(null);
  const [alive, setAlive] = useState<ReadonlySet<string>>(() => new Set());
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      waitingRef.current = null;
      return;
    }
    const prev = waitingRef.current;
    const next = new Map<string, boolean>();
    const revived: PoolAccount[] = [];
    for (const e of entries) {
      const waiting = e.available === false && e.limitResetAt != null && e.limitResetAt > now;
      next.set(e.key, waiting);
      if (prev?.get(e.key) === true && !waiting && isGrokResetPassed(e, now)) revived.push(e);
    }
    waitingRef.current = next;
    if (revived.length === 0) return;
    setAlive(new Set(revived.map((e) => e.key)));
    const first = revived[0];
    toast.success(
      revived.length === 1
        ? `«${first.nickname?.trim() || first.email}» ожил — сброс прошёл`
        : `Сброс прошёл — ожили аккаунты: ${revived.length}`
    );
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setAlive(new Set());
    }, ALIVE_MS);
  }, [enabled, entries, now]);

  useEffect(
    () => () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    },
    []
  );

  return alive;
}
