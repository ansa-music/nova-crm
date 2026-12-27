import { ensureOsDesk, findOsDeskOf, type OsDeskKeys } from "@/services/osDeskService";
import { fetchPagesFresh, updatePageOsFieldKeys } from "@/services/pageService";
import { fetchSubPageFresh } from "@/services/subPageService";
import { currentMonthSubPageId, isMonthlyDesk } from "@/services/monthTabService";
import { currentPeriodKeyOf, finOnlyOf } from "@/services/periodService";
import { computeOsFieldKeys, sameOsFieldKeys } from "@/utils/osFieldKeys";
import { DESK_ROWS_TABLE, supabaseRows } from "@/lib/supabaseRows";
import { recordToRow, sbFetchAllPageRows, sbFetchRows, sbPatchRow } from "@/services/rows/supabaseRowStore";
import { usesSupabaseRows } from "@/services/rows/rowsBackend";
import { buildMirrorCells, mirrorSyncHash } from "@/services/rows/osOrderMirror";
import { openOsDeskCurrentTab, type OsDeskTab } from "@/services/rows/osDeskIssue";
import { CLAIM_MAX_PER_RUN, claimQuietMs, sbFetchReturnedSources, sbFindDeskRowTab } from "@/services/rows/osOrderClaim";
import {
  fetchTechSyncState,
  sbTechSync,
  TECH_SYNC_REASON_TEXT,
  techSyncActive,
  type TechSyncItem,
  type TechSyncResult,
} from "@/services/rows/techSync";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { TECH_SYNC_MAX_ITEMS, techFillsDesk } from "@/utils/techSyncPlan";
import {
  OS_ISSUED_AT_KEY,
  OS_ISSUED_ON_KEY,
  OS_LOST_FOR_KEY,
  OS_RELEASED_FROM_KEY,
  OS_STATUS_SENT_KEY,
} from "@/utils/reservedCellKeys";
import { normalizeNumericInput } from "@/utils/numberInput";
import { isBlankRow } from "@/utils/blankRow";
import { personLabel } from "@/utils/peopleDesks";
import { memberHasRole, type OsFieldKeys, type PageRow, type WorkspaceMember, type WorkspacePage } from "@/types";

/**
 * Перенос уже заведённых заказов под управление ОС (разово, Owner).
 *
 * До этого заказы жили только в столах технарей, а ОС видел их лишь сводкой.
 * Теперь заказ ведёт ОС, поэтому у каждого заказа ТЕКУЩЕГО месяца, где указан
 * ник ОС, появляется строка-источник в столе этого ОС, а строка технаря
 * получает метку `osUid` — с этой минуты статус и сумму в ней меняет ОС.
 *
 * Границы (решение Nurba 23.09.2026):
 * - только текущий месяц; прошлые месяцы остаются историей технаря;
 * - строки без ника ОС не трогаем — они остаются полностью его;
 * - ник ОС без живого аккаунта пропускаем: писать заказ некому.
 *
 * Идемпотентно: id строки-источника выведен из id строки технаря, повторный
 * запуск обновит те же строки, а не размножит их.
 */

export interface OsAdoptionReport {
  /** Столов просмотрено (из скольких — `deskTotal`). */
  desks: number;
  /** Сколько столов подходило под перенос вообще. */
  deskTotal: number;
  /** Столов, которым Owner записал карту столбцов вместо них. */
  publishedKeys: number;
  adopted: number;
  alreadyManaged: number;
  skippedNoOs: number;
  skippedNoAccount: number;
  /** Ники ОС, за которыми нет живого аккаунта — их закрепляют на «Команде». */
  unknownOsNicks: string[];
  createdOsDesks: number;
  errors: string[];
  /** Авто-режим: строки, которые ещё «отлёживаются» (дописывают) — зайти позже. */
  waiting?: number;
}

export interface OsAdoptionProgress {
  done: number;
  total: number;
  label: string;
}

/** Строка-источник в столе ОС выводится из строки технаря — повтор не размножает. */
export function sourceRowIdFor(techRowId: string): string {
  return `adopt_${techRowId.replace(/[^A-Za-z0-9_-]/g, "")}`;
}

function cellText(row: PageRow, key: string | undefined): string {
  if (!key) return "";
  const value = row.cells[key];
  return value === null || value === undefined ? "" : String(value);
}

/** Строка-источник на столе ОС для заказа, записанного технарём. */
export interface ClaimSource {
  /** Ячейки — под НАСТОЯЩИМИ ключами столбцов вкладки стола ОС. */
  cells: Record<string, string>;
  /** Визитка — как у строки технаря. */
  extras: PageRow["extras"] | null;
  /** Подпись полей — ровно та, что посчитает проход стола ОС по этой строке. */
  syncHash: string;
  /** Дата заказа у технаря: max(createdAt, filledAt) (нет — сейчас). */
  orderAt: number;
}

