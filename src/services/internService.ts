import { useEffect, useSyncExternalStore } from "react";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { withDbTimeout } from "@/utils/dbError";

/**
 * «Стажёры» (14.11.2026, SQL 20261055_interns.sql).
 *
 * Отдел стажёров живёт ОТДЕЛЬНО от рабочего сайта: стажёр не участник
 * workspace (его нет в members), входит на `/intern` своим аккаунтом и
 * привязывается кодом приглашения; всё — функции `intern_*` в Supabase, без
 * единого чтения Firestore. Ведут отдел ответственный (назначает Owner) и Owner:
 * страница `/interns`.
 *
 * Задания идут по очереди: Эконом → База → Премка → Ультима. У стажёра одно
 * открытое задание; он отмечает «Я закончил» — ответственному уведомление
 * (пишет база, `kind: "intern"`); тот ставит 1–10 или возвращает на доработку.
 */

export type InternStage = "base" | "premium" | "ultima" | "econom";

/** Порядок этапов = порядок стажировки (просьба 14.11.2026: «эконом — база — премка — ультима»). */
export const INTERN_STAGES: ReadonlyArray<{ key: InternStage; label: string }> = [
  { key: "econom", label: "Эконом" },
  { key: "base", label: "База" },
  { key: "premium", label: "Премка" },
  { key: "ultima", label: "Ультима" },
];

export function stageLabel(stage: InternStage): string {
  return INTERN_STAGES.find((s) => s.key === stage)?.label ?? stage;
}

/** `queued` — ждёт своей очереди: выдастся само, когда закроется текущее (SQL 20261066). */
export type InternTaskStatus = "queued" | "active" | "submitted" | "graded" | "cancelled";

export interface InternTask {
  id: string;
  internId: string;
  stage: InternStage;
  scenario: string;
  instructions: string;
  status: InternTaskStatus;
  issuedAt: number;
  issuedBy: string | null;
  submittedAt: number | null;
  submitLink: string | null;
  submitNote: string | null;
  returnedAt: number | null;
  returnNote: string | null;
  returns: number;
  gradedAt: number | null;
  gradedBy: string | null;
  score: number | null;
  review: string | null;
}

export interface Intern {
  id: string;
  name: string;
  /** Ник, который дали при подтверждении входа; с ним стажёра берут в команду. */
  nick: string | null;
  code: string;
  uid: string | null;
  accountEmail: string | null;
  accountName: string | null;
  archived: boolean;
  createdAt: number;
  joinedAt: number | null;
  /** Вход подтверждён (ответственный или Owner дал ник). */
  approvedAt: number | null;
  /** Взят в команду — стал участником компании («Технарь»). */
  promotedAt: number | null;
  lastSeenAt: number | null;
  tasks: InternTask[];
}

/** Инструкция этапа (памятка, промпты) — по ключу этапа. */
export type InternStageNotes = Record<InternStage, string>;

/** Готовое задание из библиотеки ответственного. */
export interface InternTemplate {
  id: string;
  stage: InternStage;
  title: string;
  scenario: string;
  instructions: string;
  updatedAt: number;
}

export interface InternStaffData {
  isOwner: boolean;
  isMentor: boolean;
  mentorUid: string | null;
  general: string;
  generalUpdatedAt: number | null;
  stageNotes: InternStageNotes;
  templates: InternTemplate[];
  interns: Intern[];
}

export type LoadStatus = "idle" | "loading" | "ready" | "missing" | "denied" | "error";

// ---------------------------------------------------------------------
// Разбор ответа базы.
// ---------------------------------------------------------------------

