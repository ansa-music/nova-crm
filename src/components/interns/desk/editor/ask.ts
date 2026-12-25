import { confirmDialog, type ConfirmDialogOptions } from "@/utils/appDialog";

/** Вопрос поверх окна. Ответили «нет» — курсор возвращается туда, где печатали. */
export async function askInPlace(options: ConfirmDialogOptions, fallback?: HTMLElement | null): Promise<boolean> {
  const el = document.activeElement;
  const field = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el : null;
  const caret = field ? [field.selectionStart, field.selectionEnd] : null;
  const ok = await confirmDialog(options);
  if (!ok) {
    // Окно вопроса закрывается позже ответа и само отдаёт фокус странице — ждём его.
    window.setTimeout(() => {
      if (!(el instanceof HTMLElement) || !el.isConnected || el === document.body) return fallback?.focus();
      el.focus({ preventScroll: true });
      if (field && caret && caret[0] !== null) field.setSelectionRange(caret[0], caret[1]);
    }, 60);
  }
  return ok;
}
