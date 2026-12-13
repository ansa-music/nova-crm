import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useNotifications } from "@/hooks/useNotifications";
import {
  NOTIFY_OPEN_EVENT,
  ORDER_SOUND_BLOCKED_EVENT,
  pageSoundReady,
  playAlertSound,
  playOrderSound,
  primeAlertSoundOnFirstInteraction,
  showBrowserNotification,
  watchBrowserNotifyPermission,
} from "@/utils/browserNotify";
import { pickFreshNotifications } from "@/utils/freshNotifications";
import { useUiStore } from "@/store/uiStore";
import { isAssignedOrderNotification, orderPopupOf, showOrderPopup } from "@/components/orders/OrderPopup";
import type { Notification } from "@/types";

/**
 * Мост «пришло уведомление → человек это заметил»: звук, всплывашка браузера,
 * когда вкладка не на виду, и тост, когда на виду.
 *
 * Живёт в `AppLayout`, а не в колокольчике: колокольчик снимается в
 * полноэкранном режиме таблицы — ровно там, где технарь и сидит, когда
 * приходит новый заказ.
 */

const SEEN_KEY = "nova:notify-announced";
const SEEN_LIMIT = 200;
/** Сколько после входа считаем приходящие уведомления «прошлыми» (без звука и окна). */
const ENTRY_SETTLE_MS = 8_000;

function loadSeen(): Set<string> {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveSeen(seen: Set<string>) {
  try {
    // Держим хвост: вкладку не перезагружают неделями, а список рос бы вечно.
    const list = Array.from(seen).slice(-SEEN_LIMIT);
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(list));
  } catch {
    /* приватный режим — переживём без памяти между перезагрузками */
  }
}

export function useNotificationAlerts() {
  const { activeWorkspaceId } = useWorkspace();
  const { profile } = useAuth();
  const uid = profile?.uid ?? null;
  const { notifications, fromCache } = useNotifications(activeWorkspaceId, uid);
  const navigate = useNavigate();

  /**
   * Что уже показывали. Первый снимок подписки приходит пустым, а следом —
   * со всеми старыми уведомлениями сразу: поэтому «новое» определяется по
   * времени создания, а не по «это первый вызов эффекта» (см. урок в
   * CLAUDE.md). Иначе при каждом входе всплывало бы по тридцать штук.
   */
  const seenRef = useRef<Set<string> | null>(null);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    // Смена аккаунта/workspace — своя история показов.
    seenRef.current = loadSeen();
    startedAtRef.current = Date.now();
  }, [activeWorkspaceId, uid]);

  useEffect(() => {
    primeAlertSoundOnFirstInteraction();
    watchBrowserNotifyPermission();
    // Браузер заглушил звук заказа (по странице ещё не кликали) — говорим об
    // этом и даём включить одним нажатием: нажатие и есть нужный жест.
    const onBlocked = () =>
      toast("Звук заказа заглушён браузером", {
        id: "nova-order-sound-blocked",
        description: "Браузер не играет звук, пока по странице не кликнули. Нажмите — и звук заработает.",
        duration: 30_000,
        action: { label: "Включить звук", onClick: () => playOrderSound() },
      });
    window.addEventListener(ORDER_SOUND_BLOCKED_EVENT, onBlocked);
    return () => window.removeEventListener(ORDER_SOUND_BLOCKED_EVENT, onBlocked);
  }, []);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const href = (event as CustomEvent<string>).detail;
      if (typeof href === "string" && href.startsWith("/")) navigate(href);
    };
    window.addEventListener(NOTIFY_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(NOTIFY_OPEN_EVENT, onOpen);
  }, [navigate]);

  useEffect(() => {
    if (!activeWorkspaceId || !uid) return;
    // Снимок уведомлений Supabase с этого устройства — только для отрисовки:
    // «непрочитанное» в нём могли уже прочитать на телефоне, и звук с
    // всплывашкой по нему были бы ложными. Ждём ответа сервера (он придёт
    // следом и покажет настоящее новое). Одно уведомление из двух источников
    // (Supabase и хвост Firestore) склеено по id ещё в сервисе, а `seen`
    // держит id — показ один.
    if (fromCache) return;
    markDeliveredDesks(notifications);
    const seen = seenRef.current ?? loadSeen();
    seenRef.current = seen;
    // Вход на сайт: всё, что приехало в первые секунды, — прошлое (просьба
    // Nurba 12.10.2026: «при входе приходят уведомления от уже выданных
    // заказов»). Запас на расхождение часов (`CLOCK_SKEW_MS`) пропускал сюда
    // уведомления двухминутной давности — а заказ за это время уже забрали.
    // Такие помечаем показанными молча: они остаются в колокольчике, но ни
    // звука, ни окна. Настоящее новое придёт следующим снимком.
    if (Date.now() - startedAtRef.current < ENTRY_SETTLE_MS) {
      let marked = false;
      for (const n of notifications) {
        if (n.read || seen.has(n.id)) continue;
        seen.add(n.id);
        marked = true;
      }
      if (marked) saveSeen(seen);
      return;
    }
    const fresh = pickFreshNotifications(notifications, seen, startedAtRef.current);
    if (fresh.length === 0) return;
    for (const n of fresh) seen.add(n.id);
    saveSeen(seen);
    // Сначала звук — один на пачку, даже если заказов приехало три. Про
    // заказ — свой звук (файл Nurba), остальное — короткий сигнал.
    // Готов ли свой звук — смотрим ДО запуска: от этого зависит, будет ли
    // всплывашка беззвучной (звучит только свой) или с системным звуком.
    const silent = pageSoundReady();
    if (fresh.some(isOrderNotification)) playOrderSound();
    else playAlertSound();
    for (const n of fresh.slice(0, 3)) announce(n, navigate, silent);
  }, [notifications, fromCache, activeWorkspaceId, uid, navigate]);
}

