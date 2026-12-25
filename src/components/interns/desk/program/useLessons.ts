import { useCallback, useEffect, useRef, useState } from "react";
import { useDesk } from "@/components/interns/desk/deskContext";
import { fetchInternGameStaff, type InternGameStaff } from "@/services/internGameService";

export type LessonsState =
  | { status: "ready"; game: InternGameStaff }
  /** missing — функций игры в базе ещё нет: уроки не показываем вовсе. */
  | { status: "loading" | "missing" | "error"; game: null };

/**
 * В договоре пульта `game: null` — это и «ещё грузится», и «нет в базе», и «сеть
 * оборвалась». Здесь разница важна: молча пропавшие уроки выглядят удалёнными, —
 * поэтому, пока их нет, спрашиваем базу сами.
 */
export function useLessons(): LessonsState & { retry: () => void } {
  const { ws, game, refreshGame } = useDesk();
  const [status, setStatus] = useState<"loading" | "missing" | "error">("loading");
  const refreshRef = useRef(refreshGame);
  refreshRef.current = refreshGame;
  const seqRef = useRef(0);

  const retry = useCallback(() => {
    const seq = ++seqRef.current;
    setStatus("loading");
    void (async () => {
      const next = await fetchInternGameStaff(ws);
      if (next.status === "ready") await refreshRef.current();
      if (seq === seqRef.current) setStatus(next.status === "missing" ? "missing" : "error");
    })();
  }, [ws]);

  const absent = game === null;
  useEffect(() => {
    if (absent) retry();
    return () => {
      seqRef.current++;
    };
  }, [absent, retry]);

  return game ? { status: "ready", game, retry } : { status, game: null, retry };
}
