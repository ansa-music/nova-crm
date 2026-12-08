import { useEffect } from "react";
import { useUiStore } from "@/store/uiStore";
import { useUiBeta } from "@/config/uiBeta";

/** Always navy. Light/cream is not a site look — chrome stays dark. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const uiSkin = useUiStore((s) => s.uiSkin);
  // «Новый вид (бета)» сильнее Signature: при нём атрибута Signature нет, и
  // её правила (скрытые дубли кнопок, свои заголовки) бете не мешают.
  const beta = useUiBeta();

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  }, []);

  // NOVA Signature — личный выбор: атрибут на <html>, токены под ним в index.css.
  // У «классики» атрибута нет вовсе — страница байт в байт прежняя.
  useEffect(() => {
    const root = document.documentElement;
    if (uiSkin === "signature" && !beta) root.dataset.ui = "signature";
    else delete root.dataset.ui;
  }, [uiSkin, beta]);

  return <>{children}</>;
}
