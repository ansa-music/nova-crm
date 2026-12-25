import { useEffect } from "react";
import { toast } from "sonner";
import { currentEntry, latestEntry } from "@/utils/siteVersion";
import { userIsBusy } from "@/utils/userIsBusy";

/**
 * Новая версия сайта в кабинете стажёра: каркас с `useAppUpdateCheck` сюда не
 * доходит, а вкладку с игрой не закрывают днями.
 *
 * Обновляем сами, только когда человек на карте и ничего не делает: вернулся на
 * вкладку после отлучки или две минуты её не трогал. Открыт уровень — там
 * может идти тест, а ответы нигде не хранятся: предлагаем кнопкой.
 */

const CHECK_EVERY_MS = 10 * 60_000;
const MIN_GAP_MS = 30_000;
const AWAY_MS = 60_000;
const IDLE_MS = 2 * 60_000;
const TRIED_KEY = "nova:intern-update-for";
const TOAST_ID = "nova-intern-update";

/** Ради этой версии уже перезагружались: хостинг ещё отдаёт старую страницу — по кругу не ходим. */
function alreadyTried(entry: string): boolean {
  try {
    if (window.sessionStorage.getItem(TRIED_KEY) === entry) return true;
    window.sessionStorage.setItem(TRIED_KEY, entry);
    return false;
  } catch {
    return true;
  }
}

export function useInternAppUpdate() {
  useEffect(() => {
    const loaded = currentEntry();
    if (!loaded) return;
    let gone = false;
    let lastCheck = 0;
    let lastInput = Date.now();
    let next: string | null = null;
    let offered: string | null = null;

    const calm = (ms: number) => document.visibilityState === "visible" && Date.now() - lastInput >= ms && !userIsBusy() && !document.querySelector("[data-ig-scroll]");
    const settle = (ms: number) => {
      if (gone || !next) return;
      if (calm(ms)) {
        if (!alreadyTried(next)) window.location.reload();
      } else if (offered !== next && document.visibilityState === "visible") {
        offered = next;
        toast("Вышла новая версия игры", { id: TOAST_ID, duration: 20_000, action: { label: "Обновить", onClick: () => window.location.reload() } });
      }
    };
    const check = async (quiet: number) => {
      if (Date.now() - lastCheck >= MIN_GAP_MS) {
        lastCheck = Date.now();
        try {
          const latest = await latestEntry();
          next = latest && latest !== loaded ? latest : null;
        } catch {
          /* нет сети — проверим в следующий раз */
        }
      }
      settle(quiet);
    };

    const onInput = () => {
      lastInput = Date.now();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const type of events) window.addEventListener(type, onInput, { capture: true, passive: true });
    const onVisibility = () => {
      if (document.visibilityState === "visible") void check(AWAY_MS);
    };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => document.visibilityState === "visible" && void check(IDLE_MS), CHECK_EVERY_MS);
    return () => {
      gone = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const type of events) window.removeEventListener(type, onInput, { capture: true });
    };
  }, []);
}
