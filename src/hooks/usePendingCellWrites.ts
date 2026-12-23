import { useCallback, useMemo, useRef, useState } from "react";

export type PendingCellState = "idle" | "saving" | "saved" | "error";
type CellValue = string | number | null;
interface PendingCell {
  rowId: string;
  field: string;
  value: CellValue;
  version: number;
  state: PendingCellState;
  /** Когда запись подтвердили — от этого момента считается запасной срок. */
  savedAt?: number;
}

/** Сохранённое значение так и не показалось в снимке — дальше верим серверу. */
const SAVED_TTL_MS = 10_000;

const sameValue = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");

/**
 * Local overlay and per-cell versioning for realtime tables. Consumers must
 * render resolve(rowId, field, snapshotValue), not snapshotValue directly.
 * A stale listener snapshot can therefore never erase a newer local value.
 *
 * Сохранённая ячейка живёт поверх, только пока снимок её не показал: `settle`
 * убирает её, иначе она закрывала бы чужие правки той же ячейки до F5.
 */
export function usePendingCellWrites() {
  const [pending, setPending] = useState<Record<string, PendingCell>>({});
  const versions = useRef<Record<string, number>>({});
  const key = (rowId: string, field: string) => `${rowId}:${field}`;

  const begin = useCallback((rowId: string, field: string, value: CellValue) => {
    const cellKey = key(rowId, field);
    const version = (versions.current[cellKey] ?? 0) + 1;
    versions.current[cellKey] = version;
    setPending((current) => ({ ...current, [cellKey]: { rowId, field, value, version, state: "saving" } }));
    return version;
  }, []);

  const confirm = useCallback((rowId: string, field: string, version: number) => {
    const cellKey = key(rowId, field);
    if (versions.current[cellKey] !== version) return;
    setPending((current) => ({ ...current, [cellKey]: { ...current[cellKey], state: "saved", savedAt: Date.now() } }));
  }, []);

  const fail = useCallback((rowId: string, field: string, version: number) => {
    const cellKey = key(rowId, field);
    if (versions.current[cellKey] !== version) return;
    setPending((current) => ({ ...current, [cellKey]: { ...current[cellKey], state: "error" } }));
  }, []);

  /** Убрать подтверждённые ячейки. Ничего не убрали — прежний объект: новый перерисовал бы всю таблицу. */
  const drop = useCallback((cells: PendingCell[]) => {
    if (cells.length === 0) return;
    setPending((current) => {
      let next = current;
      for (const cell of cells) {
        const cellKey = key(cell.rowId, cell.field);
        const live = next[cellKey];
        if (!live || live.state !== "saved" || live.version !== cell.version) continue;
        if (next === current) next = { ...current };
        delete next[cellKey];
      }
      return next;
    });
  }, []);

  /**
   * Сверить сохранённые ячейки со снимком строк. Звать эффектом от `rows` и от
   * самой `settle` (она меняется вместе с картой): снимок со значением
   * приходит и раньше подтверждения, и позже. «Сохраняется» и «ошибка» не
   * трогаем. Возвращает снятие таймера запасного срока.
   */
  const settle = useCallback(
    (rows: readonly { id: string; cells?: Record<string, CellValue | undefined> }[]): (() => void) | undefined => {
      const saved = Object.values(pending).filter(
        (cell) => cell.state === "saved" && versions.current[key(cell.rowId, cell.field)] === cell.version
      );
      if (saved.length === 0) return undefined;
      const byId = new Map(rows.map((row) => [row.id, row]));
      const now = Date.now();
      const isDone = (cell: PendingCell, at: number) => {
        const row = byId.get(cell.rowId);
        if (row && sameValue(row.cells?.[cell.field], cell.value)) return true;
        return at - (cell.savedAt ?? 0) >= SAVED_TTL_MS;
      };
      const waiting = saved.filter((cell) => !isDone(cell, now));
      drop(saved.filter((cell) => isDone(cell, now)));
      if (waiting.length === 0) return undefined;
      const until = Math.min(...waiting.map((cell) => (cell.savedAt ?? 0) + SAVED_TTL_MS));
      const timer = setTimeout(() => {
        const at = Date.now();
        drop(waiting.filter((cell) => at - (cell.savedAt ?? 0) >= SAVED_TTL_MS));
      }, Math.max(0, until - now) + 50);
      return () => clearTimeout(timer);
    },
    [pending, drop]
  );

  const resolve = useCallback((rowId: string, field: string, snapshotValue: CellValue) => {
    return pending[key(rowId, field)]?.value ?? snapshotValue;
  }, [pending]);

  const state = useCallback((rowId: string, field: string): PendingCellState => {
    return pending[key(rowId, field)]?.state ?? "idle";
  }, [pending]);

  const retryValue = useCallback((rowId: string, field: string): CellValue | undefined => {
    return pending[key(rowId, field)]?.value;
  }, [pending]);

  const hasSavingCell = useMemo(() => Object.values(pending).some((c) => c.state === "saving"), [pending]);

  return { begin, confirm, fail, settle, resolve, state, retryValue, hasSavingCell };
}