function asObject(data: unknown): Record<string, unknown> {
  if (typeof data === "string") {
    try {
      return JSON.parse(data) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

function numOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

const STAGE_KEYS = new Set<string>(INTERN_STAGES.map((s) => s.key));
const STATUSES = new Set<string>(["queued", "active", "submitted", "graded", "cancelled"]);

export function parseInternTask(v: unknown): InternTask | null {
  const o = asObject(v);
  if (typeof o.id !== "string" || !STAGE_KEYS.has(str(o.stage)) || !STATUSES.has(str(o.status))) return null;
  return {
    id: o.id,
    internId: str(o.internId),
    stage: o.stage as InternStage,
    scenario: str(o.scenario),
    instructions: str(o.instructions),
    status: o.status as InternTaskStatus,
    issuedAt: numOrNull(o.issuedAt) ?? 0,
    issuedBy: strOrNull(o.issuedBy),
    submittedAt: numOrNull(o.submittedAt),
    submitLink: strOrNull(o.submitLink),
    submitNote: strOrNull(o.submitNote),
    returnedAt: numOrNull(o.returnedAt),
    returnNote: strOrNull(o.returnNote),
    returns: numOrNull(o.returns) ?? 0,
    gradedAt: numOrNull(o.gradedAt),
    gradedBy: strOrNull(o.gradedBy),
    score: numOrNull(o.score),
    review: strOrNull(o.review),
  };
}

function parseTasks(v: unknown): InternTask[] {
  return (Array.isArray(v) ? v : []).map(parseInternTask).filter((t): t is InternTask => Boolean(t));
}

export function parseIntern(v: unknown): Intern | null {
  const o = asObject(v);
  if (typeof o.id !== "string") return null;
  return {
    id: o.id,
    name: str(o.name),
    nick: strOrNull(o.nick),
    code: str(o.code),
    uid: strOrNull(o.uid),
    accountEmail: strOrNull(o.accountEmail),
    accountName: strOrNull(o.accountName),
    archived: o.archived === true,
    createdAt: numOrNull(o.createdAt) ?? 0,
    joinedAt: numOrNull(o.joinedAt),
    approvedAt: numOrNull(o.approvedAt),
    promotedAt: numOrNull(o.promotedAt),
    lastSeenAt: numOrNull(o.lastSeenAt),
    tasks: parseTasks(o.tasks),
  };
}

/** Как показывать стажёра: ник, иначе имя. */
export function internLabel(intern: Pick<Intern, "name" | "nick">): string {
  return intern.nick?.trim() || intern.name;
}

export function parseStageNotes(v: unknown): InternStageNotes {
  const o = asObject(v);
  return { base: str(o.base), premium: str(o.premium), ultima: str(o.ultima), econom: str(o.econom) };
}

export function parseTemplate(v: unknown): InternTemplate | null {
  const o = asObject(v);
  if (typeof o.id !== "string" || !STAGE_KEYS.has(str(o.stage))) return null;
  return {
    id: o.id,
    stage: o.stage as InternStage,
    title: str(o.title),
    scenario: str(o.scenario),
    instructions: str(o.instructions),
    updatedAt: numOrNull(o.updatedAt) ?? 0,
  };
}

export function parseStaffData(data: unknown): InternStaffData {
  const o = asObject(data);
  return {
    isOwner: o.isOwner === true,
    isMentor: o.isMentor === true,
    mentorUid: strOrNull(o.mentorUid),
    general: str(o.general),
    generalUpdatedAt: numOrNull(o.generalUpdatedAt),
    stageNotes: parseStageNotes(o.stageNotes),
    templates: (Array.isArray(o.templates) ? o.templates : []).map(parseTemplate).filter((t): t is InternTemplate => Boolean(t)),
    interns: (Array.isArray(o.interns) ? o.interns : []).map(parseIntern).filter((i): i is Intern => Boolean(i)),
  };
}

// ---------------------------------------------------------------------
// Чистые выводы для экранов (одни и те же у ответственного и стажёра).
// ---------------------------------------------------------------------

/** Открытое задание (в работе или на проверке) — у стажёра оно одно. */
export function openTaskOf(tasks: readonly InternTask[]): InternTask | null {
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i];
    if (t.status === "active" || t.status === "submitted") return t;
  }
  return null;
}

/** Последняя оценка этапа (null — этап ещё не оценён). */
export function stageScore(tasks: readonly InternTask[], stage: InternStage): number | null {
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i];
    if (t.stage === stage && t.status === "graded" && t.score !== null) return t.score;
  }
  return null;
}

/** Следующий этап по очереди: первый ещё не оценённый; все пройдены — null. */
export function nextStage(tasks: readonly InternTask[]): InternStage | null {
  for (const s of INTERN_STAGES) if (stageScore(tasks, s.key) === null) return s.key;
  return null;
}

/** Задания, которые ждут своей очереди, — в том порядке, в каком выдадутся. */
export function queuedTasksOf(tasks: readonly InternTask[]): InternTask[] {
  return tasks.filter((t) => t.status === "queued").sort((a, b) => a.issuedAt - b.issuedAt || a.id.localeCompare(b.id));
}

/** Какой этап предложить для НОВОГО задания: первый не пройденный, не открытый и не стоящий в очереди. */
export function stageForNewTask(tasks: readonly InternTask[]): InternStage | null {
  for (const s of INTERN_STAGES) {
    const planned = tasks.some((t) => t.stage === s.key && t.status !== "cancelled");
    if (!planned) return s.key;
  }
  return null;
}

