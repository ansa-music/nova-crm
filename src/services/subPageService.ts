import {
  deleteDoc,
  deleteField,
  getDocFromServer,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  writeBatch,
  type FirestoreError,
} from "firebase/firestore";
import { db } from "@/firebase/firebase";
import { getDocResumable, getDocsResumable, paths, subscribeWithSource, withErrorReporting } from "@/firebase/firestore";
import { RESERVED_CELL_KEY_ERROR, isReservedCellKey } from "@/utils/reservedCellKeys";
import { generateId } from "@/utils/id";
import { hasRowExtras } from "@/utils/rowExtras";
import { ymdPartsInTimeZone } from "@/utils/date";
import {
  ROW_REORDER_CHUNK,
  corePagesOnSupabase,
  rowCopyOf,
  rowForRestore,
  rowRestoreError,
  rowsToRenumber,
  stripUndefined,
  writePageDoc,
} from "@/services/pageService";
import type { PageColumn, PageIconName, PageRow, StatusOption, SubPage } from "@/types";
import { assertRowsWritable, usesSupabaseRows } from "@/services/rows/rowsBackend";
import { toFirestoreData } from "@/services/sb/docStore";
import type { SbBackend } from "@/services/sb/sbCollections";
import {
  commitCore,
  corePagesBackendFor,
  docToSubPage,
  fetchCoreSubPage,
  fetchCoreSubPages,
  sortSubPages,
  subPageWrite,
  subPagesView,
  watchCore,
  watchCoreBackend,
} from "@/services/coreStore";
import {
  sbDeleteRow,
  sbDeleteRows,
  sbFetchRows,
  sbPatchRow,
  sbPutRow,
  sbPutRows,
  sbSetOrder,
  sbSubscribeRows,
} from "@/services/rows/supabaseRowStore";

// ---------------------------------------------------------------------------
// Subpages themselves (the tabs)
// ---------------------------------------------------------------------------

/** Merge-запись документа вкладки — туда, где вкладки живут сейчас (см. coreStore). */
async function writeSubPageDoc(workspaceId: string, pageId: string, subPageId: string, patch: Record<string, unknown>) {
  if (!db) return;
  if (corePagesOnSupabase(workspaceId)) {
    await commitCore(workspaceId, [subPageWrite(pageId, subPageId, "merge", patch)], { optimistic: true });
    return;
  }
  await setDoc(paths.subPage(workspaceId, pageId, subPageId), toFirestoreData(patch) as Record<string, unknown>, { merge: true });
}

/**
 * Вкладки стола: Firestore (как раньше) или поток `core_docs`; подписка сама
 * переезжает, когда перенос сделан (или таблица пропала).
 */
export function subscribeToSubPages(
  workspaceId: string,
  pageId: string,
  onData: (subPages: SubPage[]) => void,
  onError?: (error: FirestoreError) => void
) {
  let cancelled = false;
  let current: SbBackend | null = null;
  let stop: () => void = () => {};
  const attach = (backend: SbBackend) => {
    if (cancelled || backend === current) return;
    stop();
    current = backend;
    if (backend === "supabase") {
      const report = withErrorReporting(onError);
      stop = watchCore(
        workspaceId,
        subPagesView(pageId),
        (docs) => onData(sortSubPages(docs.map((d) => docToSubPage(d, pageId)))),
        () => attach("firestore"),
        (error) => report(error as unknown as FirestoreError)
      );
    } else stop = subscribeToFirestoreSubPages(workspaceId, pageId, onData, onError);
  };
  attach(corePagesBackendFor(workspaceId));
  const unwatch = watchCoreBackend(workspaceId, attach);
  return () => {
    cancelled = true;
    unwatch();
    stop();
  };
}

