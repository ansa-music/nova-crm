import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Dices, Loader2, SlidersHorizontal } from "lucide-react";
import { Link } from "react-router";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { toast } from "@/components/ui/sonner";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  saveRandomRules,
  saveRandomSettings,
  useRandomRules,
  useRandomSettings,
  useServerChances,
  type DrawPoolEntry,
} from "@/services/randomService";
import { cn } from "@/utils/cn";
import {
  RANDOM_PERSONAL_MAX,
  RANDOM_RULES,
  RANDOM_RULE_PRESETS,
  chancePercents,
  personalRandomWeight,
  randomRulesKey,
  randomWeightOf,
  sanitizeRandomRules,
  type RandomRuleKey,
  type RandomRules,
} from "@/types";
import type { ChancePerson } from "./types";

const OPEN_KEY = "nova:chances-panel";
const QUICK_WEIGHTS = [0, 0.5, 1, 2, 5] as const;

function times(n: number): string {
  return `×${String(n).replace(".", ",")}`;
}

const RULE_SHORT: Record<string, string> = {
  fewerOrders: "меньше заказов",
  fewerBusy: "меньше в работе",
  lowerSum: "меньше сумма",
  idle: "давно без заказа",
  newbie: "новичок",
};

/** Открыта ли панель: запомненное или «на телефоне свёрнута, на компьютере открыта». */
function initialOpen(): boolean {
  try {
    const saved = localStorage.getItem(OPEN_KEY);
    if (saved === "1") return true;
    if (saved === "0") return false;
  } catch {
    /* приватный режим */
  }
  return typeof window !== "undefined" && window.matchMedia?.("(min-width: 768px)").matches;
}

/**
 * Панель «Шансы» на «Заказах» (просьба владельца 10.12.2026).
 *
 * - Owner: настоящие проценты (из базы `random_chances` — та же формула, по
 *   которой база крутит, с правилами), ручной вес каждому (0 = исключить,
 *   без потолка), правила и пресеты. Пороги чека — «Настройки → Рандом».
 * - Тимлид / Тимлид+: ТОЛЬКО переключатели правил и пресеты. Ни людей, ни
 *   процентов, ни весов: страница им их и не передаёт, а база не отдаёт.
 * - Остальные: панели нет (`chanceRole = null`).
 */
