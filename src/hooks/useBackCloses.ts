import { useEffect, useRef } from "react";

/** Типа CloseWatcher в TypeScript ещё нет — описываем только то, что зовём. */
interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy(): void;
}

/**
 * Только телефон и планшет в браузере с CloseWatcher (Chrome на Android).
 * На компьютере с мышью «Назад» — кнопка браузера, её не трогаем; на iPhone и
 * в Firefox такого API нет — там всё как раньше.
 */
function createWatcher(): CloseWatcherLike | null {
  if (!window.matchMedia("(pointer: coarse)").matches) return null;
  const Watcher = (window as unknown as { CloseWatcher?: new () => CloseWatcherLike }).CloseWatcher;
  return Watcher ? new Watcher() : null;
}

interface BackLayer {
  back: () => void;
}

/**
 * Открытые окна, верхнее — последним. Наблюдатель один на все: несколько
 * наблюдателей, созданных без касания между ними, браузер складывает в одну
 * группу и закрывает одним «Назад» — вместе с вопросом закрылась бы и форма.
 */
const layers: BackLayer[] = [];
let watcher: CloseWatcherLike | null = null;

function syncWatcher() {
  if (layers.length === 0) {
    watcher?.destroy();
    watcher = null;
    return;
  }
  if (watcher) return;
  const next = createWatcher();
  if (!next) return;
  next.onclose = () => {
    watcher = null;
    try {
      layers[layers.length - 1]?.back();
    } finally {
      // Сработавший наблюдатель мёртв. Окно могло и не закрыться (идёт запись,
      // крутится барабан, задан вопрос) — без нового следующее «Назад» увело
      // бы со страницы.
      syncWatcher();
    }
  };
  watcher = next;
}

/**
 * Тот же Esc, что с клавиатуры: Radix закроет только верхний слой (выпадашку, а
 * не лист под ней) и спросит про заполненную форму. Цель — body, а не сам
 * document: у document нет `closest`, а его зовут общие слушатели клавиш;
 * слушатели на document и window получают событие так же.
 */
function sendEscape() {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

/**
 * Системная «Назад» на Android закрывает верхнее окно, а не уводит со страницы
 * вместе с формой. Работает, пока компонент смонтирован, — звать ВНУТРИ
 * содержимого окна: обёртка живёт и при закрытом. Без `onBack` окно получает
 * Esc. Историю браузера не трогает.
 */
export function useBackCloses(onBack?: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    const layer: BackLayer = {
      back: () => {
        if (onBackRef.current) onBackRef.current();
        else sendEscape();
      },
    };
    layers.push(layer);
    syncWatcher();
    return () => {
      const index = layers.indexOf(layer);
      if (index >= 0) layers.splice(index, 1);
      syncWatcher();
    };
  }, []);
}
