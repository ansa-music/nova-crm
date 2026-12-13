/**
 * Уведомления САМОГО БРАУЗЕРА (Web Notifications API) — то, что всплывает
 * поверх окон, когда вкладка с Nova свёрнута. Колокольчик в шапке про новый
 * заказ узнаёт мгновенно, но его никто не видит: технарь в это время в другой
 * программе.
 *
 * Firebase Cloud Messaging здесь НЕ используется — на Spark его нет, да и
 * push без открытой вкладки требует service worker и сервера. Это честный
 * «пока сайт открыт» уровень: вкладка может быть свёрнута или в фоне, но
 * должна быть открыта. На iPhone Safari `Notification` в обычной вкладке
 * отсутствует вовсе (только у установленного на экран «Домой» приложения) —
 * там остаётся звук и тост, поэтому `supported()` проверяем всегда.
 */

import orderSoundUrl from "@/assets/sounds/new-order.mp3";
import { synthOrderSoundUrl } from "@/utils/orderSoundSynth";
import { DEFAULT_ORDER_SOUND, sanitizeOrderSound, type OrderSoundSettings } from "@/types/orderSound";

const PREF_KEY = "nova:browser-notify";
/** Событие «человек кликнул по всплывашке» — навигацию делает React-слой. */
export const NOTIFY_OPEN_EVENT = "nova:notify-open";

/** Для «Как включить»: шаги в Chrome, Safari и на телефоне разные. */
export type NotifyBrowser = "chrome" | "edge" | "yandex" | "opera" | "firefox" | "safari-mac" | "android" | "ios" | "other";

export function detectNotifyBrowser(): NotifyBrowser {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  const iPadOs = /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPadOs) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/YaBrowser/.test(ua)) return "yandex";
  if (/Edg\//.test(ua)) return "edge";
  if (/OPR\//.test(ua)) return "opera";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari-mac";
  return "other";
}

export function browserNotifySupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function browserNotifyPermission(): NotificationPermission | "unsupported" {
  if (!browserNotifySupported()) return "unsupported";
  try {
    return Notification.permission;
  } catch {
    return "unsupported";
  }
}

/** Выключатель самого человека — отдельно от разрешения браузера. */
export function browserNotifyMuted(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) === "off";
  } catch {
    return false;
  }
}

export function setBrowserNotifyMuted(muted: boolean) {
  try {
    if (muted) localStorage.setItem(PREF_KEY, "off");
    else localStorage.removeItem(PREF_KEY);
  } catch {
    /* приватный режим — не беда, останется на эту сессию */
  }
  publishState();
}

/**
 * Состояние на ОДИН экран, а не на компонент: переключатель живёт и в
 * колокольчике, и плашкой на «Заказах». Со своим `useState` у каждого
 * выключенные в колокольчике всплывашки не возвращали плашку на «Заказах» —
 * пока страницу не перезагрузят.
 */
export interface BrowserNotifyState {
  permission: NotificationPermission | "unsupported";
  muted: boolean;
}

let stateSnapshot: BrowserNotifyState = { permission: "default", muted: false };
const stateListeners = new Set<() => void>();

function publishState() {
  const next: BrowserNotifyState = { permission: browserNotifyPermission(), muted: browserNotifyMuted() };
  if (next.permission === stateSnapshot.permission && next.muted === stateSnapshot.muted) return;
  // Ссылка на объект обязана меняться ТОЛЬКО при настоящем изменении:
  // useSyncExternalStore сравнивает снимки по ссылке и зациклится иначе.
  stateSnapshot = next;
  stateListeners.forEach((fn) => fn());
}

