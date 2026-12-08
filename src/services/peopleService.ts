import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { listenTopic, ringTopic } from "@/services/sb/topicDoorbell";
import {
  isPersonRole,
  setPeopleCache,
  type Person,
  type PersonRole,
} from "@/utils/peopleCache";

export type { Person, PersonRole } from "@/utils/peopleCache";

/**
 * Этап E «один человек — один ник» — клиент к таблице `people` и функциям
 * `person_*` в Supabase (SQL пишется отдельно, на проде может ещё не быть).
 *
 * Включение: `people` читается select'ом (RLS: участник workspace) И функции
 * есть (проверка `person_nick_check`). Нет таблицы (PGRST205/42P01) или функции
 * (PGRST202/404) — состояние `off`, и всё приложение работает ПО-СТАРОМУ:
 * подписи из трёх списков ников, старая «Команда», старое одобрение заявок.
 * «Нет» запоминается на 10 минут (localStorage): SQL могли вставить.
 *
 * Живость — как у соседних коллекций: звонок `nova:{ws}:people` (его дёргает
 * и сама база, и наша вкладка после своей записи) плюс опрос раз в 2 минуты на
 * виду и при возврате на вкладку. Подписка одна на приложение: её держит
 * `usePeopleSync` в AppLayout, экраны только читают (счётчик читателей).
 */

// ---------------------------------------------------------------------------
// Имена — в одном месте: поправить, если SQL назовёт иначе.

export const PEOPLE_TABLE = "people";
export const PEOPLE_COLUMNS = "id,nick,roles,uid,archived,aliases,created_at,updated_at,created_by";
export const PEOPLE_TOPIC = (ws: string) => `nova:${ws}:people`;

export const PEOPLE_RPC = {
  nickCheck: "person_nick_check",
  create: "person_create",
  rename: "person_rename",
  setRoles: "person_set_roles",
  archive: "person_archive",
  invite: "person_invite",
  inviteLink: "person_invite_link",
  invitePeek: "person_invite_peek",
  bind: "person_bind",
  approveJoin: "person_approve_join",
  suggestForJoin: "person_suggest_for_join",
  migrationReport: "people_migration_report",
  migrate: "people_migrate",
} as const;

/** Имена аргументов PostgREST (= имена аргументов SQL-функций). */
export const PEOPLE_ARG = {
  workspace: "p_workspace",
  id: "p_id",
  nick: "p_nick",
  roles: "p_roles",
  archived: "p_archived",
  token: "p_token",
  joinUid: "p_join_uid",
  mode: "p_mode",
  personId: "p_person_id",
  exceptId: "p_except_id",
} as const;

/** Ник занят (в hint — id занявшего). */
export const NICK_TAKEN_CODE = "NV420";

// ---------------------------------------------------------------------------
// Разбор ответов.

