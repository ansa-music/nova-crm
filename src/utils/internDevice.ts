/**
 * Метка устройства «здесь входил стажёр» («Стажёры», 14.11.2026). Стажёр не
 * участник компании: пришедший на главную без компании попадает в свой
 * кабинет `/intern`, а не на заявку в компанию. Отдельный крошечный модуль —
 * каркас приложения не тянет за ним сервис стажёров.
 */
export const INTERN_DEVICE_KEY = "nova:intern-device";

export function markInternDevice() {
  try {
    window.localStorage.setItem(INTERN_DEVICE_KEY, "1");
  } catch {
    /* приватный режим — не страшно */
  }
}

/** Стажёра взяли в команду — дальше он обычный участник, кабинет не нужен. */
export function clearInternDevice() {
  try {
    window.localStorage.removeItem(INTERN_DEVICE_KEY);
  } catch {
    /* не страшно */
  }
}

export function isInternDevice(): boolean {
  try {
    return window.localStorage.getItem(INTERN_DEVICE_KEY) === "1";
  } catch {
    return false;
  }
}
