/**
 * Новый вид и его тема — выбор ОДНОГО человека на ОДНОМ устройстве
 * (localStorage). С 10.12.2026 новый вид — ЕДИНСТВЕННЫЙ (просьба владельца:
 * «убери старые темы — оставь только новые»): `isUiBeta()` всегда true,
 * выключателя нет, старая метка `nova:ui-beta = "0"` игнорируется. CSS темы
 * висит на `html[data-ui-beta]` / `html[data-ui-theme]`.
 *
 * Тема: "strict" (по умолчанию) — тёмная «Строгая» (на <html> класс `.dark`);
 * "live" — светлая «Живая» (без `.dark`, чтобы `dark:`-утилиты и Radix брали
 * светлые цвета). `themeChosen` — человек хоть раз выбирал тему (иначе
 * показываем намёк, что есть «Живая»).
 */
import { useSyncExternalStore } from "react";

export type UiTheme = "strict" | "live";

const THEME_KEY = "nova:ui-theme";

const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* приватный режим — живём без памяти */
  }
}

/**
 * Шрифты «Живой» (Onest — текст, Unbounded — заголовки) качаются ТОЛЬКО тем,
 * у кого она включена: остальным сайт не тянет лишние ~100 КБ. Один <link> на
 * вкладку; до загрузки «Живая» рисуется запасным шрифтом (display=swap).
 */
const LIVE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Unbounded:wght@500;700&display=swap";

function ensureLiveFonts(): void {
  if (document.getElementById("nova-live-fonts")) return;
  const link = document.createElement("link");
  link.id = "nova-live-fonts";
  link.rel = "stylesheet";
  link.href = LIVE_FONTS_HREF;
  document.head.appendChild(link);
}

/** Цвет полосы браузера/PWA под фон темы (Строгая — глубокий сине-фиолетовый, Живая — тёплый светлый). */
const THEME_COLORS: Record<UiTheme, string> = { strict: "#090a12", live: "#fbf5ee" };

function applyToRoot(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const theme = uiTheme();
  root.setAttribute("data-ui-beta", "");
  root.setAttribute("data-ui-theme", theme);
  // `.dark` строго по теме: shadcn/Radix-компоненты, `dark:`-утилиты и графики
  // берут цвета по классу. Прежде он стоял всегда, и «Живая» жила с ним.
  root.classList.toggle("dark", theme === "strict");
  root.style.colorScheme = theme === "strict" ? "dark" : "light";
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta && meta.getAttribute("content") !== THEME_COLORS[theme]) meta.setAttribute("content", THEME_COLORS[theme]);
  if (theme === "live") ensureLiveFonts();
}

function emit(): void {
  applyToRoot();
  for (const l of listeners) l();
}

/** С 10.12.2026 новый вид — единственный: всегда true (старое `nova:ui-beta = "0"` не читаем). */
export function isUiBeta(): boolean {
  return true;
}

export function uiTheme(): UiTheme {
  return read(THEME_KEY) === "live" ? "live" : "strict";
}

export function uiThemeChosen(): boolean {
  return read(THEME_KEY) !== null;
}

export function setUiTheme(theme: UiTheme): void {
  write(THEME_KEY, theme);
  emit();
}

/** Строгая ↔ Живая одним нажатием (палитра, кнопка на экране). */
export function toggleUiTheme(): void {
  setUiTheme(uiTheme() === "live" ? "strict" : "live");
}

/** Человек закрыл намёк «есть ещё яркая тема», не выбирая её. */
export function dismissThemeHint(): void {
  if (!uiThemeChosen()) write(THEME_KEY, "strict");
  emit();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY) emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** Новый вид включён всегда; хук оставлен, чтобы не трогать десятки вызовов. */
export function useUiBeta(): boolean {
  return true;
}

export function useUiTheme(): { theme: UiTheme; chosen: boolean } {
  const theme = useSyncExternalStore(subscribe, uiTheme, () => "strict" as UiTheme);
  const chosen = useSyncExternalStore(subscribe, uiThemeChosen, () => true);
  return { theme, chosen };
}

// Атрибуты на <html> — сразу при загрузке модуля, до первого рендера.
applyToRoot();
