import {
  deleteDoc,
  deleteField,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/firebase/firebase";
import { getDocsResumable, paths, withErrorReporting } from "@/firebase/firestore";
import { COLOR_PRESETS } from "@/components/common/ColorPicker";
import { displayNameOf, realNameOf } from "@/utils/displayName";
import { generateId } from "@/utils/id";
import { withDbTimeout } from "@/utils/dbError";
import { addOwnWorkspaceId } from "@/services/authService";
import { usesSupabaseRows } from "@/services/rows/rowsBackend";
import { putMemberAcl, removeMemberAcl, setObserverAcl } from "@/services/rows/rowAclService";
import { dropDeskObserverDoc } from "@/services/deskObserverService";
import { EXTRA_ROLES, type Role, type StatusOption, type Workspace, type WorkspaceMember } from "@/types";
import { fetchPagesFresh } from "@/services/pageService";
import { SB_DEL } from "@/services/sb/docStore";
import {
  commitCore,
  coreMembersBackendFor,
  fetchCoreInvite,
  fetchCoreMember,
  fetchCoreMembers,
  inviteWrite,
  memberWrite,
  rpcClaimInvites,
  rpcMemberPurge,
  rpcNickAdd,
  rpcNickInactive,
  rpcNickLink,
  rpcNickRename,
  shadowMemberDelete,
  shadowMemberPatch,
  shadowMemberSet,
} from "@/services/coreStore";

/** Участники этого workspace живут в Supabase (ядро переехало, отметка стоит). */
function membersOnSupabase(workspaceId: string): boolean {
  return coreMembersBackendFor(workspaceId) === "supabase";
}

function sortMembers(members: WorkspaceMember[]) {
  return members.sort((a, b) => a.invitedAt - b.invitedAt);
}

export function normalizeMemberEmail(email?: string | null): string {
  return email?.trim().toLowerCase() ?? "";
}

/** Hide invite stubs that already have an active member or a pending join on the same email. */
export function visibleMemberRoster(
  members: WorkspaceMember[],
  pendingJoinEmails: Iterable<string>
): WorkspaceMember[] {
  const joinEmails = new Set(Array.from(pendingJoinEmails, normalizeMemberEmail).filter(Boolean));
  const activeEmails = new Set(
    members
      .filter((m) => m.status === "active")
      .map((m) => normalizeMemberEmail(m.email))
      .filter(Boolean)
  );
  const seenInvited = new Set<string>();
  const out: WorkspaceMember[] = [];
  for (const member of members) {
    if (member.status !== "invited") {
      out.push(member);
      continue;
    }
    const email = normalizeMemberEmail(member.email);
    if (!email || seenInvited.has(email)) continue;
    if (joinEmails.has(email) || activeEmails.has(email)) continue;
    seenInvited.add(email);
    out.push(member);
  }
  return out;
}

export const QUIET_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Active members silent for 7 days. lastActiveAt, else joinedAt. Not presence (10 min). */
export function quietActiveMembers(
  members: WorkspaceMember[],
  myUid?: string | null,
  now = Date.now()
): WorkspaceMember[] {
  return members
    .filter((m) => {
      if (m.status !== "active") return false;
      if (myUid && m.uid && m.uid === myUid) return false;
      const ts = m.lastActiveAt || m.joinedAt;
      if (!ts) return false;
      return now - ts > QUIET_AFTER_MS;
    })
    .sort((a, b) => (a.lastActiveAt || a.joinedAt || 0) - (b.lastActiveAt || b.joinedAt || 0));
}


/**
 * Весь список участников — разово, но через подписку с resume-токеном
 * (`getDocsResumable`): на входе и при каждом «обновить список» `getDocs`
 * платил за всех участников заново, а так — только за тех, чей документ
 * поменялся с прошлого чтения.
 */
export async function fetchMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  if (membersOnSupabase(workspaceId)) {
    const list = await fetchCoreMembers(workspaceId);
    if (list) return list;
  }
  const snapshot = await getDocsResumable(paths.members(workspaceId));
  return sortMembers(snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as WorkspaceMember));
}

/**
 * Live listener for THIS user's membership only (role, hidden pages, simulation).
 * Does not listen to the rest of the members collection — presence heartbeats
 * on other docs would otherwise fan out a billed snapshot to every client.
 */
/** Backoff before re-attaching the own-member listener after a failed snapshot. */
const OWN_MEMBER_RETRY_DELAYS_MS = [1500, 4000, 10000];

export function subscribeToOwnMember(
  workspaceId: string,
  uid: string,
  onData: (member: WorkspaceMember | null) => void,
  onError?: (error: import("firebase/firestore").FirestoreError) => void
) {
  let cancelled = false;
  let emittedOnce = false;
  let attempt = 0;
  let unsubscribe: (() => void) | null = null;
  let retryTimer: number | null = null;

  function attach() {
    unsubscribe = onSnapshot(
      paths.member(workspaceId, uid),
      (snapshot) => {
        if (cancelled) return;
        // Same race as the old collection listener: a missing cache doc is not "not a member".
        if (snapshot.metadata.fromCache && !snapshot.exists() && !emittedOnce) {
          return;
        }
        emittedOnce = true;
        attempt = 0;
        onData(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as unknown as WorkspaceMember) : null);
      },
      (error) => {
        if (cancelled) return;
        // A denied read is NOT the same fact as "this account has no member
        // row". It used to be reported through onData(null) — the SUCCESS
        // path — which made useWorkspace mark members as CONFIRMED-ready with
        // no member data at all, so findOwnMembership found nothing and the
        // role silently fell back to "viewer": a fully authorized Технарь saw
        // «нет доступа» / read-only everywhere. The Owner never reproduced it
        // because usePermissions short-circuits them via isOwnerOfWorkspace
        // (read off the workspace doc, not the member doc). Current rules do
        // allow reading your own member doc even when it doesn't exist, so a
        // denial here means something anomalous (usually the auth token not
        // attached yet on a cold boot) — report it as unconfirmed and retry,
        // never as an authoritative "no membership".
        //
        // onSnapshot does not re-attach itself after an error, so without
        // this retry an unconfirmed state was terminal until a full reload.
        unsubscribe?.();
        unsubscribe = null;
        const delay = OWN_MEMBER_RETRY_DELAYS_MS[attempt];
        if (delay !== undefined) {
          attempt += 1;
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (!cancelled) attach();
          }, delay);
        }
        withErrorReporting(onError)(error);
      }
    );
  }

  attach();

  return () => {
    cancelled = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    unsubscribe?.();
  };
}

