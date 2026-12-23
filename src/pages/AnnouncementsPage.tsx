import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Megaphone, MoreHorizontal, Pencil, Pin, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/sonner";
import { AnnouncementDialog } from "@/components/announcements/AnnouncementDialog";
import { useWorkspace } from "@/hooks/useWorkspace";
import { usePersonName } from "@/hooks/usePersonName";
import { usePermissions } from "@/hooks/usePermissions";
import { Skeleton } from "@/components/ui/skeleton";
import { useAnnouncements } from "@/hooks/useAnnouncements";
import { archiveAnnouncement, deleteAnnouncement, togglePinAnnouncement } from "@/services/announcementService";
import { formatDate } from "@/utils/date";
import { firestoreErrorText } from "@/utils/dbError";
import { cn } from "@/utils/cn";
import type { Announcement, AnnouncementPriority } from "@/types";
import { confirmDialog } from "@/utils/appDialog";

const PRIORITY_STYLES: Record<AnnouncementPriority, { label: string; badge: string; border: string }> = {
  normal: { label: "Обычный", badge: "bg-muted text-muted-foreground", border: "border-border" },
  important: { label: "Важный", badge: "bg-warning/15 text-warning", border: "border-primary/80 [border-color:hsl(var(--primary)/0.72)] shadow-[0_0_16px_hsl(var(--primary)/0.32)]" },
  urgent: { label: "Срочный", badge: "bg-secondary/20 text-secondary", border: "border-secondary/50" },
};