/**
 * Строка-источник для заказа, который записал ТЕХНАРЬ (или любой человек у
 * себя в столе) с ником ОС: разовый перенос Owner (`adoptOrdersToOsDesks`) и
 * автоматический «забор» сессией ОС (`useOsOrderClaims`) собирают её здесь,
 * одинаково.
 *
 * Ключи ячеек — от настоящих столбцов вкладки стола ОС (`resolveOsDeskKeys`
 * той вкладки, куда ляжет строка, — `openOsDeskCurrentTab`). Раньше перенос
 * писал в фиксированные «client/phone/price/status», и на столе со своими
 * столбцами значения уезжали мимо, а подпись не совпадала с подписью прохода —
 * и первый же проход «исправлял» технарю его поля.
 *
 * Подпись — ТА ЖЕ, что считает проход стола ОС (`planOsDispatch`: только
 * поля, без статуса и даты, ключи технаря — карта его стола): иначе первый же
 * проход счёл бы заказ правкой ОС и переслал бы его технарю ещё раз.
 */
export function buildClaimSource(input: {
  techRow: PageRow;
  /** Карта столбцов вкладки технаря (`page.osFieldKeys` той вкладки, где строка). */
  techKeys: OsFieldKeys;
  /** Ключи вкладки стола ОС, куда ляжет строка-источник. */
  osKeys: OsDeskKeys;
  /** Ник ОС — он и так стоит у технаря в столбце ОС; входит в подпись. */
  osNickValue: string;
  /** Ник технаря — в столбец «Технарь» стола ОС. */
  techNick: string;
}): ClaimSource {
  const { techRow: row, techKeys: keys, osKeys } = input;
  const orderAt = Math.max(row.createdAt || 0, row.filledAt || 0) || Date.now();
  const cells: Record<string, string> = {};
  const put = (key: string | undefined, value: string) => {
    if (key && value) cells[key] = value;
  };
  put(osKeys.client, cellText(row, keys.client).trim());
  put(osKeys.phone, cellText(row, keys.phone).trim());
  // Цена у технаря — это уже сумма заказа; апсейл отдельной цифрой ОС
  // проставит сам, разделить задним числом нельзя.
  const price = cellText(row, keys.price).trim();
  put(osKeys.price, price ? normalizeNumericInput(price) : "");
  put(osKeys.link, cellText(row, keys.link).trim());
  put(osKeys.note, String(row.extras?.note ?? "").trim());
  put(osKeys.technician, input.techNick);
  // Заказ лежал у технаря с самого начала — «выдан» тогда же (столбец «Даты»).
  cells[OS_ISSUED_AT_KEY] = String(orderAt);
  // Заказ снова связан — отметка «у этого технаря забрали» больше не про него.
  cells[OS_LOST_FOR_KEY] = "";
  // Статус технаря — сразу и в столбец ОС, и как «синхронизированный»:
  // проходу тогда нечего ни тянуть, ни слать.
  const techStatus = cellText(row, keys.status).trim();
  if (techStatus) {
    cells[osKeys.status] = techStatus;
    cells[OS_STATUS_SENT_KEY] = techStatus;
  }
  const source = { id: "", pageId: "", cells, extras: row.extras, order: 0, createdAt: orderAt, updatedAt: orderAt } as PageRow;
  const syncHash = mirrorSyncHash(
    buildMirrorCells({
      source,
      osColumns: {
        client: osKeys.client,
        phone: osKeys.phone,
        price: osKeys.price,
        upsell: osKeys.upsell,
        note: osKeys.note,
        link: osKeys.link,
      },
      keys,
      osNickValue: input.osNickValue,
      status: "",
      withStatus: false,
      dateMs: 0,
    }),
    row.extras
  );
  return { cells, extras: row.extras ?? null, syncHash, orderAt };
}

/**
 * Карта столбцов месячной вкладки чужого стола.
 *
 * Обычно её публикует сессия САМОГО технаря (`useOsFieldKeysPublisher`), но
 * ждать, пока полтора десятка человек откроют свои столы, нельзя: без карты
 * ОС не может ни выдать заказ, ни забрать старый. Owner читает подвкладки
 * любого стола и пишет документ стола, поэтому карту он считает и
 * записывает сам — теми же правилами (`computeOsFieldKeys`), что и хозяин
 * стола, и только когда она отличается от записанной.
 */
