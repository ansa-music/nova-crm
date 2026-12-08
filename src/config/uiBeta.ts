/**
 * «Новый вид (бета)» и его тема — выключатели ОДНОГО человека на ОДНОМ
 * устройстве (localStorage). Пока бета выключена, сайт выглядит как раньше:
 * всё новое оформление рисуется только при `useUiBeta() === true`, а CSS новой
 * темы висит на `html[data-ui-beta]` / `html[data-ui-theme]`.
 *
 * Тема: "strict" (по умолчанию) — тёмная плоская; "live" — яркая «живая».
 * `themeChosen` — человек хоть раз выбирал тему (иначе показываем намёк,
 * что есть «Живая»).
 */
import { useSyncExternalStore } from "react";

export type UiTheme = "strict" | "live";

const BETA_KEY = "nova:ui-beta";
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

function applyToRoot(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (isUiBeta()) {
    const theme = uiTheme();
    root.setAttribute("data-ui-beta", "");
    root.setAttribute("data-ui-theme", theme);
    if (theme === "live") ensureLiveFonts();
  } else {
    root.removeAttribute("data-ui-beta");
    root.removeAttribute("data-ui-theme");
  }
}

function emit(): void {
  applyToRoot();
  for (const l of listeners) l();
}

/** С 08.12.2026 новый вид — по умолчанию (просьба Nurba): выключен только у того, кто выключил сам. */
export function isUiBeta(): boolean {
  return read(BETA_KEY) !== "0";
}

export function setUiBeta(on: boolean): void {
  write(BETA_KEY, on ? "1" : "0");
  emit();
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

/** Человек закрыл намёк «есть ещё яркая тема», не выбирая её. */
export function dismissThemeHint(): void {
  if (!uiThemeChosen()) write(THEME_KEY, "strict");
  emit();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === BETA_KEY || e.key === THEME_KEY) emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function useUiBeta(): boolean {
  return useSyncExternalStore(subscribe, isUiBeta, () => true);
}

export function useUiTheme(): { theme: UiTheme; chosen: boolean } {
  const theme = useSyncExternalStore(subscribe, uiTheme, () => "strict" as UiTheme);
  const chosen = useSyncExternalStore(subscribe, uiThemeChosen, () => true);
  return { theme, chosen };
}

// Атрибуты на <html> — сразу при загрузке модуля, до первого рендера.
applyToRoot();
