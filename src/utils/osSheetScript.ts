/**
 * Текст скрипта Google Apps Script для «Таблицы ОС» (реестр продаж ОС). Owner
 * вставляет его в Google-таблицу (Расширения → Apps Script). В отличие от ABS
 * (`absSheetScript.ts`, только показ) связь двусторонняя — SQL
 * `20261053_os_sheet.sql`:
 *
 *  - таблица → Nova: выбранные листы (не выбраны — листы текущего месяца:
 *    оформление, апсейлы, остатки) — значения как на экране, стили, ширины,
 *    объединения, скрытое, типы столбцов, варианты выпадающих списков, ячейки
 *    с формулами — уходят в `os_sheet_push` после правки таблицы (сразу или со
 *    следующим тиком) и по сверке раз в 20 минут. Правка ячеек (28.12.2026) сначала
 *    уходит отдельно — `novaOnEdit` → `os_sheet_patch`: только изменённые строки,
 *    через секунду-две они на экране, а цвета и пересчитанное догоняет полная передача;
 *  - Nova → таблица: раз в минуту (и сразу, если Nova будит веб-приложение
 *    скрипта) — `os_sheet_pull`: правки ОС из Nova вписываются в ячейки, отчёт
 *    по каждой (`p_done`) уходит со следующей передачей. Пустая минута — один
 *    короткий запрос.
 *
 * Чтение — в два шага (23.12.2026: один лист из 180 заказов читался 2,5 минуты
 * — формулы протянуты вниз на 2000 строк, и Sheets API отдавал их с цветами
 * по 25 строк). Сначала одни значения, до последней НАСТОЯЩЕЙ строки (это
 * секунда на лист); не изменились — на этом всё. Изменились — цвета и ширины
 * только этих строк. Квота триггеров обычного аккаунта — 90 минут в сутки:
 * скрипт считает потраченное (`novaSpent_`) и на исходе читает реже.
 *
 * Правка ложится в строку, только если строка узнаётся по ключу (первые
 * видимые столбцы без формул с непустой шапкой — «Имя», «Дата», «Телефон»):
 * лист пересортировали — правка находит строку по ключу; не нашлась или таких
 * строк две — «moved», в таблицу ничего не пишется. Формулы (и результаты
 * формул-массивов) не трогаются, текст пишется с апострофом, чтобы Sheets не
 * превратил «+7 777» в число, а «=IMPORTRANGE(…)» — в формулу. Новая строка —
 * после последней строки с данными, формулы и проверки данных — как в строке
 * выше; если данные — «Таблица» Google Sheets, она продолжается через Sheets API.
 *
 * Тело скрипта — String.raw: обратные слеши (регулярные выражения) остаются
 * как есть, но обратных кавычек и `${` внутри быть не должно. Логика
 * проверяется в Node на подставных SpreadsheetApp, Sheets, UrlFetchApp и т. д.
 * против настоящих функций SQL (см. описание в CLAUDE.md).
 */

export interface OsSheetScriptConfig {
  url: string;
  key: string;
  workspace: string;
  token: string;
  /** Тема звонка (солёная, если соль известна). */
  topic: string;
}