/**
 * Resolve THIS signed-in account's member row.
 * Must prefer uid. Matching any row with the same email (old `find` OR) lets an
 * email-keyed invite stub (uid "", role viewer) win over the real uid-keyed
 * owner/admin doc — after Users panel refetches the roster, canAccessPage then
 * treats the signed-in user as a Viewer and every table looks locked.
 */
export function findOwnMembership(
  members: WorkspaceMember[],
  uid?: string | null,
  email?: string | null
): WorkspaceMember | null {
  const normalizedEmail = email?.trim().toLowerCase() || "";
  if (uid) {
    const active = members.find((m) => m.uid === uid && m.status !== "invited");
    if (active) return active;
  }
  if (!normalizedEmail) return null;
  // Invite stubs are email-keyed and have no uid / status invited — never treat them as the signed-in row.
  return (
    members.find(
      (m) =>
        Boolean(m.uid) &&
        m.status !== "invited" &&
        m.email?.trim().toLowerCase() === normalizedEmail &&
        (!uid || m.uid === uid)
    ) ?? null
  );
}

export function mergeOwnMember(members: WorkspaceMember[], own: WorkspaceMember | null): WorkspaceMember[] {
  if (!own) return members;
  let idx = own.uid ? members.findIndex((m) => m.uid === own.uid) : -1;
  if (idx === -1 && own.email) {
    const email = own.email.trim().toLowerCase();
    idx = members.findIndex((m) => !m.uid && m.email?.trim().toLowerCase() === email);
  }
  if (idx === -1) return sortMembers([...members, own]);
  const next = members.slice();
  next[idx] = { ...next[idx], ...own };
  return next;
}

/** Creates a pending invite, keyed temporarily by email until the user signs in. */
export async function inviteMember(
  workspaceId: string,
  email: string,
  role: Role,
  invitedBy: string
) {
  if (!db) throw new Error("Firebase не настроен");
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) throw new Error("Введите email");
  const existing = (await fetchMembers(workspaceId)).find(
    (m) => m.email?.trim().toLowerCase() === normalizedEmail
  );
  if (existing) {
    throw new Error(
      existing.status === "invited"
        ? "Этому email уже отправлено приглашение"
        : "Этот email уже в workspace"
    );
  }
  // Email-keyed stub: no uid field. Empty uid:"" made findOwnMembership treat
  // the invite as a real row and locked tables after claim.
  const member: Omit<WorkspaceMember, "uid"> = {
    email: normalizedEmail,
    name: normalizedEmail.split("@")[0],
    role,
    status: "invited",
    invitedAt: Date.now(),
    invitedBy,
    inviteToken: generateId("inv"),
  };
  if (membersOnSupabase(workspaceId)) {
    await commitCore(workspaceId, [inviteWrite(normalizedEmail, "set", member as unknown as Record<string, unknown>)], { optimistic: true });
    // Тень-стаб в Firestore: по нему правило принятия приглашения пускает
    // приглашённого завести свою тень участника при входе.
    await shadowMemberSet(workspaceId, normalizedEmail, member as unknown as Record<string, unknown>);
    return member as WorkspaceMember;
  }
  await setDoc(paths.member(workspaceId, normalizedEmail), member);
  return member as WorkspaceMember;
}


/** Delete an email-keyed invite stub only. Never members/{uid} and never uid "". */
export async function cancelInvite(workspaceId: string, email: string) {
  if (!db) return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) throw new Error("Нет email для отмены приглашения");
  if (membersOnSupabase(workspaceId)) {
    const invite = await fetchCoreInvite(workspaceId, normalized);
    if (invite !== undefined) {
      if (!invite) throw new Error("Приглашение не найдено");
      await commitCore(workspaceId, [inviteWrite(normalized, "delete")], { optimistic: true });
      await shadowMemberDelete(workspaceId, normalized);
      return;
    }
  }
  const snap = await getDoc(paths.member(workspaceId, normalized));
  const data = snap.exists() ? (snap.data() as WorkspaceMember) : null;
  if (!data || data.status !== "invited") {
    throw new Error("Приглашение не найдено");
  }
  await deleteDoc(snap.ref);
}

/** After approve/claim: drop leftover members/{email} invite stub if it is still invited. */
export async function deleteInvitedStubIfPresent(workspaceId: string, email: string, keepUid?: string) {
  if (!db) return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  if (keepUid && normalized === keepUid) return;
  if (membersOnSupabase(workspaceId)) {
    const invite = await fetchCoreInvite(workspaceId, normalized);
    if (invite !== undefined) {
      if (invite) await commitCore(workspaceId, [inviteWrite(normalized, "delete")]);
      await shadowMemberDelete(workspaceId, normalized);
      return;
    }
  }
  const snap = await getDoc(paths.member(workspaceId, normalized));
  if (!snap.exists()) return;
  const data = snap.data() as WorkspaceMember;
  if (data.status !== "invited") return;
  await deleteDoc(snap.ref);
}

export async function resendInvite(workspaceId: string, email: string) {
  if (!db) return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  if (membersOnSupabase(workspaceId)) {
    const patch = { invitedAt: Date.now(), inviteToken: generateId("inv") };
    await commitCore(workspaceId, [inviteWrite(normalized, "merge", patch)], { optimistic: true });
    await shadowMemberPatch(workspaceId, normalized, patch);
    return;
  }
  await setDoc(
    paths.member(workspaceId, normalized),
    { invitedAt: Date.now(), inviteToken: generateId("inv") },
    { merge: true }
  );
}

