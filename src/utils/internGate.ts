import { useEffect, useState, useSyncExternalStore } from "react";
import { getDoc } from "firebase/firestore";
import { useLocation } from "react-router";
import { paths } from "@/firebase/firestore";
import { useAppBootstrap, type BootstrapPhase } from "@/hooks/useAppBootstrap";
import { addOwnWorkspaceId } from "@/services/authService";
import { checkCoreMembersImported, fetchCoreMember } from "@/services/coreStore";
import { fetchInternMe, type InternSeat } from "@/services/internService";
import { useAuthStore } from "@/store/authStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { isWorkspaceAdmin } from "@/utils/adminAccess";
import { withDbTimeout } from "@/utils/dbError";
import { isInternDevice, pendingInternCode, rememberInternCodeSent } from "@/utils/internDevice";

/**
 * «Весь сайт откроется, только если стажёра взяли в команду» (25.12.2026).
 *
 * Действующий стажёр без компании с ЛЮБОГО адреса попадает в свой кабинет
 * `/intern`: ни меню, ни заявок, ни создания компании он не видит. Раньше его
 * узнавали только по метке устройства — со второго телефона он упирался в
 * «подайте заявку». Теперь спрашиваем базу (`intern_me`), но ТОЛЬКО у тех, у
 * кого нет компании: сотруднику это не стоит ни одного запроса.
 *
 * Это удобство, а не замок: данные компании от стажёра закрыты правилами базы.
 */

export type InternGateResult = "intern" | "site" | "wait";

/**
 * `active` — место действует; `promoted` — взят в команду, но свой стол ещё не
 * открыл; `joined` — место действует, но его уже приняли мимо «Взять в команду»;
 * `archived` — стажировку закрыли; `none` — не стажёр; `failed` — база не ответила.
 */
export type InternSeatKind = "unknown" | "failed" | "active" | "promoted" | "joined" | "archived" | "none";

/**
 * Какой экран спрашивает: `app` — каркас приложения (заставку до списка
 * компаний рисует сам), `bare` — страница вне каркаса (заявка, создание
 * компании, лендинг, 404), `removed` — «вас нет среди участников»,
 * `portal` — сам кабинет стажёра.
 */
export type InternGateScreen = "app" | "bare" | "removed" | "portal";

export interface InternGateInput {
  screen: InternGateScreen;
  phase: BootstrapPhase;
  /** В профиле записана хотя бы одна компания. */
  member: boolean;
  /** Есть и другие компании — для `removed`: человек там сотрудник. */
  others: boolean;
  /** Администратор платформы: заводит компании, его не запираем. */
  admin: boolean;
  seat: InternSeatKind;
  /** Метка «здесь входил стажёр» — запасной ответ, когда база молчит. */
  device: boolean;
  /** Код приглашения стажёра из ссылки, который кабинет ещё не пробовал. */
  code: boolean;
  /** В браузере сохранён вход — до ответа Firebase видно, что это не гость. */
  savedLogin: boolean;
  /** Ждём уже слишком долго. */
  late: boolean;
}

export function internGateDecision(i: InternGateInput): InternGateResult {
  if (i.screen === "portal" || i.admin || i.phase === "unauthenticated") return "site";

  const hasCompany = i.phase === "ready" || i.phase === "workspace-data";
  // Сотрудник — всегда на сайт, даже если память ещё твердит «стажёр».
  if (hasCompany && (i.screen !== "removed" || i.others)) return "site";

  if (!hasCompany && i.phase !== "no-workspace") {
    // Ещё не знаем, есть ли компания. Каркас ждёт сам; страница вне каркаса
    // успела бы мигнуть чужим экраном. Гостя и сотрудника не задерживаем.
    if (i.screen !== "bare" || i.member || (i.phase === "auth" && !i.savedLogin)) return "site";
    if (!i.late) return "wait";
    return i.device && i.phase !== "auth" ? "intern" : "site";
  }

  if (i.code || i.seat === "active") return "intern";
  if (i.seat === "none" || i.seat === "archived") return "site";
  // Компанию в профиль только что дописали — ждём её список, а не мигаем формой заявки.
  if (i.seat === "joined") return i.screen === "app" && !i.late ? "wait" : "site";
  if (i.seat === "promoted") {
    // Ссылка-приглашение и заявка работают как обычно, а с главной — премьера:
    // её кнопка и открывает сайт. Уже нажал (компания в профиле есть, список
    // ещё едет) — ждём стол, а не показываем премьеру второй раз.
    if (i.screen !== "app") return "site";
    if (!i.member) return "intern";
    return i.late ? "site" : "wait";
  }
  if (i.seat === "unknown" && !i.late) return "wait";
  return i.device ? "intern" : "site";
}

