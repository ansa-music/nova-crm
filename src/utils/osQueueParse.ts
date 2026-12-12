/**
 * «Очередь ОС» (12.12.2026): разбор заказа, вставленного текстом.
 *
 * Заказ присылают так (нумерация и пробелы «плавают», вторая нумерация
 * начинается заново, после блока — свободные строки):
 *
 *   1. ФИО: Имя
 *   2. Номер: +7 900 000 00 00
 *   3. Предоплата: 72 000 тг (13 500 рос руб)
 *   4. Остаток: 84 500 тг (15 400 рос руб)
 *    5. Общая сумма: 156 500 тг (28 900 рос руб)
 *   6. Количество минут: 2 минуты
 *   7. Дата: 24.12
 *   8. Примечание:
 *   — премиум
 *   — 2 персонажа
 *
 *   1. Способ оплаты: лава
 *   2. ОП Катя
 *   Шаблон направила
 *   Лид: 04.12
 *   Тильда
 *
 * Разбор терпимый: регистр, двоеточие или тире после ключа, «тг»/«₸»/«тенге»,
 * пробелы и точки в числах, «72к»/«72 тыс», рубли в скобках (сохраняются в
 * заметку ОС), дата «24.12» → ближайшая (текущий год; если день ушёл в
 * прошлое больше чем на 30 дней — следующий год), многострочное примечание
 * с «—»/«-»/«•». Ничего не теряется: нераспознанные строки уходят в заметку.
 *
 * Модуль без зависимостей (чистые функции) — его проверяет
 * `scripts/check-os-queue-parse.mjs` прямо через Node.
 */

export interface ParsedQueueOrder {
  client: string;
  phone: string;
  /** Суммы в тенге; null — не указана или не разобрана. */
  prepay: number | null;
  rest: number | null;
  total: number | null;
  /** Рубли из скобок, как написаны («13 500 руб»). */
  prepayRub: string;
  restRub: string;
  totalRub: string;
  minutes: number | null;
  persons: number | null;
  /** YYYY-MM-DD или "". */
  deadline: string;
  /** Как написано («24.12»), для предпросмотра. */
  deadlineRaw: string;
  /** Пожелания клиента (блок «Примечание») — видит технарь. */
  wishes: string;
  /** Способ оплаты, как написан («лава»). */
  payMethod: string;
  /** «ОП Катя» → «Катя». */
  seller: string;
  /** «Лид: 04.12» → «04.12». */
  leadDate: string;
  /** Источник («Тильда», «Инстаграм»…). */
  source: string;
  /** Нераспознанные строки — в заметку ОС, чтобы не потерять. */
  extra: string[];
}

export const EMPTY_PARSED_ORDER: ParsedQueueOrder = {
  client: "",
  phone: "",
  prepay: null,
  rest: null,
  total: null,
  prepayRub: "",
  restRub: "",
  totalRub: "",
  minutes: null,
  persons: null,
  deadline: "",
  deadlineRaw: "",
  wishes: "",
  payMethod: "",
  seller: "",
  leadDate: "",
  source: "",
  extra: [],
};

type FieldKey =
  | "client"
  | "phone"
  | "prepay"
  | "rest"
  | "total"
  | "minutes"
  | "persons"
  | "deadline"
  | "note"
  | "payMethod"
  | "seller"
  | "leadDate"
  | "source";

/** Ключ строки → поле. Порядок важен: «общая сумма» раньше «сумма». */
const KEYS: Array<[RegExp, FieldKey]> = [
  [/^(ф\.?\s?и\.?\s?о\.?|имя(\s+клиента)?|клиент(ка)?)$/, "client"],
  [/^(номер(\s+телефона)?|телефон|тел\.?|whats\s?app|ватсап|вотсап)$/, "phone"],
  [/^(предоплата|предоплату|аванс|оплачено|внесено)$/, "prepay"],
  [/^(остаток|доплата|осталось|к\s+доплате)$/, "rest"],
  [/^(общая\s+сумма|сумма(\s+заказа)?|итого|стоимость|цена|полная\s+сумма)$/, "total"],
  [/^(количество\s+минут|кол-?во\s+минут|минут(ы|а)?|хронометраж|длительность|длина)$/, "minutes"],
  [/^(количество\s+персонажей|персонаж(ей|и|а)?)$/, "persons"],
  [/^(дата(\s+сдачи)?|дедлайн|срок(\s+сдачи)?|к\s+дате)$/, "deadline"],
  [/^(примечани[ея]|пожелани[ея]|комментари[йи]|описание|детали)$/, "note"],
  [/^(способ\s+оплаты|оплата|оплатил[аи]?\s+через)$/, "payMethod"],
  [/^(оп|менеджер|продавец|ос)$/, "seller"],
  [/^(лид|дата\s+лида|лид\s+от)$/, "leadDate"],
  [/^(источник|откуда|канал)$/, "source"],
];

