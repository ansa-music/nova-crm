/**
 * Какая версия сайта открыта и какая выложена: сравниваем главный бандл с
 * хешем. `index.html` отдаётся без кэша (firebase.json), это запрос к
 * хостингу, не к базе.
 */

/**
 * Главный бандл ЭТОГО сайта. Только свой origin: расширение браузера может
 * вставить свой `…/assets/index-XXXX.js` раньше нашего, и тогда «новая
 * версия» находилась бы всегда. В разработке бандла с хешем нет — null.
 */
export function currentEntry(): string | null {
  for (const script of Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]'))) {
    try {
      const url = new URL(script.src, window.location.href);
      if (url.origin === window.location.origin) return url.pathname;
    } catch {
      /* кривой src — не наш */
    }
  }
  return null;
}

export async function latestEntry(): Promise<string | null> {
  const res = await fetch(`/index.html?check=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) return null;
  const html = await res.text();
  return html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null;
}