/**
 * Живые столы технаря человека: стол ОС, неактуальные и дашборды не в счёт,
 * свои (он завёл) — первыми. Раньше считались все столы, где он
 * ответственный, и смена роли Тимлида со столом ОС на Технаря упиралась в
 * «у технаря может быть только один стол» (жалоба владельца 17.12.2026).
 */
function liveTechDesksOf<T extends { responsibleUserId?: string | null; createdBy?: string | null; osDesk?: boolean; inactive?: boolean; isDashboard?: boolean; order?: number }>(pages: T[], uid: string): T[] {
  return pages
    .filter((p) => p.responsibleUserId === uid && !p.osDesk && !p.inactive && !p.isDashboard)
    .sort((a, b) => Number(b.createdBy === uid) - Number(a.createdBy === uid) || (a.order ?? 0) - (b.order ?? 0));
}

export async function changeMemberRole(workspaceId: string, uid: string, role: Role, currentExtraRoles?: Role[]) {
  if (!db) return;
  // The new main role can't stay an add-on as well.
  const extrasLeft = currentExtraRoles?.includes(role) ? currentExtraRoles.filter((r) => r !== role) : null;
  const extrasPatch: { extraRoles?: Role[] } =
    extrasLeft ? { extraRoles: (extrasLeft.length ? extrasLeft : deleteField()) as Role[] } : {};
  if (role === "manager") {
    const own = liveTechDesksOf(await fetchPagesFresh(workspaceId), uid);
    if (membersOnSupabase(workspaceId)) {
      // Лишние столы база уберёт в «Неактуальные» сама (SQL 20261068):
      // один живой стол технаря остаётся, второго не заводится.
      await commitMemberRole(workspaceId, uid, role, extrasLeft, uid.includes("@") ? null : (own[0]?.id ?? null));
      return;
    }
    if (own.length > 1) {
      throw new Error("Сначала уберите лишние столы в «Неактуальные» — у технаря один свой стол");
    }
    const only = own[0];
    if (only) {
      const batch = writeBatch(db);
      batch.set(paths.member(workspaceId, uid), { role, ...extrasPatch }, { merge: true });
      batch.set(paths.managerPageClaim(workspaceId, uid), {
        uid,
        pageId: only.id,
        createdAt: Date.now(),
      });
      await batch.commit();
      await pushMemberToRowsAcl(workspaceId, uid);
      return;
    }
  }
  if (membersOnSupabase(workspaceId)) {
    await commitMemberRole(workspaceId, uid, role, extrasLeft, null);
    return;
  }
  await setDoc(paths.member(workspaceId, uid), { role, ...extrasPatch }, { merge: true });
  await pushMemberToRowsAcl(workspaceId, uid);
}

/**
 * Роль/вторая роль в Supabase: одна запись документа участника (копию прав
 * ведёт триггер), потом тень в Firestore и claim технаря — best-effort, той
 * же пачкой, что раньше.
 */
async function commitMemberRole(workspaceId: string, uid: string, role: Role | null, extraRoles: Role[] | null, claimPageId: string | null) {
  if (!db) return;
  const patch: Record<string, unknown> = {};
  if (role) patch.role = role;
  if (extraRoles !== null) patch.extraRoles = extraRoles.length ? extraRoles : SB_DEL;
  // Роль ещё не принятого приглашения (id — почта) правится у приглашения.
  const write = uid.includes("@") ? inviteWrite(uid, "merge", patch) : memberWrite(uid, "merge", patch);
  await commitCore(workspaceId, [write], { optimistic: true });
  try {
    const batch = writeBatch(db);
    const shadow: Record<string, unknown> = {};
    if (role) shadow.role = role;
    if (extraRoles !== null) shadow.extraRoles = extraRoles.length ? extraRoles : deleteField();
    batch.set(paths.member(workspaceId, uid), shadow, { merge: true });
    if (claimPageId) batch.set(paths.managerPageClaim(workspaceId, uid), { uid, pageId: claimPageId, createdAt: Date.now() });
    await batch.commit();
  } catch (error) {
    console.warn("[core] тень участника / claim в Firestore не обновлены — доведёт сверка Owner", error);
  }
}

/**
 * Add-on roles (Технарь, ОС) on top of the main one — Owner + Технарь, Тимлид +
 * Технарь, Тимлид + ОС. Owner/Тимлид only, and a Тимлид never on their own
 * doc (firestore.rules). A Тимлид/ОС/Viewer who becomes a Технарь with exactly
 * one own desk gets the one-desk claim, same as changeMemberRole(manager).
 */
export async function setMemberExtraRoles(workspaceId: string, uid: string, mainRole: Role, extraRoles: Role[]) {
  if (!db) return;
  const next = EXTRA_ROLES.filter((r) => r !== mainRole && extraRoles.includes(r));
  const patch = { extraRoles: (next.length ? next : deleteField()) as Role[] };
  if (next.includes("manager") && mainRole !== "owner" && mainRole !== "admin") {
    const own = liveTechDesksOf(await fetchPagesFresh(workspaceId), uid);
    if (membersOnSupabase(workspaceId)) {
      await commitMemberRole(workspaceId, uid, null, next, own[0]?.id ?? null);
      return;
    }
    if (own.length === 1) {
      const batch = writeBatch(db);
      batch.set(paths.member(workspaceId, uid), patch, { merge: true });
      batch.set(paths.managerPageClaim(workspaceId, uid), { uid, pageId: own[0].id, createdAt: Date.now() });
      await batch.commit();
      await pushMemberToRowsAcl(workspaceId, uid);
      return;
    }
  }
  if (membersOnSupabase(workspaceId)) {
    await commitMemberRole(workspaceId, uid, null, next, null);
    return;
  }
  await setDoc(paths.member(workspaceId, uid), patch, { merge: true });
  await pushMemberToRowsAcl(workspaceId, uid);
}

export const OS_NICK_MAX_LENGTH = 32;
export const NICK_MAX_LENGTH = OS_NICK_MAX_LENGTH;