function subscribeToFirestoreSubPages(
  workspaceId: string,
  pageId: string,
  onData: (subPages: SubPage[]) => void,
  onError?: (error: FirestoreError) => void
) {
  const q = query(paths.subPages(workspaceId, pageId), orderBy("order", "asc"));

  // Первый снимок из кэша не отдаём сразу — ждём сервер (до 1,2 с): пустой
  // кэш давал вспышку «вкладок нет», а с LRU-кэшем в памяти (firebase.ts)
  // кэш бывает и НЕпустым, но старым — например, без вкладки нового месяца,
  // и стол открылся бы не на той вкладке (вкладку по умолчанию выбирают по
  // первому снимку). `includeMetadataChanges` — чтобы подтверждение сервера
  // без изменений в документах тоже пришло сразу, а не через 1,2 с.
  let cancelled = false;
  let emittedOnce = false;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let lastEmittedKey = "";

  const unsubscribe = onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (cancelled) return;
      const subPages = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as SubPage);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (snapshot.metadata.fromCache && !emittedOnce) {
        pendingTimer = setTimeout(() => {
          if (!cancelled) {
            emittedOnce = true;
            onData(subPages);
          }
        }, 1200);
        return;
      }
      // Снимки «только метаданные» (подтверждение сервера, флаг
      // hasPendingWrites) с теми же вкладками не пересылаем: новый массив
      // зря перезапускал бы эффекты у подписчиков.
      const key = snapshot.docs.map((d) => `${d.id}@${JSON.stringify(d.data())}`).join("|");
      if (emittedOnce && key === lastEmittedKey) return;
      lastEmittedKey = key;
      emittedOnce = true;
      onData(subPages);
    },
    withErrorReporting(onError)
  );

  return () => {
    cancelled = true;
    if (pendingTimer) clearTimeout(pendingTimer);
    unsubscribe();
  };
}

export interface CreateSubPageInput {
  workspaceId: string;
  pageId: string;
  name: string;
  color: string;
  icon: PageIconName;
  columns: PageColumn[];
  order: number;
  createdBy: string;
  /** Fixed document id instead of a generated one — month tabs use `month-YYYY-MM` so two clients can't create the same month twice. */
  id?: string;
  /** "YYYY-MM" for a month tab — see monthTabService.ts. */
  monthKey?: string;
  /** Marks this subpage as a Personal Space monthly report, not an ordinary shared one — see canAccessSubPage in firestore.rules. */
  personalOwnerUid?: string;
  personalAllowedUsers?: string[];
}

export async function createSubPage(input: CreateSubPageInput): Promise<SubPage> {
  if (!db) throw new Error("Firebase не настроен");
  const id = input.id ?? generateId("sub");
  const subPage: SubPage = {
    id,
    pageId: input.pageId,
    workspaceId: input.workspaceId,
    name: input.name,
    color: input.color,
    icon: input.icon,
    order: input.order,
    isArchived: false,
    monthKey: input.monthKey,
    personalOwnerUid: input.personalOwnerUid,
    personalAllowedUsers: input.personalAllowedUsers,
    columns: stripUndefined(input.columns),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    createdBy: input.createdBy,
  };
  if (corePagesOnSupabase(input.workspaceId)) {
    // «create»: вкладка с таким id уже есть — база отдаёт её, как транзакция
    // «создать один раз» (месячные вкладки заводят два клиента разом).
    const [doc] = await commitCore(input.workspaceId, [
      subPageWrite(input.pageId, id, "create", stripUndefined(subPage) as unknown as Record<string, unknown>),
    ]);
    return doc ? docToSubPage(doc, input.pageId) : subPage;
  }
  await setDoc(paths.subPage(input.workspaceId, input.pageId, id), stripUndefined(subPage));
  return subPage;
}

export async function renameSubPage(workspaceId: string, pageId: string, subPageId: string, name: string) {
  await writeSubPageDoc(workspaceId, pageId, subPageId, { name, updatedAt: Date.now() });
}

export async function updateSubPageAppearance(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  patch: { color?: string; icon?: PageIconName }
) {
  await writeSubPageDoc(workspaceId, pageId, subPageId, { ...stripUndefined(patch), updatedAt: Date.now() });
}

