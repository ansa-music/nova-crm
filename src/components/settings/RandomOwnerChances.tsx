import { useEffect, useMemo, useState } from "react";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { toast } from "@/components/ui/sonner";
import { useWorkspace } from "@/hooks/useWorkspace";
import { saveRandomSettings, useRandomSettings, useServerChances, type DrawPoolEntry } from "@/services/randomService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { RANDOM_PERSONAL_MAX, chancePercents, personalRandomWeight, randomWeightOf, type WorkspaceMember } from "@/types";

export interface ChancePerson {
  uid: string;
  name: string;
  member: WorkspaceMember;
  hasDesk: boolean;
  absentToday: boolean;
  /** Заказов за период. */
  count: number;
  /** Заказов «в работе» сейчас. */
  busy: number;
  /** Столы ведут по Google-таблице, а его цифр в ней нет: `count` / `busy` — средние по пулу, как в броске. */
  noCount: boolean;
  noBusy: boolean;
}

const QUICK_WEIGHTS = [0, 0.5, 1, 2, 5] as const;

const RULE_SHORT: Record<string, string> = {
  fewerOrders: "меньше заказов",
  fewerBusy: "меньше в работе",
  lowerSum: "меньше сумма",
  idle: "давно без заказа",
  newbie: "новичок",
};

function times(n: number): string {
  return `×${String(n).replace(".", ",")}`;
}

/**
 * «Настройки → Рандом» — точечная подкрутка Owner (просьба владельца
 * 10.12.2026: «на «Заказах» — как у тимлидов, подкрутка — в настройках»).
 * Настоящие проценты из базы (`random_chances`, только Owner; та же формула,
 * по которой база крутит, с правилами руководства), ручной вес каждому —
 * ×0 исключить, дальше без потолка, «Сбросить ручные», какие правила
 * сработали. Компонент монтирует только панель Owner.
 */
