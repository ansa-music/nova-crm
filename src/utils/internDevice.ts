/**
 * Метка устройства «здесь входил стажёр» («Стажёры», 14.11.2026). Стажёр не
 * участник компании: пришедший на главную без компании попадает в свой
 * кабинет `/intern`, а не на заявку в компанию. Главный ответ теперь даёт база
 * (`internGate.ts`), метка — запасной: база молчит, а устройство стажёра.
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

/** Код из `/intern?code=…` — кладёт кабинет стажёра, чтобы код пережил вход. */
export const INTERN_CODE_KEY = "nova:intern-code";
const INTERN_CODE_SENT_KEY = "nova:intern-code-sent";

/**
 * Код, с которым человек пришёл, но до кабинета ещё не дошёл: он сильнее
 * остальных намерений (заявка, своя компания). Уводим по нему ОДИН раз —
 * неверный код иначе запер бы в кабинете обычного человека.
 */
export function pendingInternCode(): string {
  try {
    const code = window.sessionStorage.getItem(INTERN_CODE_KEY) ?? "";
    return code === window.sessionStorage.getItem(INTERN_CODE_SENT_KEY) ? "" : code;
  } catch {
    return "";
  }
}

export function rememberInternCodeSent(code: string) {
  try {
    window.sessionStorage.setItem(INTERN_CODE_SENT_KEY, code);
  } catch {
    /* не страшно */
  }
}
