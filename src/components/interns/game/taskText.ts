import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { saveInternShots } from "@/services/internGameService";
import type { InternShots } from "@/utils/internGame";

/**
 * Текст задания → сцены, ссылки → безопасный плеер, и черновик стажёра.
 * Разделы считаются ТОЧНО как в `InternText` (заголовок «## », блоки ```):
 * номер раздела — это номер сцены в черновике и в базе, разойдётся — отметки
 * «Снято» уедут на соседние сцены.
 */

export type RichBlock = { kind: "text"; text: string } | { kind: "prompt"; text: string; name: string | null };

export interface ScenePrompt {
  /** «Картинка», «Видео» — если автор подписал, для чего промпт. */
  name: string | null;
  text: string;
}

export interface TaskScene {
  /** Номер раздела с единицы — он же в черновике и в базе. */
  id: number;
  /** Номер на кадре; null — раздел без номера среди пронумерованных сцен. */
  num: number | null;
  /** Название без номера и тайм-кода; пусто — в заголовке был только номер. */
  title: string;
  time: string | null;
  visual: string;
  voice: string;
  prompts: ScenePrompt[];
  /** Всё, что не картинка, не голос и не промпт: музыка, переход, пояснения. */
  notes: string;
  /** Раздел как написан, по порядку — для «Промптов» уровня. */
  blocks: RichBlock[];
}

export interface TaskScript {
  /** Текст до первой сцены. */
  intro: string;
  introBlocks: RichBlock[];
  scenes: TaskScene[];
}

type Raw = { kind: "line" | "prompt"; text: string };