export async function updateSubPageColumns(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  columns: PageColumn[]
) {
  await writeSubPageDoc(workspaceId, pageId, subPageId, { columns: stripUndefined(columns), updatedAt: Date.now() });
}

export async function archiveSubPage(workspaceId: string, pageId: string, subPageId: string, archived: boolean) {
  await writeSubPageDoc(workspaceId, pageId, subPageId, { isArchived: archived, updatedAt: Date.now() });
}

/** Permanently removes the subpage and (best-effort) all of its rows. */
export async function deleteSubPage(workspaceId: string, pageId: string, subPageId: string) {
  if (!db) return;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) {
    // Строки-заказы ОС технарь удалить не вправе (политика desk_rows_delete),
    // и вкладка без них уехала бы, оставив их без вкладки: у ОС «в работе у
    // технаря», у технаря их нет. Отказываем ДО удаления вкладки.
    const rows = await sbFetchRows(workspaceId, pageId, subPageId);
    const managed = rows.filter((r) => r.osUid).length;
    if (managed > 0) {
      throw new Error(
        `Во вкладке ${managed === 1 ? "есть заказ" : `есть заказы (${managed})`} от ОС — сначала пусть ОС их заберёт или переведёт`
      );
    }
    // Сначала вкладка, потом её строки — см. deletePage: сбой оставит
    // невидимые строки без вкладки, а не пустую живую вкладку.
    if (corePagesOnSupabase(workspaceId)) {
      await commitCore(workspaceId, [subPageWrite(pageId, subPageId, "delete")], { optimistic: true });
    } else {
      const batch = writeBatch(db);
      batch.delete(paths.subPage(workspaceId, pageId, subPageId));
      await batch.commit();
    }
    await sbDeleteRows(workspaceId, pageId, subPageId).catch((error) =>
      console.warn("[rows] строки удалённой вкладки остались в Supabase", error)
    );
    return;
  }
  const rowsSnap = await getDocs(paths.subPageRows(workspaceId, pageId, subPageId));
  const batch = writeBatch(db);
  rowsSnap.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(paths.subPage(workspaceId, pageId, subPageId));
  await batch.commit();
}

export async function reorderSubPages(workspaceId: string, pageId: string, orderedIds: string[]) {
  if (!db) return;
  if (corePagesOnSupabase(workspaceId)) {
    await commitCore(
      workspaceId,
      orderedIds.map((id, index) => subPageWrite(pageId, id, "merge", { order: index })),
      { optimistic: true }
    );
    return;
  }
  const batch = writeBatch(db);
  orderedIds.forEach((id, index) => {
    batch.set(paths.subPage(workspaceId, pageId, id), { order: index }, { merge: true });
  });
  await batch.commit();
}

/**
 * Duplicates a subpage. `includeData: false` copies only the column
 * structure (a fresh, empty table) — `includeData: true` also copies every
 * row's cells.
 */