function asObject(data: unknown): Record<string, unknown> {
  if (typeof data === "string") {
    try {
      return asObject(JSON.parse(data));
    } catch {
      return {};
    }
  }
  return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

function millis(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v) {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Человек из строки таблицы (snake_case) или из ответа функции (camelCase). */
export function parsePerson(raw: unknown): Person | null {
  const o = asObject(raw);
  const id = str(o.id);
  const nick = str(o.nick);
  if (!id || !nick) return null;
  return {
    id,
    nick,
    roles: strings(o.roles).filter(isPersonRole) as PersonRole[],
    uid: str(o.uid),
    archived: o.archived === true,
    aliases: strings(o.aliases),
    createdAt: millis(o.createdAt ?? o.created_at),
    updatedAt: millis(o.updatedAt ?? o.updated_at),
    createdBy: str(o.createdBy ?? o.created_by),
  };
}

function parsePeople(raw: unknown): Person[] {
  const list = Array.isArray(raw) ? raw : asObject(raw).people;
  return (Array.isArray(list) ? list : []).map(parsePerson).filter((p): p is Person => Boolean(p));
}

// ---------------------------------------------------------------------------
// Ошибки — по-русски.

export class PeopleError extends Error {
  code: string;
  hint: string | null;
  constructor(message: string, code: string, hint: string | null, cause?: unknown) {
    super(message, { cause });
    this.name = "PeopleError";
    this.code = code;
    this.hint = hint;
  }
}

function errorCode(error: unknown): string {
  return error && typeof error === "object" ? String((error as { code?: unknown }).code ?? "") : "";
}

/**
 * Функции/таблицы нет: PGRST202/205, 42P01, 42883 (`isSbMissingError`). Своего
 * «404» у ошибки PostgREST в supabase-js нет — отсутствие функции приходит
 * кодом PGRST202, его и ловим.
 */
export function isPeopleMissing(error: unknown): boolean {
  return isSbMissingError(error);
}

export function peopleErrorText(error: unknown, fallback = "Не получилось"): string {
  if (error instanceof PeopleError) return error.message;
  const code = errorCode(error);
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? "");
  const own = /[а-яё]/i.test(message) ? message : "";
  if (isPeopleMissing(error)) return "Новая система ников ещё не включена в базе";
  if (code === "42501") return own || "Не хватает прав";
  if (code === NICK_TAKEN_CODE) return own || "Этот ник уже занят";
  if (code === "22023") return own || "Проверьте, что введено";
  if (code === "P0002") return own || "Не найдено — возможно, уже удалено";
  if (own) return own;
  return code ? `${fallback} (${code})` : fallback;
}

async function call<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseRows.rpc(fn, args);
  if (error) {
    const e = error as { code?: string; hint?: string | null; message?: string };
    throw new PeopleError(peopleErrorText(error), String(e.code ?? ""), e.hint ?? null, error);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Включено ли (на workspace).

export type PeopleStatus = "unknown" | "checking" | "on" | "off";

const OFF_RECHECK_MS = 10 * 60_000;
const STATE_KEY = (ws: string) => `nova:people-state:${ws}`;

function readStoredStatus(ws: string): { status: "on" | "off"; at: number } | null {
  try {
    const [status, at] = (window.localStorage.getItem(STATE_KEY(ws)) ?? "").split("@");
    if ((status === "on" || status === "off") && Number(at) > 0) return { status, at: Number(at) };
  } catch {
    /* нет хранилища */
  }
  return null;
}

function writeStoredStatus(ws: string, status: "on" | "off") {
  try {
    window.localStorage.setItem(STATE_KEY(ws), `${status}@${Date.now()}`);
  } catch {
    /* нет хранилища */
  }
}

// ---------------------------------------------------------------------------
// Живой список (один на вкладку).

export interface PeopleState {
  workspaceId: string | null;
  status: PeopleStatus;
  people: Person[];
  /** Хоть раз прочитан с сервера (пустой список до этого — «не знаем»). */
  loaded: boolean;
  error: string | null;
}

const IDLE: PeopleState = { workspaceId: null, status: "unknown", people: [], loaded: false, error: null };
const POLL_MS = 2 * 60_000;
const STALE_MS = 60_000;

let current: PeopleState = IDLE;
let readers = 0;
let activeWs: string | null = null;
let stopRing: (() => void) | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
/** Чтение в полёте — СВОЁ у каждого workspace: промис A не отдаётся B. */
const inflight = new Map<string, { promise: Promise<void>; again: boolean }>();
let checkedAt = 0;
let functionsChecked = false;
const listeners = new Set<() => void>();

function emit(next: PeopleState) {
  current = next;
  setPeopleCache(next.workspaceId, next.status === "on" ? next.people : null);
  syncRing();
  for (const fn of [...listeners]) fn();
}

export function subscribePeople(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function peopleSnapshot(): PeopleState {
  return current;
}

/** Функции этапа E есть? Проверяем дешёвым вызовом проверки ника. */
async function probeFunctions(ws: string): Promise<boolean> {
  const { error } = await supabaseRows.rpc(PEOPLE_RPC.nickCheck, {
    [PEOPLE_ARG.workspace]: ws,
    [PEOPLE_ARG.nick]: "__probe__",
    [PEOPLE_ARG.exceptId]: null,
  });
  // Любой ответ, кроме «функции нет» (права, ввод), значит — функция есть.
  return !(error && isPeopleMissing(error));
}

async function load(ws: string): Promise<void> {
  const running = inflight.get(ws);
  if (running) {
    running.again = true;
    return running.promise;
  }
  const entry = { promise: Promise.resolve(), again: false };
  inflight.set(ws, entry);
  entry.promise = (async () => {
    try {
      const { data, error } = await supabaseRows.from(PEOPLE_TABLE).select(PEOPLE_COLUMNS).eq("workspace_id", ws);
      if (activeWs !== ws) return;
      if (error) {
        if (isPeopleMissing(error)) {
          writeStoredStatus(ws, "off");
          emit({ workspaceId: ws, status: "off", people: [], loaded: true, error: null });
        } else {
          console.warn("[people] read failed", error);
          emit({ ...current, workspaceId: ws, status: current.status === "on" ? "on" : "off", error: peopleErrorText(error) });
        }
        return;
      }
      if (!functionsChecked) {
        const ok = await probeFunctions(ws);
        if (activeWs !== ws) return;
        if (!ok) {
          writeStoredStatus(ws, "off");
          emit({ workspaceId: ws, status: "off", people: [], loaded: true, error: null });
          return;
        }
        functionsChecked = true;
      }
      writeStoredStatus(ws, "on");
      checkedAt = Date.now();
      emit({ workspaceId: ws, status: "on", people: parsePeople(data), loaded: true, error: null });
    } catch (error) {
      console.warn("[people] read failed", error);
      if (activeWs === ws && current.status !== "on") emit({ ...current, workspaceId: ws, status: "off", error: peopleErrorText(error) });
    } finally {
      inflight.delete(ws);
      if (entry.again && activeWs === ws) void load(ws);
    }
  })();
  return entry.promise;
}

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

let visibilityBound = false;
function bindVisibility() {
  if (visibilityBound || typeof document === "undefined") return;
  visibilityBound = true;
  const onBack = () => {
    if (!visible() || !activeWs || readers <= 0) return;
    if (current.status === "on" && Date.now() - checkedAt > STALE_MS) void load(activeWs);
  };
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
}

let ringWs: string | null = null;

/**
 * Канал звонка держим, только пока система ВКЛЮЧЕНА: пока `people` нет
 * (SQL не накатан), realtime-канал не открываем — хватает редкой перепроверки.
 */
function syncRing() {
  const want = readers > 0 && activeWs && current.workspaceId === activeWs && current.status === "on" ? activeWs : null;
  if (want === ringWs) return;
  stopRing?.();
  stopRing = null;
  ringWs = want;
  if (want) {
    stopRing = listenTopic(PEOPLE_TOPIC(want), () => {
      if (activeWs === want && current.status === "on") void load(want);
    });
  }
}

function stopLive() {
  stopRing?.();
  stopRing = null;
  ringWs = null;
  if (timer) clearInterval(timer);
  timer = null;
}

function startLive(ws: string) {
  stopLive();
  syncRing();
  timer = setInterval(() => {
    if (activeWs !== ws || !visible()) return;
    if (current.status === "on") void load(ws);
    else if (current.status === "off") {
      const stored = readStoredStatus(ws);
      if (!stored || Date.now() - stored.at > OFF_RECHECK_MS) void load(ws);
    }
  }, POLL_MS);
  bindVisibility();
}

function switchWorkspace(ws: string | null) {
  if (activeWs === ws) return;
  activeWs = ws;
  functionsChecked = false;
  checkedAt = 0;
  stopLive();
  if (!ws) {
    emit(IDLE);
    return;
  }
  // Память «выключено» свежая — не стучимся: SQL ещё не накатан.
  const stored = readStoredStatus(ws);
  if (stored?.status === "off" && Date.now() - stored.at < OFF_RECHECK_MS) {
    emit({ workspaceId: ws, status: "off", people: [], loaded: true, error: null });
  } else {
    emit({ workspaceId: ws, status: "checking", people: [], loaded: false, error: null });
    void load(ws);
  }
  if (readers > 0) startLive(ws);
}

/** Держать список живым (AppLayout). Возвращает «отпустить». */
export function retainPeople(ws: string | null): () => void {
  readers += 1;
  switchWorkspace(ws);
  if (ws && !timer) startLive(ws);
  return () => {
    readers = Math.max(0, readers - 1);
    if (readers === 0) stopLive();
  };
}

/** Перечитать сейчас (после своей записи или кнопкой). */
export function refreshPeople(): Promise<void> {
  return activeWs ? load(activeWs) : Promise.resolve();
}

/** Принудительно перепроверить, включена ли система (Owner вставил SQL). */
export function recheckPeople(): Promise<void> {
  if (!activeWs) return Promise.resolve();
  functionsChecked = false;
  return load(activeWs);
}

/** После записи: перечитать у себя и позвонить остальным вкладкам. */
function afterWrite(ws: string) {
  ringTopic(PEOPLE_TOPIC(ws));
  if (activeWs === ws) void load(ws);
}

// ---------------------------------------------------------------------------
// Функции.

export interface NickCheckResult {
  ok: boolean;
  free: boolean;
  reason: string | null;
  takenById: string | null;
  suggestion: string | null;
}

export async function checkNick(ws: string, nick: string, exceptId?: string | null): Promise<NickCheckResult> {
  const data = asObject(
    await call(PEOPLE_RPC.nickCheck, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.nick]: nick, [PEOPLE_ARG.exceptId]: exceptId ?? null })
  );
  return {
    ok: data.ok === true,
    free: data.free === true,
    reason: str(data.reason),
    takenById: str(data.takenById),
    suggestion: str(data.suggestion),
  };
}

function personOrThrow(data: unknown): Person {
  const p = parsePerson(data) ?? parsePerson(asObject(data).person);
  if (!p) throw new PeopleError("База ответила без карточки человека", "", null);
  return p;
}

export async function createPerson(ws: string, nick: string, roles: PersonRole[]): Promise<Person> {
  const data = await call(PEOPLE_RPC.create, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.nick]: nick, [PEOPLE_ARG.roles]: roles });
  afterWrite(ws);
  return personOrThrow(data);
}

