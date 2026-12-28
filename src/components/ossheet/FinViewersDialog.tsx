import { useCallback, useEffect, useMemo, useState } from "react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { rolesLabel, type WorkspaceMember } from "@/types";
import { displayNameOf } from "@/utils/displayName";
import { personLabel } from "@/utils/peopleDesks";
import { matchesPersonQuery } from "@/utils/weekTemplate";

async function call(fn: string, args: Record<string, unknown>): Promise<string[]> {
  const { data, error } = await supabaseRows.rpc(fn, args);
  if (error) throw error;
  return Array.isArray(data) ? data.filter((u): u is string => typeof u === "string") : [];
}

const errorText = (error: unknown) =>
  isSbMissingError(error) ? "Это ещё не включено в базе." : "Проверьте связь и попробуйте ещё раз.";

/**
 * Кому открыт раздел «Финстолы» — только Owner (просьба владельца 27.12.2026).
 * Файл отдельный и ленивый: остальным он не скачивается, а база отвечает
 * только Owner. Список нигде больше не показывается.
 */
export default function FinViewersDialog({
  workspaceId,
  me,
  members,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  me: string;
  members: WorkspaceMember[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  /** Кто был отмечен при открытии — они сверху. От нажатий строки не прыгают. */
  const [first, setFirst] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const read = useCallback(async () => {
    setError(null);
    try {
      const next = new Set(await call("fin_viewers_get", { p_workspace: workspaceId }));
      setChosen(next);
      setFirst(next);
    } catch (e) {
      setError(errorText(e));
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    void read();
  }, [open, read]);

  const people = useMemo(
    () =>
      members
        // Owner и так открыто всё.
        .filter((m) => m.status === "active" && m.uid !== me && m.role !== "owner")
        .sort((a, b) => Number(first.has(b.uid)) - Number(first.has(a.uid)) || displayNameOf(a).localeCompare(displayNameOf(b), "ru", { numeric: true })),
    [members, me, first]
  );
  const shown = query.trim() ? people.filter((m) => matchesPersonQuery(query, [displayNameOf(m), personLabel(m)])) : people;

  async function toggle(uid: string, on: boolean) {
    setBusy(uid);
    try {
      setChosen(new Set(await call("fin_viewers_set", { p_workspace: workspaceId, p_uid: uid, p_on: on })));
    } catch (e) {
      toast.error(`Не сохранилось. ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-3 overflow-hidden p-4 sm:p-6" data-fin-viewers>
        <DialogHeader>
          <DialogTitle>Кто смотрит чужие Финстолы</DialogTitle>
          <DialogDescription>
            Этот список видите только вы. У отмеченного в меню появится раздел «Финстолы» — когда он обновит страницу. Там
            Финстолы всех технарей и ОС, кроме столов «только для Owner». Только просмотр. Вас и других Owner здесь нет: вам открыто и так.
          </DialogDescription>
        </DialogHeader>
        {error && chosen === null ? (
          <Alert
            tone="error"
            title="Список не загрузился"
            action={
              <Button size="sm" variant="outline" onClick={() => void read()}>
                Повторить
              </Button>
            }
          >
            {error}
          </Alert>
        ) : chosen === null ? (
          <div className="flex flex-col gap-2" aria-label="Загрузка">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти человека" aria-label="Найти человека" className="min-w-0 flex-1" />
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-fin-viewers-count>
                Отмечено: {people.filter((m) => chosen.has(m.uid)).length}
              </span>
            </div>
            <div className="-mx-1 flex min-h-0 flex-col overflow-y-auto px-1">
              {shown.map((m) => (
                <label
                  key={m.uid}
                  className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent"
                  data-fin-viewer={m.uid}
                >
                  <MemberAvatar id={m.uid} name={m.name} photoURL={m.photoURL} className="h-8 w-8 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{displayNameOf(m)}</span>
                    <span className="block truncate text-xs text-muted-foreground">{rolesLabel(m)}</span>
                  </span>
                  <Switch
                    checked={chosen.has(m.uid)}
                    disabled={busy !== null}
                    onCheckedChange={(on) => void toggle(m.uid, on)}
                    aria-label={`Открыть Финстолы: ${displayNameOf(m)}`}
                  />
                </label>
              ))}
              {shown.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Никого не нашлось.</p>}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