export function subscribeBrowserNotify(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function browserNotifyState(): BrowserNotifyState {
  return stateSnapshot;
}

/** Всплывашка реально покажется: и разрешение есть, и человек не выключил. */
export function browserNotifyActive(): boolean {
  return browserNotifyPermission() === "granted" && !browserNotifyMuted();
}

/**
 * Перечитать разрешение — после того как человек поменял его в настройках
 * сайта («Как включить»). Chrome обновляет `Notification.permission` сразу,
 * без перезагрузки.
 */
export function refreshBrowserNotifyState() {
  publishState();
}

/**
 * Следить за разрешением самим: вернул человек «Разрешить» в настройках
 * сайта — плашка и колокольчик меняются сами, без «обновите страницу».
 * Permissions API есть не везде (Safari до 16) — там хватает «Проверить».
 */
let permissionWatchStarted = false;
export function watchBrowserNotifyPermission() {
  if (permissionWatchStarted || typeof navigator === "undefined" || !navigator.permissions?.query) return;
  permissionWatchStarted = true;
  void navigator.permissions
    .query({ name: "notifications" as PermissionName })
    .then((status) => {
      status.onchange = () => publishState();
    })
    .catch(() => {
      permissionWatchStarted = false;
    });
  // Вернулись на вкладку из настроек браузера — тоже перечитать.
  window.addEventListener("focus", () => publishState());
}

/**
 * Спрашивать разрешение можно только по клику: Chrome и Safari молча
 * отклоняют запрос без жеста, и второй раз спросить уже нельзя.
 */
export async function requestBrowserNotify(): Promise<NotificationPermission | "unsupported"> {
  if (!browserNotifySupported()) return "unsupported";
  try {
    const result = await Notification.requestPermission();
    if (result === "granted") setBrowserNotifyMuted(false);
    publishState();
    // Разрешение дают жестом — тем же жестом «расталкиваем» звук: без клика
    // AudioContext остаётся suspended и первый же сигнал уходит в тишину.
    primeAlertSound();
    return result;
  } catch {
    return browserNotifyPermission();
  }
}

export interface BrowserNotifyInput {
  title: string;
  body: string;
  /** Одинаковый tag схлопывает повторы одного события в одну всплывашку. */
  tag?: string;
  href?: string | null;
  /**
   * Без системного звука. Всплывашка браузера звучит СТАНДАРТНЫМ звуком
   * Windows/macOS/Android, и свой звук ей задать нельзя (в Notifications API
   * такого параметра нет) — поэтому, когда страница сама играет звук заказа,
   * системный выключаем: иначе вместо звука Nurba слышен «обычный».
   */
  silent?: boolean;
}

export function showBrowserNotification({ title, body, tag, href, silent }: BrowserNotifyInput): boolean {
  if (!browserNotifyActive()) return false;
  // Через сервис-воркер (public/sw.js), если он работает: на iPhone в
  // установленном приложении и на Android Chrome `new Notification()` не
  // существует или бросает — всплывашку умеет показать только воркер. Нажатие
  // на неё воркер передаёт странице, и переходит уже роутер (utils/pwa.ts).
  const sw = typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
  if (sw) {
    void navigator.serviceWorker.ready
      .then((reg) =>
        reg.showNotification(title, {
          body,
          tag,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          silent: Boolean(silent),
          data: { url: href ?? "/" },
        })
      )
      .catch(() => showWithConstructor({ title, body, tag, href, silent }));
    return true;
  }
  return showWithConstructor({ title, body, tag, href, silent });
}

function showWithConstructor({ title, body, tag, href, silent }: BrowserNotifyInput): boolean {
  try {
    const notification = new Notification(title, { body, tag, icon: "/logo.svg", silent: Boolean(silent) });
    notification.onclick = () => {
      try {
        window.focus();
        notification.close();
        if (href) window.dispatchEvent(new CustomEvent(NOTIFY_OPEN_EVENT, { detail: href }));
      } catch {
        /* окно могли закрыть */
      }
    };
    return true;
  } catch {
    // Firefox бросает, если вызвать конструктор без service worker на Android.
    return false;
  }
}

let audioContext: AudioContext | null = null;

function ensureAudio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioContext = audioContext ?? new Ctor();
    if (audioContext.state === "suspended") void audioContext.resume();
    return audioContext;
  } catch {
    return null;
  }
}

/**
 * Запасной путь для звука заказа — `<audio>`. На iPhone он играет вне жеста,
 * только если ЭТОТ ЖЕ элемент уже хоть раз запускали жестом: поэтому элемент
 * один на приложение и «отпирается» беззвучным запуском при первом касании.
 */
let orderAudioElement: HTMLAudioElement | null = null;
let orderAudioUnlocked = false;