export function internSeatKind(seats: readonly Pick<InternSeat, "archived" | "promoted">[]): InternSeatKind {
  if (seats.some((s) => !s.archived && !s.promoted)) return "active";
  if (seats.some((s) => s.promoted)) return "promoted";
  return seats.length > 0 ? "archived" : "none";
}

/**
 * Стажёра могли принять и без «Взять в команду»: по заявке или личной ссылкой.
 * Компанию в свой профиль дописывает только он сам, а страницы, которые это
 * делают, ему закрыты — без этой проверки он остался бы в кабинете навсегда.
 */
async function joinedElsewhere(uid: string, seats: readonly InternSeat[]): Promise<boolean> {
  let joined = false;
  for (const ws of new Set(seats.filter((s) => !s.archived && !s.promoted).map((s) => s.workspaceId))) {
    try {
      const member = await withDbTimeout(
        checkCoreMembersImported(ws).then((core) => (core ? fetchCoreMember(ws, uid) : getDoc(paths.member(ws, uid)).then((snap) => snap.data() as { role?: string } | undefined))),
        "Участник"
      );
      if (!member?.role) continue;
      await withDbTimeout(addOwnWorkspaceId(uid, ws), "Профиль");
      joined = true;
    } catch (e) {
      console.warn("[intern] участник ли — не узнали", e);
    }
  }
  return joined;
}

// ---------------------------------------------------------------------
// Ответ базы: один на вкладку, помним недолго.
// ---------------------------------------------------------------------

const MEMO_KEY = "nova:intern-seat";
/** Дольше этого заставку не держим. */
export const INTERN_WAIT_MS = 6_000;
/** Заявка, лендинг, своя компания: стажёры здесь — редкость, новых людей долго не держим. Опоздавший ответ стажёра всё равно уведёт. */
export const INTERN_WAIT_BARE_MS = 2_500;
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 30_000;

interface SeatMemo {
  uid: string;
  seat: InternSeatKind;
  at: number;
}

let memo: SeatMemo | null = null;
let askingUid: string | null = null;
/** Номер вопроса: ответ на забытый вопрос не должен вернуть старое. */
let turn = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readMemo(uid: string): SeatMemo | null {
  try {
    const m = JSON.parse(window.sessionStorage.getItem(MEMO_KEY) ?? "null") as SeatMemo | null;
    const known = m?.seat === "active" || m?.seat === "promoted" || m?.seat === "archived" || m?.seat === "none";
    return m && known && m.uid === uid && Date.now() - m.at < FRESH_MS ? m : null;
  } catch {
    return null;
  }
}

function putMemo(uid: string, seat: InternSeatKind) {
  memo = { uid, seat, at: Date.now() };
  // Сбой связи — не ответ, `joined` верно только сейчас: после перезагрузки спросим заново.
  if (seat !== "failed" && seat !== "joined") {
    try {
      window.sessionStorage.setItem(MEMO_KEY, JSON.stringify(memo));
    } catch {
      /* приватный режим — помним в памяти */
    }
  }
  listeners.forEach((fn) => fn());
}

export function internSeatOf(uid: string | null): InternSeatKind {
  if (!uid) return "unknown";
  if (memo?.uid !== uid) memo = readMemo(uid) ?? { uid, seat: "unknown", at: 0 };
  return memo.seat;
}