export async function duplicateSubPage(
  workspaceId: string,
  pageId: string,
  source: SubPage,
  nextOrder: number,
  createdBy: string,
  includeData: boolean
): Promise<SubPage> {
  if (!db) throw new Error("Firebase не настроен");
  const copy = await createSubPage({
    workspaceId,
    pageId,
    name: `${source.name} (копия)`,
    color: source.color,
    icon: source.icon,
    columns: source.columns,
    order: nextOrder,
    createdBy,
  });
  if (includeData) {
    assertRowsWritable(workspaceId);
    const copyRow = (data: PageRow, i: number): PageRow => ({
      ...data,
      id: generateId("row"),
      pageId: copy.id,
      order: i,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    if (usesSupabaseRows(workspaceId)) {
      const sourceRows = await sbFetchRows(workspaceId, pageId, source.id);
      await sbPutRows(workspaceId, pageId, copy.id, sourceRows.map(copyRow));
      return copy;
    }
    const rowsSnap = await getDocs(paths.subPageRows(workspaceId, pageId, source.id));
    const batch = writeBatch(db);
    rowsSnap.docs.forEach((d, i) => {
      const row = copyRow(d.data() as PageRow, i);
      batch.set(paths.subPageRow(workspaceId, pageId, copy.id, row.id), row);
    });
    await batch.commit();
  }
  return copy;
}

const MONTHS_RU = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
];

function titleMonth(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

/** Current calendar month in Asia/Almaty, e.g. "Август 2026" — parsable by guessNextMonthName. */
export function currentMonthTabName(now: number = Date.now()): string {
  const { year, month } = ymdPartsInTimeZone(now);
  return `${titleMonth(MONTHS_RU[month])} ${year}`;
}

/** "2026-09" → "Сентябрь 2026", same shape as currentMonthTabName. */
export function monthTabNameForKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return `${titleMonth(MONTHS_RU[month - 1])} ${year}`;
}

/**
 * "2026-09" → "Сентябрь" — подпись сегмента месяцев в шапке стола. Год там
 * лишний: сегмент показывает прошлый · текущий · следующий, и год у соседних
 * месяцев один и тот же (разве что на стыке декабря и января).
 */
export function monthShortNameForKey(monthKey: string): string {
  const month = Number(monthKey.split("-")[1]);
  return titleMonth(MONTHS_RU[month - 1] ?? "");
}

/** Guesses "next month" from a subpage name like "Январь" or "Июль 2026", falling back to a generic name if it doesn't recognize a month. */
function guessNextMonthName(currentName: string): string {
  const trimmed = currentName.trim();
  const match = trimmed.match(/^(\p{L}+)(\s+(\d{4}))?$/u);
  if (!match) return "Новый месяц";
  const word = match[1].toLowerCase();
  const year = match[3] ? parseInt(match[3], 10) : null;
  const idx = MONTHS_RU.findIndex((m) => m === word);
  if (idx === -1) return "Новый месяц";
  const nextIdx = (idx + 1) % 12;
  const nextWord = titleMonth(MONTHS_RU[nextIdx]);
  const nextYear = year !== null ? (nextIdx === 0 ? year + 1 : year) : null;
  return nextYear ? `${nextWord} ${nextYear}` : nextWord;
}

/** "Создать следующий месяц" — clones the current subpage's column structure (never its data) into a new, smartly-named subpage. */
export async function createNextMonthSubPage(
  workspaceId: string,
  pageId: string,
  current: SubPage,
  nextOrder: number,
  createdBy: string
): Promise<SubPage> {
  return createSubPage({
    workspaceId,
    pageId,
    name: guessNextMonthName(current.name),
    color: current.color,
    icon: current.icon,
    columns: current.columns,
    order: nextOrder,
    createdBy,
  });
}

// ---------------------------------------------------------------------------
// Rows within a subpage — mirrors pageService's row functions exactly,
// nested one level deeper under /subpages/{subPageId}/rows.
// ---------------------------------------------------------------------------

export function subscribeToSubPageRows(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  onData: (rows: PageRow[], fromServer: boolean) => void,
  onError?: (error: unknown) => void
) {
  if (usesSupabaseRows(workspaceId)) return sbSubscribeRows(workspaceId, pageId, subPageId, onData, onError);
  const q = query(paths.subPageRows(workspaceId, pageId, subPageId), orderBy("order", "asc"));
  return subscribeWithSource<PageRow>(q, onData, onError);
}

export async function fetchSubPages(workspaceId: string, pageId: string): Promise<SubPage[]> {
  if (corePagesOnSupabase(workspaceId)) {
    const subs = await fetchCoreSubPages(workspaceId, pageId);
    if (subs) return subs;
  }
  // Подписка с resume-токеном вместо getDocs — платим только за изменившиеся вкладки.
  const snap = await getDocsResumable(query(paths.subPages(workspaceId, pageId), orderBy("order", "asc")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as SubPage);
}

/** Одна вкладка разовым чтением (в Firestore — с resume-токеном, кэш годится). */
export async function fetchSubPage(workspaceId: string, pageId: string, subPageId: string): Promise<SubPage | null> {
  if (corePagesOnSupabase(workspaceId)) {
    const sub = await fetchCoreSubPage(workspaceId, pageId, subPageId);
    if (sub !== undefined) return sub;
  }
  const snap = await getDocResumable(paths.subPage(workspaceId, pageId, subPageId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as unknown as SubPage) : null;
}

/**
 * ОДНА вкладка СВЕЖЕЙ с сервера. Нужно там, где по составу столбцов
 * принимают решение и пишут его в базу (карта `osFieldKeys` у чужого стола):
 * кэш SDK отдаёт сколько угодно старый снимок, и по нему значения заказа
 * уехали бы в переименованные или уже удалённые столбцы.
 *
 * Именно один документ, а не вся коллекция: id вкладки известен заранее, а
 * квота Firestore считается по документам — у стола с годом истории это
 * десяток чтений против одного, и `orderBy("order")` молча выбросил бы
 * вкладку без этого поля.
 */
export async function fetchSubPageFresh(
  workspaceId: string,
  pageId: string,
  subPageId: string
): Promise<SubPage | null> {
  if (corePagesOnSupabase(workspaceId)) {
    const sub = await fetchCoreSubPage(workspaceId, pageId, subPageId);
    if (sub !== undefined) return sub;
  }
  const snap = await getDocFromServer(paths.subPage(workspaceId, pageId, subPageId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as unknown as SubPage) : null;
}

export async function fetchSubPageRows(
  workspaceId: string,
  pageId: string,
  subPageId: string
): Promise<PageRow[]> {
  if (usesSupabaseRows(workspaceId)) return sbFetchRows(workspaceId, pageId, subPageId);
  // Дашборд Owner читает так строки ВСЕХ столов на каждом входе: подписка с
  // resume-токеном списывает только изменившиеся строки, а не всю вкладку.
  const snap = await getDocsResumable(
    query(paths.subPageRows(workspaceId, pageId, subPageId), orderBy("order", "asc"))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PageRow);
}

export async function addSubPageRow(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  cells: Record<string, string | number | null>,
  order: number,
  extras?: PageRow["extras"],
  /** Подсветить строку как новую — см. PageRow.highlight. */
  highlight?: boolean,
  /** Явный id для идемпотентной записи — см. addRow. */
  explicitId?: string,
  /** Заказ с «Заказов», из которого выросла строка — постоянная метка. */
  orderId?: string
) {
  if (!db) throw new Error("Firebase не настроен");
  const id = explicitId ?? generateId("row");
  const row: PageRow = { id, pageId: subPageId, cells, order, createdAt: Date.now(), updatedAt: Date.now() };
  if (hasRowExtras(extras)) row.extras = extras;
  if (highlight) row.highlight = true;
  if (orderId) row.orderId = orderId;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) await sbPutRow(workspaceId, pageId, subPageId, row);
  else await setDoc(paths.subPageRow(workspaceId, pageId, subPageId, id), row);
  return row;
}

export async function updateSubPageRowCell(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  rowId: string,
  field: string,
  newValue: string | number | null,
  /** Пустую строку заполнили впервые — см. PageRow.filledAt. */
  filledAt?: number
) {
  if (!db) return;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) {
    await sbPatchRow(workspaceId, pageId, subPageId, rowId, {
      cells: { [field]: newValue },
      ...(filledAt ? { filledAt } : {}),
    });
    return;
  }
  await setDoc(
    paths.subPageRow(workspaceId, pageId, subPageId, rowId),
    { cells: { [field]: newValue }, updatedAt: Date.now(), ...(filledAt ? { filledAt } : {}) },
    { merge: true }
  );
}

/** `extras`: undefined leaves them alone, null removes them. */
export async function updateSubPageRowCellsBulk(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  rowId: string,
  patch: Record<string, string | number | null>,
  extras?: PageRow["extras"] | null,
  /** Подсветить строку как новую — см. PageRow.highlight. */
  highlight?: boolean,
  /** Пустую строку заполнили впервые — см. PageRow.filledAt. */
  filledAt?: number
) {
  if (!db) return;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) {
    await sbPatchRow(workspaceId, pageId, subPageId, rowId, {
      cells: patch,
      ...(extras === undefined ? {} : { extras }),
      ...(highlight ? { highlight: true } : {}),
      ...(filledAt ? { filledAt } : {}),
    });
    return;
  }
  await setDoc(
    paths.subPageRow(workspaceId, pageId, subPageId, rowId),
    {
      cells: patch,
      updatedAt: Date.now(),
      ...(extras === undefined ? {} : { extras: extras ?? deleteField() }),
      ...(highlight ? { highlight: true } : {}),
      ...(filledAt ? { filledAt } : {}),
    },
    { merge: true }
  );
}

export async function updateSubPageRowHeight(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  rowId: string,
  height: number
) {
  if (!db) return;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) {
    await sbPatchRow(workspaceId, pageId, subPageId, rowId, { height });
    return;
  }
  await setDoc(paths.subPageRow(workspaceId, pageId, subPageId, rowId), { height }, { merge: true });
}