async function ensureOsFieldKeys(
  workspaceId: string,
  page: WorkspacePage,
  tabId: string
): Promise<{ keys: OsFieldKeys; published: boolean }> {
  const current = page.osFieldKeys;
  // Записанная карта годится, только если она от ЭТОЙ вкладки И в ней есть
  // столбец ОС: по нему и определяется владелец заказа. Карта без него
  // попадает в базу штатно (стол без «Ответственного», вкладка, размеченная
  // по столбцам «Основной»), и раньше такой стол молча отчитывался «все
  // заказы без ника ОС» — Owner шёл искать ники, которых не теряли.
  if (current && current.tabId === tabId && current.os) return { keys: current, published: false };

  const tab = await fetchSubPageFresh(workspaceId, page.id, tabId);
  if (!tab) throw new Error("вкладка текущего месяца не нашлась — пусть стол откроют и повторите");
  const keys = computeOsFieldKeys(tabId, tab.columns ?? [], Date.now());
  if (!keys.os) {
    throw new Error("в этой вкладке нет столбца «Ответственный» — заказы стола НЕ проверялись");
  }
  if (sameOsFieldKeys(current, keys)) return { keys, published: false };
  await updatePageOsFieldKeys(workspaceId, page.id, keys);
  return { keys, published: true };
}

/**
 * Авто-режим: несвязанные строки вкладки (без метки ОС), у которых в столбце
 * ОС что-то стоит, — свежие первыми. Не вся вкладка: страховку Owner зовут на
 * каждый заказ технаря, и качать сотни строк ради одной нельзя.
 */
