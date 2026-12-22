import { useMemo, useRef, useState } from "react";
import { EyeOff, Loader2, Plus, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { toast } from "@/components/ui/sonner";
import { useWorkspace } from "@/hooks/useWorkspace";
import { saveRandomBlocks, useRandomBlocks, type RandomBlocks } from "@/services/randomService";
import { cn } from "@/utils/cn";
import { displayNameOf } from "@/utils/displayName";
import { worksAsTechnician } from "@/utils/peopleDesks";
import { memberHasRole, type WorkspaceMember } from "@/types";

/** Кто выдаёт заказы: ОС, Тимлид, Тимлид+ и Owner. */
function issuesOrders(m: WorkspaceMember): boolean {
  return m.role === "owner" || memberHasRole(m, "os") || memberHasRole(m, "teamlead") || memberHasRole(m, "leadplus");
}

function byName(a: WorkspaceMember, b: WorkspaceMember): number {
  return displayNameOf(a).localeCompare(displayNameOf(b), "ru");
}

/**
 * «Настройки → Запреты» — тайные запреты «Фортуны», только Owner (просьба
 * владельца 15.12.2026). Заказы автора не выпадают выбранным людям: они
 * откликаются и крутятся как обычно, но вес в базе 0. Хранится в закрытой
 * `random_blocks` (SQL 20261067), читает и пишет только Owner. «Его заказ» —
 * завёл он, он указан как ОС или заказ с его стола ОС (SQL 20261069).
 */
export function RandomBlocksPanel() {
  const { activeWorkspaceId, members } = useWorkspace();
  const [state, setState] = useRandomBlocks(activeWorkspaceId, true);
  const [saving, setSaving] = useState(false);
  const active = useMemo(() => (members ?? []).filter((m) => m.status === "active" && m.uid), [members]);
  const byUid = useMemo(() => new Map(active.map((m) => [m.uid, m])), [active]);
  const techs = useMemo(() => active.filter(worksAsTechnician).sort(byName), [active]);
  const blocks: RandomBlocks = state.status === "ready" ? state.data : {};
  const authors = Object.keys(blocks).sort((a, b) => {
    const ma = byUid.get(a);
    const mb = byUid.get(b);
    return ma && mb ? byName(ma, mb) : a.localeCompare(b);
  });
  const free = useMemo(() => active.filter((m) => issuesOrders(m) && !blocks[m.uid]).sort(byName), [active, blocks]);
  const [draftAuthor, setDraftAuthor] = useState<string | null>(null);

  // Нажатия подряд не теряются: экран меняется сразу, записи идут по очереди,
  // каждая — с последним состоянием. Ошибка — перечитать нельзя, поэтому
  // возвращаем последнее подтверждённое базой.
  const confirmedRef = useRef<RandomBlocks | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  if (state.status === "ready" && confirmedRef.current === null) confirmedRef.current = state.data;

  function write(next: RandomBlocks, done?: string) {
    if (!activeWorkspaceId) return;
    const ws = activeWorkspaceId;
    setState({ status: "ready", data: next });
    pendingRef.current += 1;
    setSaving(true);
    queueRef.current = queueRef.current.then(async () => {
      try {
        confirmedRef.current = await saveRandomBlocks(ws, next);
        if (done) toast.success(done);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Не удалось сохранить запрет");
        if (confirmedRef.current) setState({ status: "ready", data: confirmedRef.current });
      } finally {
        pendingRef.current -= 1;
        if (pendingRef.current === 0) setSaving(false);
      }
    });
  }

  function toggle(author: string, uid: string) {
    const list = blocks[author] ?? [];
    const nextList = list.includes(uid) ? list.filter((u) => u !== uid) : [...list, uid];
    const next = { ...blocks };
    if (nextList.length > 0) next[author] = nextList;
    else delete next[author];
    void write(next);
  }

  function nameOf(uid: string): string {
    const m = byUid.get(uid);
    return m ? displayNameOf(m) : "Нет в команде";
  }

  return (
    <Card data-random-blocks>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <EyeOff className="h-4 w-4 text-primary" />
          Тайные запреты «Фортуны»
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </CardTitle>
        <CardDescription>
          Видите только вы. Люди откликаются и попадают в колесо как обычно, но заказы выбранного человека им не выпадают —
          и те, что завёл он сам, и те, где он указан как ОС. Ручную выдачу запрет не трогает.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {state.status === "loading" && <p className="text-sm text-muted-foreground">Загружаю…</p>}
        {state.status === "missing" && <p className="text-sm text-muted-foreground">Запреты ещё не включены в базе — они появятся после выкладки.</p>}
        {state.status === "error" && <p className="text-sm text-destructive">{state.message}</p>}

        {state.status === "ready" && (
          <>
            {authors.length === 0 && !draftAuthor && (
              <p className="text-sm text-muted-foreground">Запретов нет: заказы выпадают всем по обычным шансам.</p>
            )}
            <ul className="flex flex-col gap-2">
              {[...authors, ...(draftAuthor && !blocks[draftAuthor] ? [draftAuthor] : [])].map((author) => (
                <BlockRow
                  key={author}
                  author={byUid.get(author) ?? null}
                  authorName={nameOf(author)}
                  blocked={blocks[author] ?? []}
                  techs={techs.filter((t) => t.uid !== author)}
                  nameOf={nameOf}
                  memberOf={(uid) => byUid.get(uid) ?? null}
                  disabled={false}
                  onToggle={(uid) => {
                    if (author === draftAuthor) setDraftAuthor(null);
                    toggle(author, uid);
                  }}
                  onRemove={() => {
                    if (author === draftAuthor && !blocks[author]) {
                      setDraftAuthor(null);
                      return;
                    }
                    const next = { ...blocks };
                    delete next[author];
                    void write(next, `Запрет для заказов ${nameOf(author)} снят`);
                  }}
                />
              ))}
            </ul>
            {free.length > 0 && (
              <Select value="" onValueChange={(uid) => setDraftAuthor(uid)}>
                <SelectTrigger className="h-10 w-full sm:w-72" aria-label="Чьи заказы">
                  <Plus className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate text-left text-muted-foreground">
                    <SelectValue placeholder="Новый запрет: чьи заказы" />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {free.map((m) => (
                    <SelectItem key={m.uid} value={m.uid}>
                      {displayNameOf(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function BlockRow({
  author,
  authorName,
  blocked,
  techs,
  nameOf,
  memberOf,
  disabled,
  onToggle,
  onRemove,
}: {
  author: WorkspaceMember | null;
  authorName: string;
  blocked: string[];
  techs: WorkspaceMember[];
  nameOf: (uid: string) => string;
  memberOf: (uid: string) => WorkspaceMember | null;
  disabled: boolean;
  onToggle: (uid: string) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(blocked.length === 0);
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border/70 p-3" data-block-author={author?.uid}>
      <div className="flex min-w-0 items-center gap-2">
        <MemberAvatar id={author?.uid ?? ""} name={author?.name ?? authorName} photoURL={author?.photoURL} className="h-7 w-7 shrink-0" />
        <p className="min-w-0 flex-1 truncate text-[14px]">
          Заказы <span className="font-semibold">{authorName}</span> не выпадают:
        </p>
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          className="shrink-0 rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-60"
        >
          Снять всё
        </button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {blocked.map((uid) => {
          const m = memberOf(uid);
          return (
            <span
              key={uid}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 py-0.5 pl-0.5 pr-1 text-[13px]"
              data-blocked={uid}
            >
              <MemberAvatar id={uid} name={m?.name ?? nameOf(uid)} photoURL={m?.photoURL} className="h-6 w-6" />
              {nameOf(uid)}
              <button
                type="button"
                aria-label={`Убрать ${nameOf(uid)}`}
                disabled={disabled}
                onClick={() => onToggle(uid)}
                className="rounded-full p-1 text-muted-foreground hover:bg-background/60 hover:text-foreground disabled:opacity-60 [@media(pointer:coarse)]:p-2"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          );
        })}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex min-h-8 items-center gap-1 rounded-full border border-dashed border-border px-3 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:min-h-10"
        >
          <Plus className="h-3.5 w-3.5" />
          {open ? "Готово" : blocked.length === 0 ? "Выбрать, кому" : "Изменить"}
        </button>
      </div>
      {open && (
        <div className="grid grid-cols-1 gap-1 border-t border-border/70 pt-2 sm:grid-cols-2" data-block-picker>
          {techs.length === 0 && <p className="p-2 text-sm text-muted-foreground">Нет технарей</p>}
          {techs.map((t) => {
            const on = blocked.includes(t.uid);
            return (
              <button
                key={t.uid}
                type="button"
                disabled={disabled}
                aria-pressed={on}
                onClick={() => onToggle(t.uid)}
                className={cn(
                  "flex min-h-10 w-full items-center gap-2 rounded-md border px-2 text-left text-[13px] transition-colors disabled:opacity-60",
                  on ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-transparent hover:bg-accent"
                )}
              >
                <MemberAvatar id={t.uid} name={t.name} photoURL={t.photoURL} className="h-6 w-6 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{displayNameOf(t)}</span>
                {on && <EyeOff className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </li>
  );
}