export async function deleteSubPageRow(workspaceId: string, pageId: string, subPageId: string, rowId: string) {
  if (!db) return;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) await sbDeleteRow(workspaceId, pageId, subPageId, rowId);
  else await deleteDoc(paths.subPageRow(workspaceId, pageId, subPageId, rowId));
}

/** Вернуть удалённую строку вкладки (Ctrl+Z) — см. rowForRestore в pageService. */
export async function restoreSubPageRow(workspaceId: string, pageId: string, subPageId: string, row: PageRow, osDesk = false) {
  if (!db) return;
  const restored = rowForRestore(row, subPageId, osDesk);
  assertRowsWritable(workspaceId);
  try {
    if (usesSupabaseRows(workspaceId)) await sbPutRow(workspaceId, pageId, subPageId, restored);
    else await setDoc(paths.subPageRow(workspaceId, pageId, subPageId, row.id), stripUndefined(restored));
  } catch (error) {
    throw rowRestoreError(error, row);
  }
}

export async function duplicateSubPageRow(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  row: PageRow,
  order: number
) {
  if (!db) return;
  const id = generateId("row");
  const copy = rowCopyOf(row, id, order);
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) await sbPutRow(workspaceId, pageId, subPageId, copy);
  else await setDoc(paths.subPageRow(workspaceId, pageId, subPageId, id), copy);
  return copy;
}

