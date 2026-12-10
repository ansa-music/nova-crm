/**
 * Правила-параметры шансов «Рандома» (SQL 20261062, таблица `random_rules`).
 *
 * Их ставят Owner, Тимлид и Тимлид+ — панель «Шансы» на «Заказах». В
 * правилах нет ни людей, ни весов, ни процентов: только какие правила
 * включены и с какой силой. Ручные веса Owner лежат отдельно
 * (`random_settings`, только Owner) и правилами не перекрываются: ×0 Owner
 * никакое правило не оживит.
 *
 * Считает база (`random_weigh`); суммы и «давно не получал» база берёт сама
 * из выданных заказов — клиент их не присылает.
 */
export interface RandomRules {
  /** Меньше всех заказов за период — шанс ×N. */
  fewerOrders?: number;
  /** Меньше всех заказов «в работе» — шанс ×N. */
  fewerBusy?: number;
  /** Не получал заказ 3+ дня (или ни разу) — шанс ×N. */
  idle?: number;
  /** Новичок (меньше 3 выданных заказов) — шанс ×N. */
  newbie?: number;
  /** Меньше всех сумма выданных за 30 дней — +N процентных пунктов. */
  lowerSum?: number;
}

export type RandomRuleKey = keyof RandomRules;

export interface RandomRuleSpec {
  key: RandomRuleKey;
  title: string;
  hint: string;
  /** Варианты силы правила (первый — по умолчанию при включении). */
  steps: readonly number[];
  /** «×1,5» или «+1 %». */
  format: (v: number) => string;
}

const times = (v: number) => `×${String(v).replace(".", ",")}`;
const plus = (v: number) => `+${String(v).replace(".", ",")} %`;

export const RANDOM_RULES: readonly RandomRuleSpec[] = [
  { key: "fewerOrders", title: "Меньше заказов за период", hint: "у кого меньше всех заказов в этом периоде", steps: [1.5, 1.25, 2], format: times },
  { key: "fewerBusy", title: "Меньше заказов в работе", hint: "у кого сейчас меньше всех заказов «в работе»", steps: [1.5, 1.25, 2], format: times },
  { key: "lowerSum", title: "Меньше сумма за 30 дней", hint: "у кого меньше всех сумма выданных заказов", steps: [1, 3, 5, 10], format: plus },
  { key: "idle", title: "Давно не получал заказ", hint: "3 дня и больше без выданного заказа", steps: [1.5, 1.25, 2], format: times },
  { key: "newbie", title: "Новичок", hint: "меньше 3 выданных заказов за всё время", steps: [1.5, 1.25, 2], format: times },
];

const MULT_KEYS: readonly RandomRuleKey[] = ["fewerOrders", "fewerBusy", "idle", "newbie"];

/** Та же чистка, что `random_rules_clean` в базе: множители 1…5, пункты 0…25. */
export function sanitizeRandomRules(input: unknown): RandomRules {
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const out: RandomRules = {};
  for (const key of MULT_KEYS) {
    const v = src[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const n = Math.round(Math.min(5, Math.max(1, v)) * 100) / 100;
    if (n > 1) out[key] = n;
  }
  const s = src.lowerSum;
  if (typeof s === "number" && Number.isFinite(s)) {
    const n = Math.round(Math.min(25, Math.max(0, s)) * 100) / 100;
    if (n > 0) out.lowerSum = n;
  }
  return out;
}

export function randomRulesKey(rules: RandomRules): string {
  const clean = sanitizeRandomRules(rules);
  return JSON.stringify(RANDOM_RULES.map((r) => clean[r.key] ?? 0));
}

export interface RandomRulesPreset {
  id: string;
  label: string;
  rules: RandomRules;
}

/** Быстрые пресеты панели. «Ровно всем» — без правил (настройки Owner остаются). */
export const RANDOM_RULE_PRESETS: readonly RandomRulesPreset[] = [
  { id: "equal", label: "Ровно всем", rules: {} },
  { id: "fewer", label: "Меньше заказов ×1,5", rules: { fewerOrders: 1.5 } },
  { id: "sum", label: "Меньше сумма +1 %", rules: { lowerSum: 1 } },
  { id: "idle", label: "Кто давно без заказа ×1,5", rules: { idle: 1.5 } },
];