/**
 * Какой звук играть на заказ — выбирает Owner («Настройки → Звук заказа»,
 * `workspace.orderSound`), сюда его кладёт `useOrderSoundBridge` в AppLayout.
 * Нет настройки — прежний файл, 90 %, один раз.
 */
let orderSoundSrc = orderSoundUrl;
let orderSoundVolume = DEFAULT_ORDER_SOUND.volume;
let orderSoundRepeat = DEFAULT_ORDER_SOUND.repeat;

/** Откуда брать звук: свой файл, синтезированная мелодия или прежний файл. */
export function orderSoundSource(settings: OrderSoundSettings): string {
  if (settings.preset === "custom" && settings.customUrl) return settings.customUrl;
  return synthOrderSoundUrl(settings.preset) ?? orderSoundUrl;
}

export function setOrderSoundConfig(input: Partial<OrderSoundSettings> | null | undefined) {
  const settings = sanitizeOrderSound(input);
  const src = orderSoundSource(settings);
  orderSoundVolume = settings.volume;
  orderSoundRepeat = settings.repeat;
  if (orderAudioElement) orderAudioElement.volume = settings.volume;
  if (src === orderSoundSrc) return;
  orderSoundSrc = src;
  orderSoundBuffer = null;
  orderSoundLoading = null;
  // Тот же элемент, новый файл: на iPhone «отпертым» остаётся ЭЛЕМЕНТ, и
  // заменять его новым значило бы снова ждать касания.
  if (orderAudioElement) {
    orderAudioElement.src = src;
    orderAudioElement.load();
  }
  const ctx = audioContext;
  if (ctx) void loadOrderSound(ctx);
}

function orderAudio(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  if (!orderAudioElement) {
    orderAudioElement = new Audio(orderSoundSrc);
    orderAudioElement.preload = "auto";
    orderAudioElement.volume = orderSoundVolume;
  }
  return orderAudioElement;
}

function unlockOrderAudio() {
  if (orderAudioUnlocked) return;
  const el = orderAudio();
  if (!el) return;
  try {
    el.muted = true;
    void el
      .play()
      .then(() => {
        el.pause();
        el.currentTime = 0;
        orderAudioUnlocked = true;
      })
      .catch(() => {
        /* не жест — попробуем на следующем касании */
      })
      .finally(() => {
        el.muted = false;
      });
  } catch {
    el.muted = false;
  }
}

/** Создать и разбудить контекст в момент клика — дальше звук пойдёт и из фона. */
export function primeAlertSound() {
  const ctx = ensureAudio();
  if (ctx) void loadOrderSound(ctx);
  unlockOrderAudio();
}

/**
 * Будить звук по касанию страницы, а не только по кнопке «Включить»:
 * браузер не даёт играть звук странице, с которой человек ещё не
 * взаимодействовал, — и первый заказ после входа уходил в тишину.
 *
 * События — те, что браузер считает жестом: на телефоне это `pointerup` /
 * `touchend` / `click`, а НЕ `pointerdown` (им звук на касании не
 * отпирается). Слушаем, пока звук реально не проснулся, а не один раз:
 * касание, которое браузер жестом не посчитал, иначе снимало бы слушатели
 * впустую.
 */
const PRIME_EVENTS = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;
let primeListenersAttached = false;
export function primeAlertSoundOnFirstInteraction() {
  if (primeListenersAttached || typeof window === "undefined") return;
  primeListenersAttached = true;
  const prime = () => {
    primeAlertSound();
    const ready = audioContext?.state === "running" && orderAudioUnlocked;
    if (!ready) return;
    for (const type of PRIME_EVENTS) window.removeEventListener(type, prime, true);
  };
  for (const type of PRIME_EVENTS) window.addEventListener(type, prime, true);
}

/**
 * Звук заказа — файл, который выбрал Nurba (`assets/sounds/new-order.mp3`).
 * Играем его через тот же AudioContext, что и короткий сигнал: контекст,
 * разбуженный кликом, играет и из фоновой вкладки, а `new Audio().play()` без
 * свежего жеста браузер может заглушить. Декодируем один раз и держим буфер.
 */
let orderSoundBuffer: AudioBuffer | null = null;
let orderSoundLoading: Promise<AudioBuffer | null> | null = null;