export function buildOsSheetScript(cfg: OsSheetScriptConfig): string {
  const config = JSON.stringify(
    { url: cfg.url, key: cfg.key, workspace: cfg.workspace, token: cfg.token, topic: cfg.topic },
    null,
    2
  );
  return String.raw`/**
 * Nova CRM ⇄ «Таблица ОС».
 * Передаёт выбранные листы этой таблицы в Nova и вписывает в них правки, сделанные в Nova.
 *
 * Установка (один раз):
 *   1. Вставьте этот код целиком вместо того, что было в редакторе, и сохраните.
 *   2. Слева «Сервисы» (+) → «Google Sheets API» → «Добавить» — тогда в Nova придут и цвета
 *      условного форматирования, а новые строки из Nova будут продолжать «Таблицу»
 *      (Формат → Преобразовать в таблицу), если данные оформлены ею.
 *   3. Вверху выберите функцию novaSetup и нажмите «Выполнить», разрешите доступ.
 *   4. Чтобы правки из Nova ложились за секунды, а не за минуту:
 *      Развернуть → Новое развертывание → тип «Веб-приложение» → Запуск от имени: «Я»,
 *      Доступ: «Все» → Развернуть → скопируйте адрес (оканчивается на /exec) и вставьте его
 *      в Nova (Таблица ОС → Подключение).
 *
 * Замена кода (новый ключ): вставьте новый код вместо старого и сохраните — через минуту скрипт
 * подключится сам. Через 2–3 минуты листов в Nova нет — запустите novaSetup (шаг 3): триггеры скрипта
 * могли пропасть. Делали шаг 4 — ещё Развернуть → Управление развертываниями → изменить (карандаш) →
 * версия «Новая версия» → Развернуть.
 *
 * Ключ ниже — секрет вашей компании в Nova: не пересылайте этот код.
 * Новый ключ выдаётся в Nova (Таблица ОС → Подключение), старый тогда перестаёт работать.
 * Копия таблицы на новый месяц: в копии снова запустите novaSetup — подключение перейдёт
 * к ней, а здесь передача остановится сама.
 */
var NOVA = ${config};
var NOVA_MAX_ROWS = 2000;
var NOVA_MAX_COLS = 40;
var NOVA_MAX_TABS = 4;
var NOVA_MAX_BYTES = 3500000;
// Ничего не менялось — всё равно передать листы раз в 3 часа (копия в Nova сама себя чинит).
var NOVA_PING_MS = 3 * 60 * 60 * 1000;
// Сверка по таймеру: правки из формул и чужих скриптов триггер «при изменении» не ловит.
var NOVA_FULL_MS = 20 * 60 * 1000;
var NOVA_APPLY_MS = 100 * 1000;
// Запуск Apps Script убивают через 6 минут: читать листы — не дольше 200 с от начала запуска.
var NOVA_COLLECT_MS = 200 * 1000;
// Лист прочитался не целиком — 30 минут не читать его снова (кроме правок из Nova).
var NOVA_SLOW_MS = 30 * 60 * 1000;
// Скрытые строки без Sheets API — поштучные вызовы: не дольше 10 с за запуск, дальше — в следующий.
var NOVA_LAYOUT_MS = 10 * 1000;
// Значения листа читаются кусками по стольку строк (срок проверяется между кусками).
var NOVA_CHUNK_ROWS = 500;
// Столько строк подряд без введённых данных — похоже на конец листа: ниже проверяются только первые столбцы.
var NOVA_GAP_ROWS = 100;
// Цвета через Sheets API — не больше 300 строк и 6000 ячеек за запрос; «response too large» (413) — кусок
// вдвое меньше (не меньше 25 строк), удачный размер помнится.
var NOVA_API_ROWS = 300;
var NOVA_API_MIN_ROWS = 25;
var NOVA_API_MAX_CELLS = 6000;
// Квота триггеров — 90 минут в сутки на весь аккаунт. Потраченное копится и «вытекает» по 65 минут за
// сутки: чем больше накопилось, тем реже читаются листы (novaGap_).
var NOVA_LEAK = 65 / 1440;
// Google считает и запуск самого скрипта — примерно столько на каждый.
var NOVA_START_MS = 700;
// Ключ отключён в Nova — неделю ждать, что код заменят (без запросов в сеть), потом убрать триггеры.
var NOVA_DEAD_MS = 7 * 24 * 60 * 60 * 1000;
var NOVA_KIND_ROWS = 100;
var NOVA_TRIGGERS = ['novaOnChange', 'novaTick', 'novaOnEdit'];
var NOVA_RUN_AT = 0;
var NOVA_T = null;
var NOVA_KEY = '';
// Названия месяцев в именах листов: «Декабрь оформление», «Остатки заказов до Января», «Апсейлы ОС Май».
var NOVA_MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя](?![а-яё])', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
// Столбец с названием, которое Google дал сам: человек его не заводил.
var NOVA_AUTO_HEADER = /^(column|столбец)\s*\d+$/i;

// Правка ячеек уходит сразу и отдельно — не больше стольких строк; потрачено больше стольких минут — ждёт тика.
var NOVA_FAST_ROWS = 30;
var NOVA_FAST_SPENT = 23;

/** Подключить: первая передача, потом триггеры. Запускать вручную один раз (и в каждой новой копии таблицы). */
function novaSetup() {
  var ss = SpreadsheetApp.getActive();
  // Старые триггеры — сразу долой: долгая первая передача не должна соревноваться с тиками.
  novaDropTriggers_();
  var props = PropertiesService.getScriptProperties();
  props.setProperty('novaSs', ss.getId());
  novaForget_(props);
  var result = novaSay_(novaRun_('setup', null));
  // Триггеры — только после удачной первой передачи.
  ScriptApp.newTrigger('novaOnChange').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('novaTick').timeBased().everyMinutes(1).create();
  novaFastTrigger_(props);
  Logger.log('Nova: подключено — ' + result);
  try {
    ss.toast('Таблица подключена к Nova: ' + result, 'Nova', 8);
  } catch (e) {}
  return result;
}

/** Передать сейчас и вписать ждущие правки из Nova (для проверки). */
function novaPushNow() {
  var result = novaSay_(novaRun_('now', null));
  Logger.log('Nova: ' + result);
  return result;
}

/** Отключить: убрать триггеры этого скрипта. */
function novaStop() {
  novaDropTriggers_();
  Logger.log('Nova: передача остановлена');
}

/** Любая правка таблицы: передать листы, если они изменились; недавно читали — отметить, передаст тик. */
function novaOnChange(e) {
  novaRun_('change', e || null);
}

/** Правка ячеек: передать только эти строки — сразу. Не получилось — передать листы целиком. */
function novaOnEdit(e) {
  NOVA_RUN_AT = Date.now();
  var props = PropertiesService.getScriptProperties();
  try {
    if (!e || !e.range || novaDead_(props) || !novaSameKey_(props)) return;
    // Отметка — до чтения: цвета, формулы и другие листы передаст ближайший тик.
    novaMarkDirty_(props, false);
    var sent = novaSpent_(props, 0) > NOVA_FAST_SPENT * 60000 ? 'later' : novaFast_(props, e.range);
    if (sent === 'done' || sent === 'later') return;
    novaLocked_(props, 'change', { changeType: 'EDIT', cells: true, whole: sent === 'whole' });
  } finally {
    novaSpent_(props, Date.now() - NOVA_RUN_AT + NOVA_START_MS);
  }
}

/** Раз в минуту: забрать правки из Nova (один короткий запрос), передать отмеченное, раз в 20 минут — сверить листы. */
function novaTick() {
  novaRun_('tick', null);
}

/** Веб-приложение: Nova будит скрипт сразу после правки (тело запроса не читается). */
function doPost(e) {
  return novaHook_();
}

function doGet(e) {
  return novaHook_();
}

function novaHook_() {
  var out;
  try {
    var res = novaRun_('hook', null);
    out = {
      ok: true,
      busy: !!res.busy,
      applied: res.applied || 0,
      failed: res.failed || 0,
      pushed: !!res.pushed,
      changed: !!res.changed
    };
  } catch (err) {
    out = { ok: false, error: novaErr_(err).slice(0, 300) };
  }
  try {
    return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
  } catch (e) {
    return ContentService.createTextOutput('{"ok":false}');
  }
}

function novaDropTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (NOVA_TRIGGERS.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getScriptProperties().deleteProperty('novaFast');
}

/** Триггер мгновенной передачи: код заменили поверх старого — скрипт добавляет его сам. Не вышло — снова через 6 часов. */
function novaFastTrigger_(props) {
  var was = props.getProperty('novaFast');
  if (was === '1' || (was && Date.now() - Number(was) < 6 * 60 * 60 * 1000)) return;
  try {
    var there = ScriptApp.getProjectTriggers().some(function (t) {
      return t.getHandlerFunction() === 'novaOnEdit';
    });
    if (!there) ScriptApp.newTrigger('novaOnEdit').forSpreadsheet(novaSs_(props)).onEdit().create();
    props.setProperty('novaFast', '1');
    // Где лежат листы, прежний код не запоминал: передать их ещё раз, даже если ничего не менялось.
    if (!props.getProperty('novaTabs')) {
      props.deleteProperty('novaVals');
      props.deleteProperty('novaHash');
      novaMarkDirty_(props, false);
    }
  } catch (err) {
    props.setProperty('novaFast', String(Date.now()));
    Logger.log('Nova: мгновенная передача не включилась — правки придут со следующим тиком / ' + novaErr_(err));
  }
}

/**
 * Изменённые строки — одним маленьким запросом. Ответ: done — на сайте; later — отметка стоит, передаст тик;
 * other — лист не из тех, что в Nova (на нём могут лежать варианты списков); whole — передать листы целиком и
 * сейчас: шапка, новый столбец, большая вставка, строки сдвинулись.
 */
function novaFast_(props, range) {
  var lock = null;
  try {
    var sh = range.getSheet();
    var gid = sh.getSheetId();
    var find = function () {
      return novaJson_(props.getProperty('novaTabs'), []).filter(function (t) {
        return t[0] === gid;
      })[0];
    };
    var tab = find();
    if (!tab) return 'other';
    var top = range.getRow();
    var last = top + range.getNumRows() - 1;
    var cols = tab[3];
    if (tab[1] !== sh.getName() || top <= tab[2] || range.getColumn() + range.getNumColumns() - 1 > cols) return 'whole';
    // Две правки подряд — по очереди: иначе старое значение могло бы прийти позже нового.
    lock = LockService.getDocumentLock();
    if (lock && !lock.tryLock(5000)) {
      lock = null;
      return 'later';
    }
    tab = find() || tab;
    // Новая строка ниже последней переданной — вместе с пустыми между ними.
    var from = Math.min(top, Math.max(tab[4], tab[2]) + 1);
    if (last - from + 1 > NOVA_FAST_ROWS) return 'whole';
    var below = last < sh.getMaxRows() ? 1 : 0;
    var shown = sh.getRange(from - 1, 1, last - from + 2 + below, cols).getDisplayValues().map(function (line, i) {
      return {
        r: from - 2 + i,
        c: line.map(function (x) {
          return x == null ? '' : String(x).slice(0, 1000);
        })
      };
    });
    var near = [shown[0]].concat(below ? [shown[shown.length - 1]] : []).map(function (row) {
      return { r: row.r, c: row.c.slice(0, 4) };
    });
    var rid = novaRid_();
    var out = novaCall_('os_sheet_patch', {
      p_workspace: NOVA.workspace,
      p_token: NOVA.token,
      p_source: novaSs_(props).getId(),
      p_tab: tab[1],
      p_rows: shown.slice(1, shown.length - below),
      p_near: near,
      p_rid: rid
    });
    if (out.full || !out.ok) return 'whole';
    novaVer_(props, out.ver);
    if (out.n > tab[4]) {
      props.setProperty('novaTabs', JSON.stringify(novaJson_(props.getProperty('novaTabs'), []).map(function (t) {
        return t[0] === gid ? [t[0], t[1], t[2], t[3], out.n] : t;
      })));
    }
    if (out.changed) novaRing_(rid);
    return 'done';
  } catch (err) {
    Logger.log('Nova: правка сразу не передалась — ' + novaErr_(err));
    return 'whole';
  } finally {
    if (lock) lock.releaseLock();
  }
}

/** Номер звонка: база звонит о той же передаче сама, и экран не перечитает дважды. */
function novaRid_() {
  return 'sheet.' + Date.now() + '.' + Math.floor(Math.random() * 1e6);
}

/** Версия копии в Nova только растёт: ответ, пришедший позже, не возвращает прежнюю. */
function novaVer_(props, ver) {
  if (typeof ver === 'number' && !(Number(props.getProperty('novaVer') || 0) > ver)) props.setProperty('novaVer', String(ver));
}

/** Все входы: тик и «при изменении» тратят квоту триггеров — их время считаем. */
function novaRun_(mode, e) {
  NOVA_RUN_AT = Date.now();
  var props = PropertiesService.getScriptProperties();
  try {
    return novaLocked_(props, mode, e);
  } finally {
    if (mode === 'tick' || mode === 'change') novaSpent_(props, Date.now() - NOVA_RUN_AT + NOVA_START_MS);
  }
}

/** Под одним замком скрипта; занято — тихо выйти (догонит следующий запуск). */
function novaLocked_(props, mode, e) {
  var fresh = mode === 'setup' || mode === 'now' || (mode === 'change' && (!e || e.changeType !== 'EDIT'));
  var manual = mode === 'setup' || mode === 'now';
  if (!manual && novaDead_(props)) return { dead: true };
  // Вставили или убрали столбец — передать сразу: по старой копии люди правят не те столбцы.
  var kind = e ? String(e.changeType) : '';
  var shift = /^(INSERT|REMOVE)_COLUMN$/.test(kind);
  // Правку ячеек передаёт novaOnEdit; здесь — только отметка для тика.
  if (mode === 'change' && kind === 'EDIT' && !e.cells && novaSameKey_(props) && props.getProperty('novaFast') === '1') {
    novaMarkDirty_(props, false);
    return { slow: true };
  }
  // Сдвинулись строки или правка не прошла быстрой передачей — тоже сразу, пока квоты вдоволь.
  if (mode === 'change' && (e && e.whole || /^(INSERT|REMOVE)_ROW$/.test(kind))) {
    shift = novaSpent_(props, 0) < 16 * 60000 && !(Number(props.getProperty('novaSlowUntil') || 0) > Date.now());
  }
  // Листы только что читали (или квота на исходе): правку передаст тик — замок и чтение не нужны.
  if (mode === 'change' && !shift && novaSameKey_(props) && novaHold_(props)) {
    novaMarkDirty_(props, fresh);
    return { slow: true };
  }
  var lock = LockService.getScriptLock();
  // Ожидание замка тоже съедает квоту триггеров: тик и правка не ждут (догонит следующий тик).
  var wait = manual ? 60000 : e && e.whole && shift ? 10000 : mode === 'hook' ? 1000 : 200;
  if (!lock.tryLock(wait)) {
    // Правку таблицы, которую не успели передать, передаст ближайший тик.
    if (mode === 'change') novaMarkDirty_(props, fresh);
    if (manual) {
      throw new Error('Nova: скрипт сейчас занят передачей. Запустите novaStop, подождите пару минут и снова запустите ' +
        (mode === 'setup' ? 'novaSetup' : 'novaPushNow') + '.');
    }
    return { busy: true };
  }
  try {
    // Код заменили (новый ключ): всё, что помнили о прошлых передачах, — не про эту копию в Nova.
    if (!novaSameKey_(props)) {
      novaForget_(props);
      props.setProperty('novaKey', novaKey_());
      novaMarkDirty_(props, true);
    }
    if (mode === 'tick') novaFastTrigger_(props);
    var dirty = novaDirty_(props);
    if (dirty.fresh) fresh = true;
    if (mode === 'setup') return novaSetupPush_(props);
    if (mode === 'change') return novaPush_(props, { force: false, fresh: fresh, done: novaDoneLoad_(props) });
    return novaSync_(props, { force: mode === 'now', fresh: fresh, dirty: dirty.any, manual: manual, tick: mode === 'tick' });
  } finally {
    lock.releaseLock();
  }
}

/** Отпечаток ключа из кода: по нему видно, что код в редакторе заменили. */
function novaKey_() {
  if (!NOVA_KEY) NOVA_KEY = novaDigest_(NOVA.workspace + '|' + NOVA.token).slice(0, 16);
  return NOVA_KEY;
}

function novaSameKey_(props) {
  return props.getProperty('novaKey') === novaKey_();
}

/** Забыть прошлые передачи — следующая пойдёт целиком. Отчёт по правкам (novaDone) и расход квоты остаются. */
function novaForget_(props) {
  ['novaHash', 'novaVals', 'novaVer', 'novaAt', 'novaFull', 'novaDirtyAt', 'novaFreshAt', 'novaClean', 'novaSlowUntil', 'novaPullAt',
    'novaPick', 'novaTabs'].forEach(function (k) {
    props.deleteProperty(k);
  });
}

/**
 * Nova уже ответила, что ключ отключён: не стучаться каждую минуту (это та же квота), ждать нового кода.
 * Старая версия веб-приложения живёт со старым ключом рядом с новым кодом: она молчит, а триггеры (они
 * общие) убирает только тот код, чей ключ записан последним.
 */
function novaDead_(props) {
  var dead = novaJson_(props.getProperty('novaDead'), null);
  if (!dead || dead.key !== novaKey_()) return false;
  if (Date.now() - Number(dead.at) > NOVA_DEAD_MS && novaSameKey_(props)) novaStop();
  return true;
}

/** Потраченное время триггеров, мс: копится запусками, вытекает со временем. */
function novaSpent_(props, add) {
  var now = Date.now();
  var was = novaJson_(props.getProperty('novaSpent'), null) || {};
  var ms = Math.max(0, (Number(was.ms) || 0) - Math.max(0, now - (Number(was.at) || now)) * NOVA_LEAK) + (add || 0);
  if (add) props.setProperty('novaSpent', JSON.stringify({ at: now, ms: Math.round(ms) }));
  return ms;
}

/** Не чаще чем раз в сколько мс читать листы: чем ближе квота, тем реже. */
function novaGap_(props) {
  var spent = novaSpent_(props, 0) / 60000;
  // Правки ячеек уже на сайте (novaOnEdit), полная передача везёт цвета: уступает раньше, квота — правкам.
  if (spent >= 3 && props.getProperty('novaFast') === '1') return (spent < 6 ? 3 : spent < 9 ? 10 : 30) * 60 * 1000;
  if (spent < 6) return 45 * 1000;
  if (spent < 12) return 3 * 60 * 1000;
  if (spent < 18) return 10 * 60 * 1000;
  return 30 * 60 * 1000;
}

/** Листы пока не читать: только что читали, квота на исходе или лист недавно не дочитался. */
function novaHold_(props) {
  var now = Date.now();
  if (Number(props.getProperty('novaSlowUntil') || 0) > now) return true;
  return now - Number(props.getProperty('novaFull') || 0) < novaGap_(props);
}

/** Квота на исходе — и очередь правок спрашивать реже: раз в 3, 6, 12 минут (true — в этот раз не спрашивать). */
function novaPullLater_(props) {
  var spent = novaSpent_(props, 0) / 60000;
  if (spent < 12) return false;
  var gap = (spent < 20 ? 170 : spent < 30 ? 350 : 710) * 1000;
  var now = Date.now();
  if (now - Number(props.getProperty('novaPullAt') || 0) < gap) return true;
  props.setProperty('novaPullAt', String(now));
  return false;
}

/**
 * novaSetup: сначала лёгкая передача — только список листов, без самих листов (забрать подключение и
 * узнать, какие листы выбрал Owner), потом — полная передача выбранных (пусто — листы текущего месяца).
 */
function novaSetupPush_(props) {
  var ss = novaSs_(props);
  var done = novaDoneLoad_(props);
  var light = novaCall_('os_sheet_push', {
    p_workspace: NOVA.workspace,
    p_token: NOVA.token,
    p_source: ss.getId(),
    p_payload: {
      v: 3,
      id: ss.getId(),
      title: ss.getName(),
      sheets: ss.getSheets().slice(0, 60).map(function (sh) {
        return sh.getName();
      }),
      tabs: []
    },
    p_done: novaDoneWire_(done),
    p_claim: true
  });
  if (done.length) props.deleteProperty('novaDone');
  props.setProperty('novaPick', JSON.stringify(Array.isArray(light.pick) ? light.pick : []));
  return novaPush_(props, { force: true, fresh: true, claim: false, done: [], ss: ss });
}

/** Читать листы можно до этого момента (от начала запуска). */
function novaDeadline_() {
  return (NOVA_RUN_AT || Date.now()) + NOVA_COLLECT_MS;
}

/** Время по фазам одного запуска — одна строка в журнале выполнения. */
function novaClock_() {
  if (!NOVA_T) NOVA_T = { read: 0, look: 0, cols: 0, build: 0, push: 0, api: false, off: false, sizes: [], cut: false, poor: false, same: false };
  return NOVA_T;
}

function novaLogTiming_() {
  var t = novaClock_();
  function s(ms) {
    return (ms / 1000).toFixed(1) + ' с';
  }
  Logger.log('Nova: значения ' + s(t.read) + (t.same ? ', без изменений' : ', цвета ' + s(t.look) + ' (' + (t.api ? 'API' : 'без API') +
    '), столбцы ' + s(t.cols) + ', сборка ' + s(t.build) + ', передача ' + s(t.push)) + ', строк ' + (t.sizes.join(' + ') || '0'));
}

function novaSay_(res) {
  if (res.busy) return 'занято — передам в следующий раз';
  if (res.slow) return 'листы только что читали — передам позже';
  if (res.dead) return 'ключ отключён в Nova — вставьте новый скрипт';
  var parts = [];
  if (res.applied || res.failed) {
    parts.push('правок из Nova вписано: ' + (res.applied || 0) + (res.failed ? ', не вписано: ' + res.failed : ''));
  }
  parts.push(res.pushed ? 'передано листов: ' + res.tabs : 'без изменений');
  return parts.join('; ');
}

function novaSs_(props) {
  var ss = null;
  try {
    ss = SpreadsheetApp.getActive();
  } catch (e) {
    ss = null;
  }
  if (ss) return ss;
  var id = props.getProperty('novaSs');
  if (!id) throw new Error('Nova: сначала запустите novaSetup в самой таблице.');
  return SpreadsheetApp.openById(id);
}

/** Очередь правок из Nova → таблица → передача с отчётом. Пусто и рано сверять листы — один запрос. */
function novaSync_(props, opts) {
  var ss = novaSs_(props);
  var res = { pushed: false, changed: false, acked: 0, applied: 0, failed: 0, tabs: 0 };
  var started = Date.now();
  if (opts.tick && novaPullLater_(props)) return res;
  for (var round = 0; round < 3; round++) {
    var out = novaCall_('os_sheet_pull', { p_workspace: NOVA.workspace, p_token: NOVA.token, p_source: ss.getId() });
    var edits = (Array.isArray(out.edits) ? out.edits : []).filter(function (x) {
      return x && typeof x.id === 'number' && isFinite(x.id);
    });
    edits.sort(function (a, b) {
      return a.id - b.id;
    });
    var pick = Array.isArray(out.pick) ? out.pick : [];
    var pickChanged = JSON.stringify(pick) !== JSON.stringify(novaJson_(props.getProperty('novaPick'), []));
    // В Nova выбрали другие листы — передать их сразу.
    if (pickChanged) {
      props.setProperty('novaPick', JSON.stringify(pick));
      novaMarkDirty_(props, false);
    }
    // Копию в Nova с тех пор переписал кто-то ещё (старая версия веб-приложения с тем же ключом) — передать свою.
    var ver = props.getProperty('novaVer');
    var foreign = !!ver && typeof out.ver === 'number' && String(out.ver) !== ver;
    var pending = {};
    edits.forEach(function (x) {
      pending[x.id] = true;
    });
    // Уже вписанные, но не подтверждённые (передача тогда не дошла) — не вписывать второй раз.
    var stored = novaDoneLoad_(props).filter(function (d) {
      return pending[d.id];
    });
    var seen = {};
    stored.forEach(function (d) {
      seen[d.id] = true;
    });
    var todo = edits.filter(function (x) {
      return !seen[x.id];
    });
    var applied = todo.length ? novaApply_(ss, props, todo, stored, started + NOVA_APPLY_MS) : [];
    var done = stored.concat(applied);
    novaDoneSave_(props, done);
    applied.forEach(function (d) {
      if (d.ok) res.applied++;
      else res.failed++;
    });
    // Листы недавно читали или квота на исходе — по таймеру и по отметке не читать (только правки и выбор листов).
    var hold = !opts.manual && novaHold_(props);
    var due = !hold && Date.now() - Number(props.getProperty('novaFull') || 0) >= NOVA_FULL_MS;
    if (!done.length && !pickChanged && !((opts.dirty || foreign) && !hold) && !due && !opts.force) return res;
    if (applied.length) SpreadsheetApp.flush();
    var pushed = novaPush_(props, {
      force: opts.force || pickChanged || foreign || done.length > 0,
      fresh: opts.fresh,
      done: done,
      ss: ss,
      base: out.ver
    });
    res.pushed = res.pushed || pushed.pushed;
    res.changed = res.changed || pushed.changed;
    res.acked += pushed.acked;
    if (pushed.pushed) res.tabs = pushed.tabs;
    opts = { force: false, fresh: false, dirty: false, manual: opts.manual };
    // Пока вписывали, в Nova поправили ещё — забрать сразу, а не через минуту (если чтение было быстрым).
    if (!(pushed.pending > 0) || !applied.length || Date.now() - started > NOVA_APPLY_MS || Date.now() - NOVA_RUN_AT > 60000) break;
  }
  return res;
}

function novaPush_(props, opts) {
  var ss = opts.ss || novaSs_(props);
  var res = { pushed: false, changed: false, acked: 0, tabs: 0, pending: 0 };
  var force = !!opts.force;
  var claim = !!opts.claim;
  var fresh = !!opts.fresh;
  var done = opts.done || [];
  // Отметка — до чтения, снимается только после удачи: передача сорвалась — её повторит ближайший тик.
  var started = novaMarkDirty_(props, fresh);
  // Вид меняли раньше, а та передача сорвалась — перечитать его сейчас: удача снимет и ту отметку.
  if (novaDirty_(props).fresh) fresh = true;
  NOVA_T = null;
  var clock = novaClock_();
  try {
    for (var round = 0; round < 2; round++) {
      // Версия копии ДО чтения: строки, которые novaOnEdit передаст, пока листы читаются, эта передача не затрёт.
      var base = round === 0 && typeof opts.base === 'number' ? opts.base : Number(props.getProperty('novaVer') || 0);
      var pick = novaJson_(props.getProperty('novaPick'), []);
      var read = novaContents_(ss, pick, fresh);
      clock.sizes = read.parts.map(function (part) {
        return part.shown.length + '×' + (part.shown.length ? part.shown[0].length : 0);
      });
      props.setProperty('novaFull', String(Date.now()));
      // Прочитали не всё — 30 минут не читать листы по таймеру и на каждую правку.
      if (clock.cut) props.setProperty('novaSlowUntil', String(Date.now() + NOVA_SLOW_MS));
      else props.deleteProperty('novaSlowUntil');
      var quiet = !force && !claim && !done.length && Date.now() - Number(props.getProperty('novaAt') || 0) < NOVA_PING_MS;
      // Значения прежние, а оформление никто не трогал — цвета не читать, передавать нечего.
      if (quiet && !fresh && props.getProperty('novaVals') === read.digest) {
        clock.same = true;
        break;
      }
      var payload = novaPayload_(ss, read, fresh);
      var t0 = Date.now();
      var body = novaFit_(payload);
      var hash = novaDigest_(body);
      clock.build += Date.now() - t0;
      if (quiet && props.getProperty('novaHash') === hash) {
        novaRemember_(props, read);
        break;
      }
      var t1 = Date.now();
      // После отпечатка: номера у каждой передачи свои, а сравниваем содержимое.
      if (base > 0 && !claim) payload.base = base;
      payload.rid = novaRid_();
      res.rid = payload.rid;
      var out = novaCall_('os_sheet_push', {
        p_workspace: NOVA.workspace,
        p_token: NOVA.token,
        p_source: ss.getId(),
        p_payload: payload,
        p_done: novaDoneWire_(done),
        p_claim: claim
      });
      clock.push += Date.now() - t1;
      novaPushed_(props, hash, done, res, payload, out);
      novaRemember_(props, read);
      if (res.skipped) {
        props.deleteProperty('novaVals');
        props.deleteProperty('novaHash');
      }
      done = [];
      claim = false;
      fresh = false;
      var nextPick = Array.isArray(out.pick) ? out.pick : [];
      // Второй раз — уже новый выбор: сменили ещё раз, пока читали, — передаст следующий тик.
      if (round === 1 || JSON.stringify(nextPick) === JSON.stringify(pick)) break;
      // В Nova выбрали другие листы — передать их сразу.
      props.setProperty('novaPick', JSON.stringify(nextPick));
      force = true;
    }
  } finally {
    novaLogTiming_();
  }
  // Пока читали, правили ещё — эти строки в Nova новее; отметка остаётся, тик сверит.
  if (!res.skipped) props.setProperty('novaClean', String(started));
  if (res.changed || res.acked) novaRing_(res.rid);
  return res;
}

/** Отпечаток значений. Не дочитали или цвета пришли не все — не помнить: следующая сверка прочитает заново. */
function novaRemember_(props, read) {
  var clock = novaClock_();
  if (clock.cut || clock.poor) props.deleteProperty('novaVals');
  else props.setProperty('novaVals', read.digest);
}

/** Передача принята: запомнить отпечаток и версию копии, снять сохранённый отчёт, сложить итог. */
function novaPushed_(props, hash, done, res, payload, out) {
  props.setProperty('novaHash', hash);
  novaVer_(props, out.ver);
  props.setProperty('novaAt', String(Date.now()));
  // Что где лежит — для быстрой передачи: [лист, имя, строк шапки, столбцов, строк].
  props.setProperty('novaTabs', JSON.stringify(payload.tabs.map(function (t) {
    return [t.gid, t.name, t.hdr, t.cols.length, t.rows.length];
  })));
  res.skipped = Number(out.skipped) || 0;
  if (done.length) props.deleteProperty('novaDone');
  res.pushed = true;
  res.tabs = payload.tabs.length;
  if (out.changed) res.changed = true;
  res.acked += Number(out.acked) || 0;
  res.pending = Number(out.pending) || 0;
}

/**
 * «Есть что передать»: время последней отметки против времени последней удачной передачи. Отметку не
 * стирают: правка в соседнем запуске ставит её без замка, и стёрли бы заодно и её. Возвращает время отметки.
 */
function novaMarkDirty_(props, fresh) {
  var now = Date.now();
  props.setProperty('novaDirtyAt', String(now));
  if (fresh) props.setProperty('novaFreshAt', String(now));
  return now;
}

function novaDirty_(props) {
  var clean = Number(props.getProperty('novaClean') || 0);
  if (!(Number(props.getProperty('novaDirtyAt') || 0) > clean)) return { any: false, fresh: false };
  return { any: true, fresh: Number(props.getProperty('novaFreshAt') || 0) > clean };
}

/** Отчёт по правкам хранится до подтверждения: [id, ok, причина, строка] — коротко (свойство ≤ 9 КБ). */
function novaDoneSave_(props, done) {
  if (!done.length) {
    props.deleteProperty('novaDone');
    return;
  }
  var cut = 80;
  var text = '';
  while (true) {
    text = JSON.stringify(done.map(function (d) {
      return [d.id, d.ok ? 1 : 0, String(d.reason || '').slice(0, cut), typeof d.row === 'number' ? d.row : -1];
    }));
    if (text.length <= 8500 || cut === 0) break;
    cut = cut > 20 ? 20 : 0;
  }
  props.setProperty('novaDone', text);
}

function novaDoneLoad_(props) {
  var list = novaJson_(props.getProperty('novaDone'), []);
  if (!Array.isArray(list)) return [];
  return list.filter(function (x) {
    return Array.isArray(x) && typeof x[0] === 'number';
  }).map(function (x) {
    var d = { id: x[0], ok: x[1] === 1 };
    if (x[2]) d.reason = String(x[2]);
    if (typeof x[3] === 'number' && x[3] >= 0) d.row = x[3];
    return d;
  });
}

function novaDoneWire_(done) {
  return done.map(function (d) {
    var o = { id: d.id, ok: !!d.ok };
    if (d.reason) o.reason = String(d.reason).slice(0, 200);
    if (typeof d.row === 'number') o.row = d.row;
    return o;
  });
}

// ---------------------------------------------------------------------------
// Таблица → Nova.

/** Шаг 1: значения и выпадающие списки выбранных листов (быстро) и отпечаток — по нему видно, менялось ли что-нибудь. */
function novaContents_(ss, pick, fresh) {
  var t0 = Date.now();
  var deadline = novaDeadline_();
  var sheets = ss.getSheets();
  var parts = novaChoose_(ss, sheets, pick).map(function (sh) {
    return novaTrim_(novaCells_(sh, deadline));
  });
  var names = sheets.slice(0, 60).map(function (sh) {
    return sh.getName();
  });
  novaClock_().read += Date.now() - t0;
  // Варианты списков лежат и на других листах: добавили там — значения здесь прежние, а передать надо.
  var t1 = Date.now();
  parts.forEach(function (part) {
    part.rules = novaRules_(part, fresh);
  });
  novaClock_().cols += Date.now() - t1;
  var digest = novaDigest_(JSON.stringify([ss.getName(), names, parts.map(function (part) {
    return [part.name, part.gid, part.fr, part.fc, part.more, part.shown, part.kind, part.fx, part.rules];
  })]));
  return { names: names, parts: parts, digest: digest };
}

/** Шаг 2: цвета, ширины и типы столбцов — только тех строк, что нашлись в шаге 1. */
function novaPayload_(ss, read, fresh) {
  var clock = novaClock_();
  var deadline = novaDeadline_();
  var tabs = read.parts.map(function (part) {
    var t0 = Date.now();
    var grid = novaLook_(ss, part, fresh, deadline);
    var t1 = Date.now();
    var tab = novaTab_(part, grid);
    clock.look += t1 - t0;
    clock.build += Date.now() - t1;
    return tab;
  });
  return { v: 3, id: ss.getId(), title: ss.getName(), sheets: read.names, tabs: tabs };
}

/**
 * Значения листа — с первой строки до последней настоящей. Формулы часто протянуты вниз на тысячи пустых
 * строк: как только NOVA_GAP_ROWS строк подряд без введённых данных — ниже смотрим только первые столбцы
 * (novaBottom_), и если там пусто, лист кончился. more — сколько строк ниже предела в Nova не попало.
 */
function novaCells_(sh, deadline) {
  var last = sh.getLastRow();
  var nRows = Math.max(1, Math.min(last, NOVA_MAX_ROWS));
  var nCols = Math.max(1, Math.min(sh.getLastColumn(), NOVA_MAX_COLS));
  var part = {
    sh: sh,
    name: sh.getName(),
    gid: sh.getSheetId(),
    fr: sh.getFrozenRows(),
    fc: sh.getFrozenColumns(),
    more: 0,
    shown: [],
    kind: [],
    fx: []
  };
  var end = 0;
  var bottom = -1;
  while (part.shown.length < nRows) {
    var read = part.shown.length;
    if (read > 0 && Date.now() > deadline) {
      novaClock_().cut = true;
      part.more = last - read;
      Logger.log('Nova: лист слишком тяжёлый — передал первые ' + read + ' строк / выберите лист поменьше («' + part.name + '»)');
      return part;
    }
    var range = sh.getRange(read + 1, 1, Math.min(NOVA_CHUNK_ROWS, nRows - read), nCols);
    var raw = range.getValues();
    var shown = range.getDisplayValues();
    var formulas = range.getFormulas();
    for (var i = 0; i < raw.length; i++) {
      var kinds = [];
      var texts = [];
      var fxs = [];
      for (var c = 0; c < nCols; c++) {
        var kind = novaKindOf_(raw[i][c]);
        var text = shown[i][c] == null ? '' : String(shown[i][c]);
        var fx = formulas[i][c] ? String(formulas[i][c]) : '';
        kinds.push(kind);
        texts.push(text);
        fxs.push(fx);
        if (text !== '' && !novaIdle_(kind) && !fx) end = read + i + 1;
      }
      part.kind.push(kinds);
      part.shown.push(texts);
      part.fx.push(fxs);
    }
    read = part.shown.length;
    if (read >= last || read - end < NOVA_GAP_ROWS) continue;
    if (bottom < 0) bottom = novaBottom_(sh, read, last, nCols, part.fx);
    if (bottom <= read) break;
  }
  if (last > NOVA_MAX_ROWS && part.shown.length >= NOVA_MAX_ROWS) {
    if (bottom < 0) bottom = novaBottom_(sh, NOVA_MAX_ROWS, last, nCols, part.fx);
    part.more = Math.max(0, bottom - NOVA_MAX_ROWS);
    if (part.more) {
      Logger.log('Nova: в листе «' + part.name + '» данные есть и ниже строки ' + NOVA_MAX_ROWS + ' (до ' + bottom + ') — в Nova уйдут первые ' + NOVA_MAX_ROWS);
    }
  }
  return part;
}

/** Последняя строка с введёнными (не формулой) данными в первых четырёх столбцах ниже строки from; нет — from. */
function novaBottom_(sh, from, last, nCols, fx) {
  if (last <= from) return from;
  var width = Math.min(nCols, 4);
  // Столбец, который сверху заливает формула-массив, — не введённые данные, хотя формул в его ячейках нет.
  var spilled = [];
  for (var s = 0; s < width; s++) spilled.push(novaSpillOrigin_(fx.map(function (line) {
    return line[s];
  })) >= 0);
  var range = sh.getRange(from + 1, 1, last - from, width);
  var values = range.getValues();
  var formulas = null;
  for (var r = values.length - 1; r >= 0; r--) {
    for (var c = 0; c < values[r].length; c++) {
      var v = values[r][c];
      if (spilled[c] || v === '' || v === false || v === 0 || v == null) continue;
      if (!formulas) formulas = range.getFormulas();
      if (!formulas[r][c]) return from + r + 1;
    }
  }
  return from;
}

/** Отметить столбцы-формулы и отрезать пустой хвост: строки без введённых данных, столбцы без единого значения. */
function novaTrim_(part) {
  var shown = part.shown;
  var fx = part.fx;
  var nRows = shown.length;
  var nCols = nRows ? shown[0].length : 0;
  var hdr = part.fr > 0 ? part.fr : 1;
  var c;
  var r;
  // Результаты формул-массивов — тоже формулы: писать в них нельзя.
  for (c = 0; c < nCols; c++) {
    var column = [];
    for (r = 0; r < nRows; r++) column.push(fx[r][c]);
    var origin = novaSpillOrigin_(column);
    if (origin < 0) continue;
    for (r = origin + 1; r < nRows; r++) if (!fx[r][c]) fx[r][c] = '=';
  }
  // Последняя строка, где введено хоть что-то помимо формул, пустых флажков и нулей.
  function input(row) {
    for (var x = 0; x < nCols; x++) if (shown[row][x] !== '' && !novaIdle_(part.kind[row][x]) && !fx[row][x]) return true;
    return false;
  }
  var end = nRows;
  while (end > hdr && !input(end - 1)) end--;
  // Столбец-формула: ≥ 80 % заполненных ячеек данных — формулы, или формула протянута вниз по пустым строкам.
  var colF = [];
  var drag = [];
  for (c = 0; c < nCols; c++) {
    var filled = 0;
    var fxCount = 0;
    var below = 0;
    for (r = hdr; r < nRows; r++) {
      if (fx[r][c]) {
        fxCount++;
        filled++;
        if (r >= end) below++;
      } else if (shown[r][c] !== '') {
        filled++;
      }
    }
    colF.push(filled > 0 && fxCount >= 0.8 * filled);
    drag.push(nRows - end >= 10 && below >= 0.5 * (nRows - end));
  }
  function typed(row, col) {
    if (shown[row][col] === '' || novaIdle_(part.kind[row][col])) return false;
    return !(fx[row][col] && (colF[col] || drag[col]));
  }
  while (nRows > hdr) {
    var emptyRow = true;
    for (c = 0; c < nCols && emptyRow; c++) if (typed(nRows - 1, c)) emptyRow = false;
    if (!emptyRow) break;
    nRows--;
  }
  while (nCols > 1) {
    var emptyCol = true;
    for (r = 0; r < nRows && emptyCol; r++) {
      // «Column 14» в шапке «умной таблицы» — не данные: столбец никто не заводил.
      if (shown[r][nCols - 1] !== '' && !(r === hdr - 1 && NOVA_AUTO_HEADER.test(shown[r][nCols - 1].trim()))) emptyCol = false;
    }
    if (!emptyCol) break;
    nCols--;
  }
  function cut(m) {
    return m.slice(0, nRows).map(function (line) {
      return line.slice(0, nCols);
    });
  }
  part.shown = cut(shown);
  part.kind = cut(part.kind);
  part.fx = cut(fx);
  // Протянутую вниз формулу новая строка заденет, даже если выше в столбце суммы вписаны руками.
  part.colF = colF.slice(0, nCols).map(function (yes, x) {
    return yes || drag[x];
  });
  part.hdr = hdr;
  return part;
}

/** Имя листа для сравнения: регистр и лишние пробелы (в том числе неразрывные) не важны. */
function novaSheetKey_(name) {
  return String(name == null ? '' : name).replace(/[\s  ]+/g, ' ').trim().toLowerCase();
}

function novaChoose_(ss, sheets, pick) {
  var chosen = [];
  var names = {};
  var missing = [];
  (pick || []).forEach(function (name) {
    var key = novaSheetKey_(name);
    if (!key || names[key]) return;
    var found = sheets.filter(function (sh) {
      return novaSheetKey_(sh.getName()) === key;
    })[0];
    if (found) {
      names[key] = true;
      chosen.push(found);
    } else {
      missing.push(name);
    }
  });
  if (missing.length) {
    Logger.log('Nova: в таблице нет листа «' + missing.join('», «') + '». Листы таблицы: «' +
      sheets.map(function (sh) {
        return sh.getName();
      }).join('», «') + '» — отметьте нужный в Nova (Таблица ОС → Подключение).');
  }
  // Owner выбрал листы, но ни одного нет — не подменять их первым листом таблицы (он бывает огромным и
  // не тем): передать только список листов, чтобы в Nova было из чего выбрать.
  if (!chosen.length && missing.length) return [];
  if (!chosen.length) {
    var visible = sheets.filter(function (sh) {
      return !sh.isSheetHidden();
    });
    // Ничего не выбрано — листы текущего месяца: в новом месяце переключаться не нужно.
    chosen = novaMonthSheets_(visible, ss.getSpreadsheetTimeZone());
    if (!chosen.length && visible.length) chosen = [visible[0]];
  }
  return chosen.slice(0, NOVA_MAX_TABS);
}

/**
 * Оформление, апсейлы и остатки текущего месяца; листов ещё не завели — последнего месяца, что есть. Новый
 * месяц заводят не весь сразу: какого листа в нём ещё нет — берём прошлого месяца (старше — уже не нужен).
 * Пока нет «Остатков», шлём и прошлое «оформление»: без него все, кто доделывает старое, стали бы свободны.
 */
function novaMonthSheets_(sheets, tz) {
  function rank(name) {
    if (/оформлен/i.test(name)) return 0;
    if (/апсейл/i.test(name)) return 1;
    return /остат/i.test(name) ? 2 : 3;
  }
  var month = Number(Utilities.formatDate(new Date(), tz, 'M')) - 1;
  function byKind(back) {
    var re = new RegExp(NOVA_MONTHS[(month - back + 24) % 12], 'i');
    return [0, 1, 2].map(function (kind) {
      return sheets.filter(function (sh) {
        return re.test(sh.getName()) && rank(sh.getName()) === kind;
      });
    });
  }
  for (var back = 0; back < 12; back++) {
    var found = byKind(back);
    if (!found[0].length && !found[1].length && !found[2].length) continue;
    var before = byKind(back + 1);
    // Лист «Остатков» завели, но ещё не заполнили — всё равно что нет.
    if (found[0].length) {
      found[2] = found[2].filter(function (sh) {
        return sh.getLastRow() > 1;
      });
    }
    var list = found.reduce(function (acc, own, kind) {
      return acc.concat(own.length ? own : before[kind]);
    }, []);
    // Остатков нового месяца ещё нет — незаконченные заказы стоят только на прошлом «оформлении».
    return found[0].length && !found[2].length ? list.concat(before[0]) : list;
  }
  return [];
}

function novaColName_(n) {
  var s = '';
  while (n > 0) {
    var m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Вид листа: цвета, начертание, выравнивание, ширины, объединения, скрытое. API не ответил — без него. */
function novaLook_(ss, part, fresh, deadline) {
  if (typeof Sheets !== 'undefined' && !novaClock_().off) {
    var asked = Date.now();
    try {
      var grid = novaLookApi_(ss, part, deadline);
      novaClock_().api = true;
      return grid;
    } catch (e) {
      // Сбой на минуту — не повод помнить бледные цвета: следующая сверка прочитает вид заново.
      if (!novaTooLarge_(e)) novaClock_().poor = true;
      // Отказ пришёл не сразу — остальные листы ждали бы его каждый заново: это время дневного лимита Google.
      if (Date.now() - asked > 5000) novaClock_().off = true;
      Logger.log('Nova: Google Sheets API не ответил, читаю «' + part.name + '» без него (цвета без условного форматирования) — ' + novaErr_(e));
    }
  }
  return novaLookPlain_(part, fresh, deadline);
}

var NOVA_API_LOOK = 'rowData(values(effectiveFormat(backgroundColor,horizontalAlignment,textFormat(bold,italic,foregroundColor))))';

/**
 * Вид через Google Sheets API: итоговые цвета (с условным форматированием и чередованием строк). Кусками:
 * большой ответ API отвергает («response too large», 413) — тогда тот же кусок вдвое меньше (не меньше
 * NOVA_API_MIN_ROWS строк, дальше — без API), удачный размер помнится по листу. Срок вышел — остальные
 * строки без цветов: значения уже есть, терять их нельзя.
 */
function novaLookApi_(ss, part, deadline) {
  var nRows = part.shown.length;
  var nCols = nRows ? part.shown[0].length : 1;
  var prefix = "'" + part.name.replace(/'/g, "''") + "'!A";
  var props = PropertiesService.getScriptProperties();
  var chunkKey = 'novaPart:' + part.gid;
  var most = Math.max(NOVA_API_MIN_ROWS, Math.min(NOVA_API_ROWS, Math.floor(NOVA_API_MAX_CELLS / nCols)));
  var chunk = Math.max(NOVA_API_MIN_ROWS, Math.min(most, Number(props.getProperty(chunkKey)) || most));
  var shrunk = false;
  var grid = novaEmptyGrid_(nRows, nCols);
  var read = 0;
  while (read < nRows) {
    if (read > 0 && Date.now() > deadline) {
      novaClock_().cut = true;
      Logger.log('Nova: цвета листа «' + part.name + '» — только первые ' + read + ' строк (не успел)');
      break;
    }
    var count = Math.min(chunk, nRows - read);
    var first = read === 0;
    var res;
    try {
      res = Sheets.Spreadsheets.get(ss.getId(), {
        ranges: [prefix + (read + 1) + ':' + novaColName_(nCols) + (read + count)],
        fields: first
          ? 'sheets(properties(sheetId),merges,data(rowMetadata(hiddenByUser,hiddenByFilter),' +
            'columnMetadata(hiddenByUser,pixelSize),' + NOVA_API_LOOK + '))'
          : 'sheets(properties(sheetId),data(rowMetadata(hiddenByUser,hiddenByFilter),' + NOVA_API_LOOK + '))'
      });
    } catch (e) {
      if (!novaTooLarge_(e) || chunk <= NOVA_API_MIN_ROWS) throw e;
      chunk = Math.max(NOVA_API_MIN_ROWS, Math.floor(chunk / 2));
      shrunk = true;
      Logger.log('Nova: ответ Sheets API слишком большой — читаю цвета «' + part.name + '» по ' + chunk + ' строк');
      continue;
    }
    var api = (res.sheets || []).filter(function (s) {
      // Нулевой номер листа Google в ответ не кладёт.
      return s.properties && (s.properties.sheetId || 0) === part.gid;
    })[0];
    if (!api) throw new Error('нет листа ' + part.name);
    novaApiRows_(grid, api, read, count, nCols, part.kind);
    if (first) novaApiLayout_(grid, api, nRows, nCols);
    read += count;
  }
  if (shrunk) props.setProperty(chunkKey, String(chunk));
  return grid;
}

function novaTooLarge_(e) {
  return /413|too large/i.test(novaErr_(e));
}

function novaApiLayout_(grid, api, nRows, nCols) {
  var data = (api.data && api.data[0]) || {};
  (api.merges || []).forEach(function (m) {
    var r0 = m.startRowIndex || 0;
    var c0 = m.startColumnIndex || 0;
    if (r0 >= nRows || c0 >= nCols) return;
    grid.merges.push([r0, c0, Math.min(m.endRowIndex, nRows) - r0, Math.min(m.endColumnIndex, nCols) - c0]);
  });
  var colMeta = data.columnMetadata || [];
  for (var j = 0; j < nCols; j++) {
    var cm = colMeta[j] || {};
    grid.widths.push(cm.pixelSize || 100);
    if (cm.hiddenByUser) grid.hiddenCols.push(j);
  }
}

function novaApiRows_(grid, api, from, count, nCols, kinds) {
  var data = (api.data && api.data[0]) || {};
  var rowData = data.rowData || [];
  var rowMeta = data.rowMetadata || [];
  for (var i = 0; i < count; i++) {
    var r = from + i;
    var rm = rowMeta[i] || {};
    if (rm.hiddenByUser || rm.hiddenByFilter) grid.hiddenRows.push(r);
    var values = (rowData[i] && rowData[i].values) || [];
    for (var c = 0; c < nCols; c++) {
      var fmt = (values[c] && values[c].effectiveFormat) || {};
      var text = fmt.textFormat || {};
      grid.bg[r][c] = fmt.backgroundColor ? novaRgb_(fmt.backgroundColor) : '#ffffff';
      grid.fg[r][c] = text.foregroundColor ? novaRgb_(text.foregroundColor) : '#000000';
      grid.bold[r][c] = text.bold === true;
      grid.italic[r][c] = text.italic === true;
      grid.align[r][c] = novaAlign_(String(fmt.horizontalAlignment || '').toLowerCase(), kinds[r][c]);
    }
  }
}

/** Вид без Google Sheets API: цвета, заданные руками (условное форматирование не видно). */
function novaLookPlain_(part, fresh, deadline) {
  var sh = part.sh;
  var nRows = part.shown.length;
  var nCols = nRows ? part.shown[0].length : 1;
  var grid = novaEmptyGrid_(nRows, nCols);
  if (!nRows) return grid;
  var read = 0;
  while (read < nRows) {
    if (read > 0 && Date.now() > deadline) {
      novaClock_().cut = true;
      break;
    }
    var count = Math.min(NOVA_CHUNK_ROWS, nRows - read);
    var range = sh.getRange(read + 1, 1, count, nCols);
    var bgs = range.getBackgrounds();
    var weights = range.getFontWeights();
    var styles = range.getFontStyles();
    var aligns = range.getHorizontalAlignments();
    var fg;
    try {
      fg = range.getFontColors();
    } catch (e) {
      fg = null;
    }
    for (var i = 0; i < count; i++) {
      var r = read + i;
      for (var c = 0; c < nCols; c++) {
        grid.bg[r][c] = bgs[i][c];
        grid.fg[r][c] = fg ? fg[i][c] : '#000000';
        grid.bold[r][c] = weights[i][c] === 'bold';
        grid.italic[r][c] = styles[i][c] === 'italic';
        grid.align[r][c] = novaAlign_(String(aligns[i][c] || '').toLowerCase(), part.kind[r][c]);
      }
    }
    read += count;
  }
  sh.getRange(1, 1, nRows, nCols).getMergedRanges().forEach(function (m) {
    var r0 = m.getRow() - 1;
    var c0 = m.getColumn() - 1;
    if (r0 < 0 || c0 < 0) return;
    grid.merges.push([r0, c0, Math.min(m.getNumRows(), nRows - r0), Math.min(m.getNumColumns(), nCols - c0)]);
  });
  var layout = novaLayout_(sh, nRows, nCols, fresh, deadline);
  grid.widths = layout.w.slice(0, nCols);
  grid.hiddenCols = layout.hc;
  grid.hiddenRows = layout.hr.filter(function (x) {
    return x < nRows;
  });
  return grid;
}

/**
 * Ширины и скрытое без Sheets API — поштучные вызовы. Скрытые строки проверяются не дольше
 * NOVA_LAYOUT_MS за запуск (непроверенные считаются видимыми), дальше — с того же места в следующий
 * раз: прогресс помнится 6 часов. Не-правка (вставка, формат, скрытие, фильтр) начинает заново.
 */
function novaLayout_(sh, nRows, nCols, fresh, deadline) {
  var cache = CacheService.getScriptCache();
  var key = 'novaLayout:' + sh.getSheetId() + ':' + nCols;
  var layout = fresh ? null : novaJson_(cache.get(key), null);
  var until = Math.min(Date.now() + NOVA_LAYOUT_MS, deadline || Infinity);
  var changed = false;
  if (!layout || !Array.isArray(layout.w) || layout.w.length !== nCols || !Array.isArray(layout.hr) || !Array.isArray(layout.hc)) {
    layout = { w: [], hc: [], hr: [], n: 0 };
    for (var c = 1; c <= nCols; c++) {
      layout.w.push(sh.getColumnWidth(c));
      if (sh.isColumnHiddenByUser(c)) layout.hc.push(c - 1);
    }
    changed = true;
  }
  var r = (Number(layout.n) || 0) + 1;
  if (r <= nRows) {
    for (; r <= nRows && Date.now() < until; r++) {
      if (sh.isRowHiddenByUser(r) || sh.isRowHiddenByFilter(r)) layout.hr.push(r - 1);
    }
    layout.n = r - 1;
    changed = true;
    if (layout.n < nRows) {
      novaClock_().poor = true;
      Logger.log('Nova: скрытые строки «' + sh.getName() + '» проверены до ' + layout.n + ' из ' + nRows + ' — остальные в следующий раз');
    }
  }
  if (changed) {
    try {
      cache.put(key, JSON.stringify(layout), 21600);
    } catch (e) {}
  }
  return layout;
}

function novaEmptyGrid_(nRows, nCols) {
  function matrix(fill) {
    var out = [];
    for (var r = 0; r < nRows; r++) {
      var line = [];
      for (var c = 0; c < nCols; c++) line.push(fill);
      out.push(line);
    }
    return out;
  }
  return {
    bg: matrix('#ffffff'),
    fg: matrix('#000000'),
    bold: matrix(false),
    italic: matrix(false),
    align: matrix('l'),
    merges: [],
    widths: [],
    hiddenCols: [],
    hiddenRows: []
  };
}

/** Тип значения ячейки: 'n' число ('n0' — ноль), 'd' дата, 'b1'/'b0' флажок, 't' текст, '' пусто. */
function novaKindOf_(v) {
  if (typeof v === 'number') return v === 0 ? 'n0' : 'n';
  if (Object.prototype.toString.call(v) === '[object Date]') return 'd';
  if (typeof v === 'boolean') return v ? 'b1' : 'b0';
  if (v === '' || v == null) return '';
  return 't';
}

/** Снятый флажок и ноль — не данные: ими столбец заливают до низа листа («Вошедшая сумма апсейла» — 0). */
function novaIdle_(kind) {
  return kind === 'b0' || kind === 'n0';
}

/** Формула-массив, которая разливается вниз (ARRAYFORMULA, QUERY, FILTER, {…}): ячейки под ней писать нельзя. */
function novaSpills_(f) {
  var s = String(f || '');
  return /ARRAYFORMULA\s*\(/i.test(s) || /^=\s*\{[^}]*;/.test(s) ||
    /^=\s*(IFERROR\s*\(\s*)?(QUERY|FILTER|SORTN?|UNIQUE|IMPORTRANGE|FLATTEN|BYROW|MAP|SCAN|MAKEARRAY|SEQUENCE|VSTACK|TRANSPOSE|IMPORTDATA|IMPORTXML|IMPORTHTML)\s*\(/i.test(s);
}

/** Строка, с которой столбец заполняет формула-массив (верхняя формула столбца, под ней формул нет), или -1. */
function novaSpillOrigin_(formulas) {
  for (var r = 0; r < formulas.length; r++) {
    if (!formulas[r]) continue;
    return novaSpills_(formulas[r]) && !formulas[r + 1] ? r : -1;
  }
  return -1;
}

/** Сжатый лист для Nova: значения, ключи стилей, формулы, столбцы, ключ строки (хвост уже отрезан — novaTrim_). */
function novaTab_(part, grid) {
  var nRows = part.shown.length;
  var nCols = nRows ? part.shown[0].length : 0;
  var hdr = part.hdr;
  var colF = part.colF;
  var c;
  var r;
  // Стили: ключ — отпечаток самого стиля, а не номер по порядку (иначе новый стиль сдвигал бы все строки).
  var canonOf = [];
  var styleOf = {};
  for (r = 0; r < nRows; r++) {
    var cline = [];
    for (c = 0; c < nCols; c++) {
      var st = {};
      var b = novaHex_(grid.bg[r][c], '#ffffff');
      if (b !== '#ffffff') st.b = b;
      var f = novaHex_(grid.fg[r][c], '#000000');
      if (f !== '#000000') st.c = f;
      if (grid.bold[r][c]) st.w = 1;
      if (grid.italic[r][c]) st.i = 1;
      if (grid.align[r][c] === 'c' || grid.align[r][c] === 'r') st.a = grid.align[r][c];
      var canon = [st.b || '', st.c || '', st.w || 0, st.i || 0, st.a || ''].join('|');
      if (canon === '||0|0|') canon = '';
      if (canon && !styleOf[canon]) styleOf[canon] = st;
      cline.push(canon);
    }
    canonOf.push(cline);
  }
  var keyOf = novaStyleKeys_(Object.keys(styleOf));
  var palette = {};
  Object.keys(styleOf).sort().forEach(function (canon) {
    palette[keyOf[canon]] = styleOf[canon];
  });
  var rows = [];
  var styles = [];
  var fx = [];
  for (r = 0; r < nRows; r++) {
    var line = [];
    var sline = [];
    var fline = [];
    for (c = 0; c < nCols; c++) {
      line.push(part.shown[r][c].slice(0, 1000));
      sline.push(canonOf[r][c] ? keyOf[canonOf[r][c]] : '');
      if (part.fx[r][c]) fline.push(c);
    }
    rows.push(line);
    styles.push(sline);
    fx.push(fline.length ? fline : null);
  }
  // Столбцы: проверка данных важнее типа значений.
  var rules = part.rules;
  var cols = [];
  for (c = 0; c < nCols; c++) {
    var col = {};
    var rule = rules[c];
    if (rule) {
      col.k = rule.k;
      if (rule.k === 'l') col.o = rule.o || [];
      if (rule.ai) col.ai = 1;
    } else {
      var counts = { t: 0, n: 0, d: 0, b: 0 };
      for (r = hdr; r < nRows; r++) {
        var kind = part.kind[r][c];
        if (kind) counts[kind.charAt(0)]++;
      }
      col.k = novaPickKind_(counts);
    }
    if (colF[c]) col.f = 1;
    cols.push(col);
  }
  var hidden = {};
  grid.hiddenCols.forEach(function (x) {
    hidden[x] = true;
  });
  // Ключ строки: до 3 первых видимых столбцов без формул с непустой шапкой.
  var key = [];
  if (hdr - 1 < nRows) {
    for (c = 0; c < nCols && key.length < 3; c++) {
      if (hidden[c] || colF[c]) continue;
      if (String(rows[hdr - 1][c]).trim() !== '') key.push(c);
    }
  }
  var tab = {
    name: part.name,
    gid: part.gid,
    fr: part.fr,
    fc: part.fc,
    hdr: hdr,
    w: grid.widths.slice(0, nCols),
    hc: grid.hiddenCols.filter(function (x) {
      return x < nCols;
    }),
    hr: grid.hiddenRows.filter(function (x) {
      return x < nRows;
    }),
    m: grid.merges.map(function (m) {
      return [m[0], m[1], Math.min(m[2], nRows - m[0]), Math.min(m[3], nCols - m[1])];
    }).filter(function (m) {
      return m[0] < nRows && m[1] < nCols && m[2] * m[3] > 1;
    }),
    cols: cols,
    key: key,
    st: palette,
    rows: rows,
    s: styles,
    fx: fx
  };
  // Есть строки, которые в Nova не попали, — сказать об этом, а не молчать.
  if (part.more) tab.more = part.more;
  return tab;
}

function novaPickKind_(counts) {
  var best = 't';
  ['n', 'd', 'b'].forEach(function (k) {
    if (counts[k] > counts[best]) best = k;
  });
  return best;
}

/** Ключи стилей: отпечаток FNV-1a в base36; совпали отпечатки разных стилей — суффикс по порядку. */
function novaStyleKeys_(canons) {
  var byHash = {};
  canons.forEach(function (canon) {
    var h = novaHash36_(canon);
    if (!Object.prototype.hasOwnProperty.call(byHash, h)) byHash[h] = [];
    byHash[h].push(canon);
  });
  var out = {};
  Object.keys(byHash).forEach(function (h) {
    byHash[h].sort().forEach(function (canon, i) {
      out[canon] = i === 0 ? h : h + '-' + i;
    });
  });
  return out;
}

function novaHash36_(text) {
  var h = 0x811c9dc5;
  for (var i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return h.toString(36);
}

/**
 * Проверки данных по столбцам (последние NOVA_KIND_ROWS строк данных): выпадающий список, флажок,
 * дата, число. Одно чтение проверок на лист; у самих правил — вызовы только по столбцу (последнее
 * правило столбца), а не по ячейке: каждый вызов у объекта таблицы — поход на сервер.
 * Меняются редко — помним 10 минут (сбрасывает не-правка).
 */
function novaRules_(part, fresh) {
  var sh = part.sh;
  var hdr = part.hdr;
  var nRows = part.shown.length;
  var nCols = nRows ? part.shown[0].length : 0;
  var heads = novaHeads_(part.shown[hdr - 1]);
  var hit = fresh ? null : novaRulesHit_(sh, nCols, heads);
  if (hit) return hit;
  // Срок вышел — без проверок данных (типы по значениям), и не запоминать.
  if (Date.now() > novaDeadline_()) {
    novaClock_().poor = true;
    return novaRulesRead_(sh, hdr, 0, 0);
  }
  var rules = novaRulesRead_(sh, hdr, nRows, nCols);
  try {
    CacheService.getScriptCache().put('novaRules:' + sh.getSheetId(), JSON.stringify({ c: nCols, r: rules, h: heads.slice(0, nCols) }), 600);
  } catch (e) {}
  return rules;
}

/** Типы из памяти — только пока столбцы на тех же местах: вставили столбец — номера в ней чужие. */
function novaRulesHit_(sh, nCols, heads) {
  var hit = novaJson_(CacheService.getScriptCache().get('novaRules:' + sh.getSheetId()), null);
  if (!hit || !Array.isArray(hit.r) || !Array.isArray(hit.h) || !(hit.c >= nCols)) return null;
  for (var c = 0; c < nCols; c++) if ((hit.h[c] || '') !== (heads[c] || '')) return null;
  return hit.r.slice(0, nCols);
}

/** Названия столбцов для сверки: без цифр — итоги в шапке меняются от каждой правки. */
function novaHeads_(line) {
  return (line || []).map(function (x) {
    return novaFold_(String(x == null ? '' : x).slice(0, 80).replace(/[\d\s.,]+/g, ' '));
  });
}

function novaRulesRead_(sh, hdr, nRows, nCols) {
  var rules = [];
  for (var c = 0; c < nCols; c++) rules.push(null);
  var last = Math.min(Math.max(nRows, hdr + 1), sh.getMaxRows());
  var first = Math.max(hdr, last - NOVA_KIND_ROWS);
  if (last > first && nCols > 0) {
    var dvs = sh.getRange(first + 1, 1, last - first, nCols).getDataValidations();
    var memo = {};
    for (var col = 0; col < nCols; col++) {
      var some = 0;
      for (var r = 0; r < dvs.length; r++) if (dvs[r][col]) some++;
      // Проверка у большинства строк выборки — столбец по ней; иначе — по значениям.
      if (!some || some < dvs.length - some) continue;
      for (var r2 = dvs.length - 1, tries = 0; r2 >= 0 && tries < 3; r2--) {
        if (!dvs[r2][col]) continue;
        tries++;
        var rule = novaRuleKind_(dvs[r2][col], memo);
        if (rule) {
          rules[col] = rule;
          break;
        }
      }
    }
  }
  return rules;
}

function novaRuleType_(dv) {
  return String(dv.getCriteriaType());
}

/** Варианты списка — один раз на правило (список или диапазон), а не на каждую ячейку. */
function novaOptionsOf_(type, vals, memo) {
  var id;
  if (type === 'VALUE_IN_LIST') {
    id = 'L|' + JSON.stringify(vals[0] || []);
  } else {
    var rg = vals[0];
    id = rg && typeof rg.getA1Notation === 'function' ? 'R|' + rg.getSheet().getName() + '!' + rg.getA1Notation() : 'R|';
  }
  if (!memo) return novaOptionList_(type, vals);
  if (!Object.prototype.hasOwnProperty.call(memo, id)) memo[id] = novaOptionList_(type, vals);
  return memo[id];
}

function novaRuleKind_(dv, memo) {
  var type = novaRuleType_(dv);
  if (type === 'VALUE_IN_LIST' || type === 'VALUE_IN_RANGE') {
    var vals = dv.getCriteriaValues() || [];
    var seen = {};
    var out = [];
    novaOptionsOf_(type, vals, memo).forEach(function (o) {
      var s = String(o).trim().slice(0, 100);
      if (!s || Object.prototype.hasOwnProperty.call(seen, s) || out.length >= 200) return;
      seen[s] = true;
      out.push(s);
    });
    var rule = { k: 'l', o: out };
    if (dv.getAllowInvalid()) rule.ai = 1;
    return rule;
  }
  if (type === 'CHECKBOX') return { k: 'b' };
  if (type.indexOf('DATE_') === 0) return { k: 'd' };
  if (type.indexOf('NUMBER_') === 0) return { k: 'n' };
  return null;
}

/** Варианты выпадающего списка как есть (для записи в ячейку — точный текст варианта). */
function novaOptionList_(type, vals) {
  var list = [];
  if (type === 'VALUE_IN_LIST') {
    list = Array.isArray(vals[0]) ? vals[0] : [];
  } else if (vals[0] && typeof vals[0].getDisplayValues === 'function') {
    var rg = vals[0];
    if (rg.getNumRows() * rg.getNumColumns() > 20000) {
      rg = rg.getSheet().getRange(rg.getRow(), rg.getColumn(), Math.max(1, Math.floor(20000 / rg.getNumColumns())), rg.getNumColumns());
    }
    rg.getDisplayValues().forEach(function (line) {
      list = list.concat(line);
    });
  }
  var out = [];
  var seen = {};
  for (var i = 0; i < list.length && out.length < 500; i++) {
    var s = list[i] == null ? '' : String(list[i]);
    if (!s.trim() || Object.prototype.hasOwnProperty.call(seen, s)) continue;
    seen[s] = true;
    out.push(s);
  }
  return out;
}

function novaAlign_(a, kind) {
  if (a.indexOf('center') >= 0) return 'c';
  if (a.indexOf('right') >= 0) return 'r';
  if (a.indexOf('left') >= 0) return 'l';
  if (kind === 'n' || kind === 'n0' || kind === 'd') return 'r';
  if (kind === 'b0' || kind === 'b1') return 'c';
  return 'l';
}

function novaRgb_(color) {
  function part(v) {
    var n = Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255).toString(16);
    return n.length < 2 ? '0' + n : n;
  }
  return '#' + part(color.red) + part(color.green) + part(color.blue);
}

function novaHex_(v, fallback) {
  var s = String(v || '').toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : fallback;
}

// ---------------------------------------------------------------------------
// Nova → таблица.

/** Правки из Nova по порядку; ошибка одной не останавливает остальные. */
function novaApply_(ss, props, edits, stored, deadline) {
  var ctx = { ss: ss, tz: ss.getSpreadsheetTimeZone(), tabs: {}, opts: {} };
  var out = [];
  for (var i = 0; i < edits.length; i++) {
    // Не успели — остальное в следующий запуск (правки ждут в очереди).
    if (Date.now() > deadline) break;
    var e = edits[i];
    var isAdd = Array.isArray(e.add);
    var res;
    try {
      res = isAdd ? novaAddRow_(ctx, e) : novaSetCell_(ctx, e);
    } catch (err) {
      res = { ok: false, reason: 'error: ' + novaErr_(err).slice(0, 80) };
    }
    res.id = e.id;
    out.push(res);
    // Новую строку запомнить сразу: повтор после сбоя добавил бы её второй раз.
    if (isAdd) novaDoneSave_(props, stored.concat(out));
  }
  return out;
}

function novaTabCtx_(ctx, name) {
  var id = '#' + name;
  if (!Object.prototype.hasOwnProperty.call(ctx.tabs, id)) {
    var sh = ctx.ss.getSheetByName(name);
    ctx.tabs[id] = sh ? { sh: sh, hdr: novaHdr_(sh), n: 0, cols: {}, spill: {}, kinds: {} } : null;
  }
  return ctx.tabs[id];
}

function novaHdr_(sh) {
  var fr = sh.getFrozenRows();
  return fr > 0 ? fr : 1;
}

function novaTabRows_(t) {
  if (!t.n) t.n = Math.max(1, t.sh.getLastRow());
  return t.n;
}

function novaIndex_(x, max) {
  return typeof x === 'number' && isFinite(x) && x % 1 === 0 && x >= 0 && x < max;
}

/** Сравнение ключа: без регистра, пробелов (в том числе неразрывных) и апострофов. */
function novaNorm_(x) {
  return String(x == null ? '' : x).toLowerCase().replace(/[\s\u00a0\u202f'\u2018\u2019\u02bc\u0060]/g, '');
}

function novaFold_(x) {
  return String(x == null ? '' : x).replace(/[\s\u00a0\u202f]+/g, ' ').trim().toLowerCase();
}

/** Значения столбца-ключа (как на экране, сжатые для сравнения) — один раз на пачку правок. */
function novaKeyCol_(t, col) {
  if (!Object.prototype.hasOwnProperty.call(t.cols, col)) {
    var n = novaTabRows_(t);
    t.cols[col] = t.sh.getRange(1, col + 1, n, 1).getDisplayValues().map(function (line) {
      return novaNorm_(line[0]);
    });
  }
  return t.cols[col];
}

function novaRowIs_(t, row, pairs) {
  for (var i = 0; i < pairs.length; i++) {
    var v = novaKeyCol_(t, pairs[i][0])[row];
    if ((v == null ? '' : v) !== pairs[i][1]) return false;
  }
  return true;
}

/**
 * Строка правки: на своём месте, если ключ совпал; иначе — единственная строка с этим ключом.
 * Не нашлась или их несколько — -1 («moved»). Шапка — никогда.
 */
function novaFindRow_(t, r, c, k) {
  var pairs = [];
  (Array.isArray(k) ? k : []).forEach(function (p) {
    if (Array.isArray(p) && p.length >= 2 && novaIndex_(p[0], NOVA_MAX_COLS)) pairs.push([p[0], novaNorm_(p[1])]);
  });
  var others = pairs.filter(function (p) {
    return p[0] !== c;
  });
  var filled = function (list) {
    return list.some(function (p) {
      return p[1] !== '';
    });
  };
  // Правимый столбец не сверяем (его могла поменять прошлая правка), если без него ключ не пуст.
  var check = filled(others) ? others : pairs;
  var n = novaTabRows_(t);
  if (r >= t.hdr && r < n && novaRowIs_(t, r, check)) return r;
  if (!filled(check)) return -1;
  var found = -1;
  for (var row = t.hdr; row < n; row++) {
    if (!novaRowIs_(t, row, check)) continue;
    if (found >= 0) return -1;
    found = row;
  }
  return found;
}

/** Строка, с которой столбец заполняет формула-массив, — один раз на пачку правок. */
function novaSpillAt_(t, c) {
  if (!Object.prototype.hasOwnProperty.call(t.spill, c)) {
    var n = novaTabRows_(t);
    t.spill[c] = novaSpillOrigin_(t.sh.getRange(1, c + 1, n, 1).getFormulas().map(function (line) {
      return line[0];
    }));
  }
  return t.spill[c];
}

/** Названия столбцов листа сейчас — один раз на пачку правок. */
function novaTitles_(t) {
  if (!t.titles) {
    var width = Math.max(1, Math.min(t.sh.getLastColumn(), NOVA_MAX_COLS));
    t.titles = t.sh.getRange(t.hdr, 1, 1, width).getDisplayValues()[0].map(function (x) {
      return novaFold_(String(x == null ? '' : x).slice(0, 1000));
    });
  }
  return t.titles;
}

/** Названия для сверки столбцов: формулы, числа и знаки — пусто, как в шапке правки (os_sheet_heads в базе). */
function novaNames_(t) {
  if (!t.names) {
    var titles = novaTitles_(t);
    var fx = t.sh.getRange(t.hdr, 1, 1, titles.length).getFormulas()[0];
    t.names = titles.map(function (x, j) {
      return fx[j] ? '' : novaName_(x);
    });
  }
  return t.names;
}

function novaName_(x) {
  return /^[\s\d\p{P}\p{S}№]*$/u.test(x) ? '' : x;
}

/**
 * Где сейчас столбец правки. Человек правил по копии, а в таблице с тех пор могли вставить или убрать
 * столбец: сверяем шапку (heads — вся, какой её видел человек; у формул и чисел — пусто). Название нашлось —
 * столбец там (одинаковые — по порядку). Названия нет или его сменили — по соседям с названиями: слева и
 * справа сдвинулись одинаково — и он тоже. Иначе — -1. Шапки в правке нет (база старая) — верим номеру.
 */
function novaColNow_(t, c, heads) {
  if (!Array.isArray(heads) || !heads.length) return c;
  var now = novaNames_(t);
  var was = heads.map(function (x) {
    return novaName_(novaFold_(x));
  });
  function all(list, title) {
    var out = [];
    list.forEach(function (x, j) {
      if (x === title) out.push(j);
    });
    return out;
  }
  function place(j) {
    if (!was[j]) return -1;
    var from = all(was, was[j]);
    var to = all(now, was[j]);
    return from.length === to.length ? to[from.indexOf(j)] : -1;
  }
  var at = place(c);
  if (at >= 0) return at;
  // Одинаковых названий стало больше или меньше — какое из них наше, не узнать.
  if (was[c] && now.indexOf(was[c]) >= 0) return -1;
  var left = 0;
  var right = null;
  for (var l = c - 1; l >= 0; l--) {
    if (place(l) >= 0) {
      left = place(l) - l;
      break;
    }
  }
  for (var r = c + 1; r < was.length && right === null; r++) if (place(r) >= 0) right = place(r) - r;
  if (right !== null) return right === left ? c + left : -1;
  // Справа сверить не с чем: был с названием — на его месте должно стоять новое, без названия — пустое.
  var to = c + left;
  return (was[c] ? now[to] && was.indexOf(now[to]) < 0 : now[to] === '') ? to : -1;
}

function novaSetCell_(ctx, e) {
  var t = novaTabCtx_(ctx, String(e.tab));
  if (!t) return { ok: false, reason: 'no tab' };
  if (!novaIndex_(e.r, NOVA_MAX_ROWS * 10) || !novaIndex_(e.c, NOVA_MAX_COLS)) return { ok: false, reason: 'bad cell' };
  var c = novaColNow_(t, e.c, e.h);
  var key = (Array.isArray(e.k) ? e.k : []).filter(function (p) {
    return Array.isArray(p) && p.length >= 2 && novaIndex_(p[0], NOVA_MAX_COLS);
  }).map(function (p) {
    return [novaColNow_(t, p[0], e.h), p[1]];
  });
  var gone = c < 0 || key.some(function (p) {
    return p[0] < 0;
  });
  var row = gone ? -1 : novaFindRow_(t, e.r, c, key);
  if (row < 0) return { ok: false, reason: 'moved' };
  var cell = t.sh.getRange(row + 1, c + 1);
  if (cell.getFormula()) return { ok: false, reason: 'formula' };
  var origin = novaSpillAt_(t, c);
  if (origin >= 0 && origin < row) return { ok: false, reason: 'formula' };
  var conv = novaConvert_(ctx, t, c, cell.getDataValidation(), cell.getValue(), e.v == null ? '' : String(e.v));
  if (!conv.ok) return conv;
  cell.setValue(conv.value);
  if (Object.prototype.hasOwnProperty.call(t.cols, c)) t.cols[c][row] = novaNorm_(cell.getDisplayValue());
  return { ok: true, row: row };
}

/** Тип ячейки: её проверка данных → её значение → тип столбца. */
function novaConvert_(ctx, t, c, rule, raw, v) {
  var spec = rule ? novaRuleSpec_(rule, ctx.opts) : null;
  if (!spec) {
    var kind = novaKindOf_(raw);
    if (kind) spec = { k: kind.charAt(0) };
  }
  if (!spec) spec = novaColSpec_(t, c);
  return novaValue_(ctx, spec, v);
}

function novaRuleSpec_(dv, memo) {
  var type = novaRuleType_(dv);
  var vals = dv.getCriteriaValues() || [];
  if (type === 'VALUE_IN_LIST' || type === 'VALUE_IN_RANGE') {
    return { k: 'l', o: novaOptionsOf_(type, vals, memo), ai: dv.getAllowInvalid() ? 1 : 0 };
  }
  if (type === 'CHECKBOX') return { k: 'b', cb: vals.length ? [vals[0], vals.length > 1 ? vals[1] : ''] : null };
  if (type.indexOf('DATE_') === 0) return { k: 'd' };
  if (type.indexOf('NUMBER_') === 0) return { k: 'n' };
  return null;
}

function novaColSpec_(t, c) {
  if (Object.prototype.hasOwnProperty.call(t.kinds, c)) return t.kinds[c];
  var sh = t.sh;
  var n = novaTabRows_(t);
  // Своё чтение — по настоящим строкам и без записи в общую память: внизу листа одни протянутые формулы,
  // и столбцы остались бы в Nova без выпадающих списков.
  var rules = novaRulesHit_(sh, c + 1, novaHeads_(novaTitles_(t)));
  if (!rules) {
    if (t.last == null) t.last = novaScan_(t, Math.max(c + 1, Math.min(sh.getLastColumn(), NOVA_MAX_COLS))).last;
    rules = novaRulesRead_(sh, t.hdr, t.last + 1, c + 1);
  }
  var rule = rules[c];
  var spec;
  if (rule) {
    spec = { k: rule.k, o: rule.o || [], ai: rule.ai ? 1 : 0 };
  } else {
    var counts = { t: 0, n: 0, d: 0, b: 0 };
    if (n > t.hdr) {
      sh.getRange(t.hdr + 1, c + 1, n - t.hdr, 1).getValues().forEach(function (line) {
        var kind = novaKindOf_(line[0]);
        if (kind) counts[kind.charAt(0)]++;
      });
    }
    spec = { k: novaPickKind_(counts) };
  }
  t.kinds[c] = spec;
  return spec;
}

function novaValue_(ctx, spec, v) {
  var s = String(v);
  var plain = s.trim();
  var k = spec.k;
  if (plain === '') {
    if (k === 'b') return { ok: true, value: spec.cb ? spec.cb[1] : false };
    return { ok: true, value: '' };
  }
  if (k === 'l') {
    var wanted = novaFold_(plain);
    var opts = spec.o || [];
    for (var i = 0; i < opts.length; i++) {
      if (novaFold_(opts[i]) === wanted) return { ok: true, value: /^=/.test(String(opts[i])) ? "'" + opts[i] : opts[i] };
    }
    if (!spec.ai && opts.length) return { ok: false, reason: 'not in list' };
    return { ok: true, value: novaText_(s) };
  }
  if (k === 'b') {
    var w = novaFold_(plain);
    if (spec.cb) {
      if (w === novaFold_(spec.cb[0])) return { ok: true, value: spec.cb[0] };
      if (w === novaFold_(spec.cb[1])) return { ok: true, value: spec.cb[1] };
    }
    if (/^(true|да|1|истина|yes|✓)$/.test(w)) return { ok: true, value: spec.cb ? spec.cb[0] : true };
    if (/^(false|нет|0|ложь|no)$/.test(w)) return { ok: true, value: spec.cb ? spec.cb[1] : false };
    return { ok: false, reason: 'bad value' };
  }
  if (k === 'n') {
    var num = novaNumber_(plain);
    return num === null ? { ok: false, reason: 'bad number' } : { ok: true, value: num };
  }
  if (k === 'd') {
    var date = novaDate_(plain, ctx.tz);
    return date === null ? { ok: false, reason: 'bad date' } : { ok: true, value: date };
  }
  return { ok: true, value: novaText_(s) };
}

/** Текст из Nova пишется как текст: ни формулой, ни числом, ни датой его Sheets не сделает. */
function novaText_(s) {
  if (/^[=+\-@#']/.test(s) || /[0-9]/.test(s) || /^(true|false|истина|ложь)$/i.test(s.trim())) return "'" + s;
  return s;
}

function novaNumber_(s) {
  var t = String(s).replace(/[\s\u00a0\u202f'\u2019₸$€₽]/g, '').replace(/,/g, '.');
  var pct = /%$/.test(t);
  if (pct) t = t.slice(0, -1);
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  var n = Number(t);
  if (!isFinite(n)) return null;
  return pct ? n / 100 : n;
}

function novaPad_(n) {
  return n < 10 ? '0' + n : String(n);
}

/** «01.10.2026», «1.10.26», «01/10/2026», «2026-10-01» (и с «чч:мм») → дата в часовом поясе таблицы. */
function novaDate_(s, tz) {
  var m;
  var d;
  var mo;
  var y;
  var hh = -1;
  var mi = 0;
  if ((m = /^(\d{1,2})([./])(\d{1,2})\2(\d{4}|\d{2})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(s))) {
    d = Number(m[1]);
    mo = Number(m[3]);
    y = Number(m[4]);
    if (m[4].length === 2) y += 2000;
    if (m[5] != null) {
      hh = Number(m[5]);
      mi = Number(m[6]);
    }
  } else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s))) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
    if (m[4] != null) {
      hh = Number(m[4]);
      mi = Number(m[5]);
    }
  } else {
    return null;
  }
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || hh > 23 || mi > 59) {
    return null;
  }
  var text = novaPad_(d) + '.' + novaPad_(mo) + '.' + y;
  var pattern = 'dd.MM.yyyy';
  if (hh >= 0) {
    text += ' ' + novaPad_(hh) + ':' + novaPad_(mi);
    pattern += ' HH:mm';
  }
  return Utilities.parseDate(text, tz, pattern);
}

function novaRowState_(sh, row, width) {
  var rg = sh.getRange(row + 1, 1, 1, width);
  return { v: rg.getValues()[0], f: rg.getFormulas()[0], r1c1: rg.getFormulasR1C1()[0], dv: rg.getDataValidations()[0] };
}

/** Последняя строка с данными (вне формул) и столбцы под формулами-массивами — одним чтением. */
function novaScan_(t, width) {
  var sh = t.sh;
  var n = sh.getLastRow();
  var spill = [];
  for (var c = 0; c < width; c++) spill.push(-1);
  if (n < 1) return { last: t.hdr - 1, spill: spill };
  var rg = sh.getRange(1, 1, n, width);
  var vals = rg.getValues();
  var fs = rg.getFormulas();
  for (var c1 = 0; c1 < width; c1++) {
    spill[c1] = novaSpillOrigin_(fs.map(function (line) {
      return line[c1];
    }));
  }
  var last = t.hdr - 1;
  for (var r = n - 1; r >= t.hdr && last < t.hdr; r--) {
    for (var c2 = 0; c2 < width; c2++) {
      if (fs[r][c2] || (spill[c2] >= 0 && r > spill[c2])) continue;
      var v = vals[r][c2];
      if (v !== '' && v !== false && v !== 0 && v != null) {
        last = r;
        break;
      }
    }
  }
  return { last: last, spill: spill };
}

/** Новая строка из Nova: сразу после последней строки с данными; сначала проверить всё, потом писать. */
function novaAddRow_(ctx, e) {
  var t = novaTabCtx_(ctx, String(e.tab));
  if (!t) return { ok: false, reason: 'no tab' };
  var sh = t.sh;
  var pairs = [];
  var used = {};
  for (var i = 0; i < e.add.length; i++) {
    var p = e.add[i];
    if (!Array.isArray(p) || p.length < 2 || !novaIndex_(p[0], NOVA_MAX_COLS)) return { ok: false, reason: 'bad value' };
    var at = novaColNow_(t, p[0], e.h);
    if (at < 0) return { ok: false, reason: 'moved' };
    if (used[at]) return { ok: false, reason: 'bad value' };
    used[at] = true;
    pairs.push([at, p[1] == null ? '' : String(p[1])]);
  }
  if (!pairs.length) return { ok: false, reason: 'bad value' };
  pairs.sort(function (a, b) {
    return a[0] - b[0];
  });
  var width = Math.max(pairs[pairs.length - 1][0] + 1, Math.min(sh.getLastColumn(), NOVA_MAX_COLS));
  var scan = novaScan_(t, width);
  var last = scan.last;
  var row = last + 1;
  var cur = row < sh.getMaxRows() ? novaRowState_(sh, row, width) : null;
  var tpl = last >= t.hdr ? novaRowState_(sh, last, width) : null;
  var writes = [];
  for (var j = 0; j < pairs.length; j++) {
    var c = pairs[j][0];
    if ((cur && cur.f[c]) || (scan.spill[c] >= 0 && scan.spill[c] < row)) return { ok: false, reason: 'formula' };
    var rule = (cur && cur.dv[c]) || (tpl && tpl.dv[c]) || null;
    var conv = novaConvert_(ctx, t, c, rule, cur ? cur.v[c] : '', pairs[j][1]);
    if (!conv.ok) return conv;
    writes.push([c, conv.value, pairs[j][1]]);
  }
  var placed = novaTableAppend_(ctx, t, last, writes);
  if (placed >= 0) {
    row = placed;
  } else if (row >= sh.getMaxRows()) {
    sh.insertRowAfter(last + 1);
  }
  // Формулы (в своём столбце, R1C1) и проверки данных — как в строке выше.
  if (tpl) {
    var now = novaRowState_(sh, row, width);
    var written = {};
    writes.forEach(function (w) {
      written[w[0]] = true;
    });
    for (var c2 = 0; c2 < width; c2++) {
      var cell = null;
      if (tpl.r1c1[c2] && !now.f[c2] && (now.v[c2] === '' || now.v[c2] == null) && !written[c2]) {
        cell = sh.getRange(row + 1, c2 + 1);
        cell.setFormulaR1C1(tpl.r1c1[c2]);
      }
      if (tpl.dv[c2] && !now.dv[c2]) (cell || sh.getRange(row + 1, c2 + 1)).setDataValidation(tpl.dv[c2]);
    }
  }
  writes.forEach(function (w) {
    sh.getRange(row + 1, w[0] + 1).setValue(w[1]);
  });
  t.n = 0;
  t.last = null;
  t.cols = {};
  t.spill = {};
  return { ok: true, row: row };
}

/**
 * Данные оформлены «Таблицей» Google Sheets и в ней нет свободной строки — продолжить её через
 * Sheets API (иначе строка легла бы под «Таблицей», вне её). Не вышло до записи — -1 (обычный путь).
 */
function novaTableAppend_(ctx, t, last, writes) {
  if (typeof Sheets === 'undefined' || !writes.length) return -1;
  var probe = writes.filter(function (w) {
    return String(w[2]).trim() !== '';
  })[0];
  if (!probe) return -1;
  var id = ctx.ss.getId();
  var gid = t.sh.getSheetId();
  var minC = writes[0][0];
  var maxC = writes[writes.length - 1][0];
  var table;
  try {
    SpreadsheetApp.flush();
    table = novaTableFind_(id, gid, function (tb) {
      var g = tb.range;
      return (g.startRowIndex || 0) <= t.hdr - 1 && g.endRowIndex >= last + 1 &&
        (g.startColumnIndex || 0) <= minC && g.endColumnIndex > maxC;
    });
  } catch (e) {
    return -1;
  }
  if (!table) return -1;
  var end = table.range.endRowIndex;
  // В «Таблице» есть свободная строка — запись в неё обычным путём «Таблицу» не ломает.
  if (end > last + 1) return -1;
  var values = [];
  for (var c = table.range.startColumnIndex || 0; c < probe[0]; c++) values.push({});
  values.push({ userEnteredValue: { stringValue: probe[2] } });
  try {
    Sheets.Spreadsheets.batchUpdate({
      requests: [{ appendCells: { tableId: table.tableId, rows: [{ values: values }], fields: 'userEnteredValue' } }]
    }, id);
  } catch (e) {
    Logger.log('Nova: «Таблицу» продолжить не удалось, строка ляжет обычным путём — ' + e);
    return -1;
  }
  var grown = null;
  try {
    grown = novaTableFind_(id, gid, function (tb) {
      return tb.tableId === table.tableId;
    });
  } catch (e) {
    grown = null;
  }
  var candidates = [];
  if (grown && grown.range && grown.range.endRowIndex > end) candidates.push(grown.range.endRowIndex - 1);
  if (candidates.indexOf(end) < 0) candidates.push(end);
  for (var i = 0; i < candidates.length; i++) {
    if (String(t.sh.getRange(candidates[i] + 1, probe[0] + 1).getValue()) === probe[2]) return candidates[i];
  }
  throw new Error('строка «Таблицы» не найдена после добавления');
}

function novaTableFind_(id, gid, pred) {
  var res = Sheets.Spreadsheets.get(id, { fields: 'sheets(properties.sheetId,tables(tableId,range))' });
  var sheet = (res.sheets || []).filter(function (s) {
    return s.properties && s.properties.sheetId === gid;
  })[0];
  var tables = (sheet && sheet.tables) || [];
  for (var i = 0; i < tables.length; i++) {
    if (tables[i] && tables[i].range && pred(tables[i])) return tables[i];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Общее.

/** Слишком много — сначала лишние листы, потом понятная ошибка. */
function novaFit_(payload) {
  var body = JSON.stringify(payload);
  while (novaWeight_(body) > NOVA_MAX_BYTES && payload.tabs.length > 1) {
    Logger.log('Nova: листы вместе слишком большие — «' + payload.tabs.pop().name + '» не передан, выберите в Nova меньше листов');
    body = JSON.stringify(payload);
  }
  if (novaWeight_(body) > NOVA_MAX_BYTES) {
    throw new Error('Nova: лист слишком большой — уменьшите его или выберите другой лист в Nova (Таблица ОС → Подключение).');
  }
  return body;
}

/** Размер, как его считает база: jsonb в тексте ставит пробел после каждой запятой и двоеточия. */
function novaWeight_(text) {
  var extra = 0;
  for (var i = text.indexOf(','); i >= 0; i = text.indexOf(',', i + 1)) extra++;
  for (var j = text.indexOf(':'); j >= 0; j = text.indexOf(':', j + 1)) extra++;
  return novaBytes_(text) + extra;
}

function novaBytes_(text) {
  return Utilities.newBlob(text).getBytes().length;
}

function novaDigest_(text) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8));
}

function novaJson_(text, fallback) {
  if (!text) return fallback;
  try {
    return JSON.parse(text);
  } catch (e) {
    return fallback;
  }
}

function novaErr_(err) {
  return String(err && err.message ? err.message : err);
}

function novaCall_(fn, args) {
  var res = UrlFetchApp.fetch(NOVA.url + '/rest/v1/rpc/' + fn, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: NOVA.key, Authorization: 'Bearer ' + NOVA.key },
    payload: JSON.stringify(args),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code >= 300) {
    var reason = text;
    try {
      reason = JSON.parse(text).message || text;
    } catch (e) {}
    if (/bad token/.test(reason)) {
      PropertiesService.getScriptProperties().setProperty('novaDead', JSON.stringify({ key: novaKey_(), at: Date.now() }));
      throw new Error('Nova: ключ этого скрипта отключён. Скопируйте новый скрипт в Nova (Таблица ОС → Подключение).');
    }
    if (/other sheet/.test(reason)) {
      novaStop();
      throw new Error('Nova: подключение забрала другая Google-таблица (там запустили novaSetup). В этой таблице передача остановлена.');
    }
    if (/read-only/.test(reason)) throw new Error('Nova: компания сейчас только на чтение — передача не принята.');
    if (/payload too large/.test(reason)) throw new Error('Nova: лист слишком большой — уменьшите его или выберите другой лист в Nova.');
    throw new Error('Nova ответила ' + code + ': ' + String(reason).slice(0, 300));
  }
  return novaJson_(text, {}) || {};
}

/** Позвонить открытым вкладкам Nova: «таблица обновилась» (без данных). */
function novaRing_(rid) {
  if (!NOVA.topic) return;
  try {
    UrlFetchApp.fetch(NOVA.url + '/realtime/v1/api/broadcast', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: NOVA.key, Authorization: 'Bearer ' + NOVA.key },
      payload: JSON.stringify({
        messages: [{ topic: NOVA.topic, event: 'ring', payload: { from: 'sheet', rid: rid || novaRid_() }, private: false }]
      }),
      muteHttpExceptions: true
    });
  } catch (e) {}
}
`;
}
