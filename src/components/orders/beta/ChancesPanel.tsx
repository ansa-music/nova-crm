import { useState } from "react";
import { Dices, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { useWorkspace } from "@/hooks/useWorkspace";
import { saveRandomRules, useRandomRules } from "@/services/randomService";
import { cn } from "@/utils/cn";
import { RANDOM_RULES, RANDOM_RULE_PRESETS, randomRulesKey, sanitizeRandomRules, type RandomRuleKey, type RandomRules } from "@/types";

/**
 * Правила-параметры шансов «Рандома» (SQL 20261062, `random_rules`): пресеты и
 * переключатели. Ни людей, ни процентов, ни весов — это видят и правят
 * Owner, Тимлид, Тимлид+. Используется в кнопке на «Заказах» и в
 * «Настройках → Рандом».
 */
export function ChanceRulesEditor({ compact = false }: { compact?: boolean }) {
  const { activeWorkspaceId } = useWorkspace();
  const rulesSnap = useRandomRules(activeWorkspaceId, true);
  const [busy, setBusy] = useState<string | null>(null);
  const rules = rulesSnap.data;
  const rulesReady = rulesSnap.status === "ready";
  const rulesKey = randomRulesKey(rules);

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

  return (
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
                "min-h-8 rounded-lg border px-2.5 text-[12.5px] transition-colors disabled:opacity-60 [@media(pointer:coarse)]:min-h-11",
                on ? "border-primary/40 bg-primary/12 text-primary" : "border-border hover:bg-accent"
              )}
            >
              {busy === `preset:${p.id}` ? <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> : null}
              {p.label}
            </button>
          );
        })}
      </div>
      {rulesSnap.status === "missing" ? (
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
            <li key={spec.key} className={cn("flex min-w-0 flex-col gap-1.5", compact ? "py-1.5" : "py-2")} data-chances-rule={spec.key}>
              <label className="flex min-w-0 items-center gap-2.5">
                <Switch
                  checked={on}
                  disabled={!rulesReady || busy !== null}
                  onCheckedChange={(checked) => set(checked ? spec.steps[0] : null)}
                  aria-label={spec.title}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{spec.title}</span>
                  {compact ? null : <span className="block truncate text-[11.5px] text-muted-foreground">{spec.hint}</span>}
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
                        "min-h-7 rounded-md border px-2 font-mono text-[12px] transition-colors [@media(pointer:coarse)]:min-h-10",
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
    </div>
  );
}

/**
 * Кнопка «Шансы» на «Заказах» (просьба владельца 10.12.2026: «панель не
 * должна мешать»): маленькая круглая кнопка у левого нижнего края списка
 * (справа — «Наверх»), по нажатию — окошко с правилами; на телефоне — лист
 * снизу. Свёрнуто всегда. Owner здесь видит ТО ЖЕ, что руководство: только
 * правила, без процентов и весов — и никаких запросов шансов с этого экрана.
 * Точечная подкрутка Owner — «Настройки → Рандом».
 */
export function ChancesCornerButton() {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const { activeWorkspaceId } = useWorkspace();
  // Индикатор «правила включены» — та же подписка, что у редактора (общий кэш).
  const rulesSnap = useRandomRules(activeWorkspaceId, true);
  const active = RANDOM_RULES.some((r) => rulesSnap.data[r.key] != null);

  const trigger = (
    <button
      type="button"
      aria-label="Шансы «Фортуны»"
      title="Шансы «Фортуны»"
      data-chances-button
      onClick={mobile ? () => setOpen(true) : undefined}
      className={cn(
        "pointer-events-auto relative flex h-11 w-11 items-center justify-center rounded-full border border-border bg-popover text-foreground hover:text-primary",
        open && "text-primary"
      )}
    >
      <Dices className="h-5 w-5" aria-hidden />
      {active ? <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden /> : null}
    </button>
  );

  return (
    <div className="pointer-events-none sticky bottom-4 z-10 h-0" data-chances-corner>
      <div className="absolute bottom-0 left-0">
        {mobile ? (
          <>
            {trigger}
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetContent side="bottom" className="flex flex-col gap-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <SheetTitle className="text-base">Шансы «Фортуны»</SheetTitle>
                <SheetDescription className="sr-only">Правила шансов для всех, кто выдаёт</SheetDescription>
                <div className="min-h-0 overflow-y-auto">
                  <ChanceRulesEditor compact />
                </div>
              </SheetContent>
            </Sheet>
          </>
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent side="top" align="start" className="w-[340px] max-w-[calc(100vw-2rem)] p-3">
              <p className="mb-2 text-[13px] font-medium">Шансы «Фортуны»</p>
              <ChanceRulesEditor compact />
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}