/**
 * `decodeAudioData` обещанием умеют не все: старый Safari понимает только
 * колбэки и возвращает undefined — тогда `.then` падал, и вместо звука заказа
 * играл запасной сигнал. Поддерживаем обе формы.
 */
function decodeAudio(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    try {
      const maybe = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
      if (maybe && typeof maybe.then === "function") maybe.then(resolve, reject);
    } catch (error) {
      reject(error);
    }
  });
}

function fetchAudioBuffer(ctx: AudioContext, src: string): Promise<AudioBuffer> {
  return fetch(src)
    .then((res) => {
      if (!res.ok) throw new Error(`order sound ${res.status}`);
      return res.arrayBuffer();
    })
    .then((data) => decodeAudio(ctx, data));
}

function loadOrderSound(ctx: AudioContext): Promise<AudioBuffer | null> {
  if (orderSoundBuffer) return Promise.resolve(orderSoundBuffer);
  const src = orderSoundSrc;
  const loading =
    orderSoundLoading ??
    fetchAudioBuffer(ctx, src)
      .then((buffer) => {
        // Пока грузили, Owner мог выбрать другой звук — чужой буфер не кладём.
        if (orderSoundSrc === src) orderSoundBuffer = buffer;
        return buffer;
      })
      .catch(() => {
        if (orderSoundLoading === loading) orderSoundLoading = null;
        return null;
      });
  orderSoundLoading = loading;
  return loading;
}

/** Проиграть буфер `repeat` раз подряд с паузой 0,25 с. */
function playBuffer(ctx: AudioContext, buffer: AudioBuffer, volume: number, repeat: number): AudioBufferSourceNode[] {
  const gain = ctx.createGain();
  gain.gain.value = volume;
  gain.connect(ctx.destination);
  const sources: AudioBufferSourceNode[] = [];
  const start = ctx.currentTime + 0.02;
  for (let i = 0; i < repeat; i += 1) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(start + i * (buffer.duration + 0.25));
    sources.push(source);
  }
  return sources;
}

/**
 * Звук уведомления о ЗАКАЗЕ. Не вышло (нет AudioContext, файл не
 * загрузился) — обычным `<audio>`, а если и он не может — коротким сигналом:
 * заказ без звука — ровно то, от чего это всё делалось.
 */
/** Звук заказа браузер заглушил (не было касания страницы) — показать «Включить звук». */
export const ORDER_SOUND_BLOCKED_EVENT = "nova:order-sound-blocked";

/**
 * Разбудить контекст, но НЕ ждать вечно: `resume()` без жеста не падает, а
 * висит до следующего клика — и тогда все звуки, накопившиеся за час, разом
 * грянули бы на первом же касании. 300 мс и хватит.
 */
async function wakeContext(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === "running") return true;
  await Promise.race([ctx.resume().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 300))]);
  return (ctx.state as AudioContextState) === "running";
}

/** Тот же контекст для других звуков сайта (барабан «Рандома»); не проснулся — null, и звука нет. */
export async function runningAlertAudio(): Promise<AudioContext | null> {
  const ctx = ensureAudio();
  return ctx && (await wakeContext(ctx)) ? ctx : null;
}

export function playOrderSound() {
  if (browserNotifyMuted()) return;
  const requestedAt = Date.now();
  const ctx = ensureAudio();
  // `<audio>` — запасной путь; не вышло и его — честно говорим, что звук
  // заглушён, а не играем «бип» на спящем контексте (он бы прозвучал потом).
  const viaElement = () => {
    const el = orderAudio();
    const blocked = () => window.dispatchEvent(new CustomEvent(ORDER_SOUND_BLOCKED_EVENT));
    if (!el) {
      blocked();
      return;
    }
    try {
      el.muted = false;
      el.volume = orderSoundVolume;
      el.currentTime = 0;
      // Повтор: доиграл — ещё раз, пока не наберётся `repeat`.
      let left = orderSoundRepeat - 1;
      el.onended = () => {
        if (left <= 0) return;
        left -= 1;
        el.currentTime = 0;
        void el.play().catch(() => undefined);
      };
      void el.play().catch(blocked);
    } catch {
      blocked();
    }
  };
  if (!ctx) {
    viaElement();
    return;
  }
  void loadOrderSound(ctx).then(async (buffer) => {
    const running = await wakeContext(ctx);
    // Звук про заказ полминуты спустя уже только путает.
    if (Date.now() - requestedAt > 30_000) return;
    if (!buffer || !running) {
      viaElement();
      return;
    }
    try {
      playBuffer(ctx, buffer, orderSoundVolume, orderSoundRepeat);
    } catch {
      viaElement();
    }
  });
}

