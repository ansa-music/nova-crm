import { useEffect } from "react";

/**
 * Темы — только «Строгая» (тёмная) и «Живая» (светлая), с 10.12.2026.
 * Класс `.dark`, `color-scheme` и атрибуты `data-ui-beta`/`data-ui-theme`
 * ставит `config/uiBeta.ts` (и скрипт в index.html до первой отрисовки).
 * Здесь только снимаем атрибут прежнего вида NOVA Signature: его CSS больше
 * включаться не должен (`uiStore.uiSkin` остаётся в памяти устройства, но не
 * читается).
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    delete document.documentElement.dataset.ui;
  }, []);

  return <>{children}</>;
}
