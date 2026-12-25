import { faceName, numbersText, type SceneFace, type TaskChanges } from "@/utils/taskScenes";

/** «сцены 2–4 и раздел «Подготовка»»: номер — из заголовка, как его видит стажёр. */
function many(list: readonly number[], faces: readonly SceneFace[], one: string, more: string): string {
  const seen = list.map((n) => faces[n - 1]).filter(Boolean);
  const nums = [...new Set(seen.flatMap((f) => (f.num === null ? [] : [f.num])))].sort((a, b) => a - b);
  const parts = seen.filter((f) => f.num === null).map((f) => (f.title ? `раздел ${faceName(f)}` : "раздел без названия"));
  const all = [...(nums.length ? [`${nums.length > 1 ? more : one} ${numbersText(nums)}`] : []), ...parts];
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} и ${all[all.length - 1]}` : (all[0] ?? one);
}
const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Что изменилось — короткими фразами; `faces` — сцены нового текста. Пусто — ничего. */
export function changeWords(c: TaskChanges, again: readonly number[], hint: boolean, faces: readonly SceneFace[]): string {
  const edited = c.edited.filter((n) => !again.includes(n));
  const out: string[] = [];
  if (again.length) out.push(`${upFirst(many(again, faces, "сцену", "сцены"))} нужно переснять: текст изменился.`);
  if (edited.length) out.push(`Поправили ${many(edited, faces, "сцену", "сцены")}.`);
  if (c.added.length) out.push(`Добавили ${many(c.added, faces, "сцену", "сцены")}.`);
  if (c.removed.length) out.push(c.removed.length > 1 ? `Убрали сцены (${c.removed.length}).` : "Убрали одну сцену.");
  if (c.moved) out.push("Сцены идут в другом порядке.");
  if (c.intro) out.push("Поправили начало задания.");
  if (hint) out.push("Поправили подсказку.");
  return out.join(" ");
}

/** Речь об одной сцене — сообщение сразу ведёт на неё. Здесь — место по порядку, как в базе. */
export function noteScene(c: TaskChanges, again: readonly number[]): number | null {
  const all = new Set([...again, ...c.edited, ...c.added]);
  return all.size === 1 && !c.removed.length && !c.moved ? [...all][0] : null;
}