/** `currentOrders` — см. reorderRows: строки, уже стоящие на месте, не пишутся. */
export async function reorderSubPageRows(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  orderedRowIds: string[],
  currentOrders?: ReadonlyMap<string, number>
) {
  if (!db) return;
  assertRowsWritable(workspaceId);
  if (usesSupabaseRows(workspaceId)) {
    await sbSetOrder(workspaceId, pageId, subPageId, orderedRowIds);
    return;
  }
  const changed = rowsToRenumber(orderedRowIds, currentOrders);
  for (let start = 0; start < changed.length; start += ROW_REORDER_CHUNK) {
    const batch = writeBatch(db);
    changed.slice(start, start + ROW_REORDER_CHUNK).forEach(({ rowId, order }) => {
      batch.set(paths.subPageRow(workspaceId, pageId, subPageId, rowId), { order }, { merge: true });
    });
    await batch.commit();
  }
}

/**
 * Marks a tab as hand-ordered (see DataTable.manualRowOrder). subPageId null
 * means the page's own «Основная» table, whose flag lives on the page doc.
 */
export async function setTabRowOrderManual(workspaceId: string, pageId: string, subPageId: string | null) {
  if (!db) return;
  const patch = { rowOrder: "manual", updatedAt: Date.now() };
  if (subPageId) await writeSubPageDoc(workspaceId, pageId, subPageId, patch);
  else await writePageDoc(workspaceId, pageId, patch);
}

