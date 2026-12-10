import { ShieldCheck } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { usePermissions } from "@/hooks/usePermissions";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/hooks/useWorkspace";
import { setActiveRole } from "@/services/memberService";
import { logChange } from "@/services/historyService";
import { roleLabel } from "@/types";
import { cn } from "@/utils/cn";
import { myDisplayName } from "@/utils/displayName";
import { useStudioMode } from "@/config/studio";
import type { Role } from "@/types";

/**
 * Смена режима доступа (Owner «смотрит как…»): запись `activeRole`, тост и
 * строка в журнале. Один обработчик на RoleSwitcher и подменю «Режим» в меню
 * аккаунта (Sidebar).
 */
export function useRoleSwitchAction(): (target: Role) => Promise<void> {
  const permissions = usePermissions();
  const { profile } = useAuth();
  const { activeWorkspaceId, members } = useWorkspace();
  return async function handleSelect(target: Role) {
    if (!activeWorkspaceId || !profile) return;
    const from = permissions.role;
    try {
      await setActiveRole(activeWorkspaceId, profile.uid, target === permissions.realRole ? null : target);
      toast.success(target === permissions.realRole ? "Вернулись к реальной роли" : `Режим: ${roleLabel(target)}`);
      // Reuses the existing workspace history log — no new audit system.
      logChange({
        workspaceId: activeWorkspaceId,
        action: "update",
        field: "activeRole",
        fieldLabel: "Режим доступа",
        oldValue: roleLabel(from),
        newValue: roleLabel(target),
        userId: profile.uid,
        userName: myDisplayName(profile, members),
      }).catch(() => {});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось переключить режим");
    }
  };
}

/** Dropdown switcher for the topbar — renders nothing for Manager/Viewer, who have nothing to switch. */
export function RoleSwitcher({ embedded = false }: { embedded?: boolean } = {}) {
  const permissions = usePermissions();
  const handleSelect = useRoleSwitchAction();
  // «NOVA Studio»: ролей две, смотреть «как кто-то» незачем — переключателя нет.
  // Уже включённый режим всё равно можно вернуть: иначе из него не выйти.
  const studio = useStudioMode();

  if (permissions.allowedSimulatedRoles.length === 0) return null;
  if (studio && !permissions.isSimulating) return null;

  const panel = (
    <div className={cn(!embedded && "contents")}>
        <p className="mb-2 text-xs font-semibold text-muted-foreground">Режим доступа</p>
        <p className="mb-2 text-xs text-muted-foreground">
          Реальная роль: <span className="font-medium text-foreground">{roleLabel(permissions.realRole)}</span>
          <br />
          Текущий режим: <span className="font-medium text-foreground">{roleLabel(permissions.role)}</span>
        </p>
        <div className="flex flex-col gap-0.5">
          {permissions.allowedSimulatedRoles.map((r) => (
            <button
              key={r}
              onClick={() => handleSelect(r)}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-accent",
                permissions.role === r && "bg-accent font-medium"
              )}
            >
              <span
                className={cn(
                  "h-2.5 w-2.5 shrink-0 rounded-full border-2",
                  permissions.role === r ? "border-primary bg-primary" : "border-muted-foreground"
                )}
              />
              {roleLabel(r)}
              {r === permissions.realRole && <span className="ml-auto text-[10px] text-muted-foreground">реальная</span>}
            </button>
          ))}
        </div>
        {permissions.isSimulating && (
          <Button size="sm" variant="outline" className="mt-2 w-full" onClick={() => handleSelect(permissions.realRole)}>
            Вернуть мой реальный режим
          </Button>
        )}
    </div>
  );

  if (embedded) return panel;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={permissions.isSimulating ? "default" : "ghost"}
          size="sm"
          className={cn("gap-1.5", permissions.isSimulating && "bg-warning text-warning-foreground hover:bg-warning/90")}
          title="Режим доступа"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {roleLabel(permissions.role)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 p-3">
        {panel}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