export function ChancesPanel({ role, people }: { role: "owner" | "lead"; people: ChancePerson[] }) {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const owner = role === "owner";
  const [open, setOpen] = useState(initialOpen);
  const rulesSnap = useRandomRules(activeWorkspaceId, true);
  // Ручные веса Owner — только у Owner (у руководства хук не делает запроса).
  const settingsSnap = useRandomSettings(activeWorkspaceId, owner, activeWorkspace?.randomSettings);
  const [busy, setBusy] = useState<string | null>(null);

  const rules = rulesSnap.data;
  const rulesReady = rulesSnap.status === "ready";
  const settings = settingsSnap.data;
  const settingsReady = settingsSnap.status === "ready";

  // Пул Owner: со столом и на смене — как «Рандом» среди всех.
  const pool = useMemo(() => (owner ? people.filter((p) => p.hasDesk && !p.absentToday) : []), [owner, people]);
  const drawPool: DrawPoolEntry[] = useMemo(
    () => pool.map((p) => ({ uid: p.uid, name: p.name, count: p.count, busy: p.busy })),
    [pool]
  );
  const server = useServerChances(activeWorkspaceId, owner && pool.length > 0, drawPool, null);
  const local = useMemo(() => {
    if (!owner) return null;
    const uids = pool.map((p) => p.uid);
    const counts = new Map(pool.map((p) => [p.uid, p.count]));
    return chancePercents(uids, (uid) => randomWeightOf(uid, settings, counts, uids, null));
  }, [owner, pool, settings]);
  const percentOf = (uid: string): number => (server ? (server.get(uid)?.percent ?? 0) : (local?.get(uid) ?? 0));
  const sorted = useMemo(
    () => [...pool].sort((a, b) => percentOf(b.uid) - percentOf(a.uid) || a.name.localeCompare(b.name, "ru")),
    // percentOf читает server/local
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, server, local]
  );
  const outside = owner ? people.filter((p) => !p.hasDesk || p.absentToday) : [];
  const manualCount = owner ? Object.keys(settings.weights ?? {}).length : 0;
  const activeRules = RANDOM_RULES.filter((r) => rules[r.key] != null).length;

  function toggleOpen() {
    setOpen((v) => {
      try {
        localStorage.setItem(OPEN_KEY, v ? "0" : "1");
      } catch {
        /* ничего */
      }
      return !v;
    });
  }

  async function writeRules(next: RandomRules, key: string) {
    if (!activeWorkspaceId) return;
    setBusy(key);
    try {
      await saveRandomRules(activeWorkspaceId, next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить правила");
    } finally {
      setBusy(null);
    }
  }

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

  const rulesKey = randomRulesKey(rules);
  const missing = rulesSnap.status === "missing";

  return (
    <section
      className="ob-chances mb-4 min-w-0 rounded-xl border border-border bg-card"
      aria-label="Шансы «Рандома»"
      data-chances-role={role}
    >
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        className="flex min-h-11 w-full min-w-0 items-center gap-2 px-3 py-2 text-left"
      >
        <Dices className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">Шансы «Рандома»</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {activeRules > 0 ? `правил: ${activeRules}` : "ровно всем"}
          {owner && manualCount > 0 ? ` · вручную: ${manualCount}` : ""}
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open ? (
        <div className={cn("grid min-w-0 gap-4 border-t border-border/70 p-3", owner && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]")}>
          {/* Правила — у Owner и руководства одинаковые. */}
          <div className="flex min-w-0 flex-col gap-2" data-chances-rules>
            <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Пресеты">
              {RANDOM_RULE_PRESETS.map((p) => {
                const on = randomRulesKey(p.rules) === rulesKey;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!rulesReady || busy !== null}
                    aria-pressed={on}
                    onClick={() => void writeRules(p.rules, `preset:${p.id}`)}
                    className={cn(
                      "min-h-9 rounded-lg border px-2.5 text-[12.5px] transition-colors disabled:opacity-60 [@media(pointer:coarse)]:min-h-11",
                      on ? "border-primary/40 bg-primary/12 text-primary" : "border-border hover:bg-accent"
                    )}
                  >
                    {busy === `preset:${p.id}` ? <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> : null}
                    {p.label}
                  </button>
                );
              })}
            </div>
            {missing ? (
              <p className="text-xs text-warning">Правила шансов ещё не включены в базе — обновите SQL.</p>
            ) : rulesSnap.status === "error" ? (
              <p className="text-xs text-destructive">Правила не прочитались — обновите страницу.</p>
            ) : null}
            <ul className="flex min-w-0 flex-col divide-y divide-border/60">
              {RANDOM_RULES.map((spec) => {
                const value = rules[spec.key];
                const on = value != null;
                const set = (v: number | null) => {
                  const next: RandomRules = { ...rules };
                  if (v == null) delete next[spec.key as RandomRuleKey];
                  else next[spec.key as RandomRuleKey] = v;
                  void writeRules(sanitizeRandomRules(next), `rule:${spec.key}`);
                };
                return (
                  <li key={spec.key} className="flex min-w-0 flex-col gap-1.5 py-2" data-chances-rule={spec.key}>
                    <label className="flex min-w-0 items-center gap-2.5">
                      <Switch
                        checked={on}
                        disabled={!rulesReady || busy !== null}
                        onCheckedChange={(checked) => set(checked ? spec.steps[0] : null)}
                        aria-label={spec.title}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{spec.title}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">{spec.hint}</span>
                      </span>
                      {busy === `rule:${spec.key}` ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : null}
                    </label>
                    {on ? (
                      <div className="flex flex-wrap gap-1 pl-11" role="radiogroup" aria-label={`Сила: ${spec.title}`}>
                        {[...spec.steps].sort((a, b) => a - b).map((step) => (
                          <button
                            key={step}
                            type="button"
                            role="radio"
                            aria-checked={value === step}
                            disabled={busy !== null}
                            onClick={() => set(step)}
                            className={cn(
                              "min-h-8 rounded-md border px-2 font-mono text-[12px] transition-colors [@media(pointer:coarse)]:min-h-10",
                              value === step ? "border-primary/40 bg-primary/12 text-primary" : "border-border hover:bg-accent"
                            )}
                          >
                            {spec.format(step)}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p className="text-[11.5px] text-muted-foreground">
              Правила действуют на «Рандом» у всех, кто выдаёт. Колесо у всех ровное — победителя выбирает база.
            </p>
          </div>

          {/* Только Owner: проценты и ручные веса. Руководству этот блок не строится. */}
          {owner ? (
            <div className="flex min-w-0 flex-col gap-2" data-chances-owner>
              <div className="flex min-w-0 items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  Настоящие шансы · видите только вы
                </span>
                {manualCount > 0 ? (
                  <button
                    type="button"
                    disabled={busy !== null || !settingsReady}
                    onClick={() => void resetManual()}
                    className="min-h-8 shrink-0 rounded-md px-2 text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    Сбросить ручные
                  </button>
                ) : null}
              </div>
              {settingsSnap.status === "missing" ? (
                <p className="text-xs text-warning">Шансы ещё не включены в базе — обновите SQL.</p>
              ) : null}
              {sorted.length === 0 ? (
                <p className="text-sm text-muted-foreground">Сегодня на смене со столом никого.</p>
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
                </ul>
              )}
              {outside.length > 0 ? (
                <p className="text-[11.5px] text-muted-foreground">
                  Не в пуле сегодня: {outside.map((p) => p.name).join(", ")}
                </p>
              ) : null}
              <p className="text-[11.5px] text-muted-foreground">
                Проценты — если крутить среди всех на смене, без суммы чека. Пороги чека и коэффициент —{" "}
                <Link to="/settings?tab=random" className="underline underline-offset-2">
                  Настройки → Рандом
                </Link>
                .
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function OwnerRow({
  person,
  percent,
  weight,
  applied,
  disabled,
  saving,
  onWeight,
}: {
  person: ChancePerson;
  percent: number;
  weight: number;
  applied: string[];
  disabled: boolean;
  saving: boolean;
  onWeight: (w: number) => void;
}) {
  const [text, setText] = useState(String(weight).replace(".", ","));
  useEffect(() => setText(String(weight).replace(".", ",")), [weight]);
  const commit = () => {
    const n = Number(text.replace(",", ".").trim());
    if (!Number.isFinite(n) || n < 0) {
      setText(String(weight).replace(".", ","));
      toast.error("Вес — число от 0");
      return;
    }
    if (n !== weight) onWeight(n);
  };
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/70 p-2" data-chance-row={person.uid}>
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
            за период {person.count} · в работе {person.busy}
            {applied.length > 0 ? ` · ${applied.map((r) => RULE_SHORT[r] ?? r).join(", ")}` : ""}
          </p>
        </div>
        <span
          className={cn("shrink-0 font-mono text-[14px] tabular-nums", weight === 0 ? "text-destructive" : "text-primary")}
          data-chance-percent
        >
          {String(percent).replace(".", ",")} %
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