export function RandomOwnerChances({ people }: { people: ChancePerson[] }) {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const settingsSnap = useRandomSettings(activeWorkspaceId, true, activeWorkspace?.randomSettings);
  const settings = settingsSnap.data;
  const settingsReady = settingsSnap.status === "ready";
  const [busy, setBusy] = useState<string | null>(null);

  // Пул: со столом и на смене — как «Рандом» среди всех, без суммы чека.
  const pool = useMemo(() => people.filter((p) => p.hasDesk && !p.absentToday), [people]);
  const drawPool: DrawPoolEntry[] = useMemo(
    () => pool.map((p) => ({ uid: p.uid, name: p.name, count: p.count, busy: p.busy })),
    [pool]
  );
  const server = useServerChances(activeWorkspaceId, pool.length > 0, drawPool, null);
  const local = useMemo(() => {
    const uids = pool.map((p) => p.uid);
    const counts = new Map(pool.map((p) => [p.uid, p.count]));
    return chancePercents(uids, (uid) => randomWeightOf(uid, settings, counts, uids, null));
  }, [pool, settings]);
  const sorted = useMemo(() => {
    const pct = (uid: string) => (server ? (server.get(uid)?.percent ?? 0) : (local.get(uid) ?? 0));
    return [...pool].sort((a, b) => pct(b.uid) - pct(a.uid) || a.name.localeCompare(b.name, "ru"));
  }, [pool, server, local]);
  const percentOf = (uid: string): number => (server ? (server.get(uid)?.percent ?? 0) : (local.get(uid) ?? 0));
  const outside = useMemo(
    () => people.filter((p) => !p.hasDesk || p.absentToday).sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [people]
  );
  const manualCount = Object.keys(settings.weights ?? {}).length;

  async function writeWeight(uid: string, w: number) {
    if (!activeWorkspaceId || !settingsReady) return;
    const value = Math.round(Math.min(RANDOM_PERSONAL_MAX, Math.max(0, w)) * 100) / 100;
    const weights = { ...(settings.weights ?? {}) };
    if (value === 1) delete weights[uid];
    else weights[uid] = value;
    setBusy(`w:${uid}`);
    try {
      await saveRandomSettings(activeWorkspaceId, { ...settings, weights });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить шанс");
    } finally {
      setBusy(null);
    }
  }

  async function resetManual() {
    if (!activeWorkspaceId || !settingsReady) return;
    const ok = await confirmDialog({
      title: `Сбросить ручные шансы · ${manualCount}?`,
      description: "У всех снова будет обычный шанс ×1. Вернуть прежние числа нельзя — только вписать заново.",
      confirmLabel: "Сбросить",
      destructive: true,
    });
    if (!ok) return;
    setBusy("reset");
    try {
      await saveRandomSettings(activeWorkspaceId, { ...settings, weights: {} });
      toast.success("Ручные шансы сброшены");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось сбросить");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card data-chances-owner>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden />
          Настоящие шансы и ручной вес
        </CardTitle>
        <CardDescription>
          Видите только вы. ×0 — не выпадает, ×1 — обычный шанс, дальше без потолка. Проценты — если крутить среди всех на
          смене, без суммы чека, с правилами руководства.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-1.5">
        {settingsSnap.status === "missing" ? (
          <p className="text-xs text-warning">Шансы ещё не включены в базе — обновите SQL.</p>
        ) : null}
        {manualCount > 0 ? (
          <button
            type="button"
            disabled={busy !== null || !settingsReady}
            onClick={() => void resetManual()}
            className="min-h-8 self-start rounded-md px-2 text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            Сбросить ручные · {manualCount}
          </button>
        ) : null}
        {sorted.length === 0 && outside.length === 0 ? (
          <p className="text-sm text-muted-foreground">Никто не работает за столом.</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-1.5">
            {sorted.map((p) => (
              <OwnerRow
                key={p.uid}
                person={p}
                percent={percentOf(p.uid)}
                weight={personalRandomWeight(settings, p.uid)}
                applied={server?.get(p.uid)?.rules ?? []}
                disabled={!settingsReady || busy !== null}
                saving={busy === `w:${p.uid}`}
                onWeight={(w) => void writeWeight(p.uid, w)}
              />
            ))}
            {/* Не в пуле сегодня (нет стола / выходной) — тоже здесь, приглушённо: вес им ставится заранее. */}
            {outside.map((p) => (
              <OwnerRow
                key={p.uid}
                person={p}
                percent={null}
                off={!p.hasDesk ? "нет стола" : "сегодня нет"}
                weight={personalRandomWeight(settings, p.uid)}
                applied={[]}
                disabled={!settingsReady || busy !== null}
                saving={busy === `w:${p.uid}`}
                onWeight={(w) => void writeWeight(p.uid, w)}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function OwnerRow({
  person,
  percent,
  off,
  weight,
  applied,
  disabled,
  saving,
  onWeight,
}: {
  person: ChancePerson;
  /** null — не в пуле сегодня (см. `off`). */
  percent: number | null;
  off?: string;
  weight: number;
  applied: string[];
  disabled: boolean;
  saving: boolean;
  onWeight: (w: number) => void;
}) {
  const [text, setText] = useState(String(weight).replace(".", ","));
  useEffect(() => setText(String(weight).replace(".", ",")), [weight]);
  const commit = () => {
    // Пустое поле — «передумал», а не ноль: Number("") = 0 молча исключал
    // человека из «Фортуны». Ноль ставят цифрой или чипом ×0.
    if (!text.trim()) {
      setText(String(weight).replace(".", ","));
      return;
    }
    const n = Number(text.replace(",", ".").trim());
    if (!Number.isFinite(n) || n < 0) {
      setText(String(weight).replace(".", ","));
      toast.error("Вес — число от 0");
      return;
    }
    if (n !== weight) onWeight(n);
  };
  return (
    <li
      className={cn("flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/70 p-2", off && "opacity-60")}
      data-chance-row={person.uid}
      data-chance-off={off ? "" : undefined}
    >
      <div className="flex min-w-0 items-center gap-2">
        <MemberAvatar
          id={person.uid}
          name={person.member.name}
          nickname={person.member.nickname}
          photoURL={person.member.photoURL}
          className="h-7 w-7 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{person.name}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {off ? `${off} · ` : ""}
            {person.noBusy ? "нет данных за период" : `за период ${person.noCount ? "нет данных" : person.count} · в работе ${person.busy}`}
            {applied.length > 0 ? ` · ${applied.map((r) => RULE_SHORT[r] ?? r).join(", ")}` : ""}
          </p>
        </div>
        <span
          className={cn("shrink-0 font-mono text-[14px] tabular-nums", weight === 0 ? "text-destructive" : "text-primary")}
          data-chance-percent
        >
          {percent == null ? "—" : `${String(percent).replace(".", ",")} %`}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {QUICK_WEIGHTS.map((w) => (
          <button
            key={w}
            type="button"
            disabled={disabled}
            aria-pressed={weight === w}
            onClick={() => onWeight(w)}
            className={cn(
              "min-h-8 min-w-9 rounded-md border px-1.5 font-mono text-[12px] transition-colors disabled:opacity-60 [@media(pointer:coarse)]:min-h-10",
              weight === w
                ? w === 0
                  ? "border-destructive/40 bg-destructive/10 text-destructive"
                  : "border-primary/40 bg-primary/12 text-primary"
                : "border-border hover:bg-accent"
            )}
          >
            {times(w)}
          </button>
        ))}
        <span className="ml-1 text-[12px] text-muted-foreground">×</span>
        <Input
          value={text}
          inputMode="decimal"
          disabled={disabled}
          aria-label={`Вес ${person.name}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="h-8 w-20 font-mono text-[12px] [@media(pointer:coarse)]:h-10"
        />
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
      </div>
    </li>
  );
}