let previewSources: AudioBufferSourceNode[] = [];

/** Остановить прослушивание в настройках (новое прослушивание гасит прежнее). */
export function stopOrderSoundPreview() {
  for (const source of previewSources) {
    try {
      source.stop();
    } catch {
      /* уже доиграл */
    }
  }
  previewSources = [];
}

/**
 * «Прослушать» в «Настройки → Звук заказа»: играет ВЫБРАННЫЙ, ещё не
 * сохранённый звук с его громкостью и повтором. Зовётся по клику — это жест,
 * контекст просыпается. Выключатель звука человека здесь не действует: он
 * нажал «Прослушать» сам. false — файл не загрузился или не декодируется.
 */
export async function previewOrderSound(input: Partial<OrderSoundSettings>): Promise<boolean> {
  const settings = sanitizeOrderSound(input);
  const ctx = ensureAudio();
  if (!ctx) return false;
  stopOrderSoundPreview();
  try {
    await ctx.resume().catch(() => undefined);
    const buffer = await fetchAudioBuffer(ctx, orderSoundSource(settings));
    stopOrderSoundPreview();
    previewSources = playBuffer(ctx, buffer, settings.volume, settings.repeat);
    return true;
  } catch {
    return false;
  }
}

/** Длительность аудиофайла в секундах (проверка своего звука перед загрузкой); null — не аудио. */
export async function audioFileDuration(file: Blob): Promise<number | null> {
  const ctx = ensureAudio();
  if (!ctx) return null;
  try {
    const buffer = await decodeAudio(ctx, await file.arrayBuffer());
    return buffer.duration;
  } catch {
    return null;
  }
}

/**
 * Короткий двойной сигнал. Именно он, а не всплывашка, заставляет поднять
 * глаза: всплывашку на macOS и Windows легко пропустить, звук — нет.
 */
export function playAlertSound() {
  if (browserNotifyMuted()) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  // На спящем контексте сигнал не пропал бы, а прозвучал позже, на первом
  // клике, — не к месту. Не проснулся — молчим.
  void wakeContext(ctx).then((running) => {
    if (running) beep(ctx);
  });
}

function beep(ctx: AudioContext) {
  try {
    const now = ctx.currentTime;
    for (const [index, freq] of [880, 1175].entries()) {
      const at = now + index * 0.16;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      // Резкий старт щёлкает — поэтому короткий подъём и плавный спад.
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.14, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.16);
    }
  } catch {
    /* звук — не повод ронять уведомление */
  }
}

/**
 * «Проверить» рядом с переключателем: тот же путь, что у настоящего заказа.
 * Возвращает false, если всплывашку показать не удалось — вызывающий покажет
 * тост, иначе человек нажал кнопку и не понял, сработало ли.
 */
/**
 * Сможет ли страница сама сыграть звук ПРЯМО СЕЙЧАС: звук разбужен касанием
 * (контекст работает или `<audio>` отперт) и не выключен. Тогда всплывашку
 * показываем беззвучной — звучит только свой звук. Нет — оставляем системный:
 * лучше «обычный» звук, чем заказ в тишине.
 */
export function pageSoundReady(): boolean {
  if (browserNotifyMuted()) return false;
  return audioContext?.state === "running" || orderAudioUnlocked;
}

export function previewBrowserNotification(): boolean {
  const silent = pageSoundReady();
  playOrderSound();
  return showBrowserNotification({
    title: "Новый заказ",
    body: "Так будет выглядеть уведомление о заказе с биржи.",
    tag: "nova-preview",
    href: "/orders",
    silent,
  });
}

// Первый снимок берём после объявления всех читателей — на верхнем уровне
// модуля `browserNotifyPermission` ещё не определена при инициализации поля.
publishState();
