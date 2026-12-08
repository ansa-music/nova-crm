/**
 * Этап E «один человек — один ник»: люди workspace (`people` в Supabase) и
 * ОДНА подпись человека.
 *
 * Модуль чистый и ничего не импортирует (кроме типов): его читают
 * `workNickOf` (`teamGroup.ts`), `displayNameOf`, `personLabel` и
 * `getColumnOptions` — функции без доступа к хукам. Заполняет кэш сервис
 * людей (`services/peopleService.ts`), пока жив хук `usePeopleSync`.
 *
 * Пока `people` нет (SQL этапа E не накатан) кэш пуст, и все резолверы
 * отдают «» — вызывающий идёт по прежней логике (ники трёх видов).
 */

/** Роль человека в команде: где он появляется, а не какой у него ник. */
export type PersonRole = "os" | "tech" | "intern" | "other";

export const PERSON_ROLES: PersonRole[] = ["os", "tech", "intern", "other"];

export const PERSON_ROLE_LABEL: Record<PersonRole, string> = {
  os: "ОС",
  tech: "Технарь",
  intern: "Стажёр",
  other: "Другое",
};

/** Подпись раздела «Команды» по роли. */
export const PERSON_ROLE_TAB: Record<PersonRole, string> = {
  os: "ОС",
  tech: "Технари",
  intern: "Стажёры",
  other: "Другие",
};

export interface Person {
  id: string;
  nick: string;
  roles: PersonRole[];
  /** Аккаунт человека; null — «ждёт входа». */
  uid: string | null;
  archived: boolean;
  /** Прежние значения ников (ОС / технаря / «Другие») того же человека. */
  aliases: string[];
  createdAt: number | null;
  updatedAt: number | null;
  createdBy: string | null;
}

export const NICK_MIN = 2;
export const NICK_MAX = 20;

/** Ник как его хранит база: без краёв и двойных пробелов. */
export function normalizeNick(raw: string | null | undefined): string {
  return String(raw ?? "").trim().replace(/\s+/g, " ");
}

/** Ключ уникальности ника — без учёта регистра. */
export function nickKey(raw: string | null | undefined): string {
  return normalizeNick(raw).toLowerCase();
}

/** Проверка формы ника на клиенте (занятость решает база). */
export function nickShapeError(raw: string | null | undefined): string | null {
  const nick = normalizeNick(raw);
  if (nick.length < NICK_MIN) return `Минимум ${NICK_MIN} символа`;
  if (nick.length > NICK_MAX) return `Максимум ${NICK_MAX} символов`;
  return null;
}

export function rolesText(roles: readonly PersonRole[]): string {
  return roles.length ? roles.map((r) => PERSON_ROLE_LABEL[r] ?? r).join(" + ") : "без роли";
}

export function isPersonRole(value: unknown): value is PersonRole {
  return value === "os" || value === "tech" || value === "intern" || value === "other";
}

// ---------------------------------------------------------------------------
// Кэш людей активного workspace.

interface CacheState {
  workspaceId: string | null;
  people: Person[];
  byUid: Map<string, Person>;
  /** id и псевдонимы → человек. */
  byKey: Map<string, Person>;
}

let state: CacheState = { workspaceId: null, people: [], byUid: new Map(), byKey: new Map() };
let version = 0;
const listeners = new Set<() => void>();

export function buildPeopleIndex(people: readonly Person[]): Pick<CacheState, "byUid" | "byKey"> {
  const byUid = new Map<string, Person>();
  const byKey = new Map<string, Person>();
  // Псевдонимы — первыми, id — поверх: свой id человека сильнее чужого псевдонима.
  for (const p of people) for (const alias of p.aliases) if (alias && !byKey.has(alias)) byKey.set(alias, p);
  for (const p of people) {
    if (p.uid) byUid.set(p.uid, p);
    if (p.id) byKey.set(p.id, p);
  }
  return { byUid, byKey };
}

/** Записать людей workspace (null — `people` недоступна: кэш пуст). */
export function setPeopleCache(workspaceId: string | null, people: readonly Person[] | null) {
  const list = people ? [...people] : [];
  const same =
    state.workspaceId === workspaceId &&
    state.people.length === list.length &&
    state.people.every((p, i) => samePerson(p, list[i]));
  if (same) return;
  state = { workspaceId, people: list, ...buildPeopleIndex(list) };
  version += 1;
  for (const fn of [...listeners]) fn();
}

function samePerson(a: Person, b: Person | undefined): boolean {
  if (!b) return false;
  return (
    a.id === b.id &&
    a.nick === b.nick &&
    a.uid === b.uid &&
    a.archived === b.archived &&
    a.roles.join(",") === b.roles.join(",") &&
    a.aliases.join("\u0001") === b.aliases.join("\u0001")
  );
}

/**
 * Кто смотрит: Owner видит настоящие имена и почту, остальные — только ник.
 * Ставит `usePeopleSync` по `usePermissions().actsAsOwner`.
 */
let viewerIsOwner = false;

export function setPeopleViewerIsOwner(next: boolean) {
  if (viewerIsOwner === next) return;
  viewerIsOwner = next;
  version += 1;
  for (const fn of [...listeners]) fn();
}

/**
 * Прятать ли настоящее имя и почту: новая система включена (люди есть) и
 * смотрит не Owner. Без `people` — как раньше (ничего не прячем).
 */
export function hidesPrivateData(): boolean {
  return state.people.length > 0 && !viewerIsOwner;
}

/**
 * Подпись для аватарки (инициалы и `alt`): человек из `people` по uid или id —
 * его ник; не нашли, а имена прятать надо — «?»; иначе переданное имя.
 */
