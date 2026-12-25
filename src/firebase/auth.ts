import {
  EmailAuthProvider,
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  getRedirectResult,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from "firebase/auth";
import { auth, clearFirestoreCache, markFirestoreCacheForWipe } from "@/firebase/firebase";

const GOOGLE_REDIRECT_FLAG = "nova-crm:google-redirect";
const REDIRECT_FLAG_MAX_AGE_MS = 10 * 60 * 1000;
const REDIRECT_RESULT_TIMEOUT_MS = 20000;

function requireAuth() {
  if (!auth) throw new Error("Firebase не настроен: заполните .env.local");
  return auth;
}

function authErrorCode(error: unknown): string | undefined {
  return (error as { code?: string })?.code;
}

/** iOS/Android, coarse pointer, or a small viewport — popups get killed there. */
export function shouldUseRedirectSignIn(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const small = window.matchMedia("(max-width: 900px)").matches;
  return isIOS || isAndroid || coarse || small;
}

function googleProvider() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

export function isIgnorableGoogleAuthError(error: unknown): boolean {
  const code = authErrorCode(error);
  return (
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request" ||
    code === "auth/redirect-cancelled-by-user" ||
    code === "auth/redirect-operation-pending" ||
    code === "auth/no-auth-event"
  );
}

function writeRedirectFlag() {
  const payload = String(Date.now());
  try {
    sessionStorage.setItem(GOOGLE_REDIRECT_FLAG, payload);
  } catch {
    /* private mode */
  }
  try {
    localStorage.setItem(GOOGLE_REDIRECT_FLAG, payload);
  } catch {
    /* private mode */
  }
}

function clearRedirectFlag() {
  try {
    sessionStorage.removeItem(GOOGLE_REDIRECT_FLAG);
  } catch {
    /* ignore */
  }
  try {
    localStorage.removeItem(GOOGLE_REDIRECT_FLAG);
  } catch {
    /* ignore */
  }
}

function flagLooksPending(raw: string | null): boolean {
  if (!raw) return false;
  const ts = Number(raw);
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts < REDIRECT_FLAG_MAX_AGE_MS;
}

export function wasGoogleRedirectPending(): boolean {
  try {
    if (flagLooksPending(sessionStorage.getItem(GOOGLE_REDIRECT_FLAG))) return true;
  } catch {
    /* ignore */
  }
  try {
    if (flagLooksPending(localStorage.getItem(GOOGLE_REDIRECT_FLAG))) return true;
  } catch {
    /* ignore */
  }
  try {
    return Object.keys(sessionStorage).some((key) => key.includes("pendingRedirect"));
  } catch {
    return false;
  }
}

/**
 * iOS/Android: signInWithRedirect against the firebaseapp.com authDomain
 * from firebase config (standard Firebase). Never switch authDomain to the
 * Hosting web.app hostname — Google's authorized redirect is only
 * https://nurba-6e70d.firebaseapp.com/__/auth/handler.
 * index.html bounces *.web.app → *.firebaseapp.com so the page origin
 * matches that handler (fixes iPhone redirect that never returns a session).
 */
export async function signInWithGoogle() {
  const authInstance = requireAuth();
  if (shouldUseRedirectSignIn()) {
    writeRedirectFlag();
    try {
      await signInWithRedirect(authInstance, googleProvider(), browserPopupRedirectResolver);
      return null;
    } catch (error) {
      clearRedirectFlag();
      throw error;
    }
  }
  const result = await signInWithPopup(authInstance, googleProvider(), browserPopupRedirectResolver);
  return result.user;
}

let redirectResultPromise: Promise<User | null> | null = null;
let lastGoogleRedirectError: unknown = null;

export function getGoogleRedirectError(): unknown {
  return lastGoogleRedirectError;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(Object.assign(new Error("redirect-timeout"), { code: "auth/network-request-failed" }));
    }, ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Completes a mobile Google redirect. Never throws: a hung/failed
 * getRedirectResult must not block the email+password form.
 */
export function completeGoogleRedirectIfNeeded(): Promise<User | null> {
  if (!auth) return Promise.resolve(null);
  if (!redirectResultPromise) {
    redirectResultPromise = (async () => {
      lastGoogleRedirectError = null;
      try {
        const result = await withTimeout(
          getRedirectResult(auth, browserPopupRedirectResolver),
          REDIRECT_RESULT_TIMEOUT_MS
        );
        return result?.user ?? null;
      } catch (error: unknown) {
        if (!isIgnorableGoogleAuthError(error)) {
          lastGoogleRedirectError = error;
          console.error("getRedirectResult failed:", error);
        }
        return null;
      } finally {
        clearRedirectFlag();
      }
    })();
  }
  return redirectResultPromise;
}

async function waitBriefly(ms: number) {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function signUpWithEmail(email: string, password: string, name: string) {
  const authInstance = requireAuth();
  try {
    await authInstance.authStateReady();
  } catch {
    /* continue */
  }
  const credential = await createUserWithEmailAndPassword(authInstance, email.trim(), password);
  await updateProfile(credential.user, { displayName: name });
  return credential.user;
}

export async function signInWithEmail(email: string, password: string) {
  const authInstance = requireAuth();
  try {
    await authInstance.authStateReady();
  } catch {
    /* continue */
  }
  const trimmed = email.trim();
  try {
    const credential = await signInWithEmailAndPassword(authInstance, trimmed, password);
    return credential.user;
  } catch (error) {
    const code = authErrorCode(error);
    if (code === "auth/redirect-operation-pending" || code === "auth/cancelled-popup-request") {
      await waitBriefly(600);
      const credential = await signInWithEmailAndPassword(authInstance, trimmed, password);
      return credential.user;
    }
    throw error;
  }
}

/** Explicit user logout only. Never call this from a Firestore permission error. */
export async function signOutUser() {
  // Кабинет стажёра — у него свой вход, на лендинге компании ему делать нечего.
  const home = /^\/intern\/?$/.test(window.location.pathname) ? "/intern" : "/";
  clearRedirectFlag();
  // Метка «стереть кэш» — ДО выхода: реакция приложения на выход может
  // увести страницу раньше, чем мы дойдём до следующих строк.
  markFirestoreCacheForWipe();
  await signOut(requireAuth());
  // Кэш Firestore теперь на диске (firebase.ts) — стираем, иначе следующий
  // человек в этом браузере сначала видел бы снимки вышедшего.
  await clearFirestoreCache();
  // Начать с чистой страницы: кэш Firestore и
  // кэши на модулях (столы дашборда, сводки ОС, leaderboard) принадлежат
  // вышедшему. Следующий, кто войдёт в этой же вкладке, иначе сначала получал
  // бы его снимки — заказы, выданные «ему», строки его столов.
  window.location.replace(home);
}

export function subscribeToAuthChanges(callback: (user: User | null) => void) {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function updateUserProfile(displayName: string, photoURL?: string) {
  const current = requireAuth().currentUser;
  if (!current) return;
  await updateProfile(current, { displayName, photoURL });
}

/** Есть ли у аккаунта вход по паролю (а не только Google). */
export function hasPasswordSignIn(): boolean {
  const current = auth?.currentUser;
  return Boolean(current?.providerData.some((p) => p.providerId === "password"));
}

/**
 * Смена пароля, которая правда работает. Firebase меняет пароль только после
 * НЕДАВНЕГО входа (`auth/requires-recent-login`) — раньше кнопка просто
 * падала этой ошибкой у всех, кто вошёл не сегодня. Поэтому сначала
 * подтверждаем личность: текущим паролем, а у аккаунта «только Google» —
 * окном Google, и тогда пароль ДОБАВЛЯЕТСЯ к аккаунту (`linkWithCredential`),
 * чтобы можно было входить и по почте.
 */
export async function changeUserPassword(input: { currentPassword?: string; newPassword: string }) {
  const authInstance = requireAuth();
  const current = authInstance.currentUser;
  if (!current || !current.email) throw new Error("Не удалось определить текущего пользователя");
  if (hasPasswordSignIn()) {
    if (!input.currentPassword) throw Object.assign(new Error("Введите текущий пароль"), { code: "auth/missing-password" });
    await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email, input.currentPassword));
    await updatePassword(current, input.newPassword);
    return;
  }
  // Только Google: подтверждаем Google и добавляем вход по паролю.
  await reauthenticateWithPopup(current, googleProvider(), browserPopupRedirectResolver);
  await linkWithCredential(current, EmailAuthProvider.credential(current.email, input.newPassword));
}

/** Письмо со ссылкой сброса пароля (и для входа, и когда текущий пароль забыт). */
export async function sendResetPasswordEmail(email: string) {
  const trimmed = email.trim();
  if (!trimmed) throw Object.assign(new Error("Введите email"), { code: "auth/missing-email" });
  await sendPasswordResetEmail(requireAuth(), trimmed);
}