function rawBlocks(text: string): Raw[] {
  const out: Raw[] = [];
  let fence: string[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^```/.test(line.trim())) {
      if (fence) {
        out.push({ kind: "prompt", text: fence.join("\n").trim() });
        fence = null;
      } else {
        fence = [];
      }
      continue;
    }
    if (fence) fence.push(line);
    else out.push({ kind: "line", text: line });
  }
  if (fence) out.push({ kind: "prompt", text: fence.join("\n").trim() });
  return out;
}

const TIME_RE = /\s*[·|(]?\s*(\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2})\s*\)?\s*/;
const LABEL_RE = /^\s*([A-Za-zА-ЯЁ][^:«»"\n]{0,32}):(?:\s+(.*))?$/;

/** Метка — короткая подпись («Текст (диктор)»), а не начало фразы. */
function labelOf(line: string): { label: string; value: string } | null {
  const m = LABEL_RE.exec(line);
  if (!m) return null;
  const words = m[1].replace(/\([^)]*\)/g, " ").trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 3 ? { label: m[1].trim(), value: (m[2] ?? "").trim() } : null;
}

type Field = "visual" | "voice" | "notes" | "prompt";

function fieldOf(label: string): Field {
  const l = label.toLowerCase();
  if (/промпт|prompt/.test(l)) return "prompt";
  // «Текст на экране», «Титры» — это надпись, а не голос.
  if (/экран|титр/.test(l)) return "notes";
  if (/озвуч|диктор|голос|реплик|говорит|закадр|текст|voice/.test(l)) return "voice";
  if (/визуал|кадр|картинк|видеоряд|действи|visual/.test(l)) return "visual";
  return "notes";
}

/** Сама подпись поля уже есть на экране — «Визуал:» второй раз не нужен. */
const PLAIN_LABEL = /^(визуал|visual|что в кадре|в кадре|кадр|видеоряд|озвучка|голос|диктор|закадровый голос|voice)$/i;

function promptName(label: string): string | null {
  const inside = /\(([^)]+)\)/.exec(label)?.[1];
  const rest = (inside ?? label.replace(/промпты?|prompts?/gi, " ")).replace(/\s+/g, " ").trim();
  return rest ? upFirst(rest) : null;
}

const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function trimLines(lines: string[]): string {
  return lines.join("\n").replace(/^\s*\n/, "").replace(/\n{3,}/g, "\n\n").trim();
}

function richBlocks(raw: Raw[]): RichBlock[] {
  const out: RichBlock[] = [];
  let lines: string[] = [];
  const flush = () => {
    const text = trimLines(lines);
    if (text) out.push({ kind: "text", text });
    lines = [];
  };
  for (const b of raw) {
    if (b.kind === "line") {
      lines.push(b.text);
      continue;
    }
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const last = lines.length ? labelOf(lines[lines.length - 1]) : null;
    let name: string | null = null;
    if (last && !last.value) {
      name = promptName(last.label);
      lines.pop();
    }
    flush();
    if (b.text) out.push({ kind: "prompt", text: b.text, name });
  }
  flush();
  return out;
}

function parseHeading(heading: string): { num: number | null; title: string; time: string | null } {
  const time = TIME_RE.exec(heading);
  const clean = (time ? heading.replace(TIME_RE, " ") : heading)
    .replace(/\*\*/g, "")
    .replace(/\s+[—–-]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  const m =
    /^(?:сцена|кадр|scene)\s*№?\s*(\d{1,3})(?!\d)\s*[.:)—–|·-]*\s*(.*)$/i.exec(clean) ?? /^(\d{1,3})\s*[.)](?:\s+(.+))?$/.exec(clean);
  return { num: m ? Number(m[1]) : null, title: m ? (m[2] ?? "").trim() : clean, time: time ? time[1].replace(/\s+/g, "") : null };
}

function parseScene(id: number, heading: string, raw: Raw[]): TaskScene {
  const parts: Record<Exclude<Field, "prompt">, string[]> = { visual: [], voice: [], notes: [] };
  const prompts: ScenePrompt[] = [];
  let field: Field = "visual";
  let openPrompt: ScenePrompt | null = null;
  let pendingName: string | null = null;
  let gap = false;

  raw.forEach((b, i) => {
    if (b.kind === "prompt") {
      if (b.text) prompts.push({ name: pendingName, text: b.text });
      pendingName = null;
      openPrompt = null;
      field = parts.visual.length ? "notes" : "visual";
      gap = false;
      return;
    }
    if (!b.text.trim()) {
      gap = true;
      return;
    }
    const label = labelOf(b.text);
    if (label) {
      gap = false;
      openPrompt = null;
      const next = raw.slice(i + 1).find((x) => x.kind === "prompt" || x.text.trim());
      if (!label.value && next?.kind === "prompt") {
        pendingName = promptName(label.label);
        return;
      }
      field = fieldOf(label.label);
      if (field === "prompt") {
        openPrompt = { name: promptName(label.label), text: label.value };
        prompts.push(openPrompt);
        return;
      }
      if (PLAIN_LABEL.test(label.label)) {
        if (label.value) parts[field].push(upFirst(label.value));
      } else {
        parts[field].push(`${label.label}: ${label.value}`.trim());
      }
      return;
    }
    // После пустой строки голос и промпт кончились: дальше — просто пояснение.
    if (gap && field !== "visual" && (field === "prompt" ? openPrompt?.text : parts[field].length)) field = "notes";
    if (field === "prompt" && openPrompt) {
      openPrompt.text = openPrompt.text ? `${openPrompt.text}\n${b.text}` : b.text;
    } else {
      const to = field === "prompt" ? "notes" : field;
      if (gap && parts[to].length) parts[to].push("");
      parts[to].push(b.text);
    }
    gap = false;
  });

  return {
    id,
    ...parseHeading(heading),
    visual: trimLines(parts.visual),
    voice: trimLines(parts.voice),
    notes: trimLines(parts.notes),
    prompts: prompts.filter((p) => p.text.trim()).map((p) => ({ ...p, text: p.text.trim() })),
    blocks: richBlocks(raw),
  };
}

export function parseScript(text: string): TaskScript {
  const intro: Raw[] = [];
  const sections: Array<{ heading: string; raw: Raw[] }> = [];
  for (const b of rawBlocks(text)) {
    const heading = b.kind === "line" ? /^#{1,3}\s+(.*)$/.exec(b.text) : null;
    if (heading) sections.push({ heading: heading[1], raw: [] });
    else (sections.length ? sections[sections.length - 1].raw : intro).push(b);
  }
  const scenes = sections.map((s, i) => parseScene(i + 1, s.heading, s.raw));
  // Ни у одной сцены нет номера — считаем по порядку.
  if (!scenes.some((s) => s.num !== null)) scenes.forEach((s, i) => (s.num = i + 1));
  return {
    intro: trimLines(intro.map((b) => (b.kind === "prompt" ? `\`\`\`\n${b.text}\n\`\`\`` : b.text))),
    introBlocks: richBlocks(intro),
    scenes,
  };
}

