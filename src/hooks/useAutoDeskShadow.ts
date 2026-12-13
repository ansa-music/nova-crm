import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { ensureAutoDeskShadow } from "@/services/managerPageQuota";

/**
 * Стол новому технарю заводит база (SQL 20261065), а Firestore о нём не знает.
 * Правила чата стола, комментариев и личной зоны читают стол именно там —
 * поэтому сессия хозяина стола (или Owner) один раз дописывает тень.
 */
export function useAutoDeskShadow() {
  const { profile } = useAuth();
  const permissions = usePermissions();
  const { activeWorkspaceId, pages } = useWorkspace();
  const uid = profile?.uid ?? "";
  const owner = permissions.upkeepOwner;
  const targets = permissions.isResolved && uid ? pages.filter((p) => p.autoCreated && (owner || p.createdBy === uid)) : [];
  const key = targets.map((p) => p.id).join("|");

  useEffect(() => {
    if (!activeWorkspaceId || !key) return;
    for (const page of targets) void ensureAutoDeskShadow(activeWorkspaceId, page, uid);
    // Набор столов — в key; сам документ стола берём на момент запуска.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceId, uid, key]);
}
