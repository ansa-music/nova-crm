import { useRef } from "react";
import type { OutsideInteraction } from "@/components/ui/dialog";
import { confirmDialog } from "@/utils/appDialog";

/** Форма отличается от начальной. Пустое поле, null и его отсутствие — одно и то же. */
export function formChanged<T extends object>(form: T, initial: T): boolean {
  const keys = Object.keys({ ...initial, ...form }) as Array<keyof T>;
  return keys.some((key) => (form[key] ?? "") !== (initial[key] ?? ""));
}

/**
 * Заполненная форма не пропадает от случайного касания мимо окна, а Esc (и
 * «Назад» на Android) сначала спрашивает. Нетронутая закрывается как обычно;
 * крестик и «Отмена» — прямой выход, их хук не трогает.
 *
 * Результат раскладывается в DialogContent / SheetContent. Закрытие после
 * удачной записи через хук НЕ пускать: спрашивать там не о чем.
 *
 * `saving` — запись идёт: Esc просто молчит. Иначе форма закрылась бы сама, а
 * вопрос про неё остался бы на экране.
 */
export function useDirtyClose(dirty: boolean, close: () => void, saving = false) {
  // Ответ приходит позже нажатия — закрываем тем, что актуально к этому времени.
  const closeRef = useRef(close);
  closeRef.current = close;

  function onInteractOutside(e: OutsideInteraction) {
    if (!dirty) return;
    // «Перейти к заказу» уводит с экрана — держать форму над новой страницей незачем.
    if (e.target instanceof Element && e.target.closest("[data-closes-dialog]")) return;
    e.preventDefault();
  }

  function onEscapeKeyDown(e: KeyboardEvent) {
    if (!dirty || e.defaultPrevented) return;
    e.preventDefault();
    if (saving) return;
    const field = document.activeElement;
    void confirmDialog({
      title: "Закрыть?",
      description: "Введённое не сохранится.",
      confirmLabel: "Закрыть",
      cancelLabel: "Остаться",
      destructive: true,
    }).then((ok) => {
      if (ok) {
        closeRef.current();
        return;
      }
      // Radix после вопроса оставляет фокус на странице, и набор уходил бы в
      // таблицу под формой. На таче не возвращаем — выскочила бы клавиатура.
      if (window.matchMedia("(pointer: coarse)").matches) return;
      window.setTimeout(() => {
        if (field instanceof HTMLElement && field.isConnected) field.focus({ preventScroll: true });
      }, 60);
    });
  }

  return { onInteractOutside, onEscapeKeyDown };
}
