/**
 * Ключи ячеек, занятые системой.
 *
 * Строку-заказ в столе технаря ведёт ОС (см. «Стол ОС — источник» в
 * CLAUDE.md): статус, цену, клиента технарь не правит. Но ДВА поля остаются
 * его — ссылка на сделанную работу и примечание, — и правило «технарь может
 * писать только их» должно быть выражено в firestore.rules и в политиках
 * Postgres. В языке правил Firestore нет ни filter, ни map (файл сам про это
 * предупреждает — прежний `columnStatusOptionsPreserved()` молча падал в
 * рантайме), поэтому единственная выразимая форма — «изменены ТОЛЬКО эти
 * ключи»: `cells.diff(...).affectedKeys().hasOnly(['techLink','techNote'])`.
 *
 * Отсюда требование: такие ключи не должен получить обычный столбец, иначе
 * человек, заведя столбец с этим ключом, открыл бы себе запись закрытого
 * поля. Ключи камелкейсные — диалог столбцов делает из названия slug в
 * нижнем регистре, так что совпасть случайно они не могут; проверка
 * нечувствительна к регистру на случай другого пути создания.
 */
export const TECH_LINK_KEY = "techLink";
export const TECH_NOTE_KEY = "techNote";
/**
 * Служебные ячейки строки-ИСТОЧНИКА на столе ОС (см. utils/osDispatchPlan.ts):
 * последний синхронизированный с технарём статус и ник технаря, у которого
 * копию удалили (чтобы проход не воскрешал её сам). Столбцами не рисуются.
 */
export const OS_STATUS_SENT_KEY = "osStatusSent";
export const OS_LOST_FOR_KEY = "osLostFor";
/**
 * Когда заказ отдан НЫНЕШНЕМУ технарю (мс строкой) — ставит `pushOrderToTech`
 * при заведении копии, снимает проход (технаря стёрли, копию удалили).
 * Для столбца «Даты» стола ОС это рекомендация, а не сама дата.
 */
export const OS_ISSUED_AT_KEY = "osIssuedAt";
/**
 * Даты, которые ОС ставит САМ (кнопкой «рекомендуем» или выбором дня; только
 * дата — полдень по Алматы, мс строкой): когда получил заказ и когда выдал
 * технарю. Автоматические `createdAt/filledAt` и `osIssuedAt` — лишь
 * рекомендация для кнопки (utils/osDates.ts).
 */
export const OS_RECEIVED_ON_KEY = "osReceivedOn";
export const OS_ISSUED_ON_KEY = "osIssuedOn";
/**
 * Служебная ячейка строки ТЕХНАРЯ: ник ОС, у которого Owner забрал этот заказ
 * и вернул технарю («Правка столов» → «Вернуть», `releaseDeskOrders`). Пока
 * ник в ней совпадает с ником ОС в строке, забор (`rows_os_claimable` /
 * `rows_os_claim_order`, `pickClaims`) строку этому ОС снова не отдаёт — что
 * бы ОС ни сделал со своей строкой-источником (удалил, выдал другому).
 * Снимает её «Передать ОС» (`adoptOrdersToOsDesks`). Другой ОС, которого
 * технарь впишет потом, строку забрать может.
 */
export const OS_RELEASED_FROM_KEY = "osReleasedFrom";
/**
 * «Общая таблица»: кто из руководства (Тимлид+ / Owner) завёл этот лид
 * строкой на стол ОС (uid) и когда (мс строкой). Только для показа.
 */
export const LEAD_BY_KEY = "leadBy";
export const LEAD_AT_KEY = "leadAt";
/**
 * Второй транш заказа — ЛИЧНАЯ пометка ОС на его столе (просьба Nurba
 * 30.09.2026): сумма, которую клиент доплатит вторым заходом, и день, когда
 * ОС её принял (полдень по Алматы, мс строкой; пусто — «ждём»). Технарю,
 * кассе, ABS и счётчикам не уходит — там по-прежнему общая сумма заказа.
 */
export const OS_TRANCHE2_KEY = "osTranche2";
export const OS_TRANCHE2_ON_KEY = "osTranche2On";
/**
 * «Очередь ОС» (12.12.2026): id выдачи, которой эта строка легла на стол ОС
 * (`os_queue_issues.id`). По ней повтор доставки после сбоя находит уже
 * записанную строку, а не заводит вторую. Только служебная метка.
 */
export const OS_QUEUE_ISSUE_KEY = "osQueueIssue";

export const RESERVED_CELL_KEYS: readonly string[] = [
  TECH_LINK_KEY,
  TECH_NOTE_KEY,
  OS_STATUS_SENT_KEY,
  OS_LOST_FOR_KEY,
  OS_ISSUED_AT_KEY,
  OS_RECEIVED_ON_KEY,
  OS_ISSUED_ON_KEY,
  OS_RELEASED_FROM_KEY,
  LEAD_BY_KEY,
  LEAD_AT_KEY,
  OS_TRANCHE2_KEY,
  OS_TRANCHE2_ON_KEY,
  OS_QUEUE_ISSUE_KEY,
];

const RESERVED_LOWER = new Set(RESERVED_CELL_KEYS.map((k) => k.toLowerCase()));

/** Служебные ячейки заказа ОС — им не место в копии строки. */
const OS_ROW_SERVICE_KEYS = new Set([
  OS_STATUS_SENT_KEY,
  OS_LOST_FOR_KEY,
  OS_ISSUED_AT_KEY,
  OS_RECEIVED_ON_KEY,
  OS_ISSUED_ON_KEY,
  OS_RELEASED_FROM_KEY,
  LEAD_BY_KEY,
  LEAD_AT_KEY,
  OS_TRANCHE2_KEY,
  OS_TRANCHE2_ON_KEY,
  OS_QUEUE_ISSUE_KEY,
]);

/**
 * Ячейки КОПИИ строки («Дублировать»): содержимое без служебных меток и дат
 * заказа ОС — `osStatusSent`, `osLostFor`, `osIssuedAt`, `osReceivedOn`,
 * `osIssuedOn`, `osReleasedFrom` и дат апсейла `{ключ}__at/__was/__on`. Иначе копия заказа,
 * заведённая 24-го, показывала бы «получен 10.09, выдан 11.09» оригинала как
 * поставленные ОС. Способ оплаты (`__pay`, `__fee`) — содержимое, остаётся.
 */
export function copyableCells<T>(cells: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(cells)) {
    if (OS_ROW_SERVICE_KEYS.has(key) || /__(on|at|was)$/.test(key)) continue;
    out[key] = value;
  }
  return out;
}

export function isReservedCellKey(key: string): boolean {
  return RESERVED_LOWER.has(key.trim().toLowerCase());
}

/** Текст отказа — один на все места, где заводят столбец. */
export const RESERVED_CELL_KEY_ERROR = "Такой ключ занят системой — назовите столбец иначе";
