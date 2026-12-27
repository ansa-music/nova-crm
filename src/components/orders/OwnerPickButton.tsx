import { useState } from "react";
import { Check, CircleDot, Loader2, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { AssignCandidate } from "@/hooks/useOrderAssignment";
import { orderRandomPool } from "@/services/orderService";
import { loadRandomPicks, setRandomPick, setRandomPickList, useRandomPicks } from "@/services/randomPickService";
import { orderClaimScope, type WorkOrder } from "@/types";
import { cn } from "@/utils/cn";

interface OwnerPickButtonProps {
  workspaceId: string;
  order: WorkOrder;
  /** Все, кто вообще может получить заказ; считается только при открытом окошке. */
  candidatesOf: () => AssignCandidate[];
  /** Поставить отклик за человека: без него в колесо «откликнувшихся» он не попадёт. */
  onClaim: (who: { uid: string; name: string }) => void;
}

const ROW =
  "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-60 sm:min-h-9";

/**
 * Кому выпадет открытый заказ — только Owner (просьба владельца 27.12.2026).
 * На карточке — маленький кружок без подписи: чужой взгляд на экран ничего не
 * узнает. Файл отдельный и ленивый: остальным он не скачивается. Решает база
 * (SQL 20261077), заказ и ответ броска остаются обычными.
 */
export default function OwnerPickButton({ workspaceId, order, candidatesOf, onClaim }: OwnerPickButtonProps) {
  const { status, data } = useRandomPicks(workspaceId);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === "missing") return null;

  const picked = data.picks[order.id] ?? null;
  const candidates = open ? candidatesOf() : [];
  const inWheel = new Set(orderRandomPool(candidates, orderClaimScope(order)).map((c) => c.uid));
  const people = candidates.filter((c) => data.list.includes(c.uid) || c.uid === picked);
  const showEdit = editing || (status === "ready" && people.length === 0);
  const chosen = candidates.find((c) => c.uid === picked) ?? null;

  async function save(fn: () => Promise<void>) {
    setSaving(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : ((e as { message?: string })?.message ?? "Не сохранилось — попробуйте ещё раз"));
    } finally {
      setSaving(false);
    }
  }

  /** Почему человек сейчас не в колесе; null — он там. */
  function whyOut(c: AssignCandidate): string | null {
    if (inWheel.has(c.uid)) return null;
    if (!c.hasDesk) return "нет стола";
    if (c.absentToday || (c.blockedReason && orderClaimScope(order) !== "all")) return c.blockedReason ?? "сегодня нет";
    return "нет отклика";
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setEditing(false);
        setError(null);
        if (next) void loadRandomPicks(workspaceId);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Кому выпадет"
          data-owner-pick={picked ? "set" : ""}
          className={cn(
            "relative grid h-6 w-6 shrink-0 place-items-center rounded-full transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            picked ? "text-primary" : "text-muted-foreground/45 hover:text-foreground"
          )}
        >
          <CircleDot className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-[min(19rem,calc(100vw-1.5rem))] flex-col overflow-hidden p-0"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border py-1.5 pl-3 pr-1.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{showEdit ? "Из кого выбирать" : "Кому выпадет"}</p>
            <p className="text-[11px] text-muted-foreground">Видите только вы</p>
          </div>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          {showEdit ? (
            people.length > 0 && (
              <Button size="sm" className="h-auto min-h-11 sm:min-h-8" onClick={() => setEditing(false)}>
                Готово
              </Button>
            )
          ) : (
            <button
              type="button"
              aria-label="Изменить список"
              title="Изменить список"
              onClick={() => setEditing(true)}
              className="grid h-11 w-11 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:h-8 sm:w-8"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="max-h-[min(20rem,55dvh)] overflow-y-auto p-1">
          {status === "loading" ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">Загружаю…</p>
          ) : status === "error" ? (
            <button type="button" className={ROW} onClick={() => void loadRandomPicks(workspaceId)}>
              Не загрузилось — повторить
            </button>
          ) : showEdit ? (
            candidates.map((c) => {
              const on = data.list.includes(c.uid);
              return (
                <button
                  key={c.uid}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  disabled={saving}
                  className={ROW}
                  onClick={() => {
                    // Правим список: первое нажатие не должно само закрыть отметки.
                    setEditing(true);
                    void save(() => setRandomPickList(workspaceId, on ? data.list.filter((u) => u !== c.uid) : [...data.list, c.uid]));
                  }}
                >
                  <Face c={c} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
                    {on && <Check className="h-3 w-3" />}
                  </span>
                </button>
              );
            })
          ) : (
            <div role="radiogroup" aria-label="Кому выпадет">
              <button
                type="button"
                role="radio"
                aria-checked={!picked}
                disabled={saving}
                className={ROW}
                onClick={() => picked && void save(() => setRandomPick(workspaceId, order.id, null))}
              >
                <span className="min-w-0 flex-1">Случайно, как обычно</span>
                {!picked && <Check className="h-4 w-4 shrink-0 text-primary" />}
              </button>
              {people.map((c) => (
                <button
                  key={c.uid}
                  type="button"
                  role="radio"
                  aria-checked={picked === c.uid}
                  disabled={saving}
                  className={ROW}
                  onClick={() => picked !== c.uid && void save(() => setRandomPick(workspaceId, order.id, c.uid))}
                >
                  <Face c={c} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">{whyOut(c) ?? "в колесе"}</span>
                  {picked === c.uid && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {!showEdit && status === "ready" && chosen && whyOut(chosen) && (
          <div className="flex flex-col gap-2 border-t border-border px-3 py-2 text-xs text-warning">
            <p>
              {chosen.name}: {whyOut(chosen)}. Пока человека нет в колесе, выпадет кто-то другой.
            </p>
            {whyOut(chosen) === "нет отклика" && (
              <Button size="sm" variant="outline" className="h-auto min-h-11 self-start text-foreground sm:min-h-8" onClick={() => onClaim({ uid: chosen.uid, name: chosen.name })}>
                Поставить отклик
              </Button>
            )}
          </div>
        )}
        {error && <p className="border-t border-border px-3 py-2 text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

function Face({ c }: { c: AssignCandidate }) {
  return <MemberAvatar id={c.uid} name={c.member.name} nickname={c.member.nickname} photoURL={c.member.photoURL} className="h-7 w-7 shrink-0" />;
}