export default function AnnouncementsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const nameOf = usePersonName();
  const permissions = usePermissions();
  const { announcements, isLoading, reload } = useAnnouncements(activeWorkspaceId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [priorityFilter, setPriorityFilter] = useState<"all" | "important" | "urgent">("all");

  const inTab = useMemo(
    () => announcements.filter((a) => Boolean(a.isArchived) === (tab === "archived")),
    [announcements, tab]
  );

  const counts = useMemo(() => {
    const next = { all: inTab.length, important: 0, urgent: 0 };
    for (const a of inTab) {
      if (a.priority === "important") next.important += 1;
      if (a.priority === "urgent") next.urgent += 1;
    }
    return next;
  }, [inTab]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inTab
      .filter((a) => priorityFilter === "all" || a.priority === priorityFilter)
      .filter((a) => !q || a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.createdAt - a.createdAt;
      });
  }, [inTab, search, priorityFilter]);

  const priorityChips: { id: "all" | "important" | "urgent"; label: string; count: number; tone: string }[] = [
    { id: "all", label: "Все", count: counts.all, tone: "border-primary/50 bg-primary/15 text-primary" },
    { id: "important", label: "Важные", count: counts.important, tone: "border-warning/50 bg-warning/15 text-warning" },
    { id: "urgent", label: "Срочные", count: counts.urgent, tone: "border-secondary/50 bg-secondary/15 text-secondary" },
  ];

  if (!activeWorkspaceId) return null;

  async function handleTogglePin(a: Announcement) {
    try {
      await togglePinAnnouncement(activeWorkspaceId!, a.id, !a.pinned);
    } catch (error) {
      toast.error(firestoreErrorText(error, a.pinned ? "Не удалось открепить объявление" : "Не удалось закрепить объявление"));
      return;
    }
    void reload();
  }
  async function handleArchive(a: Announcement) {
    try {
      await archiveAnnouncement(activeWorkspaceId!, a.id, !a.isArchived);
    } catch (error) {
      toast.error(firestoreErrorText(error, a.isArchived ? "Не удалось вернуть из архива" : "Не удалось убрать в архив"));
      return;
    }
    void reload();
    toast.success(a.isArchived ? "Объявление восстановлено" : "Объявление в архиве");
  }
  async function handleDelete(a: Announcement) {
    if (!(await confirmDialog({ title: `Удалить объявление «${a.title}»?`, destructive: true }))) return;
    try {
      await deleteAnnouncement(activeWorkspaceId!, a.id);
    } catch (error) {
      toast.error(firestoreErrorText(error, "Не удалось удалить объявление"));
      return;
    }
    void reload();
    toast.success("Объявление удалено");
  }

  return (
    <div className="flex h-full flex-col">
      <div className="page-header">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Megaphone className="h-4 w-4" />
        </span>
        <h1 className="page-title">Объявления</h1>
        <div className="flex-1" />
        {permissions.canManageAnnouncements && (
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> Создать
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-3 border-b border-border px-6 py-3 sm:flex-row sm:items-center">
        <Tabs value={tab} onValueChange={(v) => setTab(v as "active" | "archived")}>
          <TabsList>
            <TabsTrigger value="active">Активные</TabsTrigger>
            <TabsTrigger value="archived">Архив</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap gap-1.5">
          {priorityChips.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPriorityFilter(item.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                priorityFilter === item.id
                  ? item.tone
                  : "border-border bg-background/40 text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              {item.label}
              <span className="tabular-nums text-[10px] opacity-80">{item.count}</span>
            </button>
          ))}
        </div>
        <div className="relative flex-1 sm:ml-auto sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск объявлений..." className="pl-8" />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {filtered.map((a) => {
            const style = PRIORITY_STYLES[a.priority];
            return (
              <Card key={a.id} className={cn("hud-frame glass-panel border", style.border)}>
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <Avatar className="h-9 w-9 shrink-0">
                      <AvatarImage src={a.authorPhotoURL ?? undefined} />
                      <AvatarFallback>{nameOf(a.authorUid, a.authorName)[0]?.toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {a.pinned && <Pin className="h-3.5 w-3.5 shrink-0 fill-secondary text-secondary" />}
                        <h3 className="font-semibold">{a.title}</h3>
                        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", style.badge)}>
                          {style.label}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{a.body}</p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {nameOf(a.authorUid, a.authorName)} · {formatDate(a.createdAt)}
                      </p>
                    </div>
                    {permissions.canManageAnnouncements && (
                      // Телефон: четыре иконки по 44px (тач-блок) съедали ~180px
                      // шапки карточки и давили заголовок — там одно «⋯» с теми же
                      // действиями. Ряд остаётся с md, где места хватает.
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="-my-2 -mr-2 h-11 w-11 shrink-0 text-muted-foreground md:hidden"
                            aria-label="Действия с объявлением"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-48">
                          <DropdownMenuItem className="min-h-11" onSelect={() => handleTogglePin(a)}>
                            <Pin className="h-4 w-4" /> {a.pinned ? "Открепить" : "Закрепить"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11"
                            onSelect={() => {
                              setEditing(a);
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" /> Редактировать
                          </DropdownMenuItem>
                          <DropdownMenuItem className="min-h-11" onSelect={() => handleArchive(a)}>
                            {a.isArchived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                            {a.isArchived ? "Вернуть из архива" : "В архив"}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="min-h-11 text-destructive focus:text-destructive"
                            onSelect={() => handleDelete(a)}
                          >
                            <Trash2 className="h-4 w-4" /> Удалить
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    {permissions.canManageAnnouncements && (
                      <div className="hidden shrink-0 gap-1 md:flex">
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="Закрепить" onClick={() => handleTogglePin(a)}>
                          <Pin className={cn("h-3.5 w-3.5", a.pinned && "fill-secondary text-secondary")} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Редактировать"
                          onClick={() => {
                            setEditing(a);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7" title="Архив" onClick={() => handleArchive(a)}>
                          {a.isArchived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive"
                          title="Удалить"
                          onClick={() => handleDelete(a)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
          {isLoading && announcements.length === 0 && (
            <>
              <Skeleton className="h-28 rounded-xl" />
              <Skeleton className="h-28 rounded-xl" />
            </>
          )}
          {!isLoading && filtered.length === 0 && (
            <p className="py-16 text-center text-sm text-muted-foreground">
              {inTab.length === 0
                ? tab === "archived"
                  ? "В архиве пока пусто"
                  : "Пока нет объявлений"
                : "Ничего не нашлось по этому фильтру"}
            </p>
          )}
        </div>
      </div>

      <AnnouncementDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) void reload();
        }}
        editing={editing}
      />
    </div>
  );
}
