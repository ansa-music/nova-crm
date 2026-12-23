import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router";

/**
 * Место прокрутки `<main>` — одного на все экраны: браузер помнит только
 * прокрутку окна, а у нас листается этот блок, и сам он при переходе не
 * меняется.
 *
 * - Новый раздел открывается с начала (раньше длинная страница наследовала
 *   прокрутку прошлой и открывалась с середины).
 * - «Назад» — браузера и кнопкой в шапке стола (`state: { restoreScroll:
 *   true }`) — возвращает туда, где человек был.
 * - Сменился только `?…` (чипы, фильтры, вкладки) — прокрутку не трогаем.
 * - Стол (`/page/`) листает свою сетку, а `?row=` и `?i=` сами
 *   прокручивают к нужной строке или карточке — им место не возвращаем.
 */

/** Столько ждём, пока список догрузится до нужной высоты. */
const WAIT_MS = 2000;
/** Место нашли — столько ещё держим: контент над ним дорастает. */
const SETTLE_MS = 600;
/** Человек взялся за страницу сам — больше не двигаем. */
const USER_INPUT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
const MEMORY_LIMIT = 200;

// На модуле, а не в ref: экран загрузки размонтирует каркас вместе с <main>.
const topByKey = new Map<string, number>();
const topByAddress = new Map<string, number>();

interface Place {
  key: string;
  pathname: string;
  address: string;
  /** Место этого экрана помним и возвращаем. */
  kept: boolean;
}

function isKept(pathname: string, search: string): boolean {
  if (pathname.startsWith("/page/")) return false;
  const params = new URLSearchParams(search);
  return !params.has("row") && !params.has("i");
}

function put(map: Map<string, number>, id: string, top: number) {
  // Удалить и вставить: свежее — в конце, лишнее уходит с начала.
  map.delete(id);
  map.set(id, top);
  if (map.size <= MEMORY_LIMIT) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}

function remember(place: Place | null, top: number) {
  if (!place?.kept) return;
  put(topByKey, place.key, top);
  put(topByAddress, place.address, top);
}

function wantsRestore(state: unknown): boolean {
  return Boolean(state && typeof state === "object" && (state as { restoreScroll?: unknown }).restoreScroll === true);
}

/** Держать прокрутку на `target`, пока страница догружается. Возвращает отмену (без `onEnd`). */
function holdScroll(main: HTMLElement, target: number, onEnd: () => void): () => void {
  let raf = 0;
  let deadline = performance.now() + WAIT_MS;
  let reached = false;

  function stop() {
    window.cancelAnimationFrame(raf);
    for (const type of USER_INPUT) window.removeEventListener(type, finish, { capture: true });
  }
  function finish() {
    stop();
    onEnd();
  }
  function step() {
    if (Math.abs(main.scrollTop - target) > 1) main.scrollTop = target;
    const now = performance.now();
    if (!reached && Math.abs(main.scrollTop - target) <= 1) {
      reached = true;
      deadline = now + SETTLE_MS;
    }
    if (now >= deadline) finish();
    else raf = window.requestAnimationFrame(step);
  }

  for (const type of USER_INPUT) window.addEventListener(type, finish, { capture: true, passive: true });
  step();
  return stop;
}

export function useMainScroll(mainRef: RefObject<HTMLElement | null>): void {
  const location = useLocation();
  const navigationType = useNavigationType();
  const placeRef = useRef<Place | null>(null);
  const topRef = useRef(0);
  /** Идёт возврат на место — прокрутку, которую он вызывает, не запоминаем. */
  const holdRef = useRef<(() => void) | null>(null);

  // Layout-эффект: до отрисовки (без мигания) и до события scroll — новая
  // страница короче, браузер сам обрезает прокрутку, и это обрезанное
  // значение не должно записаться прошлому адресу.
  useLayoutEffect(() => {
    const previous = placeRef.current;
    const place: Place = {
      key: location.key,
      pathname: location.pathname,
      address: `${location.pathname}${location.search}`,
      kept: isKept(location.pathname, location.search),
    };
    placeRef.current = place;
    const main = mainRef.current;
    if (!main) return;

    if (previous?.pathname === place.pathname) {
      // Тот же экран с другим `?…`: стоим где стояли, но уже под новым адресом.
      if (!holdRef.current) remember(place, topRef.current);
      return;
    }

    holdRef.current?.();
    holdRef.current = null;
    const back = navigationType === "POP" || wantsRestore(location.state);
    const target = back && place.kept ? (topByKey.get(place.key) ?? topByAddress.get(place.address) ?? 0) : 0;
    if (target > 0) {
      holdRef.current = holdScroll(main, target, () => {
        holdRef.current = null;
        topRef.current = main.scrollTop;
        remember(placeRef.current, topRef.current);
      });
      return;
    }
    main.scrollTop = 0;
    topRef.current = 0;
    remember(place, 0);
  }, [location, navigationType, mainRef]);

  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    function onScroll() {
      if (!main || holdRef.current) return;
      topRef.current = main.scrollTop;
      remember(placeRef.current, topRef.current);
    }
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => main.removeEventListener("scroll", onScroll);
  }, [mainRef]);

  useEffect(
    () => () => {
      holdRef.current?.();
      holdRef.current = null;
    },
    []
  );
}