export async function renamePerson(ws: string, id: string, nick: string): Promise<void> {
  await call(PEOPLE_RPC.rename, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.id]: id, [PEOPLE_ARG.nick]: nick });
  afterWrite(ws);
}

export async function setPersonRoles(ws: string, id: string, roles: PersonRole[]): Promise<void> {
  await call(PEOPLE_RPC.setRoles, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.id]: id, [PEOPLE_ARG.roles]: roles });
  afterWrite(ws);
}

export async function archivePerson(ws: string, id: string, archived: boolean): Promise<void> {
  await call(PEOPLE_RPC.archive, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.id]: id, [PEOPLE_ARG.archived]: archived });
  afterWrite(ws);
}

export interface PersonInvite {
  token: string;
  expiresAt: number | null;
}

export async function invitePerson(ws: string, id: string): Promise<PersonInvite> {
  const data = asObject(await call(PEOPLE_RPC.invite, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.id]: id }));
  const token = str(data.token);
  if (!token) throw new PeopleError("База не выдала ссылку", "", null);
  return { token, expiresAt: millis(data.expiresAt) };
}

/**
 * Действующая ссылка человека (без выдачи новой): `person_invite_link`.
 * null — ссылки нет (или функции ещё нет в базе).
 */
export async function fetchInviteLink(ws: string, id: string): Promise<PersonInvite | null> {
  const { data, error } = await supabaseRows.rpc(PEOPLE_RPC.inviteLink, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.id]: id });
  if (error) {
    if (isPeopleMissing(error)) return null;
    throw new PeopleError(peopleErrorText(error), String((error as { code?: string }).code ?? ""), null, error);
  }
  const o = asObject(data);
  const token = str(o.token);
  return token ? { token, expiresAt: millis(o.expiresAt) } : null;
}