/**
 * Три вида ников с ОДНОЙ моделью — по разделам «Команды»: ник ОС живёт в
 * «Ответственном» (`responsibleOptions`, по нему считаются заказы ОС), ник
 * технаря — в своём списке `techNickOptions`, ник раздела «Другие» (Owner,
 * Admin, Тимлид без второй роли, Viewer) — в `otherNickOptions`. Смешивать
 * списки нельзя: любой столбец «Ответственный» считается ОС-столбцом, а
 * технари и «Другие» — разные разделы графика и «Технарей».
 */
export type NickKind = "os" | "tech" | "other";

export const NICK_KIND_META: Record<
  NickKind,
  {
    list: "responsibleOptions" | "techNickOptions" | "otherNickOptions";
    label: "osNick" | "techNick" | "otherNick";
    value: "osNickValue" | "techNickValue" | "otherNickValue";
    title: string;
    listName: string;
  }
> = {
  os: { list: "responsibleOptions", label: "osNick", value: "osNickValue", title: "Ник ОС", listName: "«Ответственный»" },
  tech: { list: "techNickOptions", label: "techNick", value: "techNickValue", title: "Ник технаря", listName: "«Ники технарей»" },
  other: { list: "otherNickOptions", label: "otherNick", value: "otherNickValue", title: "Ник", listName: "«Ники: другие»" },
};

export function nickOptionsOf(workspace: Partial<Workspace> | null | undefined, kind: NickKind): StatusOption[] {
  return (workspace?.[NICK_KIND_META[kind].list] as StatusOption[] | undefined) ?? [];
}

export function memberNickValue(member: Partial<WorkspaceMember> | null | undefined, kind: NickKind): string | null {
  return (member?.[NICK_KIND_META[kind].value] as string | undefined) || null;
}

/** Ник как его показывать: текущая подпись варианта, иначе сохранённая. */
export function nickLabelOf(
  member: Partial<WorkspaceMember> | null | undefined,
  kind: NickKind,
  options: StatusOption[] | undefined
): string | null {
  const value = memberNickValue(member, kind);
  if (!value) return null;
  const option = options?.find((o) => o.value === value);
  return option?.label.trim() || (member?.[NICK_KIND_META[kind].label] as string | undefined)?.trim() || null;
}

/** The ОС nick as shown everywhere: its «Ответственный» option's current label, else the saved nick. */
export function osNickLabel(
  member: Pick<WorkspaceMember, "osNick" | "osNickValue"> | null | undefined,
  responsibleOptions: StatusOption[] | undefined
): string | null {
  return nickLabelOf(member, "os", responsibleOptions);
}

export type NickTarget = { optionValue: string } | { newNick: string };

export const displayNameOfMember = displayNameOf;

/**
 * Свободен ли ник — по СВЕЖЕМУ запросу к серверу, а не по списку участников в
 * браузере: тот не живой, и ник, закреплённый другим руководителем минуту
 * назад, выглядел бы свободным. Два ОС с одним `osNickValue` читали бы заказы
 * и ставили оценки друг за друга (правила смотрят только на свой ник).
 * Запрос внутри транзакции SDK не умеет — поэтому здесь, прямо перед ней, а
 * транзакция сверяет, что ник всё тот же (`expectedValue`).
 *
 * Возвращает value существующего варианта, в который попадёт выбор, или null,
 * если ник будет новым (держателей у нового быть не может).
 */
export async function assertNickFree(input: {
  workspaceId: string;
  kind: NickKind;
  target: NickTarget;
  selfUid: string;
  previous?: { label?: string | null; value?: string | null } | null;
}): Promise<string | null> {
  if (!db) return null;
  const meta = NICK_KIND_META[input.kind];
  // Оба чтения — строго с сервера (кэш соврал бы про занятость), а значит,
  // без связи они висят: потолок ожидания обязателен.
  const workspaceSnap = await withDbTimeout(getDocFromServer(paths.workspace(input.workspaceId)), "Проверка ника");
  const options = nickOptionsOf(workspaceSnap.data() as Partial<Workspace> | undefined, input.kind);
  const { option } = resolveNickOption(options, input.target, input.previous);
  if (!options.some((o) => o.value === option.value)) return null;
  const holders = await withDbTimeout(
    getDocsFromServer(query(paths.members(input.workspaceId), where(meta.value, "==", option.value))),
    "Проверка ника"
  );
  const other = holders.docs.map((d) => d.data() as WorkspaceMember).find((m) => m.uid !== input.selfUid);
  if (other) throw new Error(`Ник «${option.label}» уже закреплён за ${realNameOf(other)}`);
  return option.value;
}

/** Ник в транзакции должен совпасть с тем, что проверили на свободу. */
export function assertSameNick(option: StatusOption, existedBefore: boolean, expectedValue: string | null) {
  if (existedBefore ? option.value !== expectedValue : expectedValue !== null) {
    throw new Error("Список ников только что изменился — попробуйте ещё раз");
  }
}

/**
 * Найти или завести вариант ника в списке. `{ optionValue }` — уже есть в
 * списке; `{ newNick }` — берём вариант с таким именем (без учёта регистра),
 * иначе дописываем новый (со СТАРЫМ value человека, если его вариант когда-то
 * удалили и имя совпало — тогда вернутся и его старые заказы). Неактуальный
 * вариант, закреплённый за живым человеком, снова актуален. `nextOptions` —
 * новый список, если его нужно записать, иначе null.
 */