export function sceneName(scene: TaskScene): string {
  return scene.num !== null ? `Сцена ${scene.num}` : scene.title || "Раздел";
}

// ---------------------------------------------------------------------
// Ссылки и видео.
// ---------------------------------------------------------------------

/** «drive.google.com/…» без https:// вставляют часто — дописываем сами. */
export function normalizeLink(raw: string): { link: string; state: "empty" | "ok" | "bad" } {
  const typed = raw.trim();
  if (!typed) return { link: "", state: "empty" };
  const link = !/^[a-z]+:\/\//i.test(typed) && /^[^\s/]+\.[^\s]+$/.test(typed) ? `https://${typed}` : typed;
  return { link, state: /^https?:\/\/\S+$/i.test(link) ? "ok" : "bad" };
}

/** Только http/https: ссылку пишет человек, `javascript:` в кнопку не пускаем. */
export function safeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

export interface LessonVideo {
  href: string;
  /** Адрес встроенного плеера; null — сайт показываем только отдельной вкладкой. */
  embed: string | null;
  site: string;
  portrait: boolean;
}

export function lessonVideo(raw: string | null | undefined): LessonVideo | null {
  const href = safeHref(raw);
  if (!href) return null;
  const u = new URL(href);
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id = host === "youtu.be" ? parts[0] : (u.searchParams.get("v") ?? (/^(shorts|embed|live)$/.test(parts[0] ?? "") ? parts[1] : ""));
    const start = /^(\d+)s?$/.exec(u.searchParams.get("t") ?? "")?.[1];
    const ok = Boolean(id && /^[\w-]{11}$/.test(id));
    return {
      href,
      embed: ok ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${start ? `&start=${start}` : ""}` : null,
      site: "YouTube",
      portrait: parts[0] === "shorts",
    };
  }
  if (host === "drive.google.com") {
    const id = parts[0] === "file" && parts[1] === "d" ? parts[2] : u.searchParams.get("id");
    const key = u.searchParams.get("resourcekey");
    const ok = Boolean(id && /^[\w-]{10,}$/.test(id));
    return {
      href,
      embed: ok ? `https://drive.google.com/file/d/${id}/preview${key ? `?resourcekey=${encodeURIComponent(key)}` : ""}` : null,
      site: "Google Диск",
      portrait: false,
    };
  }
  return { href, embed: null, site: host, portrait: false };
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* ниже — запасной путь */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
// Черновик стажёра.
// ---------------------------------------------------------------------

/** Ключ и поля — как в прежнем кабинете: у людей уже есть начатые черновики. */
export interface TaskDraft {
  link: string;
  note: string;
  scenes: number[];
  read: boolean;
  /** Отметку сняли, а база ещё не знает — иначе вернётся при объединении с ней. */
  off: number[];
  /** Раскладка сцен, при которой их отмечали (`InternShots.rev`). */
  rev?: number;
}

const EMPTY_DRAFT: TaskDraft = { link: "", note: "", scenes: [], read: false, off: [] };
const draftKey = (taskId: string) => `nova:intern-progress:${taskId}`;
const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);

