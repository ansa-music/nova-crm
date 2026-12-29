/**
 * Скопировать текст: буфер обмена браузера, а если он закрыт (встроенный
 * браузер, старый телефон) — событием «copy» из выделенного поля.
 *
 * Поле кладём ВНУТРЬ открытого окна: окно держит фокус у себя, и из поля,
 * лежащего в `body`, выделение сразу уходило — `execCommand` отвечал «да»,
 * а в буфере оставалось прежнее («Скопировано» без скрипта, 29.12.2026).
 * Поэтому верим не ответу `execCommand`, а тому, что текст отдан событию.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // ниже — запасной путь
  }
  return copyByEvent(text);
}

function copyByEvent(text: string): boolean {
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const host = back?.closest("[role=dialog],[role=alertdialog]") ?? [...document.querySelectorAll("[role=dialog],[role=alertdialog]")].pop() ?? document.body;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  let given = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
    given = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    host.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    return document.execCommand("copy") && given;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", onCopy, true);
    area.remove();
    back?.focus({ preventScroll: true });
  }
}