/** Спросить базу, если ответа нет или он устарел. Прошлый ответ до нового остаётся в силе — экран не мигает. */
export function askInternSeat(uid: string) {
  const seat = internSeatOf(uid);
  if (askingUid === uid) return;
  const age = Date.now() - (memo?.at ?? 0);
  if (seat !== "unknown" && age < (seat === "failed" ? RETRY_MS : FRESH_MS)) return;
  const my = ++turn;
  askingUid = uid;
  const giveUp = window.setTimeout(() => {
    if (my === turn && internSeatOf(uid) === "unknown") putMemo(uid, "failed");
  }, INTERN_WAIT_MS);
  void fetchInternMe().then(async (res) => {
    let kind: InternSeatKind = res.kind === "ok" ? internSeatKind(res.seats) : "none";
    if (res.kind === "ok" && kind === "active" && my === turn && (await joinedElsewhere(uid, res.seats))) kind = "joined";
    window.clearTimeout(giveUp);
    if (my !== turn) return;
    askingUid = null;
    if (res.kind === "ok") putMemo(uid, kind);
    else if (res.kind === "missing") putMemo(uid, "none");
    else if (internSeatOf(uid) === "unknown" || internSeatOf(uid) === "failed") putMemo(uid, "failed");
  });
}

/** В кабинете ответ меняется (вошёл по коду, взяли в команду) — после него спрашиваем заново. */
export function forgetInternSeat() {
  turn++;
  askingUid = null;
  memo = null;
  try {
    window.sessionStorage.removeItem(MEMO_KEY);
  } catch {
    /* не страшно */
  }
  listeners.forEach((fn) => fn());
}

/** Firebase хранит вход в localStorage (`browserLocalPersistence`) — видно сразу, без ожидания. */
function hasSavedLogin(): boolean {
  try {
    return Object.keys(window.localStorage).some((key) => key.startsWith("firebase:authUser:"));
  } catch {
    return false;
  }
}

export function useInternGate(screen: InternGateScreen): InternGateResult {
  const { phase } = useAppBootstrap();
  const { pathname } = useLocation();
  const uid = useAuthStore((s) => s.firebaseUser?.uid ?? null);
  const admin = useAuthStore((s) => isWorkspaceAdmin(s.profile?.email ?? s.firebaseUser?.email));
  const member = useAuthStore((s) => Boolean(s.profile?.workspaceIds?.length));
  const others = useWorkspaceStore((s) => s.workspaces.length > 1);
  const seat = useSyncExternalStore(subscribe, () => internSeatOf(uid));
  // Один раз на экран: код, с которым мы сейчас уводим, не должен «пропасть» посреди перехода.
  const [code] = useState(pendingInternCode);
  const [late, setLate] = useState(false);
  const device = isInternDevice();

  // Сотруднику — короткий путь: ни хранилища, ни базы.
  const staff = screen !== "removed" && (phase === "ready" || phase === "workspace-data");
  const gate: InternGateResult = staff
    ? "site"
    : internGateDecision({
        screen,
        phase,
        member,
        others,
        admin,
        seat,
        device,
        code: Boolean(code),
        savedLogin: hasSavedLogin(),
        late,
      });

  const ask = !staff && screen !== "portal" && !admin && !code && (phase === "no-workspace" || (screen === "removed" && !others));
  useEffect(() => {
    if (ask && uid) askInternSeat(uid);
  }, [ask, uid, pathname]);

  useEffect(() => {
    if (gate !== "wait") return;
    const timer = window.setTimeout(() => setLate(true), screen === "bare" && !device ? INTERN_WAIT_BARE_MS : INTERN_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [gate, screen, device]);

  useEffect(() => {
    if (gate === "intern" && code) rememberInternCodeSent(code);
  }, [gate, code]);

  useEffect(() => {
    if (screen !== "portal") return;
    forgetInternSeat();
    return forgetInternSeat;
  }, [screen]);

  return gate;
}
