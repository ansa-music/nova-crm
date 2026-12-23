/**
 * Человек сейчас что-то вводит или у него открыто окно — страницу из-под рук
 * не выдёргиваем: ни перезагрузкой, ни переходом, ни фоновой загрузкой.
 */
export function userIsBusy(): boolean {
  const el = document.activeElement as HTMLElement | null;
  const typing =
    Boolean(el) && (el!.tagName === "INPUT" || el!.tagName === "TEXTAREA" || el!.tagName === "SELECT" || el!.isContentEditable);
  return typing || Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
}