export function resolveNickOption(
  options: StatusOption[],
  target: NickTarget,
  previous?: { label?: string | null; value?: string | null } | null
): { option: StatusOption; nextOptions: StatusOption[] | null } {
  if ("optionValue" in target) {
    const option = options.find((o) => o.value === target.optionValue);
    if (!option) throw new Error("Этого ника уже нет в списке");
    return { option, nextOptions: option.inactive ? reviveOption(options, option.value) : null };
  }
  const nick = target.newNick.trim().slice(0, NICK_MAX_LENGTH);
  if (!nick) throw new Error("Введите ник");
  const lower = nick.toLowerCase();
  const existing = options.find((o) => o.label.trim().toLowerCase() === lower);
  if (existing) return { option: existing, nextOptions: existing.inactive ? reviveOption(options, existing.value) : null };
  const oldValueFree =
    Boolean(previous?.value) &&
    !options.some((o) => o.value === previous!.value) &&
    (previous?.label ?? "").trim().toLowerCase() === lower;
  const option: StatusOption = {
    value: oldValueFree ? previous!.value! : generateId("opt"),
    label: nick,
    color: COLOR_PRESETS[options.length % COLOR_PRESETS.length],
  };
  return { option, nextOptions: [...options, option] };
}

/**
 * Ник закрепили за живым аккаунтом — значит он снова в работе, и прятать его
 * в «Неактуальных» больше незачем. Ключ УДАЛЯЕМ: `undefined` внутри элемента
 * массива роняет запись целиком (ignoreUndefinedProperties выключен), а
 * `false` осталось бы мусором во всех документах.
 */
function reviveOption(options: StatusOption[], value: string): StatusOption[] {
  return options.map((o) => {
    if (o.value !== value) return o;
    const next = { ...o };
    delete next.inactive;
    return next;
  });
}

/**
 * Закрепить за участником ник (любого вида) или открепить (`target`
 * null). Тимлид/Owner only: self-service правило участника эти поля не
 * пускает, а Тимлид не может поставить ник сам себе. Варианты из списка не
 * удаляются: на нике могут висеть месяцы заказов (подпись меняет отдельная
 * `renameNickOption`, значение при этом прежнее). Возвращает value
 * закреплённого варианта.
 *
 * «Ник уже у другого» проверяется по списку участников на клиенте — правила
 * уникальность не держат (как и у ников ОС).
 */
export async function linkMemberNick(input: {
  workspaceId: string;
  uid: string;
  kind: NickKind;
  target: NickTarget | null;
  members: WorkspaceMember[];
}): Promise<string | null> {
  if (!db) return null;
  const meta = NICK_KIND_META[input.kind];
  if (membersOnSupabase(input.workspaceId)) {
    // Свободен ли ник, список и поля участника — одной транзакцией в базе.
    const result = await withDbTimeout(rpcNickLink(input.workspaceId, input.uid, input.kind, input.target), "Ник");
    await shadowMemberPatch(
      input.workspaceId,
      input.uid,
      result ? { [meta.label]: result.label, [meta.value]: result.value } : { [meta.label]: SB_DEL, [meta.value]: SB_DEL }
    );
    return result?.value ?? null;
  }
  const workspaceRef = paths.workspace(input.workspaceId);
  const memberRef = paths.member(input.workspaceId, input.uid);
  const target = input.target;
  let expectedValue: string | null = null;
  if (target) {
    const current = input.members.find((m) => m.uid === input.uid);
    expectedValue = await assertNickFree({
      workspaceId: input.workspaceId,
      kind: input.kind,
      target,
      selfUid: input.uid,
      previous: current
        ? { label: current[meta.label] as string | undefined, value: current[meta.value] as string | undefined }
        : null,
    });
  }
  return withDbTimeout(runTransaction(db, async (tx) => {
    const workspaceSnap = await tx.get(workspaceRef);
    const memberSnap = await tx.get(memberRef);
    if (!memberSnap.exists()) throw new Error("Участник не найден");
    const member = memberSnap.data() as WorkspaceMember;
    if (!target) {
      tx.set(memberRef, { [meta.label]: deleteField(), [meta.value]: deleteField() }, { merge: true });
      return null;
    }
    const options = nickOptionsOf(workspaceSnap.data() as Partial<Workspace> | undefined, input.kind);
    const { option, nextOptions } = resolveNickOption(options, target, {
      label: member[meta.label] as string | undefined,
      value: member[meta.value] as string | undefined,
    });
    assertSameNick(option, options.some((o) => o.value === option.value), expectedValue);
    const takenBy = input.members.find((m) => m.uid !== input.uid && m[meta.value] === option.value);
    if (takenBy) throw new Error(`Ник «${option.label}» уже закреплён за ${realNameOf(takenBy)}`);
    if (nextOptions) tx.set(workspaceRef, { [meta.list]: nextOptions }, { merge: true });
    tx.set(memberRef, { [meta.label]: option.label, [meta.value]: option.value }, { merge: true });
    return option.value;
  }), "Ник");
}

/** Pins an ОС account to its «Ответственный» nick — see `linkMemberNick`. */
export async function linkMemberOsNick(input: {
  workspaceId: string;
  uid: string;
  target: NickTarget | null;
  members: WorkspaceMember[];
}): Promise<string | null> {
  return linkMemberNick({ ...input, kind: "os" });
}

/**
 * Завести свободный ник в списке — под него ещё нет аккаунта (человек
 * придёт позже и попросит его в заявке). Транзакцией: список пишется
 * целиком, и параллельная правка иначе потеряла бы чужой ник.
 */
export async function addNickOption(input: { workspaceId: string; kind: NickKind; label: string }): Promise<StatusOption> {
  if (!db) throw new Error("Firebase не настроен");
  if (membersOnSupabase(input.workspaceId)) {
    return withDbTimeout(rpcNickAdd(input.workspaceId, input.kind, input.label), "Новый ник");
  }
  const meta = NICK_KIND_META[input.kind];
  const workspaceRef = paths.workspace(input.workspaceId);
  return withDbTimeout(runTransaction(db, async (tx) => {
    const snap = await tx.get(workspaceRef);
    const options = nickOptionsOf(snap.data() as Partial<Workspace> | undefined, input.kind);
    const label = input.label.trim().slice(0, NICK_MAX_LENGTH);
    if (!label) throw new Error("Введите ник");
    if (options.some((o) => o.label.trim().toLowerCase() === label.toLowerCase())) {
      throw new Error(`Ник «${label}» уже есть в списке`);
    }
    const option: StatusOption = { value: generateId("opt"), label, color: COLOR_PRESETS[options.length % COLOR_PRESETS.length] };
    tx.set(workspaceRef, { [meta.list]: [...options, option] }, { merge: true });
    return option;
  }), "Новый ник");
}

