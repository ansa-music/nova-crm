import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/EmptyState";
import { pageChipClass } from "@/components/common/PageHeader";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { assignSheetName, fetchSheetNames, sheetNameErrorText } from "@/services/deskOriginalService";
import { memberHasRole, type WorkspaceMember } from "@/types";
import { cn } from "@/utils/cn";
import { type DeskOriginalKind, type SheetName } from "@/utils/deskOriginal";
import { formatCount } from "@/utils/format";
import { personLabel, worksAsTechnician } from "@/utils/peopleDesks";
import { matchesPersonQuery } from "@/utils/weekTemplate";

const AUTO = "auto";
const NOBODY = "nobody";

/**
 * «Кто есть кто в таблице» — руководство один раз говорит, чьё имя из
 * Google-таблицы. Совпавшие с ником имена связаны сами; здесь — остальные
 * («Уми» в таблице, «Умишка» в Nova). В саму таблицу ничего не пишется.
 */
export function SheetNamesDialog({
  workspaceId,
  kind,
  open,
  onOpenChange,
  members,
  deskUid,
  deskMatched,
  onChanged,
}: {
  workspaceId: string;
  kind: DeskOriginalKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: WorkspaceMember[];
  /** Чей стол открыт — ему имя ставится одной кнопкой. */
  deskUid: string | null;
  deskMatched: boolean;
  onChanged: () => void;
}) {
  const [names, setNames] = useState<SheetName[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyFree, setOnlyFree] = useState(true);

  const read = useCallback(async () => {
    setError(null);
    try {
      const next = await fetchSheetNames(workspaceId, kind);
      setNames(next);
      return next;
    } catch (e) {
      setError(sheetNameErrorText(e, "Не удалось прочитать имена. Проверьте связь и попробуйте ещё раз."));
      return null;
    }
  }, [workspaceId, kind]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setNames(null);
    let live = true;
    void read().then((list) => {
      // Все имена уже связаны — фильтр «без человека» показал бы пустоту.
      if (live && list) setOnlyFree(list.some((n) => !n.uid && !n.set));
    });
    return () => {
      live = false;
    };
  }, [open, read]);

  const people = useMemo(
    () =>
      members
        .filter((m) => m.uid && (kind === "os" ? memberHasRole(m, "os") : worksAsTechnician(m)))
        .map((m) => ({ uid: m.uid as string, label: personLabel(m) }))
        .sort((a, b) => a.label.localeCompare(b.label, "ru")),
    [members, kind]
  );
  const labelOf = (uid: string) => {
    const m = members.find((x) => x.uid === uid);
    return m ? personLabel(m) : "человека уже нет в команде";
  };
  const deskPerson = deskUid && !deskMatched ? labelOf(deskUid) : null;
  const free = (names ?? []).filter((n) => !n.uid && !n.set).length;
  // Ищут имя — ищем среди всех: «Такого имени нет» про уже связанное было бы неправдой.
  const shown = (names ?? []).filter(
    (n) => (!onlyFree || query.trim() !== "" || (!n.uid && !n.set)) && matchesPersonQuery(query, [n.name, n.uid ? labelOf(n.uid) : null])
  );

  const assign = async (item: SheetName, uid: string | null) => {
    setBusy(item.name);
    try {
      await assignSheetName(workspaceId, kind, item.name, uid);
      await read();
      onChanged();
      toast.success(uid ? `«${item.name}» — это ${labelOf(uid)}` : uid === "" ? `«${item.name}» — ничьё имя` : `«${item.name}» — снова по нику`);
    } catch (e) {
      toast.error(sheetNameErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col gap-3 overflow-hidden p-4 sm:p-6" data-sheet-names>
        <DialogHeader>
          <DialogTitle>{kind === "os" ? "Кто есть кто: ОС в таблице" : "Кто есть кто: технари в таблице"}</DialogTitle>
          <DialogDescription>
            Имя совпало с ником — связано само. Остальным выберите человека один раз. Сама таблица не меняется.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <Alert
            tone="error"
            title="Имена не загрузились"
            action={
              <Button size="sm" variant="outline" onClick={() => void read()}>
                Повторить
              </Button>
            }
          >
            {error}
          </Alert>
        )}
        {names && names.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти имя" aria-label="Найти имя" className="min-w-40 flex-1" />
            <button type="button" className={pageChipClass(onlyFree)} aria-pressed={onlyFree} onClick={() => setOnlyFree(true)}>
              Без человека <span className="tabular-nums opacity-60">{free}</span>
            </button>
            <button type="button" className={pageChipClass(!onlyFree)} aria-pressed={!onlyFree} onClick={() => setOnlyFree(false)}>
              Все <span className="tabular-nums opacity-60">{names.length}</span>
            </button>
          </div>
        )}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {names === null && !error ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 rounded-lg" />
              ))}
            </div>
          ) : names && shown.length === 0 ? (
            <EmptyState
              title={
                names.length === 0
                  ? "В таблице пока нет имён"
                  : query.trim()
                    ? "Такого имени нет"
                    : "Все имена связаны"
              }
              description={names.length === 0 ? "Имена появятся, когда таблица передаст листы с этим столбцом." : undefined}
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border/60">
              {shown.map((item) => {
                const value = item.set ? (item.uid ?? NOBODY) : AUTO;
                const known = !item.uid || people.some((p) => p.uid === item.uid);
                return (
                  <li key={item.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5" data-sheet-name={item.name}>
                    <div className="min-w-0 flex-1 basis-36">
                      <p className="truncate text-sm font-medium">{item.name}</p>
                      <p className="text-xs text-muted-foreground">{formatCount(item.n, ["строка", "строки", "строк"])}</p>
                    </div>
                    {deskPerson && deskUid && !item.uid && !item.set && (
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void assign(item, deskUid)}>
                        Это {deskPerson}
                      </Button>
                    )}
                    <Select
                      value={value}
                      disabled={busy !== null}
                      onValueChange={(v) => {
                        if (v !== value) void assign(item, v === AUTO ? null : v === NOBODY ? "" : v);
                      }}
                    >
                      <SelectTrigger
                        className={cn("h-9 w-52 max-sm:w-full [@media(pointer:coarse)]:h-11", !item.uid && !item.set && "text-muted-foreground")}
                        aria-label={`Чьё имя «${item.name}»`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={AUTO}>{!item.set && item.uid ? `${labelOf(item.uid)} — по нику` : item.set ? "По нику" : "Не выбрано"}</SelectItem>
                        <SelectItem value={NOBODY}>Ничьё</SelectItem>
                        {item.set && item.uid && !known && <SelectItem value={item.uid}>{labelOf(item.uid)}</SelectItem>}
                        {people.map((p) => (
                          <SelectItem key={p.uid} value={p.uid}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