export function avatarLabelFor(id: string | null | undefined, name: string | null | undefined): string {
  const person = personByUid(id) ?? personByValue(id);
  if (person) return person.nick;
  if (hidesPrivateData()) return "?";
  return name?.trim() || "?";
}

export function subscribePeopleCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function peopleCacheVersion(): number {
  return version;
}

export function cachedPeople(): readonly Person[] {
  return state.people;
}

export function cachedPeopleWorkspace(): string | null {
  return state.workspaceId;
}

/** Человек по аккаунту. */
export function personByUid(uid: string | null | undefined): Person | null {
  return uid ? state.byUid.get(uid) ?? null : null;
}

/** Человек по значению ника: его id или прежний псевдоним. */
export function personByValue(value: string | null | undefined): Person | null {
  return value ? state.byKey.get(value) ?? null : null;
}

/** Всё, по чему человека можно узнать. Поля как у участника workspace. */
export interface PersonRef {
  uid?: string | null;
  osNickValue?: string | null;
  techNickValue?: string | null;
  otherNickValue?: string | null;
}

/**
 * Человек за участником / профилем: по uid, потом по значениям его ников
 * (id = прежнее `osNickValue`/`techNickValue`/`otherNickValue`, или псевдоним).
 */
export function findPersonFor(
  ref: PersonRef | null | undefined,
  index: Pick<CacheState, "byUid" | "byKey"> = state
): Person | null {
  if (!ref) return null;
  if (ref.uid) {
    const byUid = index.byUid.get(ref.uid);
    if (byUid) return byUid;
  }
  for (const value of [ref.techNickValue, ref.osNickValue, ref.otherNickValue]) {
    if (!value) continue;
    const p = index.byKey.get(value);
    // Чужой аккаунт за этим ником — не он (ник перешёл к другому человеку).
    if (p && (!p.uid || !ref.uid || p.uid === ref.uid)) return p;
  }
  return null;
}

/** Ник человека из `people`; «» — не нашли (дальше прежняя логика). */
export function personNickFor(ref: PersonRef | null | undefined): string {
  return findPersonFor(ref)?.nick ?? "";
}

/** Подпись варианта «Ответственный»/«Технарь»: ник человека, если значение — его id или псевдоним. */
export function personNickByValue(value: string | null | undefined): string {
  return personByValue(value)?.nick ?? "";
}

/**
 * Подменить подписи вариантов ников подписью человека. Результат
 * запоминается на исходном массиве и версии кэша: тот же массив на входе —
 * тот же на выходе, иначе memo и эффекты по `options` пересчитывались бы
 * на каждый рендер.
 */
const relabelMemo = new WeakMap<readonly object[], { version: number; result: unknown }>();

export function relabelNickOptions<T extends { value: string; label: string }>(options: T[]): T[] {
  if (!state.people.length || !options.length) return options;
  const memo = relabelMemo.get(options);
  if (memo && memo.version === version) return memo.result as T[];
  let changed = false;
  const result = options.map((o) => {
    const nick = personNickByValue(o.value);
    if (!nick || nick === o.label) return o;
    changed = true;
    return { ...o, label: nick };
  });
  const out = changed ? result : options;
  relabelMemo.set(options, { version, result: out });
  return out;
}

// ---------------------------------------------------------------------------
// Поиск похожих (заявки: «Это уже есть в команде»).

function squash(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]/g, "");
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Насколько ник похож на человека: меньше — ближе; null — не похож. */
export function nickSimilarity(nick: string, person: Pick<Person, "nick" | "uid">): number | null {
  const n = squash(nick);
  const q = squash(person.nick);
  if (!n || !q) return null;
  let score = n === q ? 0 : n.startsWith(q) || q.startsWith(n) ? 1 : levenshtein(n, q);
  // «Ждёт входа» — скорее всего, это он и есть.
  if (!person.uid) score -= 0.5;
  return score <= 2 ? score : null;
}

/** До `limit` похожих людей (без архива), ближайшие первыми. */
export function similarPeople(nick: string, people: readonly Person[], limit = 3): Person[] {
  const scored: Array<{ p: Person; s: number }> = [];
  for (const p of people) {
    if (p.archived) continue;
    const s = nickSimilarity(nick, p);
    if (s !== null) scored.push({ p, s });
  }
  scored.sort((a, b) => a.s - b.s || a.p.nick.localeCompare(b.p.nick, "ru"));
  return scored.slice(0, limit).map((x) => x.p);
}

/** Люди раздела: человек с несколькими ролями виден в каждом. */
export function peopleOfRole(people: readonly Person[], role: PersonRole): Person[] {
  return people
    .filter((p) => !p.archived && p.roles.includes(role))
    .sort((a, b) => a.nick.localeCompare(b.nick, "ru"));
}

export function archivedPeople(people: readonly Person[]): Person[] {
  return people.filter((p) => p.archived).sort((a, b) => a.nick.localeCompare(b.nick, "ru"));
}

/** Свободный вариант ника: «Айдана 2», «Айдана 3»… (если база не подсказала свой). */
export function suggestFreeNick(nick: string, people: readonly Person[], exceptId?: string | null): string {
  const base = normalizeNick(nick).slice(0, NICK_MAX - 3);
  if (!base) return "";
  const taken = new Set(people.filter((p) => p.id !== exceptId).map((p) => nickKey(p.nick)));
  for (let i = 2; i < 100; i++) {
    const candidate = `${base} ${i}`;
    if (!taken.has(nickKey(candidate))) return candidate;
  }
  return "";
}

/** Занят ли ник по кэшу (подсказка до ответа базы). */
export function nickTakenLocally(nick: string, people: readonly Person[], exceptId?: string | null): Person | null {
  const key = nickKey(nick);
  if (!key) return null;
  return people.find((p) => p.id !== exceptId && nickKey(p.nick) === key) ?? null;
}