/**
 * «В неактуальные» / «Вернуть» — вместо удаления: ник уходит из быстрого
 * выбора, но остаётся в заказах и подписях. Флаг при возврате УДАЛЯЕТСЯ.
 */
export async function setNickOptionInactive(input: {
  workspaceId: string;
  kind: NickKind;
  value: string;
  inactive: boolean;
}) {
  if (!db) throw new Error("Firebase не настроен");
  if (membersOnSupabase(input.workspaceId)) {
    await withDbTimeout(rpcNickInactive(input.workspaceId, input.kind, input.value, input.inactive), "Неактуальный ник");
    return;
  }
  const meta = NICK_KIND_META[input.kind];
  const workspaceRef = paths.workspace(input.workspaceId);
  await withDbTimeout(runTransaction(db, async (tx) => {
    const snap = await tx.get(workspaceRef);
    const options = nickOptionsOf(snap.data() as Partial<Workspace> | undefined, input.kind);
    if (!options.some((o) => o.value === input.value)) throw new Error("Этого ника уже нет в списке");
    const next = input.inactive
      ? options.map((o) => (o.value === input.value ? { ...o, inactive: true } : o))
      : reviveOption(options, input.value);
    tx.set(workspaceRef, { [meta.list]: next }, { merge: true });
  }), "Неактуальный ник");
}

/**
 * Отказ функции ника — её собственным текстом: он по-русски и по делу («Ник
 * «…» уже есть в списке»), а общий перевод по коду дал бы «База не приняла
 * запись (23505)». Нет самой функции — SQL ещё не накатан.
 */
function nickRpcError(error: unknown): unknown {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  if (code === "PGRST202" || code === "42883") {
    return new Error("Переименование ников ещё не включено в базе — попробуйте после обновления сайта", { cause: error });
  }
  const message = error instanceof Error ? error.message : "";
  if (["23505", "P0002", "22023", "42501"].includes(code) && /[а-яё]/i.test(message) && !message.startsWith("core_nick_")) {
    return new Error(message, { cause: error });
  }
  return error;
}

/**
 * Переименовать ник (просьба Nurba 13.10.2026; только Owner и Тимлид — на
 * «Команде»). Меняется ТОЛЬКО подпись: значение варианта прежнее, поэтому
 * заказы, столы, счётчики и оценки остаются на этом нике. Подпись лежит в
 * двух местах — в списке workspace и копией на участнике, который ник держит
 * (по ней человека подписывают везде, `workNickOf`), — и пишется в оба разом.
 * Ник человека, чей ник спрашивающему трогать не положено (свой у Тимлида,
 * ник Owner), не переименовывается: это держат и функция, и правила members.
 * Возвращает записанную подпись и тех, у кого сменилась её копия.
 */
export async function renameNickOption(input: {
  workspaceId: string;
  kind: NickKind;
  value: string;
  label: string;
}): Promise<{ label: string; uids: string[] }> {
  if (!db) throw new Error("Firebase не настроен");
  const meta = NICK_KIND_META[input.kind];
  const label = input.label.trim().slice(0, NICK_MAX_LENGTH);
  if (!label) throw new Error("Введите ник");
  if (membersOnSupabase(input.workspaceId)) {
    // Список, занятость подписи и копии на участниках — одной транзакцией в базе.
    const result = await withDbTimeout(rpcNickRename(input.workspaceId, input.kind, input.value, label), "Переименование ника").catch(
      (error: unknown) => {
        throw nickRpcError(error);
      }
    );
    const saved = typeof result?.label === "string" && result.label ? result.label : label;
    const uids = Array.isArray(result?.uids) ? result.uids.filter((uid): uid is string => typeof uid === "string") : [];
    // Тени в Firestore — фоном: запись уже в базе, а `setDoc` без связи не
    // падает, а висит (окно осталось бы в «сохраняю…»). Отказ тень глотает
    // сама, выровняет её сверка Owner (`reconcileMemberShadows`).
    for (const uid of uids) void shadowMemberPatch(input.workspaceId, uid, { [meta.label]: saved });
    return { label: saved, uids };
  }
  const firestore = db;
  const workspaceRef = paths.workspace(input.workspaceId);
  // Кто держит ник — свежим запросом к серверу (как `assertNickFree`): список
  // участников в браузере не живой, и закреплённый минуту назад ник остался
  // бы со старой подписью.
  const holders = await withDbTimeout(
    getDocsFromServer(query(paths.members(input.workspaceId), where(meta.value, "==", input.value))),
    "Переименование ника"
  );
  return withDbTimeout(runTransaction(firestore, async (tx) => {
    const snap = await tx.get(workspaceRef);
    const options = nickOptionsOf(snap.data() as Partial<Workspace> | undefined, input.kind);
    if (!options.some((o) => o.value === input.value)) throw new Error("Этого ника уже нет в списке");
    if (options.some((o) => o.value !== input.value && o.label.trim().toLowerCase() === label.toLowerCase())) {
      throw new Error(`Ник «${label}» уже есть в списке`);
    }
    // Все чтения транзакции — до записей.
    const fresh = await Promise.all(holders.docs.map((d) => tx.get(d.ref)));
    const uids: string[] = [];
    tx.set(workspaceRef, { [meta.list]: options.map((o) => (o.value === input.value ? { ...o, label } : o)) }, { merge: true });
    for (const memberSnap of fresh) {
      const member = memberSnap.data() as WorkspaceMember | undefined;
      if (!member || member[meta.value] !== input.value) continue;
      tx.set(memberSnap.ref, { [meta.label]: label }, { merge: true });
      if (member.uid) uids.push(member.uid);
    }
    return { label, uids };
  }), "Переименование ника");
}

/**
 * "Переключение режима привилегий" — self-service, changes only how THIS
 * person's own client behaves (effectiveRole), never their real `role`.
 * Firestore Rules independently cap which values are accepted based on the
 * caller's real role, so this can never be used to self-escalate even via a
 * raw write. Pass `null` to stop simulating and return to the real role.
 */
