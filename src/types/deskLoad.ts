/**
 * How a status counts on the «Технари» screen:
 * free — done/closed, doesn't occupy the Технарь;
 * busy — work in progress;
 * rework — «Переделка»: shown next to the state with its count, not busy;
 * freeze — «Заморозка»: shown next to the state with its count, not busy;
 * payment — «Ждём оплату»: work is done, money isn't in yet — its own green
 *   count, not busy.
 */
export type TechLoadKind = "free" | "busy" | "rework" | "freeze" | "payment";

/**
 * Per-desk order counts for the current month's tab — the privacy-preserving
 * aggregate the «Технари» screen reads instead of anyone's rows (same idea as
 * the leaderboard). Written by whoever has the desk's rows open with edit
 * rights (the Технарь themselves, the Owner); readable by every member.
 * Doc id = pageId.
 */
export interface DeskLoad {
  pageId: string;
  workspaceId: string;
  responsibleUserId: string;
  /** "YYYY-MM" — counts from any other month are ignored. */
  monthKey: string;
  subPageId: string;
  /** Orders = rows with at least one filled cell. */
  total: number;
  /**
   * Orders per RAW status cell value (option value, or a legacy label).
   * Raw, not classified: the Owner can re-map statuses later without every
   * desk having to republish. Empty status → NO_STATUS_KEY.
   */
  statusCounts: Record<string, number>;
  /**
   * Orders per ОС this month, keyed by the «Ответственный» option value the
   * Технарь picked in the order's ОС column (an ОС nick is such an option).
   * Absent on docs published before ОС nicks existed.
   */
  osCounts?: Record<string, number>;
  /** The same orders per ОС, split by raw status like `statusCounts`. */
  osStatusCounts?: Record<string, Record<string, number>>;
  /**
   * Day (UTC midnight, ms) of the newest order from each ОС — created or last
   * edited. Kept for a while after the order leaves the month tab, so an ОС
   * can still rate right after the month rolls over. firestore.rules reads it
   * before letting an ОС rate this desk's Технарь (OS_RATING_WINDOW_MS).
   */
  osLastOrderAt?: Record<string, number>;
  /** Sum of the price column over this month's orders. Absent on docs published before money was counted. */
  grandTotal?: number;
  /** Price sums per raw status, like `statusCounts` — «Готово» is derived with the current status labels. */
  statusSums?: Record<string, number>;
  /** Orders per day of the month ("01"…"31") by order date, else by creation day. */
  dayCounts?: Record<string, number>;
  /** Price sums per day of the month, same days as `dayCounts`. */
  daySums?: Record<string, number>;
  /**
   * «fin» — посчитала база по Google-таблице ОС (SQL 20261080), а не вкладка
   * технаря. Ключи статусов там — этапы («fin:work»); в значения статусов их
   * переводит `readFinLoads` (utils/techLoad) сразу после чтения.
   */
  src?: "fin";
  /**
   * Только у `src: "fin"`: КЛИЕНТЫ технаря по этапам по всем листам таблицы,
   * вместе с остатками и апсейлами прошлых месяцев. Кто занят — по ним, а не
   * по `statusCounts`: там заказы только этого периода.
   */
  openCounts?: Record<string, number>;
  /** Только у `src: "fin"`: false — имени технаря в таблице нет, нули значат «не знаем». */
  named?: boolean;
  /**
   * Только у `src: "fin"`: в ячейке вписаны двое — заказ стоит у каждого целиком.
   * Столько из цифр этого стола лишнее, когда складывают команду.
   */
  shared?: { total: number; sum: number; done: number };
  /** Только у `src: "fin"`: то же для KPI ОС — столько из `osStatusCounts` посчитано и у напарника. */
  osShared?: Record<string, Record<string, number>>;
  updatedAt: number;
  updatedBy: string;
  /**
   * Firestore при счётчиках в Supabase: когда syncDeskLoadRatingFields
   * последний раз писал поля оценок. `updatedAt` при этом НЕ освежается —
   * цифры документа верны на момент `updatedAt`, а не синхронизации.
   */
  ratingSyncedAt?: number;
  /**
   * Только в памяти читателей Supabase: стола в desk_loads ещё нет, и
   * счётчики подмешаны из Firestore (пока SQL только вставили, стол никто не
   * открывал). Пересчёт Owner считает такой стол устаревшим — он и заполняет
   * Supabase.
   */
  sbFallback?: boolean;
}

/**
 * A desk's DeskLoad as it last stood in a finished month, archived by
 * publishDeskLoad when the desk first publishes a new month. Doc id
 * `${pageId}_${monthKey}`; readable by every member («Дашборд»).
 */
export type DeskLoadArchive = DeskLoad & { archivedAt: number };

/** One of an ОС's orders, as the desk publishes it for that ОС to see. */
export interface OsOrderItem {
  rowId: string;
  /** First text column («Клиент»/«Название»); may be empty. */
  title: string;
  /** Raw status cell value (option value or a legacy label); "" when none. */
  status: string;
  /** Order date column (ms) when the desk has one and it's filled. */
  date: number | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * This month's orders from one ОС on one desk. Readable by that ОС only
 * (members.osNickValue == osValue) and by the Owner — never by a Тимлид
 * or another ОС. Doc id `${pageId}_${osValue}`. Written by the desk
 * next to its DeskLoad; the ОС screen trusts it only while
 * deskLoad.osCounts[osValue] > 0 for the same month tab, so a stale doc
 * from an ОС whose orders were all reassigned never shows.
 */
export interface OsOrders {
  pageId: string;
  workspaceId: string;
  responsibleUserId: string;
  osValue: string;
  monthKey: string;
  subPageId: string;
  orders: OsOrderItem[];
  updatedAt: number;
  updatedBy: string;
}