/** Источники, которые узнаём и без ключа отдельной строкой. */
const SOURCES = /^(тильда|tilda|инстаграм|инста|instagram|insta|whats\s?app|ватсап|вотсап|тик\s?ток|tik\s?tok|телеграм|telegram|сайт|авито|сарафан|реклама|таргет|рекомендация|2гис|2gis)$/i;

const BULLET = /^[—–\-•·*]\s*/;
const NUMBERING = /^\(?\d{1,2}\s*[.)]\s*/;

function clean(line: string): string {
  return line.replace(/[   ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Ключ и значение строки «ключ: значение» / «ключ — значение» / «ОП Катя». */
function splitKey(line: string): { key: FieldKey; value: string } | null {
  const m = /^([^:：]{1,40}?)\s*[:：]\s*(.*)$/.exec(line);
  if (m) {
    const k = m[1].toLowerCase().replace(/ё/g, "е").trim();
    for (const [re, key] of KEYS) if (re.test(k)) return { key, value: m[2].trim() };
  }
  // Без двоеточия: «Предоплата 72 000 тг», «ОП Катя», «Лид 04.12».
  const lower = line.toLowerCase().replace(/ё/g, "е");
  for (const [re, key] of KEYS) {
    const src = re.source.replace(/^\^/, "").replace(/\$$/, "");
    const m2 = key === "note" ? null : new RegExp(`^(${src})(?:\\s*[—–-]\\s*|\\s+)(.+)$`).exec(lower);
    if (m2) {
      const value = line.slice(line.length - m2[m2.length - 1].length).trim();
      // «Дата» без двоеточия ловим только с похожим на дату значением, а
      // «ОС»/«оп» — только с коротким значением (имя), чтобы не съесть фразу.
      if ((key === "deadline" || key === "phone" || key === "minutes" || key === "prepay" || key === "rest" || key === "total") && !/\d/.test(value)) continue;
      if ((key === "seller" || key === "client") && value.split(" ").length > 3) continue;
      return { key, value };
    }
    if (new RegExp(`^(${src})$`).test(lower) && key === "note") return { key, value: "" };
  }
  return null;
}

/** «72 000», «72.000», «72к», «72 тыс», «1,5 млн» → тенге. */
export function parseMoney(raw: string): number | null {
  const s = raw.toLowerCase().replace(/[   ]/g, " ");
  const m = /(\d[\d\s.,]*)\s*(к|k|тыс\.?|т\.?\s|млн)?/.exec(s);
  if (!m) return null;
  let num = m[1].trim();
  const mult = m[2] ? (m[2].startsWith("млн") ? 1_000_000 : 1_000) : 1;
  // Пробелы/точки как разделители тысяч: «72 000», «72.000», «1.250.000».
  if (/^\d{1,3}([ .]\d{3})+([,]\d+)?$/.test(num)) num = num.replace(/[ .]/g, "");
  else if (/^\d{1,3}(,\d{3})+$/.test(num)) num = num.replace(/,/g, "");
  num = num.replace(/\s/g, "").replace(",", ".");
  const n = Number(num);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * mult);
}

/** Сумма в тенге + рубли из скобок. Только рубли — тенге не выдумываем. */
function parseAmount(value: string): { amount: number | null; rub: string } {
  const paren = /\(([^)]*)\)/.exec(value);
  let rub = "";
  let main = value;
  if (paren && /(руб|₽|rub|р\.)/i.test(paren[1])) {
    rub = clean(paren[1]);
    main = value.replace(paren[0], " ");
  }
  if (/(руб|₽|rub)/i.test(main) && !/(тг|₸|тенге|kzt)/i.test(main)) {
    return { amount: null, rub: clean(main) };
  }
  return { amount: parseMoney(main), rub };
}

function parseNumber(value: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)/.exec(value);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** «1:30» → 1.5; «2 минуты» → 2; «полторы» → 1.5. */
function parseMinutes(value: string): number | null {
  const v = value.toLowerCase();
  const hm = /(\d+)\s*:\s*(\d{2})/.exec(v);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
  if (/полтор/.test(v)) return 1.5;
  return parseNumber(v);
}

const MONTHS: Array<[RegExp, number]> = [
  [/^янв/, 1], [/^фев/, 2], [/^мар/, 3], [/^апр/, 4], [/^ма[йя]/, 5], [/^июн/, 6],
  [/^июл/, 7], [/^авг/, 8], [/^сен/, 9], [/^окт/, 10], [/^ноя/, 11], [/^дек/, 12],
];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * «24.12», «24.12.2026», «24/12/26», «24 декабря» → YYYY-MM-DD. Без года —
 * текущий год, а если день в нём прошёл больше чем на 30 дней — следующий
 * (заказ на «05.01», принятый 12.12, — это январь следующего года).
 * `today` — YYYY-MM-DD по Алматы.
 */
export function parseOrderDate(value: string, today: string): string {
  const v = value.toLowerCase().trim();
  let d: number | null = null;
  let mo: number | null = null;
  let y: number | null = null;
  const num = /(\d{1,2})\s*[./\-]\s*(\d{1,2})(?:\s*[./\-]\s*(\d{2,4}))?/.exec(v);
  if (num) {
    d = Number(num[1]);
    mo = Number(num[2]);
    if (num[3]) y = num[3].length === 2 ? 2000 + Number(num[3]) : Number(num[3]);
  } else {
    const word = /(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?/.exec(v);
    if (word) {
      const found = MONTHS.find(([re]) => re.test(word[2]));
      if (found) {
        d = Number(word[1]);
        mo = found[1];
        if (word[3]) y = Number(word[3]);
      }
    }
  }
  if (!d || !mo || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const [ty, tm, td] = today.split("-").map(Number);
  if (!y) {
    y = ty;
    const cand = Date.UTC(y, mo - 1, d);
    const now = Date.UTC(ty, tm - 1, td);
    if (cand < now - 30 * 86_400_000) y += 1;
  }
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1) return "";
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** Разобрать вставленный текст заказа. `today` — YYYY-MM-DD по Алматы. */
export function parseQueueOrder(text: string, today: string): ParsedQueueOrder {
  const out: ParsedQueueOrder = { ...EMPTY_PARSED_ORDER, extra: [] };
  const wishes: string[] = [];
  let inNote = false;
  let gap = false;

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of lines) {
    const line = clean(rawLine);
    if (!line) {
      if (inNote) gap = true;
      continue;
    }
    const isBullet = BULLET.test(line);
    const body = clean(line.replace(NUMBERING, "").replace(BULLET, ""));
    if (!body) continue;
    // Внутри примечания пункт «— …» — всегда пожелание, даже «— Дата: …».
    const kv = isBullet && inNote ? null : splitKey(body);

    if (inNote && !kv) {
      // После пустой строки блок продолжают только пункты «—».
      if (!gap || isBullet) {
        wishes.push(body);
        continue;
      }
      inNote = false;
    }
    gap = false;

    if (!kv) {
      if (SOURCES.test(body) && !out.source) out.source = body;
      else if (isBullet) wishes.push(body);
      else out.extra.push(body);
      continue;
    }
    inNote = false;
    const { key, value } = kv;
    switch (key) {
      case "client":
        if (!out.client) out.client = value;
        else out.extra.push(body);
        break;
      case "phone":
        if (!out.phone) out.phone = value;
        else out.extra.push(body);
        break;
      case "prepay": {
        const a = parseAmount(value);
        out.prepay = a.amount;
        out.prepayRub = a.rub;
        if (a.amount === null && value) out.extra.push(`Предоплата: ${value}`);
        break;
      }
      case "rest": {
        const a = parseAmount(value);
        out.rest = a.amount;
        out.restRub = a.rub;
        if (a.amount === null && value) out.extra.push(`Остаток: ${value}`);
        break;
      }
      case "total": {
        const a = parseAmount(value);
        out.total = a.amount;
        out.totalRub = a.rub;
        if (a.amount === null && value) out.extra.push(`Сумма: ${value}`);
        break;
      }
      case "minutes":
        out.minutes = parseMinutes(value);
        if (out.minutes === null && value) out.extra.push(`Минут: ${value}`);
        break;
      case "persons":
        out.persons = parseNumber(value);
        break;
      case "deadline":
        out.deadlineRaw = value;
        out.deadline = parseOrderDate(value, today);
        if (!out.deadline && value) out.extra.push(`Дата: ${value}`);
        break;
      case "note":
        inNote = true;
        if (value) wishes.push(value.replace(BULLET, ""));
        break;
      case "payMethod":
        out.payMethod = value;
        break;
      case "seller":
        out.seller = value;
        break;
      case "leadDate":
        out.leadDate = value;
        break;
      case "source":
        out.source = value;
        break;
    }
  }

  out.wishes = wishes.join("\n").trim();
  if (out.persons === null) {
    const m = /(\d+)\s*(перс|героя|героев|персонаж)/i.exec(out.wishes);
    if (m) out.persons = Number(m[1]);
  }
  if (out.total === null && out.prepay !== null && out.rest !== null) out.total = out.prepay + out.rest;
  if (out.rest === null && out.total !== null && out.prepay !== null && out.total > out.prepay) out.rest = out.total - out.prepay;
  return out;
}

/** «156 500 ₸» — неразрывные пробелы. */
export function formatTengeShort(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return "";
  return `${Math.round(amount).toLocaleString("ru-RU").replace(/\s/g, " ")} ₸`;
}

/**
 * Заметка ОС (столбец «Примечание» стола): всё, что не легло в свои ячейки,
 * — предоплата с рублями, ОП, лид, источник, способ оплаты (если не узнан
 * среди способов workspace) и нераспознанные строки. Через « · ».
 */
export function osNoteOf(p: ParsedQueueOrder, opts: { payMatched: boolean }): string {
  const parts: string[] = [];
  const money = (label: string, amount: number | null, rub: string) => {
    if (amount === null && !rub) return;
    const t = [amount !== null ? formatTengeShort(amount) : "", rub ? `(${rub})` : ""].filter(Boolean).join(" ");
    parts.push(`${label} ${t}`);
  };
  money("Предоплата", p.prepay, p.prepayRub);
  money("Остаток", p.rest, p.restRub);
  if (p.totalRub) parts.push(`Сумма в руб: ${p.totalRub}`);
  if (p.payMethod && !opts.payMatched) parts.push(`Оплата: ${p.payMethod}`);
  if (p.seller) parts.push(`ОП ${p.seller}`);
  if (p.leadDate) parts.push(`Лид ${p.leadDate}`);
  if (p.source) parts.push(p.source);
  for (const e of p.extra) parts.push(e);
  return parts.join(" · ");
}

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i", к: "k", л: "l",
  м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh",
  щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "u", я: "ya", қ: "k", ұ: "u", ү: "u", ә: "a", ө: "o", ң: "n", ғ: "g", і: "i", һ: "h",
};

function latin(s: string): string {
  return s
    .toLowerCase()
    .split("")
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Способ оплаты workspace по написанному («лава» → Lavatop, «каспи» →
 * Kaspi): сравнение латиницей, совпадение начала не короче 3 букв.
 */
export function matchPayMethod<T extends { id: string; label: string }>(raw: string, methods: readonly T[]): T | null {
  const q = latin(raw);
  if (q.length < 3) return null;
  for (const m of methods) {
    const a = latin(m.label);
    const b = latin(m.id);
    if (!a && !b) continue;
    if (a === q || b === q) return m;
  }
  for (const m of methods) {
    const a = latin(m.label);
    const b = latin(m.id);
    const hit = (x: string) => x.length >= 3 && (x.startsWith(q) || q.startsWith(x) || x.startsWith(q.slice(0, Math.max(3, Math.min(q.length, 4)))));
    if (hit(a) || hit(b)) return m;
  }
  return null;
}