/** `rev` — раскладка сцен в базе: отметки от прошлой раскладки относятся уже к другим сценам, их не берём. */
export function readDraft(taskId: string, rev?: number): TaskDraft {
  try {
    const raw = window.localStorage.getItem(draftKey(taskId));
    const v = raw ? (JSON.parse(raw) as Partial<TaskDraft> | null) : null;
    if (!v) return EMPTY_DRAFT;
    const moved = Boolean(rev) && rev !== (v.rev ?? 0);
    return {
      link: typeof v.link === "string" ? v.link : "",
      note: typeof v.note === "string" ? v.note : "",
      scenes: moved ? [] : numbers(v.scenes),
      read: v.read === true,
      off: moved ? [] : numbers(v.off),
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

/** Отметки из базы вместе с теми, что на этом устройстве, а до базы ещё не доехали. null — разницы нет. */
export function unsentScenes(taskId: string, base: InternShots | undefined): number[] | null {
  const d = readDraft(taskId, base?.rev);
  const was = new Set(base?.scenes ?? []);
  const all = sorted(new Set([...was, ...d.scenes].filter((n) => !d.off.includes(n))));
  return same(all, sorted(was)) ? null : all;
}

function writeDraft(taskId: string, value: TaskDraft | null) {
  try {
    if (!value) return window.localStorage.removeItem(draftKey(taskId));
    const { off, ...rest } = value;
    window.localStorage.setItem(draftKey(taskId), JSON.stringify(off.length ? value : rest));
  } catch {
    /* приватный режим — работаем без памяти */
  }
}

function hasDraft(taskId: string): boolean {
  try {
    return window.localStorage.getItem(draftKey(taskId)) !== null;
  } catch {
    return false;
  }
}

const SAVE_MS = 800;
const sorted = (s: Iterable<number>) => [...s].sort((a, b) => a - b);
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

export interface TaskWork {
  link: string;
  note: string;
  read: boolean;
  /** Снятые сцены: черновик вместе с тем, что уже в базе. */
  done: ReadonlySet<number>;
  patch: (p: Partial<Pick<TaskDraft, "link" | "note" | "read">>) => void;
  mark: (sceneId: number, on: boolean) => void;
  /** Отметки не уходят в базу: лежат на устройстве, отправим сами. */
  offline: boolean;
  /** Дописать отметки перед сдачей; дольше 4 с не держим. */
  flush: () => Promise<void>;
  /** Работа сдана — черновик больше не нужен. */
  clear: () => void;
}

/** Отказ базы, а не обрыв: задание забрали или уже сдано. Повторять бесполезно. */
const REFUSED = new Set(["22023", "42501", "P0002"]);

/**
 * Черновик задания. Отметка сцены сразу ложится в localStorage и на экран, в
 * базу — через 0,8 с тишины; не вышло — повторяем позже молча. С сервера
 * отметки только ДОБАВЛЯЮТСЯ: перечитка, начатая до записи, приносит старый
 * список и иначе гасила бы только что снятую сцену.
 */
export function useTaskWork({
  ws,
  taskId,
  total,
  shots,
  live,
  onShots,
  onStale,
}: {
  ws: string;
  taskId: string | null;
  total: number;
  shots: InternShots | null;
  /** Задание в работе и это не просмотр: только тогда читаем и пишем. */
  live: boolean;
  onShots: (taskId: string, s: InternShots) => void;
  /** База отметки не приняла: на экране устаревшее задание. */
  onStale: () => void;
}): TaskWork {
  const rev = shots?.rev;
  const [draft, setDraft] = useState<TaskDraft>(() => (live && taskId ? readDraft(taskId, rev) : EMPTY_DRAFT));
  const [offline, setOffline] = useState(false);
  // Номер раскладки приходит с опросом, а первым — в ответе на запись.
  const known = useRef(rev);
  known.current = rev ?? known.current;
  const done = useMemo(() => {
    const out = new Set<number>();
    for (const n of [...(shots?.scenes ?? []), ...draft.scenes]) if (n >= 1 && n <= total && !draft.off.includes(n)) out.add(n);
    return out;
  }, [shots, draft.scenes, draft.off, total]);

  const latest = useRef<ReadonlySet<number>>(done);
  latest.current = done;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onShotsRef = useRef(onShots);
  onShotsRef.current = onShots;
  const onStaleRef = useRef(onStale);
  onStaleRef.current = onStale;
  const sync = useRef({ timer: 0, tries: 0, busy: false, dirty: false, alive: true, closed: false });

  const persist = useCallback(() => {
    if (!live || !taskId || sync.current.closed) return;
    const d = draftRef.current;
    const value = { ...d, scenes: sorted(latest.current), off: sync.current.dirty ? d.off : [], rev: known.current };
    if (value.link || value.note || value.scenes.length || value.read || value.off.length || hasDraft(taskId)) writeDraft(taskId, value);
  }, [live, taskId]);
  useEffect(persist, [persist, draft, done]);

  const push = useCallback(async () => {
    const s = sync.current;
    window.clearTimeout(s.timer);
    if (!s.dirty || s.busy || s.closed || !taskId) return;
    const later = (ms: number) => {
      if (s.alive && !s.closed) s.timer = window.setTimeout(() => void push(), ms);
    };
    s.busy = true;
    const list = sorted(latest.current);
    try {
      const saved = await saveInternShots(ws, taskId, list, total, known.current);
      s.tries = 0;
      setOffline(false);
      if (saved.stale) {
        s.dirty = false;
        toast("Ответственный изменил задание", { description: "Сцены обновились. Последнюю отметку «Снято» поставьте ещё раз.", duration: 8000 });
        onStaleRef.current();
        return;
      }
      known.current = saved.rev;
      if (same(list, sorted(latest.current))) {
        s.dirty = false;
        persist();
      } else {
        later(SAVE_MS);
      }
    } catch (e) {
      const code = String((e as { code?: unknown } | null)?.code ?? "");
      if (REFUSED.has(code) || code === "PGRST202") {
        s.dirty = false;
        s.tries = 0;
        setOffline(false);
        if (code !== "PGRST202") onStaleRef.current();
        return;
      }
      s.tries += 1;
      // Один сбой — не повод пугать: следующая попытка через 6 секунд.
      if (s.tries > 1 || !navigator.onLine) setOffline(true);
      later(Math.min(60_000, 3000 * 2 ** s.tries));
    } finally {
      s.busy = false;
    }
  }, [persist, taskId, total, ws]);

  const schedule = useCallback(
    (ms: number) => {
      const s = sync.current;
      s.dirty = true;
      window.clearTimeout(s.timer);
      s.timer = window.setTimeout(() => void push(), ms);
    },
    [push]
  );

  // Без времени записи — это черновик, который экран показал вместо базы: в базе отметок ещё нет.
  const serverScenes = shots?.at ? shots.scenes : undefined;
  useEffect(() => {
    if (!live || !taskId) return;
    const s = sync.current;
    s.alive = true;
    // Отметки, которые в прошлый раз не доехали (или сделаны в старом кабинете).
    const mine = sorted(latest.current);
    if (!same(mine, sorted(new Set((serverScenes ?? []).filter((n) => n >= 1 && n <= total))))) {
      onShotsRef.current(taskId, { scenes: mine, total, at: Date.now(), rev: known.current });
      schedule(SAVE_MS);
    }
    const retry = () => {
      if (document.visibilityState === "visible") void push();
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      s.alive = false;
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
      void push();
    };
    // Сверка с базой — один раз на задание, дальше правит сам человек.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, taskId]);

  const patch = useCallback<TaskWork["patch"]>((p) => setDraft((d) => ({ ...d, ...p })), []);

  const mark = useCallback(
    (sceneId: number, on: boolean) => {
      if (!live || !taskId) return;
      const next = new Set(latest.current);
      if (on) next.add(sceneId);
      else next.delete(sceneId);
      latest.current = next;
      setDraft((d) => ({
        ...d,
        read: true,
        scenes: sorted(next),
        off: on ? d.off.filter((n) => n !== sceneId) : [...new Set([...d.off, sceneId])],
      }));
      onShotsRef.current(taskId, { scenes: sorted(next), total, at: Date.now(), rev: known.current });
      schedule(SAVE_MS);
    },
    [live, schedule, taskId, total]
  );

  const flush = useCallback(async () => {
    const s = sync.current;
    const wait = (ms: number) => new Promise<void>((ok) => window.setTimeout(ok, ms));
    const end = Date.now() + 4000;
    do {
      await Promise.race([push(), wait(Math.max(0, end - Date.now()))]);
      if (s.busy) await wait(120);
    } while (s.dirty && s.tries === 0 && Date.now() < end);
  }, [push]);

  const clear = useCallback(() => {
    const s = sync.current;
    s.closed = true;
    s.dirty = false;
    window.clearTimeout(s.timer);
    if (taskId) writeDraft(taskId, null);
  }, [taskId]);

  return { link: draft.link, note: draft.note, read: draft.read, done, patch, mark, offline, flush, clear };
}
