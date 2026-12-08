import { useEffect, useMemo, useSyncExternalStore } from "react";
import { peopleSnapshot, refreshPeople, retainPeople, subscribePeople, type PeopleState } from "@/services/peopleService";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { usePermissions } from "@/hooks/usePermissions";
import { hidesPrivateData, peopleCacheVersion, setPeopleViewerIsOwner, subscribePeopleCache, type Person } from "@/utils/peopleCache";

/**
 * Держит живой список людей активного workspace — ОДИН раз на приложение
 * (AppLayout). Заполняет кэш подписей (`utils/peopleCache.ts`), которым
 * пользуются `displayNameOf`/`personLabel`/`getColumnOptions`.
 */
export function usePeopleSync(): void {
  const ws = useWorkspaceStore((s) => s.activeWorkspaceId);
  const { actsAsOwner } = usePermissions();
  useEffect(() => retainPeople(ws ?? null), [ws]);
  // Кто смотрит — для скрытия имён и почты (`hidesPrivateData`).
  useEffect(() => setPeopleViewerIsOwner(actsAsOwner), [actsAsOwner]);
}

/** Прятать настоящее имя и почту (новая система и смотрит не Owner). */
export function useHidesPrivate(): boolean {
  usePeopleVersion();
  return hidesPrivateData();
}

export interface UsePeople {
  status: PeopleState["status"];
  people: Person[];
  loaded: boolean;
  error: string | null;
  /** Таблица и функции этапа E есть в базе. */
  available: boolean;
  /**
   * Новый интерфейс («Команда», заявки, карточка человека): система включена
   * и люди уже перенесены. Пустая `people` — ещё старый интерфейс (иначе до
   * переноса «Команда» показала бы пустоту), а Owner видит кнопку переноса.
   */
  enabled: boolean;
  byId: Map<string, Person>;
  refresh: () => Promise<void>;
}

/** Люди активного workspace (только чтение; живость держит `usePeopleSync`). */
export function usePeople(): UsePeople {
  const ws = useWorkspaceStore((s) => s.activeWorkspaceId);
  const state = useSyncExternalStore(subscribePeople, peopleSnapshot);
  const own = state.workspaceId === ws;
  const people = own ? state.people : EMPTY;
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const available = own && state.status === "on";
  return {
    status: own ? state.status : "unknown",
    people,
    loaded: own && state.loaded,
    error: own ? state.error : null,
    available,
    enabled: available && people.length > 0,
    byId,
    refresh: refreshPeople,
  };
}

const EMPTY: Person[] = [];

/** Версия кэша подписей — в deps memo, чтобы подписи обновлялись после переименования. */
export function usePeopleVersion(): number {
  return useSyncExternalStore(subscribePeopleCache, peopleCacheVersion);
}