/** Название задания: первая непустая строка текста без разметки. */
export function taskTitle(scenario: string, max = 80): string {
  const line = scenario
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").replace(/^`+$/, "").trim())
    .find(Boolean);
  if (!line) return "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Средний балл по оценённым заданиям (одна цифра после запятой) или null. */
export function averageScore(tasks: readonly InternTask[]): number | null {
  const scores = tasks.filter((t) => t.status === "graded" && t.score !== null).map((t) => t.score as number);
  if (!scores.length) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
}

export type InternState = "promoted" | "archived" | "invited" | "confirm" | "review" | "returned" | "working" | "waiting" | "done";

export function internStateOf(intern: Intern): InternState {
  if (intern.promotedAt) return "promoted";
  if (intern.archived) return "archived";
  if (intern.uid && !intern.approvedAt) return "confirm";
  const open = openTaskOf(intern.tasks);
  if (open?.status === "submitted") return "review";
  if (open) return open.returns > 0 ? "returned" : "working";
  if (!intern.uid) return "invited";
  return nextStage(intern.tasks) === null ? "done" : "waiting";
}

export const INTERN_STATE_LABEL: Record<InternState, string> = {
  promoted: "В команде",
  archived: "В архиве",
  confirm: "Ждёт подтверждения",
  invited: "Не вошёл",
  review: "На проверке",
  returned: "На доработке",
  working: "В работе",
  waiting: "Ждёт задание",
  done: "Все этапы пройдены",
};

/** Порядок списка: сначала то, что ждёт ответственного. */
const STATE_ORDER: Record<InternState, number> = {
  confirm: 0,
  review: 1,
  waiting: 2,
  invited: 3,
  returned: 4,
  working: 5,
  done: 6,
  archived: 7,
  promoted: 8,
};

export function sortInterns(list: readonly Intern[]): Intern[] {
  return [...list].sort((a, b) => {
    const d = STATE_ORDER[internStateOf(a)] - STATE_ORDER[internStateOf(b)];
    if (d) return d;
    return a.name.localeCompare(b.name, "ru");
  });
}

/** «2 ч 15 мин», «35 мин», «3 дн 4 ч». */
export function durationLabel(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} ч ${min % 60} мин` : `${h} ч`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} дн ${h % 24} ч` : `${d} дн`;
}