export async function setActiveRole(workspaceId: string, uid: string, activeRole: Role | null) {
  if (!db) return;
  if (membersOnSupabase(workspaceId)) {
    await commitCore(workspaceId, [memberWrite(uid, "merge", { activeRole })], { optimistic: true });
    return;
  }
  await setDoc(paths.member(workspaceId, uid), { activeRole }, { merge: true });
}

/** Toggles a page in/out of this member's OWN "hidden from my sidebar" list — purely personal, never affects access. */
export async function toggleHiddenPage(workspaceId: string, uid: string, pageId: string, hide: boolean, currentHiddenPageIds: string[]) {
  if (!db) return;
  const hiddenPageIds = hide
    ? Array.from(new Set([...currentHiddenPageIds, pageId]))
    : currentHiddenPageIds.filter((id) => id !== pageId);
  if (membersOnSupabase(workspaceId)) {
    await commitCore(workspaceId, [memberWrite(uid, "merge", { hiddenPageIds })], { optimistic: true });
    return;
  }
  await setDoc(paths.member(workspaceId, uid), { hiddenPageIds }, { merge: true });
}

export async function removeMember(workspaceId: string, uid: string) {
  if (!db) return;
  if (membersOnSupabase(workspaceId)) {
    // Копию прав снимает триггер — человек теряет строки сразу; тень в Firestore — следом.
    await commitCore(workspaceId, [memberWrite(uid, "delete")], { optimistic: true });
    await shadowMemberDelete(workspaceId, uid);
    return;
  }
  await deleteDoc(paths.member(workspaceId, uid));
  await dropFromRowsAcl(workspaceId, uid, false);
  pruneTelegramDevices(workspaceId);
}

/**
 * Весь список участников — С СЕРВЕРА, мимо кэша. Для тех, кто по списку
 * решает «этого человека больше нет» (сверка прав строк в Supabase): ростер,
 * прочитанный при загрузке вкладки, через час уже врёт — сверка по нему
 * вернула бы права убранному и сняла бы их с только что одобренного.
 */
export async function fetchMembersFresh(workspaceId: string): Promise<WorkspaceMember[]> {
  if (membersOnSupabase(workspaceId)) {
    // Выборка Supabase и есть «с сервера».
    const list = await withDbTimeout(fetchCoreMembers(workspaceId), "Список участников");
    if (list) return list;
  }
  // Снимок подписки, подтверждённый сервером, — такой же свежий, как
  // getDocsFromServer, но с resume-токеном платит только за изменившихся.
  const snapshot = await withDbTimeout(getDocsResumable(paths.members(workspaceId)), "Список участников");
  return snapshot.docs.map((d) => {
    const data = d.data() as Partial<WorkspaceMember>;
    // uid — из поля, а у старых документов без него — из id (приглашения по почте — не участники).
    return { ...data, id: d.id, uid: data.uid || (d.id.includes("@") ? "" : d.id) } as unknown as WorkspaceMember;
  });
}

/**
 * Строки в Supabase: участник в копии прав — сразу после того, как его роль
 * поменялась в Firestore (одно чтение своего же документа с сервера, чтобы
 * записать ровно то, что легло). Отказ не откатывает Firestore — доделает
 * сверка руководства.
 */
export async function pushMemberToRowsAcl(workspaceId: string, uid: string) {
  // Участники в Supabase — копию прав ведёт триггер по документу.
  if (!uid || !usesSupabaseRows(workspaceId) || membersOnSupabase(workspaceId)) return;
  try {
    const snap = await getDocFromServer(paths.member(workspaceId, uid));
    await putMemberAcl(workspaceId, uid, snap.exists() ? ({ ...snap.data(), uid } as unknown as WorkspaceMember) : null);
  } catch (error) {
    console.warn("[rows-acl] участник не записан в копию прав — доделает сверка", error);
  }
}

/**
 * Строки в Supabase: убранный человек теряет к ним доступ СРАЗУ, а не при
 * следующей сверке прав. Firestore уже записан — отказ здесь не откатывает
 * удаление, его доделает сверка (`useRowAclSync`) у Owner/Тимлида.
 */
/**
 * Убрали человека — его устройство Telegram (аккаунт workspace на сервере,
 * SQL 20261035) сбрасывается сразу. Только у Owner; нет функции — молча.
 */
function pruneTelegramDevices(workspaceId: string) {
  void import("@/services/telegram/tgServer")
    .then((m) => m.callTgEdge(workspaceId, "devices_prune"))
    .catch(() => undefined);
}

async function dropFromRowsAcl(workspaceId: string, uid: string, observerToo: boolean) {
  if (!uid || !usesSupabaseRows(workspaceId)) return;
  try {
    await removeMemberAcl(workspaceId, uid);
    if (observerToo) await setObserverAcl(workspaceId, uid, false);
  } catch (error) {
    console.warn("[rows-acl] участник не убран из копии прав — доделает сверка", error);
  }
}

/**
 * ПОЛНОЕ удаление человека — только Owner (просьба Nurba).
 *
 * «Убрать из workspace» (`removeMember`) снимает доступ, но адрес остаётся в
 * следах: приглашение по почте, заявка на вход, тихое право наблюдателя. Тут
 * вычищается всё, что привязано к АДРЕСУ и аккаунту:
 *   - участник `members/{uid}`;
 *   - приглашение `members/{email}` (оно заведено по почте);
 *   - ВСЕ заявки на вход с этим адресом — и по uid, и по почте: человек мог
 *     подаваться с другого аккаунта на ту же почту;
 *   - `deskObservers/{uid}` — иначе, вернув человека, ему молча вернулись бы
 *     чужие столы на чтение.
 *
 * НЕ ТРОГАЕТ (так и просили): **стол** — он остаётся со своим
 * `responsibleUserId`, строками и вкладками, и **ник** — вариант остаётся в
 * списке workspace, а значит подписи и цвета в старых заказах резолвятся как
 * раньше. Доступа это не даёт: и `isResponsiblePage`, и ветка `allowedUsers`
 * в правилах требуют членства, а его больше нет.
 *
 * Всё одним `writeBatch`: половинчатое удаление (участника нет, а заявка
 * «одобрена» висит) — ровно то состояние, из-за которого человек потом не
 * может ни зайти, ни подать заявку заново.
 */