// ---------------------------------------------------------------------------
// Columns within a subpage — mirrors pageService's column functions.
// ---------------------------------------------------------------------------

export async function addSubPageColumn(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  existingColumns: PageColumn[],
  input: { key: string; label: string; type: PageColumn["type"]; statusOptions?: StatusOption[]; customFieldId?: string }
): Promise<PageColumn> {
  if (!db) throw new Error("Firebase не настроен");
  // Ключи полей технаря столбцом не занимать — см. reservedCellKeys.ts.
  if (isReservedCellKey(input.key)) throw new Error(RESERVED_CELL_KEY_ERROR);
  const newColumn: PageColumn = {
    id: generateId("col"),
    key: input.key,
    label: input.label,
    type: input.type,
    width: 160,
    order: existingColumns.length,
    statusOptions: input.statusOptions,
    customFieldId: input.customFieldId,
  };
  const columns = [...existingColumns, stripUndefined(newColumn)];
  await updateSubPageColumns(workspaceId, pageId, subPageId, columns);
  return newColumn;
}

export async function duplicateSubPageColumn(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  existingColumns: PageColumn[],
  columnKey: string
): Promise<PageColumn> {
  const source = existingColumns.find((c) => c.key === columnKey);
  if (!source) throw new Error("Столбец не найден");
  const copy: PageColumn = {
    ...source,
    id: generateId("col"),
    key: generateId("col"),
    label: `${source.label} (копия)`,
    order: existingColumns.length,
  };
  const columns = [...existingColumns, stripUndefined(copy)];
  await updateSubPageColumns(workspaceId, pageId, subPageId, columns);
  return copy;
}

export async function deleteSubPageColumn(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  existingColumns: PageColumn[],
  columnKey: string
) {
  const columns = existingColumns.filter((c) => c.key !== columnKey).map((c, i) => ({ ...c, order: i }));
  await updateSubPageColumns(workspaceId, pageId, subPageId, columns);
}

export async function renameSubPageColumn(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  existingColumns: PageColumn[],
  columnKey: string,
  newLabel: string
) {
  const columns = existingColumns.map((c) => (c.key === columnKey ? { ...c, label: newLabel } : c));
  await updateSubPageColumns(workspaceId, pageId, subPageId, columns);
}

export async function changeSubPageColumnType(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  existingColumns: PageColumn[],
  columnKey: string,
  newType: PageColumn["type"],
  statusOptions?: StatusOption[],
  customFieldId?: string
) {
  // See changeColumnType in pageService.ts — preserve the existing
  // statusOptions when the caller doesn't pass a new list, instead of
  // dropping the field, or a legacy status column's stale non-empty
  // statusOptions trips columnStatusOptionsPreserved() and silently
  // rejects the whole write for a non-Owner responsible person.
  const columns = existingColumns.map((c) =>
    c.key === columnKey
      ? stripUndefined({ ...c, type: newType, statusOptions: statusOptions ?? c.statusOptions, customFieldId })
      : c
  );
  await updateSubPageColumns(workspaceId, pageId, subPageId, columns);
}

/** Mirrors pageService's updateColumnStatusOptions for a subpage's nested columns. */
export async function updateSubPageColumnStatusOptions(
  workspaceId: string,
  pageId: string,
  subPageId: string,
  existingColumns: PageColumn[],
  columnKey: string,
  statusOptions: StatusOption[]
) {
  const columns = existingColumns.map((c) => (c.key === columnKey ? { ...c, statusOptions } : c));
  await updateSubPageColumns(workspaceId, pageId, subPageId, columns);
}