/** Адрес кабинета стажёра с кодом. */
export function internInviteLink(code: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/intern?code=${encodeURIComponent(code)}`;
}

export function internInviteText(name: string, code: string): string {
  return [
    `${name}, это ваш кабинет стажёра:`,
    internInviteLink(code),
    "",
    `Войдите через Google (или почту) — код ${code} подставится сам.`,
    "Задания, сценарии и инструкции будут там же.",
  ].join("\n");
}

/** Код как его вводят: только буквы и цифры, заглавными. */
export function normalizeInternCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ---------------------------------------------------------------------
// Ошибки.
// ---------------------------------------------------------------------

export function internErrorText(error: { code?: string; message?: string }, fallback: string): string {
  const msg = error.message ?? "";
  if (isSbMissingError(error)) return "Раздел «Стажёры» ещё не включён в базе — нужен свежий SQL (деплой его накатывает сам).";
  if (msg.includes("suspended")) return "Доступ компании приостановлен.";
  if (msg.includes("only owner")) return "Это может только Owner.";
  if (msg.includes("not staff")) return "Это может только ответственный за стажёров или Owner.";
  if (msg.includes("mentor not a member")) return "Ответственным можно назначить только участника компании.";
  if (msg.includes("name required")) return "Впишите имя.";
  if (msg.includes("nick taken by intern")) return "Такой ник уже у другого стажёра.";
  if (msg.includes("nick taken:")) {
    const who = msg.split("nick taken:")[1]?.trim();
    return `Ник уже закреплён за участником${who ? ` (${who})` : ""} — смените стажёру ник.`;
  }
  if (msg.includes("nick required")) return "Впишите ник.";
  if (msg.includes("nick too long")) return "Ник — до 32 знаков.";
  if (msg.includes("not approved")) return "Сначала подтвердите вход стажёра и дайте ник.";
  if (msg.includes("not joined")) return "Стажёр ещё не вошёл по приглашению.";
  if (msg.includes("already promoted")) return "Стажёр уже в команде.";
  if (msg.includes("already member")) return "Этот аккаунт уже участник компании.";
  if (msg.includes("no seats")) return "Нет свободных мест в компании — попросите Nova увеличить предел.";
  if (msg.includes("members not in supabase"))
    return "Участники компании ещё не перенесены в Supabase — возьмите стажёра через заявку на «Пользователях».";
  if (msg.includes("scenario required")) return "Впишите сценарий.";
  if (msg.includes("title required")) return "Впишите название.";
  if (msg.includes("too many templates")) return "В библиотеке уже 300 заданий — удалите ненужные.";
  if (msg.includes("bad stage")) return "Неизвестный этап.";
  if (msg.includes("note required")) return "Напишите, что исправить.";
  if (msg.includes("too long")) return "Слишком длинный текст.";
  if (msg.includes("too many interns")) return "Слишком много стажёров — уберите ушедших в архив.";
  if (msg.includes("too many tasks")) return "У стажёра слишком много заданий.";
  if (msg.includes("task already open")) return "У стажёра уже есть открытое задание — сначала проверьте его.";
  if (msg.includes("intern archived")) return "Стажёр в архиве.";
  if (msg.includes("task not submitted")) return "Задание ещё не сдано или уже проверено.";
  if (msg.includes("task not graded")) return "Задание ещё не оценено.";
  if (msg.includes("task not active")) return "Задание уже отправлено на проверку.";
  if (msg.includes("task not queued")) return "Это задание уже выдано.";
  if (msg.includes("task closed")) return "Задание уже закрыто.";
  if (msg.includes("bad score")) return "Оценка — от 1 до 10.";
  if (msg.includes("bad link")) return "Ссылка должна начинаться с http:// или https://.";
  if (msg.includes("not your task")) return "Это задание не ваше.";
  if (msg.includes("not found")) return "Уже удалено — обновите страницу.";
  if (msg.includes("sign in first")) return "Сначала войдите.";
  if (error.code === "42501") return "Нет права.";
  return `${fallback}${error.code ? ` (${error.code})` : ""}.`;
}

async function rpc<T>(fn: string, args: Record<string, unknown>, fallback: string, parse: (data: unknown) => T): Promise<T> {
  // Без предела ожидания кнопка «Сохранить» при обрыве связи оставалась
  // выключенной навсегда.
  const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc(fn, args)), fallback);
  if (error) throw new Error(internErrorText(error, fallback));
  return parse(data);
}

// ---------------------------------------------------------------------
// Страница «Стажёры»: одно состояние на вкладку.
// ---------------------------------------------------------------------

export interface InternStaffSnapshot {
  status: LoadStatus;
  data: InternStaffData | null;
}

const STAFF_IDLE: InternStaffSnapshot = { status: "idle", data: null };
/** Пока страница открыта и видна — свежесть заданий и «был в сети». */
const STAFF_POLL_MS = 45_000;

interface StaffEntry {
  snap: InternStaffSnapshot;
  inflight: Promise<void> | null;
  users: number;
  timer: ReturnType<typeof setInterval> | null;
}

const staffEntries = new Map<string, StaffEntry>();
const staffListeners = new Set<() => void>();

function staffEntryOf(ws: string): StaffEntry {
  let entry = staffEntries.get(ws);
  if (!entry) {
    entry = { snap: STAFF_IDLE, inflight: null, users: 0, timer: null };
    staffEntries.set(ws, entry);
  }
  return entry;
}

function setStaffSnap(ws: string, snap: InternStaffSnapshot) {
  staffEntryOf(ws).snap = snap;
  for (const l of [...staffListeners]) l();
}

function visibleNow() {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function loadStaff(ws: string): Promise<void> {
  const entry = staffEntryOf(ws);
  if (entry.inflight) return entry.inflight;
  if (entry.snap.status === "idle") setStaffSnap(ws, { ...entry.snap, status: "loading" });
  entry.inflight = (async () => {
    try {
      const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_staff_state", { p_workspace: ws })), "Стажёры");
      if (error) {
        const status: LoadStatus = isSbMissingError(error) ? "missing" : error.code === "42501" ? "denied" : "error";
        if (status === "error") console.warn("[interns] read failed", error);
        setStaffSnap(ws, entry.snap.data && status === "error" ? entry.snap : { status, data: null });
        return;
      }
      setStaffSnap(ws, { status: "ready", data: parseStaffData(data) });
    } catch (error) {
      console.warn("[interns] read failed", error);
      if (!entry.snap.data) setStaffSnap(ws, { status: "error", data: null });
    } finally {
      entry.inflight = null;
    }
  })();
  return entry.inflight;
}

export function refreshInternStaff(ws: string) {
  return loadStaff(ws);
}

function retainStaff(ws: string) {
  const entry = staffEntryOf(ws);
  entry.users += 1;
  void loadStaff(ws);
  const onBack = () => {
    if (visibleNow()) void loadStaff(ws);
  };
  if (!entry.timer) {
    entry.timer = setInterval(() => {
      if (visibleNow()) void loadStaff(ws);
    }, STAFF_POLL_MS);
  }
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
  return () => {
    document.removeEventListener("visibilitychange", onBack);
    window.removeEventListener("focus", onBack);
    entry.users -= 1;
    if (entry.users <= 0) {
      entry.users = 0;
      if (entry.timer) clearInterval(entry.timer);
      entry.timer = null;
    }
  };
}

function subscribeStaff(listener: () => void) {
  staffListeners.add(listener);
  return () => staffListeners.delete(listener);
}

export function useInternStaff(ws: string | null | undefined): InternStaffSnapshot {
  useEffect(() => {
    if (!ws) return;
    return retainStaff(ws);
  }, [ws]);
  return useSyncExternalStore(subscribeStaff, () => (ws ? staffEntryOf(ws).snap : STAFF_IDLE));
}

/** Сколько ждать свежий список после своей записи: дольше форму не держим. */
const AFTER_WRITE_WAIT_MS = 3_000;

/**
 * После своей правки: страница и счётчик меню — свежие. Чтение, начатое ДО
 * записи, старое — его дожидаемся и читаем ещё раз (раньше отдавалось оно, и
 * сохранённое «пропадало» до следующего опроса). Запись ждёт свежий список:
 * форма закрывается, когда новое уже на экране.
 */
async function afterStaffWrite(ws: string) {
  void (async () => {
    await navEntryOf(ws).inflight;
    await loadNav(ws);
  })();
  const fresh = (async () => {
    await staffEntryOf(ws).inflight;
    await loadStaff(ws);
  })();
  await Promise.race([fresh, new Promise<void>((resolve) => setTimeout(resolve, AFTER_WRITE_WAIT_MS))]);
}

export async function setInternMentor(ws: string, uid: string | null) {
  await rpc("intern_set_mentor", { p_workspace: ws, p_uid: uid }, "Не удалось назначить ответственного", () => null);
  await afterStaffWrite(ws);
}

export async function saveInternGeneral(ws: string, text: string) {
  await rpc("intern_set_general", { p_workspace: ws, p_text: text }, "Не удалось сохранить инструкции", () => null);
  await afterStaffWrite(ws);
}

export async function addIntern(ws: string, name: string): Promise<Intern> {
  const intern = await rpc("intern_add", { p_workspace: ws, p_name: name }, "Не удалось добавить стажёра", parseIntern);
  await afterStaffWrite(ws);
  if (!intern) throw new Error("Не удалось добавить стажёра.");
  return intern;
}

export type InternManageAction = "rename" | "archive" | "restore" | "reset";

export async function manageIntern(ws: string, id: string, action: InternManageAction, value?: string) {
  await rpc(
    "intern_manage",
    { p_workspace: ws, p_id: id, p_action: action, p_value: value ?? null },
    "Не удалось изменить стажёра",
    () => null
  );
  await afterStaffWrite(ws);
}

export async function saveInternStageNote(ws: string, stage: InternStage, text: string) {
  await rpc("intern_set_stage_note", { p_workspace: ws, p_stage: stage, p_text: text }, "Не удалось сохранить инструкцию этапа", () => null);
  await afterStaffWrite(ws);
}

export interface InternTemplateDraft {
  id: string | null;
  stage: InternStage;
  title: string;
  scenario: string;
  instructions: string;
}

export async function saveInternTemplate(ws: string, draft: InternTemplateDraft) {
  await rpc(
    "intern_template_save",
    {
      p_workspace: ws,
      p_id: draft.id,
      p_stage: draft.stage,
      p_title: draft.title,
      p_scenario: draft.scenario,
      p_instructions: draft.instructions,
    },
    "Не удалось сохранить задание",
    () => null
  );
  await afterStaffWrite(ws);
}

export async function deleteInternTemplate(ws: string, id: string) {
  await rpc("intern_template_delete", { p_workspace: ws, p_id: id }, "Не удалось удалить задание", () => null);
  await afterStaffWrite(ws);
}

// --- Полный контроль ответственного (SQL 20261057) ---------------------

/** Правка выданного задания: этап, сценарий, инструкция. */
export async function editInternTask(ws: string, taskId: string, stage: InternStage, scenario: string, instructions: string) {
  await rpc(
    "intern_task_edit",
    { p_workspace: ws, p_task: taskId, p_stage: stage, p_scenario: scenario, p_instructions: instructions },
    "Не удалось изменить задание",
    () => null
  );
  await afterStaffWrite(ws);
}

/** Изменить поставленную оценку и комментарий. */
export async function regradeInternTask(ws: string, taskId: string, score: number, review: string) {
  await rpc("intern_regrade", { p_workspace: ws, p_task: taskId, p_score: score, p_review: review }, "Не удалось изменить оценку", () => null);
  await afterStaffWrite(ws);
}

/** Вернуть оценённое задание в работу (оценка снимается). */
export async function reopenInternTask(ws: string, taskId: string, note: string) {
  await rpc("intern_reopen", { p_workspace: ws, p_task: taskId, p_note: note }, "Не удалось вернуть в работу", () => null);
  await afterStaffWrite(ws);
}

/** Удалить запись из истории. */
export async function deleteInternTask(ws: string, taskId: string) {
  await rpc("intern_task_delete", { p_workspace: ws, p_task: taskId }, "Не удалось удалить запись", () => null);
  await afterStaffWrite(ws);
}

/** Удалить стажёра совсем — вместе с заданиями. */
export async function deleteIntern(ws: string, id: string) {
  await rpc("intern_delete", { p_workspace: ws, p_id: id }, "Не удалось удалить стажёра", () => null);
  await afterStaffWrite(ws);
}

export async function approveIntern(ws: string, id: string, nick: string) {
  await rpc("intern_approve", { p_workspace: ws, p_id: id, p_nick: nick }, "Не удалось подтвердить вход", () => null);
  await afterStaffWrite(ws);
}

/**
 * «Взять в команду»: стажёр становится участником компании («Технарь», его
 * ник). Запись участника и копию прав делает база; тень участника в
 * Firestore — следом, best-effort (её пишет руководство; у ответственного-
 * технаря правила не пустят — тогда тень допишет сессия Owner при сверке).
 */
export async function promoteIntern(ws: string, id: string): Promise<{ uid: string; nickLabel: string | null; deskId: string | null }> {
  const res = await rpc("intern_promote", { p_workspace: ws, p_id: id }, "Не удалось взять в команду", (data) => {
    const o = asObject(data);
    return { uid: str(o.uid), nickLabel: strOrNull(o.nickLabel), deskId: strOrNull(o.deskId) };
  });
  await afterStaffWrite(ws);
  if (res.uid) {
    void (async () => {
      try {
        const { fetchCoreMember, shadowMemberSet } = await import("@/services/coreStore");
        const member = await fetchCoreMember(ws, res.uid);
        if (member) await shadowMemberSet(ws, res.uid, member as unknown as Record<string, unknown>);
      } catch {
        /* нет прав на тень — допишет сессия Owner */
      }
    })();
  }
  return res;
}

export async function giveInternTask(ws: string, internId: string, stage: InternStage, scenario: string, instructions: string) {
  await rpc(
    "intern_give",
    { p_workspace: ws, p_intern: internId, p_stage: stage, p_scenario: scenario, p_instructions: instructions },
    "Не удалось выдать задание",
    () => null
  );
  await afterStaffWrite(ws);
}

/**
 * Добавить задание в любой момент (SQL 20261066): открытого нет — выдаётся
 * сразу, иначе встаёт в очередь. Базы без очереди — прежняя выдача.
 */
export async function addInternTask(
  ws: string,
  internId: string,
  stage: InternStage,
  scenario: string,
  instructions: string
): Promise<"active" | "queued"> {
  const args = { p_workspace: ws, p_intern: internId, p_stage: stage, p_scenario: scenario, p_instructions: instructions };
  const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_add_task", args)), "Не удалось добавить задание");
  if (error && isSbMissingError(error)) {
    await giveInternTask(ws, internId, stage, scenario, instructions);
    return "active";
  }
  if (error) throw new Error(internErrorText(error, "Не удалось добавить задание"));
  await afterStaffWrite(ws);
  return parseInternTask(data)?.status === "queued" ? "queued" : "active";
}

/** Поставить задание очереди первым. */
export async function moveInternTaskFirst(ws: string, taskId: string) {
  await rpc("intern_task_first", { p_workspace: ws, p_task: taskId }, "Не удалось переставить задание", () => null);
  await afterStaffWrite(ws);
}

export async function gradeInternTask(ws: string, taskId: string, score: number, review: string) {
  await rpc("intern_grade", { p_workspace: ws, p_task: taskId, p_score: score, p_review: review }, "Не удалось поставить оценку", () => null);
  await afterStaffWrite(ws);
}

export async function returnInternTask(ws: string, taskId: string, note: string) {
  await rpc("intern_return", { p_workspace: ws, p_task: taskId, p_note: note }, "Не удалось вернуть на доработку", () => null);
  await afterStaffWrite(ws);
}

export async function cancelInternTask(ws: string, taskId: string) {
  await rpc("intern_cancel", { p_workspace: ws, p_task: taskId }, "Не удалось отменить задание", () => null);
  await afterStaffWrite(ws);
}

// ---------------------------------------------------------------------
// Меню: веду ли я отдел и сколько работ ждут проверки. Один крошечный запрос
// на вкладку; у ответственного и Owner — перечитка раз в 90 с на видимой
// вкладке и при возврате на неё.
// ---------------------------------------------------------------------

export interface InternNav {
  canManage: boolean;
  isOwner: boolean;
  isMentor: boolean;
  hasMentor: boolean;
  waiting: number;
}

export interface InternNavSnapshot {
  status: LoadStatus;
  data: InternNav | null;
}

const NAV_IDLE: InternNavSnapshot = { status: "idle", data: null };
const NAV_POLL_MS = 90_000;
const NAV_STALE_MS = 2 * 60_000;

interface NavEntry {
  snap: InternNavSnapshot;
  loadedAt: number;
  inflight: Promise<void> | null;
  users: number;
  timer: ReturnType<typeof setInterval> | null;
}

const navEntries = new Map<string, NavEntry>();
const navListeners = new Set<() => void>();

function navEntryOf(ws: string): NavEntry {
  let entry = navEntries.get(ws);
  if (!entry) {
    entry = { snap: NAV_IDLE, loadedAt: 0, inflight: null, users: 0, timer: null };
    navEntries.set(ws, entry);
  }
  return entry;
}

function setNavSnap(ws: string, snap: InternNavSnapshot) {
  navEntryOf(ws).snap = snap;
  for (const l of [...navListeners]) l();
}

export function parseInternNav(data: unknown): InternNav {
  const o = asObject(data);
  return {
    canManage: o.canManage === true,
    isOwner: o.isOwner === true,
    isMentor: o.isMentor === true,
    hasMentor: o.hasMentor === true,
    waiting: numOrNull(o.waiting) ?? 0,
  };
}

function loadNav(ws: string): Promise<void> {
  const entry = navEntryOf(ws);
  if (entry.inflight) return entry.inflight;
  entry.inflight = (async () => {
    try {
      const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_nav", { p_workspace: ws })), "Стажёры");
      if (error) {
        const missing = isSbMissingError(error);
        if (!missing) console.warn("[interns] nav read failed", error);
        if (!entry.snap.data) setNavSnap(ws, { status: missing ? "missing" : "error", data: null });
        return;
      }
      entry.loadedAt = Date.now();
      const next = parseInternNav(data);
      const prev = entry.snap.data;
      // Тот же ответ — без перерисовки каркаса.
      if (
        !prev ||
        prev.canManage !== next.canManage ||
        prev.isOwner !== next.isOwner ||
        prev.isMentor !== next.isMentor ||
        prev.hasMentor !== next.hasMentor ||
        prev.waiting !== next.waiting ||
        entry.snap.status !== "ready"
      ) {
        setNavSnap(ws, { status: "ready", data: next });
      }
      syncNavTimer(ws);
    } catch (error) {
      console.warn("[interns] nav read failed", error);
    } finally {
      entry.inflight = null;
    }
  })();
  return entry.inflight;
}

function syncNavTimer(ws: string) {
  const entry = navEntryOf(ws);
  const want = entry.users > 0 && entry.snap.data?.canManage === true;
  if (want && !entry.timer) {
    entry.timer = setInterval(() => {
      if (visibleNow()) void loadNav(ws);
    }, NAV_POLL_MS);
  } else if (!want && entry.timer) {
    clearInterval(entry.timer);
    entry.timer = null;
  }
}

let navVisibilityBound = false;
function bindNavVisibility() {
  if (navVisibilityBound || typeof document === "undefined") return;
  navVisibilityBound = true;
  const onBack = () => {
    if (!visibleNow()) return;
    for (const [ws, entry] of navEntries) {
      if (entry.users > 0 && entry.snap.data?.canManage && Date.now() - entry.loadedAt > NAV_STALE_MS) void loadNav(ws);
    }
  };
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
}

function retainNav(ws: string) {
  const entry = navEntryOf(ws);
  entry.users += 1;
  bindNavVisibility();
  if (entry.snap.status === "idle" || entry.snap.status === "error") void loadNav(ws);
  syncNavTimer(ws);
  return () => {
    entry.users = Math.max(0, entry.users - 1);
    syncNavTimer(ws);
  };
}

function subscribeNav(listener: () => void) {
  navListeners.add(listener);
  return () => navListeners.delete(listener);
}

export function useInternNav(ws: string | null | undefined, enabled: boolean): InternNavSnapshot {
  useEffect(() => {
    if (!ws || !enabled) return;
    return retainNav(ws);
  }, [ws, enabled]);
  return useSyncExternalStore(subscribeNav, () => (ws && enabled ? navEntryOf(ws).snap : NAV_IDLE));
}

// ---------------------------------------------------------------------
// Сторона стажёра (/intern).
// ---------------------------------------------------------------------

export interface InternSeat {
  workspaceId: string;
  workspaceName: string;
  internId: string;
  name: string;
  nick: string | null;
  archived: boolean;
  /** Вход подтверждён — можно получать задания. */
  approved: boolean;
  /** Взят в команду — пора в рабочий кабинет. */
  promoted: boolean;
  joinedAt: number | null;
  general: string;
  generalUpdatedAt: number | null;
  stageNotes: InternStageNotes;
  /** Сколько заданий ждёт впереди (сами задания стажёру не показываются). */
  queued: number;
  tasks: InternTask[];
}

export function parseInternMe(data: unknown): InternSeat[] {
  const o = asObject(data);
  const out: InternSeat[] = [];
  for (const item of Array.isArray(o.interns) ? o.interns : []) {
    const s = asObject(item);
    if (typeof s.workspaceId !== "string" || typeof s.internId !== "string") continue;
    out.push({
      workspaceId: s.workspaceId,
      workspaceName: str(s.workspaceName),
      internId: s.internId,
      name: str(s.name),
      nick: strOrNull(s.nick),
      archived: s.archived === true,
      approved: s.approved === true,
      promoted: s.promoted === true,
      joinedAt: numOrNull(s.joinedAt),
      general: str(s.general),
      generalUpdatedAt: numOrNull(s.generalUpdatedAt),
      stageNotes: parseStageNotes(s.stageNotes),
      queued: numOrNull(s.queued) ?? 0,
      tasks: parseTasks(s.tasks),
    });
  }
  return out;
}

export type InternMeResult = { kind: "ok"; seats: InternSeat[] } | { kind: "missing" } | { kind: "error"; message: string };

export async function fetchInternMe(): Promise<InternMeResult> {
  let res: { data: unknown; error: { code?: string; message?: string } | null };
  try {
    res = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_me", {})), "Кабинет");
  } catch {
    return { kind: "error", message: "Нет связи с сайтом. Проверьте интернет и нажмите «Повторить»." };
  }
  const { data, error } = res;
  if (error) {
    if (isSbMissingError(error)) return { kind: "missing" };
    return { kind: "error", message: internErrorText(error, "Не удалось открыть кабинет") };
  }
  return { kind: "ok", seats: parseInternMe(data) };
}

export type InternJoinResult = { ok: true; workspaceId: string } | { ok: false; message: string };

const JOIN_REASON: Record<string, string> = {
  "bad code": "Код не подходит. Проверьте буквы и цифры или попросите у ответственного новый.",
  "code used": "По этому коду уже вошёл другой аккаунт. Попросите у ответственного новый код.",
  "already intern": "Этот аккаунт уже стажёр в этой компании.",
  archived: "Стажировка по этому коду закрыта.",
  suspended: "Доступ компании приостановлен.",
  "too many": "Слишком много неверных попыток. Попробуйте через час.",
};

export async function joinIntern(code: string): Promise<InternJoinResult> {
  let res: { data: unknown; error: { code?: string; message?: string } | null };
  try {
    res = await withDbTimeout(Promise.resolve(supabaseRows.rpc("intern_join", { p_code: normalizeInternCode(code) })), "Вход по коду");
  } catch {
    return { ok: false, message: "Нет связи. Проверьте интернет и попробуйте ещё раз." };
  }
  const { data, error } = res;
  if (error) return { ok: false, message: internErrorText(error, "Не удалось войти по коду") };
  const o = asObject(data);
  if (o.ok === true && typeof o.workspaceId === "string") return { ok: true, workspaceId: o.workspaceId };
  return { ok: false, message: JOIN_REASON[str(o.reason)] ?? "Код не подходит." };
}

export async function submitInternTask(ws: string, taskId: string, link: string, note: string) {
  await rpc(
    "intern_submit",
    { p_workspace: ws, p_task: taskId, p_link: link.trim() || null, p_note: note.trim() || null },
    "Не удалось отправить",
    () => null
  );
}