export interface FullDeleteResult {
  /** Что именно удалили — для честного тоста. */
  removed: { member: boolean; invite: boolean; joinRequests: number; observer: boolean };
}

export async function deleteMemberCompletely(input: {
  workspaceId: string;
  member: Pick<WorkspaceMember, "uid" | "email">;
}): Promise<FullDeleteResult> {
  if (!db) throw new Error("Firebase не настроен");
  const { workspaceId } = input;
  const uid = input.member.uid?.trim() ?? "";
  const email = normalizeMemberEmail(input.member.email);
  if (!uid && !email) throw new Error("У записи нет ни аккаунта, ни адреса — удалять нечего");

  if (membersOnSupabase(workspaceId)) {
    // Участник, приглашение и заявки — одной функцией в базе; тени, старые
    // заявки Firestore и «наблюдатель» — следом, best-effort и ПО ОДНОМУ:
    // одна пачка падала бы целиком из-за документа, которого нет.
    const purged = await withDbTimeout(rpcMemberPurge(workspaceId, uid, email), "Удаление пользователя");
    const refs = [
      ...(uid ? [paths.member(workspaceId, uid), paths.joinRequest(workspaceId, uid), paths.deskObserver(workspaceId, uid)] : []),
      ...(email ? [paths.member(workspaceId, email)] : []),
    ];
    for (const ref of refs) {
      try {
        const snap = await getDoc(ref);
        if (snap.exists()) await deleteDoc(ref);
      } catch (error) {
        console.warn(`[core] тень ${ref.path} не удалена`, error);
      }
    }
    if (uid) await setObserverAcl(workspaceId, uid, false).catch(() => undefined);
    if (uid) await dropDeskObserverDoc(workspaceId, uid);
    return { removed: { member: purged.member, invite: purged.invite, joinRequests: purged.joinRequests, observer: Boolean(uid) } };
  }

  // Заявки ищем ДО батча: запрос внутри него SDK не умеет.
  const requestDocs = new Map<string, ReturnType<typeof paths.joinRequest>>();
  if (uid) requestDocs.set(uid, paths.joinRequest(workspaceId, uid));
  if (email) {
    const byEmail = await withDbTimeout(
      getDocs(query(paths.joinRequests(workspaceId), where("email", "==", email))),
      "Заявки на вход"
    );
    for (const d of byEmail.docs) requestDocs.set(d.id, paths.joinRequest(workspaceId, d.id));
  }

  const batch = writeBatch(db);
  if (uid) batch.delete(paths.member(workspaceId, uid));
  if (email) batch.delete(paths.member(workspaceId, email));
  for (const ref of requestDocs.values()) batch.delete(ref);
  if (uid) batch.delete(paths.deskObserver(workspaceId, uid));
  await withDbTimeout(batch.commit(), "Удаление пользователя");
  await dropFromRowsAcl(workspaceId, uid, true);
  if (uid) await dropDeskObserverDoc(workspaceId, uid);
  pruneTelegramDevices(workspaceId);

  return {
    removed: {
      member: Boolean(uid),
      invite: Boolean(email),
      joinRequests: requestDocs.size,
      observer: Boolean(uid),
    },
  };
}

/**
 * Called right after a successful sign-in: converts any pending
 * email-keyed invites that match this account into active memberships.
 */
export async function claimPendingInvites(
  uid: string,
  email: string,
  name: string,
  photoURL?: string | null,
  nickname?: string
) {
  if (!db) return;
  const normalizedEmail = email.trim().toLowerCase();
  // Приглашения в Supabase (workspace с переехавшим ядром) — одной функцией:
  // она заводит участника и гасит приглашение; здесь — профиль и тень.
  try {
    // С потолком ожидания: «висящая» база не должна закрыть приём приглашений в Firestore.
    const claimed = await withDbTimeout(rpcClaimInvites(name, photoURL ?? null, nickname ?? null), "Приглашения");
    for (const workspaceId of claimed) {
      try {
        await addOwnWorkspaceId(uid, workspaceId);
        const me = await fetchCoreMember(workspaceId, uid).catch(() => null);
        if (me) await shadowMemberSet(workspaceId, uid, me as unknown as Record<string, unknown>);
        // Стаб-тень приглашения — только если он ещё «invited» (чужую запись не трогаем).
        const stub = await getDoc(paths.member(workspaceId, normalizedEmail)).catch(() => null);
        if (stub?.exists() && (stub.data() as WorkspaceMember).status === "invited") await deleteDoc(stub.ref).catch(() => undefined);
      } catch (error) {
        console.warn(`[core] приглашение в ${workspaceId} принято, но профиль/тень не доведены`, error);
      }
    }
  } catch (error) {
    console.warn("[core] приглашения в Supabase не приняты — повторим при следующем входе", error);
  }
  const q = query(
    paths.memberGroup(),
    where("email", "==", normalizedEmail),
    where("status", "==", "invited")
  );
  const snapshot = await getDocs(q);
  await Promise.all(
    snapshot.docs.map(async (docSnap) => {
      const workspaceId = docSnap.ref.parent.parent?.id;
      if (!workspaceId) return;
      const data = docSnap.data() as WorkspaceMember;
      await setDoc(paths.member(workspaceId, uid), {
        ...data,
        uid,
        name: name || data.name,
        nickname: nickname ?? data.nickname ?? null,
        photoURL: photoURL ?? null,
        status: "active",
        joinedAt: Date.now(),
      });
      await addOwnWorkspaceId(uid, workspaceId);
      if (docSnap.id !== uid) {
        await deleteDoc(docSnap.ref);
      }
    })
  );
}
