import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/sonner";
import { IconPicker } from "@/components/common/IconPicker";
import { ColorPicker, COLOR_PRESETS } from "@/components/common/ColorPicker";
import { pageSchema, type PageFormValues } from "@/utils/validation";
import { createPageForCurrentRole } from "@/services/pageService";
import { managerHasReachedPageQuota } from "@/services/managerPageQuota";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/hooks/useWorkspace";
import { usePermissions } from "@/hooks/usePermissions";
import type { PageColumn, PageIconName } from "@/types";
import { useSiteConfig } from "@/config/siteTerms";
import { deskTemplateColumns } from "@/types/siteConfig";
import { useStudioMode } from "@/config/studio";
import { displayNameOf } from "@/utils/displayName";
import { useHidesPrivate } from "@/hooks/usePeople";

interface CreatePageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Шаблон стола из Конструктора для ЭТОЙ компании. Своё поле (`custom`),
 * которого в её `customFields` нет (шаблон студии перенесли JSON-ом), —
 * обычный текст без `customFieldId`: иначе новый стол получил бы пустую
 * выпадашку. Поле есть или своих полей в шаблоне нет — столбцы как в шаблоне.
 */
function templateColumnsFor(
  columns: Omit<PageColumn, "id">[] | null,
  customFieldIds: ReadonlySet<string>
): Omit<PageColumn, "id">[] | null {
  if (!columns) return null;
  return columns.map((c) =>
    c.type === "custom" && !(c.customFieldId && customFieldIds.has(c.customFieldId))
      ? { key: c.key, label: c.label, type: "text", width: c.width, order: c.order }
      : c
  );
}

const BLANK_COLUMNS: Omit<PageColumn, "id">[] = [
  { key: "name", label: "Название", type: "text", width: 220, order: 0 },
  { key: "number", label: "Номер", type: "text", width: 140, order: 1 },
  // No per-column statusOptions on purpose. A "status" column always reads
  // the shared workspace.statusOptions (getColumnOptions ignores this field
  // for that type), so the three values seeded here were never displayed —
  // they only handed every new desk the stale-private-list shape that
  // columnStatusOptionsPreserved() in firestore.rules has to keep carrying,
  // and that changeColumnType has explicit code to preserve. Owner edits the
  // real list once in «Варианты статуса» and every desk follows.
  { key: "status", label: "Статус", type: "status", width: 150, order: 2 },
  // "price" and "status" are the conventional keys other utils fall back to
  // when a page has no explicit currency/status column configured — keeping
  // them here means a freshly created desk works with those out of the box.
  { key: "price", label: "Цена", type: "currency", width: 140, order: 3 },
  // "responsible" — workspace-wide assignee list (src/utils/columnOptions.ts),
  // labeled "ОС" — the team's abbreviation for this concept.
  { key: "responsible", label: "ОС", type: "responsible", width: 160, order: 4 },
];

export function CreatePageDialog({ open, onOpenChange }: CreatePageDialogProps) {
  const site = useSiteConfig();
  const { profile } = useAuth();
  const { activeWorkspace, activeWorkspaceId, pages, members } = useWorkspace();
  const permissions = usePermissions();
  // Этап E: почту участника в новой системе видит только Owner.
  const hidePrivate = useHidesPrivate();
  // Воркспейс «NOVA Studio»: подсказки о лимите — словами менеджера (только вид).
  const studio = useStudioMode();
  const [icon, setIcon] = useState<PageIconName>("LayoutGrid");
  const [color, setColor] = useState(COLOR_PRESETS[2]);
  const [allowedUsers, setAllowedUsers] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const form = useForm<PageFormValues>({
    resolver: zodResolver(pageSchema),
    defaultValues: { name: "" },
  });

  function toggleUser(uid: string) {
    setAllowedUsers((prev) => (prev.includes(uid) ? prev.filter((u) => u !== uid) : [...prev, uid]));
  }

  const ownedPages = pages.filter((p) => p.responsibleUserId === profile?.uid);
  const managerQuotaReached =
    permissions.deskCreatorRole === "manager" &&
    !permissions.hasElevatedCreatePermission &&
    managerHasReachedPageQuota(pages, profile?.uid ?? "");

  async function onSubmit(values: PageFormValues) {
    if (!profile || !activeWorkspaceId) return;
    if (managerQuotaReached) return;
    setIsSubmitting(true);
    try {
      await createPageForCurrentRole({
        workspaceId: activeWorkspaceId,
        name: values.name,
        icon,
        color,
        columns:
          templateColumnsFor(
            deskTemplateColumns(site),
            new Set((activeWorkspace?.customFields ?? []).map((f) => f.id))
          ) ?? BLANK_COLUMNS,
        allowedUsers: permissions.deskCreatorRole === "manager" ? [profile.uid] : allowedUsers,
        createdBy: profile.uid,
        order: pages.length,
        role: permissions.deskCreatorRole ?? permissions.role,
        uid: profile.uid,
        hasElevatedCreatePermission: permissions.hasElevatedCreatePermission,
      });
      toast.success(`Страница «${values.name}» создана`);
      form.reset();
      setAllowedUsers([]);
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось создать страницу");
    } finally {
      setIsSubmitting(false);
    }
  }

  const otherMembers = members.filter((m) => m.status === "active" && m.uid !== profile?.uid);
  const showAccessPicker = permissions.deskCreatorRole !== "manager";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Новая страница</DialogTitle>
          <DialogDescription>Таблица с настраиваемыми столбцами внутри текущего workspace.</DialogDescription>
        </DialogHeader>

        {managerQuotaReached ? (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4 text-sm">
            <p className="font-medium">{studio ? "Ваш стол уже есть" : "Достигнут лимит страниц"}</p>
            {studio ? (
              <p className="text-muted-foreground">
                У менеджера один свой стол — у вас это «{ownedPages[0]?.name}». Все заказы ведите в нём; если нужен
                ещё один стол, попросите Owner.
              </p>
            ) : (
            <p className="text-muted-foreground">
              Новый обычный Manager может создать одну собственную страницу. У вас уже есть «{ownedPages[0]?.name}».
              Дополнительные страницы может создать Owner или Admin.
            </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Понятно
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="page-name">Название</Label>
              <Input id="page-name" placeholder="Например, Задачи" {...form.register("name")} />
              {form.formState.errors.name && (
                <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Цвет</Label>
              <ColorPicker value={color} onChange={setColor} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Иконка</Label>
              <IconPicker value={icon} onChange={setIcon} color={color} />
            </div>

            {permissions.deskCreatorRole === "manager" && (
              <p className="rounded-lg bg-muted/30 p-2.5 text-xs text-muted-foreground">
                Это будет ваша единственная собственная страница — вы автоматически станете её ответственным
                и получите на неё полный доступ.
              </p>
            )}

            {showAccessPicker && (
              <div className="flex flex-col gap-1.5">
                <Label>Кому дать доступ (кроме вас — вы Owner и видите всё)</Label>
                <div className="flex max-h-40 flex-col gap-2 overflow-y-auto rounded-lg border border-border p-3">
                  {otherMembers.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      В workspace пока нет других участников — доступ можно выдать позже на странице «Пользователи».
                    </p>
                  )}
                  {otherMembers.map((m) => (
                    <label key={m.uid} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={allowedUsers.includes(m.uid)} onCheckedChange={() => toggleUser(m.uid)} />
                      <span className="truncate">{displayNameOf(m)}</span>
                      {!hidePrivate && <span className="truncate text-xs text-muted-foreground">{m.email}</span>}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Создать страницу
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