const DESK_MARKED_KEY = "nova:desk-order-marked";

/**
 * Заказ в стол кладёт база — в том числе пока технарь был не на сайте. Зелёную
 * метку «Мой стол» поэтому ставим по непрочитанному «Вам выдан заказ» со
 * ссылкой на стол; по разу на уведомление (память на браузере), гасит её сам
 * стол, когда его откроют.
 */
function markDeliveredDesks(notifications: Notification[]) {
  const delivered = notifications.filter((n) => !n.read && n.pageId && isAssignedOrderNotification(n));
  if (delivered.length === 0) return;
  try {
    const marked = new Set(JSON.parse(localStorage.getItem(DESK_MARKED_KEY) ?? "[]") as string[]);
    const fresh = delivered.filter((n) => !marked.has(n.id));
    if (fresh.length === 0) return;
    for (const n of fresh) {
      marked.add(n.id);
      useUiStore.getState().markDeskAlert(n.pageId!);
    }
    localStorage.setItem(DESK_MARKED_KEY, JSON.stringify(Array.from(marked).slice(-SEEN_LIMIT)));
  } catch {
    /* приватный режим — окно и звук всё равно сработают */
  }
}

/** Уведомление про заказ: всё, что ведёт на «Заказы» (новый, «открыт всем», отклик, выдача). */
function isOrderNotification(n: Notification): boolean {
  if (n.kind === "lead-assigned" || isAssignedOrderNotification(n)) return true;
  return typeof n.href === "string" && n.href.startsWith("/orders");
}

function hrefOf(n: Notification): string | null {
  if (typeof n.href === "string" && n.href.startsWith("/")) return n.href;
  if (typeof n.pageId === "string" && n.pageId) return `/page/${n.pageId}`;
  return null;
}

function announce(n: Notification, navigate: (to: string) => void, silent: boolean) {
  const href = hrefOf(n);
  // Вкладка на виду — всплывашка поверх неё выглядит как сбой; там свой тост.
  // `hasFocus` важен отдельно от `visibilityState`: окно браузера может быть
  // открыто на втором мониторе и формально «видимо», а человек — в другом окне.
  const hidden = document.visibilityState !== "visible" || !document.hasFocus();
  const shown = hidden && showBrowserNotification({ title: n.title, body: n.body, tag: n.id, href, silent });
  // Заказ (выдан вам / новый на бирже) — окном поверх любого экрана с кнопкой
  // «Перейти к заказу» (OrderPopupHost). Одно уведомление — один показ
  // (просьба Nurba 12.10.2026):
  // - сайт свёрнут и браузер показал свою всплывашку — окна на сайте уже нет;
  // - человек смотрит на «Заказы» — новый заказ он видит в списке, окно про
  //   него лишнее (звук уже был); «выдан вам» показываем и там.
  const popup = orderPopupOf(n);
  if (popup) {
    if (shown) return;
    const onOrders = !hidden && window.location.pathname.startsWith("/orders");
    if (onOrders && !popup.assigned) return;
    showOrderPopup(popup);
    return;
  }
  if (shown) return;
  toast(n.title, {
    description: n.body,
    duration: n.priority === "normal" ? 6000 : 12000,
    action: href ? { label: "Открыть", onClick: () => navigate(href) } : undefined,
  });
}
