import { listenTopic } from "@/services/sb/topicDoorbell";

/** Тема звонка «Google-таблицу поправили»: звонят база и скрипт таблицы (SQL 20261083), номер звонка у них общий. */
export const osSheetTopic = (ws: string) => `nova:${ws}:ossheet`;

/**
 * Таблицу поправили — `run` сразу, а в серии правок не чаще раза в `gapMs`
 * (последняя не теряется). Свёрнутая вкладка молчит: при возврате экран
 * перечитывает сам.
 */
export function onSheetChange(ws: string, run: () => void, gapMs = 1500): () => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const fire = () => {
    timer = null;
    last = Date.now();
    if (document.visibilityState === "visible") run();
  };
  const stop = listenTopic(osSheetTopic(ws), () => {
    if (timer) return;
    const wait = last + gapMs - Date.now();
    if (wait > 0) timer = setTimeout(fire, wait);
    else fire();
  });
  return () => {
    stop();
    if (timer) clearTimeout(timer);
  };
}
