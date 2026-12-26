export type Values = (number | null)[];

export function average(values: Values) {
  if (values.length !== 5 || values.some(n => n == null)) return null;
  return values.reduce<number>((sum, n) => sum + (n ?? 0), 0) / values.length;
}

export function rating(values: Values, answers: number, mostAnswers: number) {
  const mean = average(values);
  if (mean == null || answers <= 0 || mostAnswers <= 0) return null;
  return Math.round((0.95 * mean + 5 * answers / mostAnswers) * 10) / 10;
}

export function scoreLabel(score: number | null) {
  return score == null ? "—" : score.toLocaleString("ru-RU", {maximumFractionDigits: 1});
}