/** Адрес приглашения для человека. */
export function personInviteUrl(token: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/join/p/${encodeURIComponent(token)}`;
}

export interface InvitePeek {
  workspaceId: string;
  personId: string;
  nick: string;
  roles: PersonRole[];
  expired: boolean;
  used: boolean;
  alreadyMember: boolean;
}

export async function peekInvite(token: string): Promise<InvitePeek> {
  const data = asObject(await call(PEOPLE_RPC.invitePeek, { [PEOPLE_ARG.token]: token }));
  const workspaceId = str(data.workspaceId);
  const personId = str(data.personId);
  if (!workspaceId || !personId) throw new PeopleError("Приглашение не найдено", "P0002", null);
  return {
    workspaceId,
    personId,
    nick: str(data.nick) ?? "",
    roles: strings(data.roles).filter(isPersonRole) as PersonRole[],
    expired: data.expired === true,
    used: data.used === true,
    alreadyMember: data.alreadyMember === true,
  };
}

/** «Да, это я» — аккаунт к человеку. Возвращает workspace. */
export async function bindInvite(token: string): Promise<string | null> {
  const data = asObject(await call(PEOPLE_RPC.bind, { [PEOPLE_ARG.token]: token }));
  const ws = str(data.workspaceId);
  if (ws) ringTopic(PEOPLE_TOPIC(ws));
  return ws;
}

export type ApproveJoinInput =
  | { mode: "new"; nick: string; roles: PersonRole[] }
  | { mode: "existing"; personId: string };

export async function approveJoinAsPerson(ws: string, joinUid: string, input: ApproveJoinInput): Promise<Person | null> {
  const data = await call(PEOPLE_RPC.approveJoin, {
    [PEOPLE_ARG.workspace]: ws,
    [PEOPLE_ARG.joinUid]: joinUid,
    [PEOPLE_ARG.mode]: input.mode,
    [PEOPLE_ARG.personId]: input.mode === "existing" ? input.personId : null,
    [PEOPLE_ARG.nick]: input.mode === "new" ? input.nick : null,
    [PEOPLE_ARG.roles]: input.mode === "new" ? input.roles : null,
  });
  afterWrite(ws);
  return parsePerson(data) ?? parsePerson(asObject(data).person);
}

export async function suggestForJoin(ws: string, joinUid: string): Promise<Person[]> {
  return parsePeople(await call(PEOPLE_RPC.suggestForJoin, { [PEOPLE_ARG.workspace]: ws, [PEOPLE_ARG.joinUid]: joinUid })).slice(0, 3);
}

/** Человек «только Стажёр» не входит по ссылке/заявке — у стажёров свой кабинет. */
export function isInternOnly(roles: readonly PersonRole[]): boolean {
  return roles.length > 0 && roles.every((r) => r === "intern");
}

export const INTERN_ONLY_HINT = "Стажёры входят через раздел «Стажёры»";

export interface MigrationReport {
  /** Сколько людей получится. */
  people: number;
  /** Сколько прежних ников станут псевдонимами. */
  aliases: number;
  /** «Айдана → Айдана 2»: переименовано автоматически. */
  renamed: Array<{ from: string; to: string }>;
  /** Ники без держателя (станут «ждёт входа» или архивом). */
  orphans: string[];
  /** Уже перенесено раньше. */
  existing: number;
  /** Нику дана временная подпись («Технарь 3») — переименовать в карточке. */
  fromProfile: string[];
  /** Сухой прогон (отчёт) или настоящий перенос; сколько записано. */
  dryRun: boolean;
  inserted: number | null;
  raw: Record<string, unknown>;
}

function count(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function parseMigrationReport(raw: unknown): MigrationReport {
  const o = asObject(raw);
  const renamedRaw = Array.isArray(o.renamed) ? o.renamed : Array.isArray(o.autoRenamed) ? o.autoRenamed : [];
  const renamed = renamedRaw
    .map((r) => {
      const x = asObject(r);
      const from = str(x.from) ?? str(x.oldNick) ?? str(x.label);
      const to = str(x.to) ?? str(x.newNick) ?? str(x.nick);
      return from && to ? { from, to } : null;
    })
    .filter((r): r is { from: string; to: string } => Boolean(r));
  const orphansRaw = Array.isArray(o.orphans) ? o.orphans : Array.isArray(o.unheld) ? o.unheld : [];
  const orphans = orphansRaw
    .map((x) => (typeof x === "string" ? x : str(asObject(x).nick) ?? str(asObject(x).label)))
    .filter((x): x is string => Boolean(x));
  const people = Array.isArray(o.people) ? o.people.map(asObject) : [];
  const nickOfPerson = (id: unknown) => str(people.find((p) => p.id === id)?.nick);
  const conflicts = Array.isArray(o.conflicts) ? o.conflicts.map(asObject) : [];
  const fromProfile = conflicts
    // needs_rename (раньше nick_from_profile): нику дана подпись по роли или из профиля — переименовать.
    .filter((c) => c.kind === "needs_rename" || c.kind === "nick_from_profile")
    .map((c) => str(c.nick) ?? nickOfPerson(c.personId) ?? str(c.personId))
    .filter((x): x is string => Boolean(x));
  return {
    fromProfile,
    dryRun: o.dryRun !== false,
    inserted: o.inserted == null ? null : count(o.inserted),
    people: count(o.people ?? o.peopleCount ?? o.persons),
    aliases: count(o.aliases ?? o.aliasCount),
    renamed,
    orphans,
    existing: count(o.existing ?? o.alreadyMigrated),
    raw: o,
  };
}

export async function fetchMigrationReport(ws: string): Promise<MigrationReport> {
  return parseMigrationReport(await call(PEOPLE_RPC.migrationReport, { [PEOPLE_ARG.workspace]: ws }));
}

export async function runPeopleMigration(ws: string): Promise<MigrationReport> {
  const report = parseMigrationReport(await call(PEOPLE_RPC.migrate, { [PEOPLE_ARG.workspace]: ws }));
  afterWrite(ws);
  return report;
}
