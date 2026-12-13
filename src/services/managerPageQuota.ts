import { getDocFromServer, writeBatch } from "firebase/firestore";
import { db } from "@/firebase/firebase";
import { paths } from "@/firebase/firestore";
import { generateDeskId, generateId } from "@/utils/id";
import { corePagesOnSupabase, ensureNewDeskAcl, seedCurrentMonthDesk, stripUndefined } from "@/services/pageService";
import { commitCore, pageWrite } from "@/services/coreStore";
import { supabaseRows } from "@/lib/supabaseRows";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { ringTopic } from "@/services/sb/topicDoorbell";
import { withDbTimeout } from "@/utils/dbError";
import type { PageColumn, PageIconName, WorkspacePage } from "@/types";

export interface CreateManagerPageInput {
  workspaceId: string;
  name: string;
  icon: PageIconName;
  color: string;
  columns: Omit<PageColumn, "id">[];
  managerUid: string;
  order: number;
}

/** Own desks = pages this uid is responsible for. Does not delete or rewrite existing pages. */
export function countOwnDesks(
  pages: Array<{ responsibleUserId?: string | null }>,
  uid: string
): number {
  if (!uid) return 0;
  return pages.filter((page) => page.responsibleUserId === uid).length;
}

/** A plain Технарь may create until they already have one own desk. */
export function managerHasReachedPageQuota(
  pages: Array<{ responsibleUserId?: string | null }>,
  uid: string
): boolean {
  return countOwnDesks(pages, uid) >= 1;
}

/**
 * Creates a Manager's single owned page and its one-time claim atomically.
 * Firestore Rules must require the claim and page to exist in the same write
 * batch. Existing page IDs and all legacy documents remain untouched.
 */
export async function createManagerOwnedPage(input: CreateManagerPageInput): Promise<WorkspacePage> {
  if (!db) throw new Error("Firebase не настроен");
  const pageId = generateDeskId(input.managerUid);
  const now = Date.now();
  const page: WorkspacePage = {
    id: pageId,
    workspaceId: input.workspaceId,
    name: input.name.trim(),
    icon: input.icon,
    color: input.color,
    order: input.order,
    allowedUsers: [input.managerUid],
    responsibleUserId: input.managerUid,
    createdBy: input.managerUid,
    columns: input.columns.map((column, index) =>
      stripUndefined({ ...column, id: generateId("col"), order: index })
    ),
    hideMainTab: true,
    createdAt: now,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(paths.page(input.workspaceId, pageId), stripUndefined(page));
  batch.set(paths.managerPageClaim(input.workspaceId, input.managerUid), {
    uid: input.managerUid,
    pageId,
    createdAt: now,
  });
  if (corePagesOnSupabase(input.workspaceId)) {
    // Столы в Supabase: квоту «один свой стол» держит core_write (считает
    // живые столы технаря в базе); тень стола и claim в Firestore — следом,
    // best-effort (claim нужен правилам Firestore и снятию/возврату стола).
    try {
      await commitCore(input.workspaceId, [pageWrite(pageId, "set", stripUndefined(page) as unknown as Record<string, unknown>)]);
    } catch (error) {
      if ((error as { code?: string }).code === "42501") throw new Error("Достигнут лимит страниц: у технаря может быть только один свой стол");
      throw error;
    }
    await batch.commit().catch((error) => console.warn("[core] тень стола технаря / claim в Firestore не записаны", error));
    return seedCurrentMonthDesk(page);
  }
  await batch.commit();
  await ensureNewDeskAcl(input.workspaceId, page);
  // Month tab after the atomic page+claim batch — never inside it.
  return seedCurrentMonthDesk(page);
}

const SHADOW_DONE_PREFIX = "nova:desk-shadow:";

/**
 * Тень стола, который завела база (`autoCreated`), — в Firestore, best-effort
 * и один раз на браузер. Хозяин пишет её вместе с заявкой на свой единственный
 * стол (так требуют правила), Owner — просто документом.
 */
export async function ensureAutoDeskShadow(workspaceId: string, page: WorkspacePage, meUid: string): Promise<void> {
  if (!db || !corePagesOnSupabase(workspaceId)) return;
  const doneKey = SHADOW_DONE_PREFIX + page.id;
  try {
    if (localStorage.getItem(doneKey)) return;
  } catch {
    /* приватный режим — сверимся с сервером */
  }
  try {
    const snap = await getDocFromServer(paths.page(workspaceId, page.id));
    if (!snap.exists()) {
      const batch = writeBatch(db);
      batch.set(paths.page(workspaceId, page.id), stripUndefined(page));
      if (page.createdBy === meUid) {
        batch.set(paths.managerPageClaim(workspaceId, meUid), { uid: meUid, pageId: page.id, createdAt: Date.now() });
      }
      await batch.commit();
    }
    localStorage.setItem(doneKey, "1");
  } catch (error) {
    console.warn("[core] тень стола, заведённого базой, не записана", error);
  }
}

/** «Создать стол» технарю без стола (SQL 20261065, `desk_ensure`): Owner и Тимлид. */
export async function ensureTechDesk(workspaceId: string, uid: string): Promise<{ pageId: string; state: "exists" | "restored" | "created"; name: string }> {
  const { data, error } = await withDbTimeout(Promise.resolve(supabaseRows.rpc("desk_ensure", { p_workspace: workspaceId, p_uid: uid })), "Создание стола");
  if (error) {
    if (isSbMissingError(error)) throw new Error("Нужно обновить базу — стол сам ещё не заводится");
    if (error.code === "P0002") throw new Error("Стол не создан: человек не работает технарём или столы ещё не перенесены");
    if (error.code === "42501") throw new Error("Столы заводят Owner и Тимлид");
    throw Object.assign(new Error(error.message), { code: error.code || "unavailable" });
  }
  ringTopic(`nova:${workspaceId}:core`);
  return (typeof data === "string" ? JSON.parse(data) : data) as { pageId: string; state: "exists" | "restored" | "created"; name: string };
}