async function fetchUnlinkedOsRows(workspaceId: string, pageId: string, tabId: string, osKey: string): Promise<PageRow[]> {
  let query = supabaseRows
    .from(DESK_ROWS_TABLE)
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("page_id", pageId)
    .eq("tab_id", tabId)
    .is("os_uid", null);
  // Ключ столбца подставляется в имя поля запроса — только «простой» ключ;
  // иначе фильтруем по одной метке ОС, а пустые ячейки отсеет разбор ниже.
  if (/^[A-Za-z0-9_]+$/.test(osKey)) query = query.not(`cells->>${osKey}`, "is", null).neq(`cells->>${osKey}`, "");
  const { data, error } = await query.order("updated_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message || "Не удалось прочитать строки стола");
  return ((data ?? []) as Parameters<typeof recordToRow>[0][]).map(recordToRow);
}

/** Ответы `rows_tech_sync`, после которых строка осталась у технаря, — словами для отчёта Owner. */
const SYNC_ADOPT_SKIP_TEXT: Record<string, string> = {
  no_client: "в строке нет имени клиента",
  released: "у ОС этот заказ уже со своей копией — «Выдать заново» на столе ОС",
  src_conflict: "на столе ОС уже лежит другая строка этого заказа",
  busy: "строка была занята чужой правкой — повторите",
  error: "сбой базы на этой строке — повторите",
  not_linked: "связь со столом ОС оборвана",
  no_source: "строки-источника на столе ОС нет",
};

/**
 * «Передать ОС» для стола, где работает авто-передача ОС (SQL 20261045): две
 * записи клиента (источник на столе ОС + метка на строке технаря) заменяет
 * `rows_tech_sync` с `force` — та же функция базы, что связывает строки сама.
 * Так источник у заказа один, сколько бы путей его ни заводили, а ячейки база
 * собирает из своей строки. `force` (Owner / Тимлид+) снимает отметку «вернули
 * технарю» и берёт заказ на столе «только для Owner».
 *
 * Строки называем базе САМИ и пачками не больше 50 (`TECH_SYNC_MAX_ITEMS`):
 * несвязанные строки с ником ОС из уже прочитанной вкладки. Режим «возьми
 * сама до 200 строк» (`p_items = null`) связывал бы весь стол одним
 * оператором и на большом столе упирался бы в предел времени запроса. Слать
 * нечего — один пустой вызов-проба: база всё равно отвечает, её ли это стол.
 *
 * У ОС ещё нет стола (`no_os_desk`) — сессия Owner заводит его и повторяет эти
 * строки ОДИН раз. false — база сказала, что стол не её (выключено, не
 * «Заполняет сам», нет SQL): вызывающий идёт прежним путём.
 */
async function adoptDeskBySync(input: {
  workspaceId: string;
  page: WorkspacePage;
  tabId: string;
  keys: OsFieldKeys;
  rows: readonly PageRow[];
  pages: WorkspacePage[];
  members: readonly WorkspaceMember[];
  report: OsAdoptionReport;
  unknownNicks: Set<string>;
  osDeskByUid: Map<string, WorkspacePage>;
}): Promise<boolean> {
  const { workspaceId, page, tabId, keys, rows, members, report } = input;
  const answers = new Map<string, TechSyncItem>();
  // Сбой посреди работы (сеть): что база уже связала — в отчёт, сбой — строкой.
  let failure: unknown = null;
  /** База перестала считать стол своим посреди работы (выключили авто-передачу). */
  let stopped = false;
  const ids = rows.filter((row) => !row.osUid && cellText(row, keys.os).trim()).map((row) => ({ row: row.id }));
  if (ids.length === 0) {
    // Проба: строк нет, но «не мой стол» вызывающий должен узнать и тут.
    // Не прошла — ничего не сделано, решает вызывающий (исключение наружу).
    const probe = await sbTechSync(workspaceId, page.id, tabId, [], { force: true, probe: true });
    if (probe.status !== "ok") return false;
  }
  for (let i = 0; i < ids.length; i += TECH_SYNC_MAX_ITEMS) {
    let result: TechSyncResult;
    try {
      result = await sbTechSync(workspaceId, page.id, tabId, ids.slice(i, i + TECH_SYNC_MAX_ITEMS), { force: true });
    } catch (error) {
      // Первый же вызов не прошёл — ничего не сделано, решает вызывающий.
      if (i === 0) throw error;
      failure = error;
      break;
    }
    if (result.status !== "ok") {
      if (i === 0) return false;
      stopped = true;
      break;
    }
    for (const item of result.items) answers.set(item.row, item);
  }

  // У ОС нет стола — заводит Owner (как прежний перенос) и повторяет один раз.
  const needDesk = [...answers.values()].filter((item) => item.code === "no_os_desk" && item.osUid);
  if (needDesk.length > 0) {
    for (const uid of new Set(needDesk.map((item) => item.osUid as string))) {
      const known = input.osDeskByUid.get(uid) ?? findOsDeskOf(input.pages, uid);
      const osMember = members.find((m) => m.uid === uid);
      try {
        const desk = await ensureOsDesk({ workspaceId, uid, name: personLabel(osMember) });
        input.osDeskByUid.set(uid, desk);
        if (!known) report.createdOsDesks += 1;
      } catch (error) {
        report.errors.push(`Стол ОС для «${personLabel(osMember) || uid}» не завёлся — ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    try {
      const again = await sbTechSync(
        workspaceId,
        page.id,
        tabId,
        needDesk.map((item) => ({ row: item.row })),
        { force: true }
      );
      if (again.status === "ok") for (const item of again.items) answers.set(item.row, item);
    } catch (error) {
      failure = error;
    }
  }

  // Отчёт — теми же строками, что у прежнего пути. «Уже у ОС» и «без ника ОС»
  // база не перечисляет — считаем по прочитанным строкам стола.
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const row of rows) {
    if (isBlankRow(row)) continue;
    if (row.osUid) report.alreadyManaged += 1;
    else if (!cellText(row, keys.os).trim()) report.skippedNoOs += 1;
  }
  const skipped = new Map<string, number>();
  for (const item of answers.values()) {
    if (item.code === "linked") report.adopted += 1;
    else if (item.code === "no_os_member") {
      report.skippedNoAccount += 1;
      const row = byId.get(item.row);
      const nick = row ? cellText(row, keys.os).trim() : "";
      if (nick) input.unknownNicks.add(nick);
    } else if (item.code === "ok" || item.code === "noop") {
      // Строку успели связать, пока шёл вызов (технарь, подхват ОС).
      if (!byId.get(item.row)?.osUid) report.alreadyManaged += 1;
    } else if (item.code !== "no_os" && item.code !== "blank" && item.code !== "gone") {
      skipped.set(item.code, (skipped.get(item.code) ?? 0) + 1);
    }
  }
  for (const [code, count] of skipped) {
    // Свои слова — первыми: у «Передать ОС» (force) `released` значит не
    // «вернул Owner», а «источник на столе ОС занят его собственной копией».
    const reason = SYNC_ADOPT_SKIP_TEXT[code] ?? TECH_SYNC_REASON_TEXT[code] ?? `ответ базы «${code}»`;
    report.errors.push(`«${page.name}»: не передано строк — ${count}: ${reason}`);
  }
  if (stopped) {
    report.errors.push(`«${page.name}»: передача остановлена — авто-передачу ОС выключили, пока она шла. Повторите: уже переданное не размножится`);
  }
  if (failure) {
    report.errors.push(
      `«${page.name}»: передача оборвалась — ${failure instanceof Error ? failure.message : String(failure)}. Повторите: уже переданное не размножится`
    );
  }
  return true;
}

export async function adoptOrdersToOsDesks(input: {
  workspaceId: string;
  members: readonly WorkspaceMember[];
  /** Режим столов workspace («Технари заполняют сами»); нет — из стора. */
  workspace?: { techFillsAll?: boolean } | null;
  /** Только эти столы («Передать ОС» у одного технаря на «Правке столов»); нет — все. */
  pageIds?: readonly string[];
  /**
   * Авто-режим (сессия Owner страхует подхват ОС, `useOwnerOsAdoptBackup`):
   * как подхват — не трогает заказы, возвращённые технарю, строки без клиента
   * и те, что ещё дописывают; столы с авто-передачей базы пропускает. Кнопка
   * «Передать ОС» идёт без него — она и есть явный путь назад.
   * Ещё авто-режим не везёт заказы тому, кто ОС уже не работает (ник в
   * «Неактуальных», роль ОС снята, стол ОС в неактуальных), и читает не всю
   * вкладку, а только несвязанные строки с ником ОС: его зовут на каждый
   * заказ технаря, и трафик Supabase на это не бесконечный. `pages` — список
   * столов из памяти вкладки (без него читается свежий с сервера).
   */
  auto?: { now: number; pages?: readonly WorkspacePage[] };
  onProgress?: (p: OsAdoptionProgress) => void;
}): Promise<OsAdoptionReport> {
  const { workspaceId, members } = input;
  const report: OsAdoptionReport = {
    desks: 0,
    deskTotal: 0,
    publishedKeys: 0,
    adopted: 0,
    alreadyManaged: 0,
    skippedNoOs: 0,
    skippedNoAccount: 0,
    unknownOsNicks: [],
    createdOsDesks: 0,
    errors: [],
  };
  if (!usesSupabaseRows(workspaceId)) {
    throw new Error("Заказы переносятся только когда строки живут в Supabase");
  }
  // Столы ведут по таблице ОС — новых строк на столах ОС не заводим. Фоновая
  // страховка Owner получает пустой отчёт и молчит, кнопка — причину.
  if (finOnlyOf(workspaceId)) {
    if (input.auto) return report;
    throw new Error("Столы ведутся по таблице ОС — передавать заказы на столы ОС больше не нужно");
  }

  // Список столов — СВЕЖИЙ с сервера: неполный список молча оставил бы часть
  // заказов у технарей (урок прошлого переноса).
  const pages = input.auto?.pages ? [...input.auto.pages] : await fetchPagesFresh(workspaceId);
  // Вкладка ТЕКУЩЕГО месяца — только та, что `currentMonthSubPageId` считает
  // текущей (сверка с autoMonthKey). Голый autoMonthSubPageId у отставшего
  // стола указывает на прошлый месяц: Owner записал бы ему карту от старой
  // вкладки, и заказы уехали бы в её ключи.
  const monthKey = currentPeriodKeyOf(workspaceId);
  // Круг столов — тот же, что у автопилота месячных вкладок (`isMonthlyDesk`):
  // стол Admin или дашборд месячных вкладок не имеют вовсе, и жаловаться на
  // них в отчёте — шум, за которым не видно настоящих отставших столов.
  const only = input.pageIds ? new Set(input.pageIds) : null;
  const candidates = pages.filter(
    (p) =>
      !p.osDesk &&
      !p.inactive &&
      p.responsibleUserId &&
      isMonthlyDesk(p, [...members]) &&
      (!only || only.has(p.id)) &&
      // Общий прогон («передать все») столы «только для Owner» не трогает:
      // строки-источники легли бы на столы ОС, а их читают все. У одного
      // стола «Передать ОС» — осознанное решение Owner.
      (only || !p.ownerOnly) &&
      // Авто-режим — тоже общий прогон: стол «только для Owner» не трогаем никогда.
      (!input.auto || !p.ownerOnly)
  );
  const techDesks = candidates.filter((p) => currentMonthSubPageId(p, monthKey));
  for (const stale of candidates.filter((p) => !currentMonthSubPageId(p, monthKey))) {
    report.errors.push(
      `«${stale.name}»: вкладка этого месяца ещё не заведена — заказы стола НЕ проверялись, пусть его откроют`
    );
  }
  report.deskTotal = techDesks.length;
  // Авто-передача ОС (SQL 20261045): на столах «Заполняет сам» заказ ОС
  // передаёт та же функция базы, что связывает строки сама. Состояние
  // спрашиваем, только если такие столы среди переносимых есть; выключено,
  // нет SQL или ядро не в Supabase — все столы идут прежним путём.
  const workspace = input.workspace ?? useWorkspaceStore.getState().workspaces.find((w) => w.id === workspaceId) ?? null;
  const syncOn = techDesks.some((p) => techFillsDesk(p, workspace))
    ? techSyncActive(await fetchTechSyncState(workspaceId))
    : false;
  const inactiveOsNicks = new Set(
    (useWorkspaceStore.getState().workspaces.find((w) => w.id === workspaceId)?.responsibleOptions ?? [])
      .filter((o) => o.inactive)
      .map((o) => o.value)
  );
  let autoAdopted = 0;
  const unknownNicks = new Set<string>();
  const osDeskByUid = new Map<string, WorkspacePage>();
  /** Вкладка текущего месяца стола ОС (как её откроет сам стол) — по uid ОС. */
  const osTabByUid = new Map<string, OsDeskTab>();
  for (const page of pages) if (page.osDesk && page.responsibleUserId) osDeskByUid.set(page.responsibleUserId, page);

  let done = 0;
  for (const page of techDesks) {
    done += 1;
    input.onProgress?.({ done, total: techDesks.length, label: page.name });
    const tabId = currentMonthSubPageId(page, monthKey) as string;
    // Без ника технаря на «Команде» переносить нельзя: в столбце «Технарь» у
    // ОС было бы пусто, и первый же проход стола ОС УДАЛИЛ бы строку технаря
    // как «заказ, у которого стёрли технаря».
    const techNickOfDesk = members.find((m) => m.uid === page.responsibleUserId)?.techNickValue ?? "";
    if (!techNickOfDesk) {
      report.errors.push(`«${page.name}»: у технаря нет ника — закрепите ник на «Команде» и повторите`);
      continue;
    }
    let keys: OsFieldKeys;
    try {
      const ensured = await ensureOsFieldKeys(workspaceId, page, tabId);
      keys = ensured.keys;
      if (ensured.published) report.publishedKeys += 1;
    } catch (error) {
      report.errors.push(`«${page.name}»: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    report.desks += 1;
    // Стол с работающей авто-передачей база связывает сама — авто-режим не мешает.
    if (input.auto && syncOn && techFillsDesk(page, workspace)) continue;

    let rows: PageRow[];
    try {
      rows = input.auto
        ? await fetchUnlinkedOsRows(workspaceId, page.id, tabId, keys.os ?? "").catch(() => sbFetchRows(workspaceId, page.id, tabId))
        : await sbFetchRows(workspaceId, page.id, tabId);
    } catch (error) {
      report.errors.push(`«${page.name}»: строки не прочитались — ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    if (syncOn && techFillsDesk(page, workspace)) {
      try {
        const handled = await adoptDeskBySync({ workspaceId, page, tabId, keys, rows, pages, members, report, unknownNicks, osDeskByUid });
        if (handled) continue;
        // База сказала «не мой стол» (выключили, пока шёл перенос) — прежним путём.
      } catch (error) {
        report.errors.push(`«${page.name}»: не удалось передать заказы ОС — ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
    }

    for (const row of rows) {
      if (isBlankRow(row)) continue;
      if (row.osUid) {
        report.alreadyManaged += 1;
        continue;
      }
      const osValue = cellText(row, keys.os);
      if (!osValue) {
        report.skippedNoOs += 1;
        continue;
      }
      if (input.auto) {
        if (row.id.startsWith("os_") || cellText(row, OS_RELEASED_FROM_KEY) === osValue) continue;
        if (!cellText(row, keys.client)) continue;
        const quiet = claimQuietMs(row, techFillsDesk(page, workspace), input.auto.now);
        if (quiet > 0 && input.auto.now - (row.updatedAt || 0) < quiet) {
          report.waiting = (report.waiting ?? 0) + 1;
          continue;
        }
      }
      const osMember = members.find((m) => m.status === "active" && m.osNickValue === osValue && m.uid);
      if (!osMember?.uid) {
        // Имя ника в отчёт: иначе «пропущено 9» — это девять заказов, про
        // которые непонятно, что чинить. Чинится закреплением ника на «Команде».
        report.skippedNoAccount += 1;
        unknownNicks.add(osValue);
        continue;
      }
      // Авто-режим: тому, кто ОС уже не работает, заказы сами не едут.
      if (input.auto && (!memberHasRole(osMember, "os") || inactiveOsNicks.has(osValue))) continue;

      // Стола ОС может ещё не быть — заводим (это делает Owner).
      let osDesk = osDeskByUid.get(osMember.uid) ?? findOsDeskOf(pages, osMember.uid);
      if (input.auto && osDesk?.inactive) continue;
      if (!osDesk) {
        try {
          osDesk = await ensureOsDesk({ workspaceId, uid: osMember.uid, name: personLabel(osMember) });
          osDeskByUid.set(osMember.uid, osDesk);
          report.createdOsDesks += 1;
        } catch (error) {
          report.errors.push(`Стол ОС для «${personLabel(osMember)}» не завёлся — ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
      }

      // Источник — во вкладку ТЕКУЩЕГО месяца стола ОС, ту же, что откроет
      // сам стол (`openOsDeskCurrentTab`: первый месяц — «Основная» под именем
      // месяца, дальше — вкладка месяца): ОС открывает стол на текущем месяце,
      // и заказ должен быть перед глазами. Ключи ячеек — от её столбцов.
      let osTab = osTabByUid.get(osMember.uid);
      if (!osTab) {
        try {
          osTab =
            (await openOsDeskCurrentTab({
              workspaceId,
              uid: osMember.uid,
              name: personLabel(osMember),
              osDesks: [osDesk],
              createIfMissing: false,
            })) ?? undefined;
        } catch (error) {
          report.errors.push(`Стол ОС «${personLabel(osMember)}»: вкладка месяца не открылась — ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        if (!osTab) continue;
        osTabByUid.set(osMember.uid, osTab);
      }

      if (input.auto) {
        // Источник на столе ОС помечен «вернули технарю» (старые возвраты — без
        // отметки на самой строке технаря): как и подхват ОС, не берём снова.
        // Не прочиталось — не рискуем, зайдём в следующий раз.
        const srcKey = sourceRowIdFor(row.id);
        const returned = await sbFetchReturnedSources(workspaceId, osDesk.id, [srcKey]).catch(() => null);
        if (returned === null || returned.has(srcKey)) continue;
        // За заход — не больше, чем берёт подхват ОС; остальное — следующим.
        if (autoAdopted >= CLAIM_MAX_PER_RUN) {
          report.waiting = (report.waiting ?? 0) + 1;
          continue;
        }
        autoAdopted += 1;
      }

      const techNick = techNickOfDesk;
      // Заказ, который ОС сам выдал, а Owner вернул технарю («Вернуть» на
      // «Правке столов»): у строки технаря id копии `os_<источник>`, и на столе
      // ОС жива ИСХОДНАЯ строка (с `osLostFor`). Подключаем её, а не заводим
      // рядом вторую `adopt_os_…` — иначе у ОС заказ висел бы дважды. Исходной
      // строки нет (удалили) — как с обычной строкой технаря.
      let srcId = sourceRowIdFor(row.id);
      let srcTab: string | null = osTab.tabId;
      if (row.id.startsWith("os_") && row.id.length > 3) {
        const originalTab = await sbFindDeskRowTab(workspaceId, osDesk.id, row.id.slice(3)).catch(() => undefined);
        if (originalTab !== undefined) {
          srcId = row.id.slice(3);
          srcTab = originalTab || null;
        }
      }
      const src = buildClaimSource({
        techRow: row,
        techKeys: keys,
        osKeys: osTab.keys,
        osNickValue: osMember.osNickValue ?? "",
        techNick,
      });
      try {
        // 1. Строка-источник в столе ОС (адрес копии — на неё). Ячейки
        //    ложатся поверх (`rows_patch`): у подключённой заново исходной
        //    строки остаётся всё, что ОС вёл сам.
        await sbPatchRow(workspaceId, osDesk.id, srcTab, srcId, {
          cells: src.cells,
          extras: row.extras ?? undefined,
          updatedAt: src.orderAt,
          syncHash: src.syncHash,
          mirrorPageId: page.id,
          mirrorTabId: tabId,
          mirrorRowId: row.id,
        });
        // 2. Строка технаря переходит под управление ОС. Метку «Owner забрал
        //    у ОС» (`osReleasedFrom`, «Вернуть») снимаем: «Передать ОС» —
        //    и есть явный путь назад.
        await sbPatchRow(workspaceId, page.id, tabId, row.id, {
          cells: cellText(row, OS_RELEASED_FROM_KEY).trim() ? { [OS_RELEASED_FROM_KEY]: "" } : {},
          osUid: osMember.uid,
          techUid: page.responsibleUserId as string,
          // Только настоящий ключ столбца: по нему Тимлид получает право
          // поставить «Успешку», и выдуманный ключ дал бы право в никуда.
          statusKey: keys.status,
          syncHash: src.syncHash,
          srcPageId: osDesk.id,
          srcTabId: srcTab ?? "",
          srcRowId: srcId,
        });
        report.adopted += 1;
      } catch (error) {
        report.errors.push(`«${page.name}» / строка ${row.id} — ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  report.unknownOsNicks = [...unknownNicks].sort((a, b) => a.localeCompare(b, "ru"));
  return report;
}

/**
 * Снять управление со ВСЕХ заказов — аварийный выход, если ОС недоступен, а
 * заказы надо вести дальше. Строки остаются на месте и снова становятся
 * обычными строками технаря; строки-источники в столах ОС не трогаем — они
 * никому не мешают, а удалять чужие данные в аварийной кнопке нельзя.
 */
export async function releaseAllOrders(input: {
  workspaceId: string;
  /** Для уборки адресов у строк-источников ОС (ник технаря стола). */
  members?: readonly WorkspaceMember[];
  onProgress?: (p: OsAdoptionProgress) => void;
}): Promise<{ released: number; errors: string[] }> {
  const { workspaceId } = input;
  if (!usesSupabaseRows(workspaceId)) {
    throw new Error("Управление снимается только когда строки живут в Supabase");
  }
  const pages = await fetchPagesFresh(workspaceId);
  const desks = pages.filter((p) => !p.osDesk);
  const errors: string[] = [];
  let released = 0;
  let done = 0;
  for (const page of desks) {
    done += 1;
    input.onProgress?.({ done, total: desks.length, label: page.name });
    try {
      released += await releaseDeskOrders(workspaceId, page, techNickOf(input.members, page), input.members);
    } catch (error) {
      errors.push(`«${page.name}» — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { released, errors };
}

/**
 * Снять управление со всех заказов стола — по ВСЕМ вкладкам, а не только по
 * текущему месяцу: заказ, выданный в сентябре, в октябре лежит в прошлой
 * вкладке, и аварийная кнопка обязана расстегнуть и его.
 *
 * `members` — участники workspace: по ним находится ник ОС, который вёл
 * строку (`row.osUid`), для отметки «вернули технарю».
 */
export async function releaseDeskOrders(
  workspaceId: string,
  page: WorkspacePage,
  techNick = "",
  members?: readonly WorkspaceMember[]
): Promise<number> {
  const byTab = await sbFetchAllPageRows(workspaceId, page.id);
  const osKeys = page.osFieldKeys;
  let released = 0;
  for (const [tabId, rows] of byTab) {
    for (const row of rows) {
      if (!row.osUid) continue;
      // Решение Owner — на САМОЙ строке технаря: ник ОС, у которого заказ
      // забрали (`osReleasedFrom`). Раньше его держала только строка-источник
      // ОС (`osLostFor`, без адреса), и стоило ОС удалить её или выдать
      // заказ другому, как забор (SQL 20261002) снова брал строку себе.
      // Отметка ставится КАЖДОЙ возвращённой строке, в любой вкладке, и ник
      // берётся у участника, который её вёл (`row.osUid`): раньше — только во
      // вкладке карты столбцов и из ячейки ОС, и возвращённая строка прошлого
      // периода после переноса в новый снова уходила ОС (подхватом, а с SQL
      // 20261045 — авто-передачей, которой «отлёживаться» не нужно). Нет
      // участника с ником (ОС убрали) — как раньше, из ячейки ОС вкладки с
      // картой столбцов. Owner пишет мимо стража.
      const releasedFrom =
        (members?.find((m) => m.uid === row.osUid)?.osNickValue ?? "").trim() ||
        (osKeys?.os && (tabId || "") === (osKeys.tabId || "") ? cellText(row, osKeys.os).trim() : "");
      await sbPatchRow(workspaceId, page.id, tabId || null, row.id, {
        cells: releasedFrom ? { [OS_RELEASED_FROM_KEY]: releasedFrom } : {},
        releaseOrder: true,
      });
      released += 1;
      // У строки-источника ОС снимаем адрес копии и помечаем «у этого технаря
      // заказ забрали» (как при потере, `osLostFor`): иначе проход стола ОС
      // увидел бы пропавшую копию, показал бы ОС тост о потере, а заказ
      // «у того же технаря» считал бы выданным. Не вышло — не страшно: проход
      // сам придёт к тому же через ветку `lost`.
      // Даты «выдан» (авто и поставленную ОС) снимаем тоже, как ветка `lost`:
      // строка у ОС иначе выглядела бы выданной, хотя статус к технарю
      // больше не уходит.
      if (techNick && row.srcPageId && row.srcRowId) {
        await sbPatchRow(workspaceId, row.srcPageId, row.srcTabId || null, row.srcRowId, {
          cells: { [OS_LOST_FOR_KEY]: techNick, [OS_STATUS_SENT_KEY]: "", [OS_ISSUED_AT_KEY]: "", [OS_ISSUED_ON_KEY]: "" },
          clearMirror: true,
        }).catch(() => undefined);
      }
    }
  }
  return released;
}

function techNickOf(members: readonly WorkspaceMember[] | undefined, page: WorkspacePage): string {
  return members?.find((m) => m.uid === page.responsibleUserId)?.techNickValue ?? "";
}

export interface DeskOrderCounts {
  /** Заполненных строк во вкладке текущего месяца. */
  total: number;
  /** Строк-заказов под управлением ОС. */
  managed: number;
  /** Строк с ником ОС, которые ещё можно передать ОС; null — карта столбцов стола не от этой вкладки. */
  adoptable: number | null;
  /** Вкладки текущего месяца у стола ещё нет. */
  noMonthTab: boolean;
}

/**
 * Сколько заказов стола ведёт ОС и сколько ещё можно передать — для списка на
 * «Правке столов». Только вкладка ТЕКУЩЕГО месяца, строки — из Supabase
 * (квоту Firestore не тратит). Ник ОС ищется по карте столбцов стола
 * (`osFieldKeys`), и только если она от этой же вкладки.
 */
export async function countDeskOrders(workspaceId: string, page: WorkspacePage): Promise<DeskOrderCounts> {
  const tabId = currentMonthSubPageId(page, currentPeriodKeyOf(workspaceId));
  if (!tabId) return { total: 0, managed: 0, adoptable: null, noMonthTab: true };
  const rows = await sbFetchRows(workspaceId, page.id, tabId);
  const keys = page.osFieldKeys && page.osFieldKeys.tabId === tabId && page.osFieldKeys.os ? page.osFieldKeys : null;
  let total = 0;
  let managed = 0;
  let adoptable = 0;
  for (const row of rows) {
    if (isBlankRow(row)) continue;
    total += 1;
    if (row.osUid) managed += 1;
    else if (keys && cellText(row, keys.os)) adoptable += 1;
  }
  return { total, managed, adoptable: keys ? adoptable : null, noMonthTab: false };
}
