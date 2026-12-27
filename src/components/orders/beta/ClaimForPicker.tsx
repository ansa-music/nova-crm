import { useMemo, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { cn } from "@/utils/cn";
import type { AssignCandidate } from "@/hooks/useOrderAssignment";

type Group = { key: "shift" | "absent" | "busy"; title: string; items: AssignCandidate[] };

function norm(s: string | null | undefined): string {
  return (s ?? "").toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
}

/**
 * «+ за технаря» — руководство (Owner / Тимлид / Тимлид+) ставит отклик за
 * человека. Только вид: список тот же (`notClaimedCandidates`), действие то же
 * (`claimFor` → `setOrderClaimFor`), без стола — выключен, как в прежнем меню.
 * Поиск по нику и группы «на смене / сегодня нет / занят» — чтобы найти
 * человека в 1–2 касания.
 */
export function ClaimForPicker({
  candidates,
  onPick,
  disabled,
  studio,
  compact = false,
}: {
  candidates: AssignCandidate[];
  onPick: (who: { uid: string; name: string }) => void;
  disabled?: boolean;
  studio: boolean;
  /** На карточке — маленькая кнопка «+», в панели — с подписью. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const who = studio ? "менеджера" : "технаря";

  const groups = useMemo<Group[]>(() => {
    const needle = norm(q);
    const hit = (c: AssignCandidate) =>
      !needle || [c.name, c.member.name, c.member.nickname, c.deskName].some((v) => norm(v).includes(needle));
    const list = candidates.filter(hit);
    const byName = (a: AssignCandidate, b: AssignCandidate) =>
      Number(b.hasDesk) - Number(a.hasDesk) || a.name.localeCompare(b.name, "ru");
    const shift = list.filter((c) => !c.absentToday && !c.blockedReason).sort(byName);
    const absent = list.filter((c) => c.absentToday).sort(byName);
    const busy = list.filter((c) => !c.absentToday && c.blockedReason).sort(byName);
    return [
      { key: "shift" as const, title: "На смене", items: shift },
      { key: "absent" as const, title: "Сегодня нет", items: absent },
      { key: "busy" as const, title: "Занят", items: busy },
    ].filter((g) => g.items.length > 0);
  }, [candidates, q]);

  const firstEnabled = groups.flatMap((g) => g.items).find((c) => c.hasDesk) ?? null;

  const pick = (c: AssignCandidate) => {
    if (!c.hasDesk) return;
    setOpen(false);
    setQ("");
    onPick({ uid: c.uid, name: c.name });
  };

  if (candidates.length === 0) return null;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        {compact ? (
          <button
            type="button"
            disabled={disabled}
            title={`Отклик за ${who}`}
            aria-label={`Отклик за ${who}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary disabled:opacity-50 sm:h-7 sm:w-7"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            disabled={disabled}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed border-border px-3 text-[12.5px] font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary disabled:opacity-50 sm:min-h-8"
          >
            <Plus className="h-3.5 w-3.5" /> за {who}
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-1 overflow-hidden p-0"
        onOpenAutoFocus={(e) => {
          // На таче не поднимаем клавиатуру сразу — список и так виден целиком.
          if (window.matchMedia?.("(pointer: coarse)").matches) {
            e.preventDefault();
            return;
          }
          e.preventDefault();
          inputRef.current?.focus();
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && firstEnabled) {
                e.preventDefault();
                pick(firstEnabled);
              }
            }}
            placeholder="Поиск по нику"
            aria-label={`Найти ${who}`}
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:h-9 sm:text-sm"
          />
        </div>
        <div className="max-h-[min(22rem,60dvh)] overflow-y-auto overflow-x-hidden px-1 pb-1.5" role="listbox" aria-label={`Отклик за ${who}`}>
          {groups.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">Никого не нашли</p>
          ) : (
            groups.map((g) => (
              <div key={g.key} className="pt-1.5">
                <p className="px-2 pb-1 text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                  {g.title} · {g.items.length}
                </p>
                {g.items.map((c) => (
                  <button
                    key={c.uid}
                    type="button"
                    role="option"
                    aria-selected={false}
                    disabled={!c.hasDesk}
                    onClick={() => pick(c)}
                    className={cn(
                      "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors sm:min-h-9",
                      c.hasDesk ? "hover:bg-accent focus-visible:bg-accent focus-visible:outline-none" : "cursor-not-allowed opacity-50",
                      firstEnabled?.uid === c.uid && q ? "bg-accent/60" : ""
                    )}
                  >
                    <MemberAvatar id={c.uid} name={c.member.name} nickname={c.member.nickname} photoURL={c.member.photoURL} className="h-7 w-7 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    {(!c.hasDesk || (g.key !== "shift" && c.blockedReason)) && (
                      <span className="max-w-[45%] shrink-0 truncate text-[10.5px] text-muted-foreground">
                        {!c.hasDesk ? "нет стола" : c.blockedReason}
                      </span>
                    )}
                    {c.hasDesk && !(g.key !== "shift" && c.blockedReason) && c.loadUnknown && (
                      <span className="shrink-0 text-[10.5px] text-muted-foreground">нет данных</span>
                    )}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
