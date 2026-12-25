/**
 * Текст задания ↔ сцены для редактора ответственного.
 *
 * Источник правды — текст прежнего формата: «## » — сцена, ``` — промпт.
 * Разобрать и собрать без правок = тот же текст до символа, поэтому храним
 * куски как есть и меняем только то, что меняет человек. Разделы считаются
 * ТОЧНО как `parseScript` (game/taskText.ts) и `InternText`: номер раздела —
 * это номер сцены у стажёра и в базе, разойдётся — отметки «снято» уедут.
 */

export interface DocScene {
  /** Живёт всю правку: по нему React держит поля, а перестановка — сцену. */
  key: string;
  /** Номер сцены (с единицы) в тексте, с которого начали правку; null — новая. */
  origin: number | null;
  /** Строка заголовка как есть, без перевода строки: «## Сцена 3 · 0:10–0:15». */
  head: string;
  /** Перевод строки после заголовка; пусто — текст на заголовке кончился. */
  eol: string;
  /** Всё до следующего заголовка. */
  body: string;
}

export interface TaskDoc {
  /** Текст до первой сцены. */
  intro: string;
  scenes: DocScene[];
  /** Каким переводом строки дописывать новое. */
  eol: "\n" | "\r\n";
}

interface Line {
  text: string;
  eol: string;
}

/** Те же строки, что `split(/\r?\n/)`, но вместе с переводами. */
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  const re = /\r?\n/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ text: text.slice(at, m.index), eol: m[0] });
    at = re.lastIndex;
  }
  out.push({ text: text.slice(at), eol: "" });
  return out;
}

const HEAD_RE = /^#{1,3}\s+(.*)$/;
const isFence = (line: string) => /^```/.test(line.trim());

/** Остался ли в куске открытый блок ```: приписанное следом стало бы промптом. */
function fenceOpen(text: string): boolean {
  if (!text.includes("```")) return false;
  let open = false;
  for (const l of linesOf(text)) if (isFence(l.text)) open = !open;
  return open;
}

/** Кусок, после которого можно писать с новой строки. */
function sealed(text: string, eol: string): string {
  if (!text) return text;
  const out = text.endsWith("\n") ? text : text + eol;
  return fenceOpen(out) ? `${out}\`\`\`${eol}` : out;
}

let seq = 0;
export const newKey = () => `n${++seq}`;

export function splitTask(text: string): TaskDoc {
  const doc: TaskDoc = { intro: "", scenes: [], eol: text.includes("\r\n") ? "\r\n" : "\n" };
  let fence = false;
  let buf = "";
  const flush = () => {
    if (doc.scenes.length) doc.scenes[doc.scenes.length - 1].body = buf;
    else doc.intro = buf;
    buf = "";
  };
  for (const l of linesOf(text)) {
    if (isFence(l.text)) fence = !fence;
    else if (!fence && HEAD_RE.test(l.text)) {
      flush();
      const n = doc.scenes.length + 1;
      doc.scenes.push({ key: `s${n}`, origin: n, head: l.text, eol: l.eol, body: "" });
      continue;
    }
    buf += l.text + l.eol;
  }
  flush();
  return doc;
}

const sceneRaw = (s: DocScene, eol: string) => s.head + (s.body && !s.eol ? eol : s.eol) + s.body;

export function joinTask(doc: TaskDoc): string {
  const pieces = [doc.intro, ...doc.scenes.map((s) => sceneRaw(s, doc.eol))];
  // Сцена не должна утечь в соседнюю: последний кусок пишем как есть, остальные закрываем.
  return pieces.map((p, i) => (i < pieces.length - 1 ? sealed(p, doc.eol) : p)).join("");
}

/** Текст одной сцены — для предпросмотра. */
export const sceneText = (s: DocScene) => sceneRaw(s, "\n");

// ---------------------------------------------------------------------
// Заголовок сцены: номер, название, тайм-код.
// ---------------------------------------------------------------------

export interface SceneHead {
  num: number | null;
  title: string;
  time: string | null;
}

const TIME_RE = /\s*[·|(]?\s*(\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2})\s*\)?\s*/;
const MARK_RE = /^#{1,3}\s+/;

/** То же, что `parseHeading` в game/taskText.ts, и ещё «7.» без названия: стёрли название — номер остаётся. */
export function readHead(head: string): SceneHead {
  const heading = head.replace(MARK_RE, "");
  const time = TIME_RE.exec(heading);
  const clean = (time ? heading.replace(TIME_RE, " ") : heading)
    .replace(/\*\*/g, "")
    .replace(/\s+[—–-]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  const m = /^(?:сцена|кадр|scene)\s*№?\s*(\d{1,3})(?!\d)\s*[.:)—–|·-]*\s*(.*)$/i.exec(clean) ?? /^(\d{1,3})\s*[.)](?:\s+(.+))?$/.exec(clean);
  return { num: m ? Number(m[1]) : null, title: m ? (m[2] ?? "").trim() : clean, time: time ? time[1].replace(/\s+/g, "") : null };
}

/** «Сцена 3. », «**Кадр 3** — », «3) » в начале — вместе с разделителем. */
const WORD_NUM = /^((?:\s|\*\*)*(?:сцена|кадр|scene)(?:\s|\*\*)*№?(?:\s|\*\*)*)(\d{1,3})(?!\d)((?:\s|\*\*|[.:)—–|·-])*)/i;
const BARE_NUM = /^((?:\s|\*\*)*)(\d{1,3})((?:\s|\*\*)*[.)](?:(?:\s|\*\*)+|$))/;

function cutHead(head: string) {
  const mark = MARK_RE.exec(head)?.[0] ?? "## ";
  const rest = head.replace(MARK_RE, "");
  const t = TIME_RE.exec(rest);
  const pre = t ? rest.slice(0, t.index) : rest;
  const seg = t ? t[0] : "";
  const post = t ? rest.slice(t.index + seg.length) : "";
  // Тайм-код первым («0:10–0:15 Сцена 3») — номер и название стоят после него.
  const late = Boolean(t) && !pre.trim();
  const side = late ? post : pre;
  const num = WORD_NUM.exec(side) ?? BARE_NUM.exec(side);
  return { mark, rest, pre, seg, post, late, num, time: t?.[1] ?? "" };
}

/** Короткое название: одна строка, без знаков разметки. */
const plainTitle = (v: string) => v.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

/** Поменять в заголовке только названное: остальное — до символа как было. */
export function writeHead(head: string, patch: Partial<SceneHead>): string {
  let out = head;
  let time = patch.time;
  let title = patch.title;
  if (title !== undefined) {
    // Вписали тайм-код прямо в название — ему место в своём поле.
    const inside = TIME_RE.exec(title);
    if (inside) {
      title = title.replace(TIME_RE, " ");
      time ??= inside[1].replace(/\s+/g, "");
    }
    out = withTitle(out, plainTitle(title));
  }
  if (time !== undefined) out = withTime(out, time);
  if (patch.num !== undefined && patch.num !== readHead(out).num) out = withNum(out, patch.num);
  return out;
}

function withTitle(head: string, title: string): string {
  const { mark, pre, seg, post, late, num } = cutHead(head);
  const prefix = num ? num[0] : "";
  const word = Boolean(num && /[a-zа-яё]/i.test(num[1]));
  // Без слова «Сцена» номером число делает только знак после него: «7.», «7)».
  const bare = word ? prefix.replace(/[\s.:)—–|·-]+$/, "") : prefix.trimEnd();
  const glue = !num || /[.:)—–|·-]\s+$|[^.:)—–|·-]\s+$/.test(prefix) ? prefix : word ? `${bare}. ` : `${bare} `;
  const kept = title ? glue + title : bare;
  let out: string;
  if (late) out = pre + seg + kept;
  else {
    const own = pre.slice(prefix.length);
    // Название стоит после тайм-кода: «Сцена 3 · 0:10–0:15 — Мост».
    const after = !plainTitle(own) && Boolean(plainTitle(post));
    const lead = /^(?:\s|[.:)—–|·-])*/.exec(post)?.[0] ?? "";
    out = after ? pre + seg + (title ? lead + title : "") : kept + (seg || own.slice(own.trimEnd().length));
  }
  // «## » без единого слова — всё ещё сцена, а «##» — уже нет.
  return out.trim() ? mark + (title ? out : out.trimEnd()) : mark;
}

function withTime(head: string, time: string | null): string {
  const { mark, rest, pre, seg, post, time: old } = cutHead(head);
  if (time && old) return mark + pre + seg.replace(old, time) + post;
  if (time) return rest.trim() ? `${mark}${rest.trimEnd()} · ${time}` : mark + time;
  if (!old) return head;
  return mark + (pre.trim() && post.trim() ? `${pre} ${post.trimStart()}` : pre + post);
}

function withNum(head: string, n: number | null): string {
  const { mark, rest, pre, seg, late, num } = cutHead(head);
  if (num) {
    const before = late ? pre + seg : "";
    const tail = rest.slice(before.length + num[0].length);
    return mark + before + (n === null ? tail : num[1] + n + num[3] + tail);
  }
  if (n === null) return head;
  return `${mark}Сцена ${n}${readHead(head).title ? ". " : rest.trim() ? " " : ""}${rest}`;
}

/** Что написали в поле времени: «0:10-0:15», «0.10-0.15», «10-15» (секунды). null — не похоже на тайм-код. */
export function parseTime(value: string): string | null {
  const v = value.trim();
  const full = /^(\d{1,2})\s?[:.,]\s?([0-5]\d)\s*[–—−‐‑-]\s*(\d{1,2})\s?[:.,]\s?([0-5]\d)$/.exec(v);
  if (full) return `${full[1]}:${full[2]}–${full[3]}:${full[4]}`;
  const sec = /^(\d{1,3})\s*[–—−‐‑-]\s*(\d{1,3})\s*(?:с|сек|сек\.)?$/i.exec(v);
  return sec && Number(sec[1]) < Number(sec[2]) ? `${clock(Number(sec[1]))}–${clock(Number(sec[2]))}` : null;
}

const clock = (s: number, pad = false) => `${String(Math.floor(s / 60)).padStart(pad ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;

function rangeOf(head: string): { from: number; to: number; pad: boolean; dash: string } | null {
  const m = /^(\d{1,2}):(\d{2})([–-])(\d{1,2}):(\d{2})$/.exec(readHead(head).time ?? "");
  if (!m) return null;
  const from = Number(m[1]) * 60 + Number(m[2]);
  const to = Number(m[4]) * 60 + Number(m[5]);
  return to > from ? { from, to, pad: m[1].length === 2, dash: m[3] } : null;
}

// ---------------------------------------------------------------------
// Как сцену зовёт стажёр.
// ---------------------------------------------------------------------

export interface SceneFace {
  /** Номер на кадре; null — раздел без номера среди пронумерованных сцен. */
  num: number | null;
  title: string;
}

/** Номера и названия как в кабинете (`parseScript`): ни у одной сцены нет номера — считаем по порядку. */
export function sceneFaces(doc: TaskDoc): SceneFace[] {
  const heads = doc.scenes.map((s) => readHead(s.head));
  const auto = heads.every((h) => h.num === null);
  return heads.map((h, i) => ({ num: auto ? i + 1 : h.num, title: h.title }));
}

/** «Сцена 5», «Подготовка» — ответственный и стажёр зовут сцену одинаково. */
export const faceName = (f: SceneFace) => (f.num !== null ? `Сцена ${f.num}` : f.title ? `«${f.title}»` : "Раздел");

// ---------------------------------------------------------------------
// Номера и тайм-коды подряд.
// ---------------------------------------------------------------------

/** Первый номер, если сцены пронумерованы подряд; null — номеров нет или они вразнобой. */
export function numbering(doc: TaskDoc): number | null {
  const nums = doc.scenes.map((s) => readHead(s.head).num).filter((n): n is number => n !== null);
  return nums.length && nums.every((n, i) => n === nums[0] + i) ? nums[0] : null;
}

function renumber(scenes: DocScene[], first: number | null): DocScene[] {
  if (first === null) return scenes;
  let n = first;
  return scenes.map((s) => {
    const { num } = readHead(s.head);
    if (num === null) return s;
    const next = n++;
    return next === num ? s : { ...s, head: writeHead(s.head, { num: next }) };
  });
}

/** Тайм-коды идут встык: «0:00–0:05», «0:05–0:10»… */
export function timesChained(doc: TaskDoc): boolean {
  const list = doc.scenes.map((s) => rangeOf(s.head)).filter((r) => r !== null);
  return list.length > 1 && list.every((r, i) => i === 0 || r.from === list[i - 1].to);
}

/** Поставить тайм-коды встык в нынешнем порядке; длина каждой сцены прежняя. */
export function chainTimes(doc: TaskDoc): TaskDoc {
  const ranges = doc.scenes.map((s) => rangeOf(s.head));
  const known = ranges.filter((r) => r !== null);
  if (!known.length) return doc;
  let at = Math.min(...known.map((r) => r.from));
  const scenes = doc.scenes.map((s, i) => {
    const r = ranges[i];
    if (!r) return s;
    const time = `${clock(at, r.pad)}${r.dash}${clock(at + r.to - r.from, r.pad)}`;
    at += r.to - r.from;
    return time === readHead(s.head).time ? s : { ...s, head: writeHead(s.head, { time }) };
  });
  return { ...doc, scenes };
}

// ---------------------------------------------------------------------
// Добавить, копия, удалить, переставить.
// ---------------------------------------------------------------------

/** Пустые строки в конце сцены (от последней строки с текстом). */
const GAP_RE = /(?:\r?\n[^\S\r\n]*)*$/;
const gapOf = (s: DocScene) => GAP_RE.exec(s.eol + s.body)?.[0] ?? "";

function withGap(s: DocScene, gap: string): DocScene {
  const raw = s.eol + s.body;
  const next = raw.slice(0, raw.length - gapOf(s).length) + gap;
  if (next === raw) return s;
  const eol = /^\r?\n/.exec(next)?.[0] ?? "";
  return { ...s, eol, body: next.slice(eol.length) };
}

/**
 * Пустые строки между сценами остаются на своих местах, а не ездят со сценой:
 * переставили туда и обратно — текст тот же до символа.
 */
function arrange(doc: TaskDoc, scenes: DocScene[], gaps: string[]): TaskDoc {
  const placed = scenes.map((s, i) => withGap(s, gaps[i]));
  return { ...doc, scenes: renumber(placed, numbering(doc)) };
}

export function insertScene(doc: TaskDoc, at: number, scene: DocScene): TaskDoc {
  const n = doc.scenes.length;
  const pos = Math.max(0, Math.min(at, n));
  const gaps = doc.scenes.map(gapOf);
  const blank = gaps.slice(0, n - 1)[Math.max(0, pos - 1)] ?? gaps[0] ?? "";
  const sep = n > 1 && blank ? blank : doc.eol + doc.eol;
  const next = [...gaps];
  if (n === 0) next.push("");
  else next.splice(pos === n ? n - 1 : pos, 0, sep);
  const scenes = [...doc.scenes.slice(0, pos), scene, ...doc.scenes.slice(pos)];
  const out = arrange(doc, scenes, next);
  if (n > 0 || !doc.intro.trim()) return out;
  // Первая сцена после вступления — через пустую строку.
  return { ...out, intro: sealed(doc.intro, doc.eol).replace(GAP_RE, "") + doc.eol + doc.eol };
}

export function removeScene(doc: TaskDoc, key: string): TaskDoc {
  const at = doc.scenes.findIndex((s) => s.key === key);
  if (at < 0) return doc;
  const gaps = doc.scenes.map(gapOf);
  gaps.splice(at === gaps.length - 1 && at > 0 ? at - 1 : at, 1);
  return arrange(
    doc,
    doc.scenes.filter((s) => s.key !== key),
    gaps
  );
}

export function moveScene(doc: TaskDoc, from: number, to: number): TaskDoc {
  const n = doc.scenes.length;
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return doc;
  const scenes = [...doc.scenes];
  scenes.splice(to, 0, ...scenes.splice(from, 1));
  return arrange(doc, scenes, doc.scenes.map(gapOf));
}

/** Новая сцена на месте `at`: заголовок — в том же виде, что у соседней. */
export function blankScene(doc: TaskDoc, at: number): DocScene {
  const near = doc.scenes[at - 1] ?? doc.scenes[at];
  const first = numbering(doc);
  const base = { key: newKey(), origin: null, eol: doc.eol, body: "" };
  if (!near) return { ...base, head: "## Сцена 1" };
  const { mark, num } = cutHead(near.head);
  if (first === null) return { ...base, head: `${mark}Новая сцена` };
  // Точный номер поставит перенумерация при вставке.
  const n = first + doc.scenes.length;
  let head = num && /[a-zа-яё]/i.test(num[1]) ? `${mark}${num[1].replace(/\*\*/g, "").trimStart()}${n}` : `${mark}Сцена ${n}`;
  const before = doc.scenes[at - 1] ? rangeOf(doc.scenes[at - 1].head) : null;
  if (before && timesChained(doc)) {
    head += ` · ${clock(before.to, before.pad)}${before.dash}${clock(before.to + before.to - before.from, before.pad)}`;
  }
  return { ...base, head };
}

export const copyOfScene = (s: DocScene): DocScene => ({ ...s, key: newKey(), origin: null });

/**
 * В тело сцены (или во вступление, `key` null) вписали «## » — это уже
 * отдельные сцены. Первая остаётся собой.
 */
export function resplit(doc: TaskDoc, key: string | null): TaskDoc {
  const at = doc.scenes.findIndex((s) => s.key === key);
  if (key !== null && at < 0) return doc;
  const inner = splitTask(key === null ? doc.intro : sceneRaw(doc.scenes[at], doc.eol));
  const extra = key === null ? inner.scenes : inner.scenes.slice(1);
  if (!extra.length) return doc;
  const added = extra.map((s) => ({ ...s, key: newKey(), origin: null }));
  if (key === null) return { ...doc, intro: inner.intro, scenes: [...added, ...doc.scenes] };
  const own = { ...doc.scenes[at], head: inner.scenes[0].head, eol: inner.scenes[0].eol, body: inner.scenes[0].body };
  return { ...doc, scenes: [...doc.scenes.slice(0, at), own, ...added, ...doc.scenes.slice(at + 1)] };
}

/** «Сцена 3» в начале строки; значок, точка или тире списка перед словом не мешают. */
const LOOKS_LIKE_SCENE = /^([^\p{L}\p{N}«"'#]{0,8})((?:сцена|кадр|scene)\s*№?\s*\d{1,3}(?!\d).*)$/iu;

/**
 * Сценарий вставили без «## », но со строками «Сцена 1», «Сцена 2»: сколько их
 * и тот же текст, разделённый на сцены. null — делить нечего.
 */
export function guessScenes(text: string): { count: number; text: string } | null {
  const lines = linesOf(text);
  let fence = false;
  let count = 0;
  let heads = 0;
  let out = "";
  for (const l of lines) {
    if (isFence(l.text)) fence = !fence;
    else if (!fence) {
      if (HEAD_RE.test(l.text)) {
        // Заголовки уже размечают сцены — делить нечего.
        if (readHead(l.text).num !== null) return null;
        heads++;
        // Общее название ролика первой строкой — не сцена: оставляем его началом задания.
        if (!out.trim()) {
          out += l.text.replace(MARK_RE, "") + l.eol;
          continue;
        }
      }
      const m = l.text.length <= 120 ? LOOKS_LIKE_SCENE.exec(l.text) : null;
      if (m) {
        count++;
        out += `## ${m[1].includes("**") ? "**" : ""}${m[2]}${l.eol}`;
        continue;
      }
    }
    out += l.text + l.eol;
  }
  return count > 1 && count > heads ? { count, text: out } : null;
}

/**
 * Промпт не закрыли строкой ```, и он забрал в себя следующие сцены. `scene` —
 * в какой сцене он открыт (с единицы, 0 — начало), `fixed` — тот же текст с
 * промптом, закрытым перед первой спрятанной сценой. null — всё в порядке.
 */
export function openPrompt(text: string): { scene: number; fixed: string } | null {
  if (!text.includes("```")) return null;
  let fence = false;
  let seen = 0;
  let host = 0;
  let found: { scene: number; at: number } | null = null;
  let pos = 0;
  for (const l of linesOf(text)) {
    if (isFence(l.text)) {
      fence = !fence;
      if (fence) host = seen;
    } else if (HEAD_RE.test(l.text)) {
      if (!fence) seen++;
      else found ??= { scene: host, at: pos };
    }
    pos += l.text.length + l.eol.length;
  }
  if (!fence || !found) return null;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const before = text.slice(0, found.at);
  const gap = GAP_RE.exec(before)?.[0] ?? "";
  return { scene: found.scene, fixed: `${before.slice(0, before.length - gap.length)}${eol}\`\`\`${gap || eol}${text.slice(found.at)}` };
}

// ---------------------------------------------------------------------
// Тело сцены: текст и промпты отдельными полями.
// ---------------------------------------------------------------------

export interface TextPart {
  kind: "text";
  key: string;
  /** Пустые строки вокруг — в поле их не показываем, но и не теряем. */
  lead: string;
  text: string;
  tail: string;
}

export interface PromptPart {
  kind: "prompt";
  key: string;
  /** Строка-подпись над ``` («Промпт (картинка):») и пустые строки до него. */
  before: string;
  /** Строка, открывшая блок: «```» или «```js». */
  open: string;
  text: string;
  /** Перевод строки между текстом и закрывающей строкой. */
  end: string;
  /** Закрывающая строка; пусто — блок не закрыт. */
  close: string;
  /** Пустые строки после блока, когда дальше в сцене ничего нет. */
  tail: string;
}

export type ScenePart = TextPart | PromptPart;

const LABEL_RE = /^\s*([A-Za-zА-ЯЁ][^:«»"\n]{0,32}):(?:\s+(.*))?$/;

function labelOf(line: string): { label: string; value: string } | null {
  const m = LABEL_RE.exec(line);
  if (!m) return null;
  const words = m[1]
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 0 && words.length <= 3 ? { label: m[1].trim(), value: (m[2] ?? "").trim() } : null;
}

/** Подпись промпта: короткая метка без текста после двоеточия. */
function bareLabel(line: string): string | null {
  const found = labelOf(line);
  return found && !found.value ? found.label : null;
}

/** «Промпт (картинка)» → «Картинка», «Видео» → «Видео», «Промпт» → пусто. */
function nameOf(label: string): string {
  const inside = /\(([^)]+)\)/.exec(label)?.[1];
  const rest = (inside ?? label.replace(/промпты?|prompts?/gi, " ")).replace(/\s+/g, " ").trim();
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

const isBlank = (l: Line) => !l.text.trim();
const glueLines = (list: Line[]) => list.map((l) => l.text + l.eol).join("");

function textPart(lines: Line[], key: string): TextPart {
  let a = 0;
  let b = lines.length;
  while (a < b && isBlank(lines[a])) a++;
  while (b > a && isBlank(lines[b - 1])) b--;
  const raw = glueLines(lines.slice(a, b));
  const eol = /\r?\n$/.exec(raw)?.[0] ?? "";
  return { kind: "text", key, lead: glueLines(lines.slice(0, a)), text: raw.slice(0, raw.length - eol.length), tail: eol + glueLines(lines.slice(b)) };
}

export function splitBody(body: string): ScenePart[] {
  const parts: ScenePart[] = [];
  let lines: Line[] = [];
  let prompt: { before: string; open: string; lines: Line[] } | null = null;
  const key = () => `p${parts.length}`;
  const pushPrompt = (close: string) => {
    if (!prompt) return;
    const raw = glueLines(prompt.lines);
    const end = close ? (/\r?\n$/.exec(raw)?.[0] ?? "") : "";
    parts.push({ kind: "prompt", key: key(), before: prompt.before, open: prompt.open, text: raw.slice(0, raw.length - end.length), end, close, tail: "" });
    prompt = null;
  };
  const all = linesOf(body);
  // Хвост без перевода строки и без знаков — не строка.
  if (!all[all.length - 1].text) all.pop();
  for (const l of all) {
    if (!isFence(l.text)) {
      (prompt ? prompt.lines : lines).push(l);
      continue;
    }
    if (prompt) {
      pushPrompt(l.text + l.eol);
      continue;
    }
    let last = lines.length - 1;
    while (last >= 0 && isBlank(lines[last])) last--;
    // Пустые строки перед промптом — его: отдельного поля им не нужно.
    const from = last >= 0 && bareLabel(lines[last].text) !== null ? last : last + 1;
    const before = lines.slice(from);
    const text = lines.slice(0, from);
    if (text.some((x) => !isBlank(x))) parts.push(textPart(text, key()));
    else before.unshift(...text);
    prompt = { before: glueLines(before), open: l.text + l.eol, lines: [] };
    lines = [];
  }
  if (prompt) pushPrompt("");
  else if (lines.length) {
    const last = parts[parts.length - 1];
    if (last?.kind === "prompt" && lines.every(isBlank)) last.tail = glueLines(lines);
    else parts.push(textPart(lines, key()));
  }
  return parts;
}

/** Строка ``` внутри промпта закрыла бы его раньше времени — в тексте она не нужна. */
export function cleanPrompt(text: string): string {
  if (!text.includes("```")) return text;
  return linesOf(text)
    .filter((l) => !isFence(l.text))
    .map((l) => l.text + l.eol)
    .join("")
    .replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, "");
}

function partRaw(p: ScenePart, eol: string): string {
  if (p.kind === "text") return p.lead + p.text + p.tail;
  const text = cleanPrompt(p.text);
  const open = /\n$/.test(p.open) || (!text && !p.close) ? p.open : p.open + eol;
  const end = text && p.close && !p.end ? eol : p.end;
  return p.before + open + text + end + p.close + p.tail;
}

export function joinBody(parts: readonly ScenePart[], eol = "\n"): string {
  return parts.map((p, i) => (i < parts.length - 1 ? sealed(partRaw(p, eol), eol) : partRaw(p, eol))).join("");
}

/** Для чего промпт — «Картинка», «Видео»; пусто — без подписи. */
export function promptLabel(p: PromptPart): string {
  const line = linesOf(p.before).find((l) => !isBlank(l));
  const label = line ? bareLabel(line.text) : null;
  return label === null ? "" : nameOf(label);
}

/** Длиннее строка-подпись перестаёт быть подписью (`LABEL_RE`). */
export const PROMPT_LABEL_MAX = 23;

export function withPromptLabel(p: PromptPart, name: string, eol = "\n"): PromptPart {
  const clean = name
    .replace(/[:«»"()\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROMPT_LABEL_MAX)
    .trim();
  if (clean === promptLabel(p)) return p;
  const label = clean ? `Промпт (${clean.charAt(0).toLowerCase()}${clean.slice(1)}):` : "Промпт:";
  const lines = linesOf(p.before);
  const at = lines.findIndex((l) => !isBlank(l));
  if (at < 0) return { ...p, before: `${p.before}${label}${eol}` };
  return { ...p, before: glueLines(lines.map((l, i) => (i === at ? { text: label, eol: l.eol || eol } : l))) };
}

export function blankPart(kind: "text" | "prompt", eol = "\n"): ScenePart {
  return kind === "text"
    ? { kind, key: newKey(), lead: "", text: "", tail: eol }
    : { kind, key: newKey(), before: "", open: `\`\`\`${eol}`, text: "", end: "", close: `\`\`\`${eol}`, tail: "" };
}

/** Дописать часть в конец сцены; промпт от текста отделяем строкой, пустые строки в конце сцены остаются в конце. */
export function appendPart(parts: readonly ScenePart[], part: ScenePart): ScenePart[] {
  const list = [...parts];
  const last = list[list.length - 1];
  if (!last) return [part];
  const m = GAP_RE.exec(last.kind === "prompt" ? last.close + last.tail : last.tail)?.[0] ?? "";
  const eol = /\r\n/.test(m) ? "\r\n" : "\n";
  if (last.kind === "text") list[list.length - 1] = { ...last, tail: eol };
  else list[list.length - 1] = { ...last, close: last.close || `\`\`\`${eol}`, end: last.end || (last.text ? eol : ""), tail: "" };
  const rest = m.replace(/^\r?\n/, "");
  return [...list, { ...part, tail: part.kind === "text" ? eol + rest : rest }];
}

/**
 * Промпт можно написать и строкой: «Промпт: small fox…» — стажёр увидит его
 * промптом с кнопкой (`parseScene` в game/taskText.ts). Та же сцена, где такие
 * строки стоят между ```: для просмотра и счёта.
 */
export function fencePrompts(body: string): string {
  const lines = linesOf(body).map((l) => l.text);
  if (!lines.some((l) => /промпт|prompt/i.test(labelOf(l)?.label ?? ""))) return body;
  const out: string[] = [];
  let fence = false;
  let own: string[] | null = null;
  const close = () => {
    const text = own?.join("\n").trim();
    if (text) out.push("```", text, "```");
    own = null;
  };
  lines.forEach((line, i) => {
    if (isFence(line)) {
      close();
      fence = !fence;
    } else if (!fence) {
      const label = labelOf(line);
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (label) {
        close();
        if (/промпт|prompt/i.test(label.label) && (label.value || (next !== undefined && !isFence(next)))) {
          own = [label.value];
          out.push(`${label.label}:`);
          return;
        }
      } else if (own) {
        // После пустой строки промпт кончился: дальше — просто пояснение.
        if (line.trim() || !own.join("").trim()) {
          own.push(line);
          return;
        }
        close();
      }
    }
    out.push(line);
  });
  close();
  return out.join("\n");
}

/** Сколько непустых промптов увидит стажёр: в сцене или, с `intro`, до первой сцены. */
export function countPrompts(text: string, intro = false): number {
  const body = intro ? text : fencePrompts(text);
  if (!body.includes("```")) return 0;
  let n = 0;
  let inside: boolean | null = null;
  for (const l of linesOf(body)) {
    if (isFence(l.text)) {
      if (inside) n++;
      inside = inside === null ? false : null;
    } else if (inside === false && l.text.trim()) inside = true;
  }
  return inside ? n + 1 : n;
}

/** Пустые промпты, которые так и не заполнили, стажёру не нужны. */
export function dropEmptyPrompts(body: string, eol = "\n"): string {
  const parts = splitBody(body);
  const kept = parts.filter((p) => p.kind === "text" || p.text.trim());
  return kept.length === parts.length ? body : joinBody(kept, eol);
}

// ---------------------------------------------------------------------
// Какая сцена чем была.
// ---------------------------------------------------------------------

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

interface Face {
  whole: string;
  content: string;
  title: string;
  num: number | null;
  words: Map<string, number>;
  size: number;
}

function faceOf(s: Pick<DocScene, "head" | "body">): Face {
  const h = readHead(s.head);
  const body = squash(s.body);
  const words = new Map<string, number>();
  const list = wordsOf(`${h.title} ${body}`);
  for (const w of list) words.set(w, (words.get(w) ?? 0) + 1);
  return {
    whole: `${squash(s.head)}\n${body}`,
    content: body ? `${h.title.toLowerCase()}\n${body}` : "",
    title: h.title.toLowerCase(),
    num: h.num,
    words,
    size: list.length,
  };
}

/** Доля общих слов, 0..1. */
function likeness(a: Face, b: Face): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const [w, n] of a.words) common += Math.min(n, b.words.get(w) ?? 0);
  return (2 * common) / (a.size + b.size);
}

/** Самая длинная цепочка пар, где обе стороны идут по порядку. */
function inOrder(pairs: Array<[number, number]>): Array<[number, number]> {
  const len: number[] = [];
  const prev: number[] = [];
  let best = -1;
  pairs.forEach(([, o], i) => {
    len[i] = 1;
    prev[i] = -1;
    for (let j = 0; j < i; j++) {
      if (pairs[j][1] < o && len[j] + 1 > len[i]) {
        len[i] = len[j] + 1;
        prev[i] = j;
      }
    }
    if (best < 0 || len[i] > len[best]) best = i;
  });
  const out: Array<[number, number]> = [];
  for (let i = best; i >= 0; i = prev[i]) out.unshift(pairs[i]);
  return out;
}

/**
 * Пара для каждой новой сцены среди прежних (индексы). Сначала точные
 * совпадения (в том числе переставленные), затем между ними по порядку —
 * название, номер и общие слова. Одна прежняя сцена — не больше чем одной
 * новой; сомневаемся — null: лучше снять отметку, чем поставить чужую.
 * `trust`: "place" — узнаём и сцену, целиком переписанную на прежнем месте,
 * "text" — только похожие по тексту, "exact" — только одинаковые.
 */
export function matchScenes(
  prev: ReadonlyArray<Pick<DocScene, "head" | "body">>,
  next: ReadonlyArray<Pick<DocScene, "head" | "body">>,
  trust: "place" | "text" | "exact" = "place"
): Array<number | null> {
  const a = prev.map(faceOf);
  const b = next.map(faceOf);
  const out: Array<number | null> = b.map(() => null);
  const taken = new Set<number>();
  const exact = (key: "whole" | "content") => {
    const free = new Map<string, number[]>();
    a.forEach((f, i) => {
      if (f[key] && !taken.has(i)) free.set(f[key], [...(free.get(f[key]) ?? []), i]);
    });
    b.forEach((f, j) => {
      const at = out[j] === null && f[key] ? free.get(f[key])?.shift() : undefined;
      if (at === undefined) return;
      out[j] = at;
      taken.add(at);
    });
  };
  exact("whole");
  exact("content");
  if (trust === "exact") return out;

  const pairs = out.flatMap((o, j): Array<[number, number]> => (o === null ? [] : [[j, o]]));
  const anchors: Array<[number, number]> = [[-1, -1], ...inOrder(pairs), [b.length, a.length]];
  for (let k = 1; k < anchors.length; k++) {
    const news: number[] = [];
    const olds: number[] = [];
    for (let j = anchors[k - 1][0] + 1; j < anchors[k][0]; j++) if (out[j] === null) news.push(j);
    for (let i = anchors[k - 1][1] + 1; i < anchors[k][1]; i++) if (!taken.has(i)) olds.push(i);
    for (const [j, i] of alignGap(a, b, olds, news, trust === "place")) out[j] = i;
  }
  return out;
}

/** Лучшая расстановка пар внутри промежутка, без пересечений. */
function alignGap(a: Face[], b: Face[], olds: number[], news: number[], byPlace: boolean): Array<[number, number]> {
  if (!olds.length || !news.length) return [];
  const same = byPlace && olds.length === news.length;
  const score = (i: number, j: number) => {
    const x = a[olds[i]];
    const y = b[news[j]];
    const title = Boolean(x.title) && x.title === y.title;
    const num = x.num !== null && x.num === y.num;
    const like = likeness(x, y);
    // Сцену переписали на месте: соседи и число сцен прежние — это она же.
    const inPlace = same && i === j && (num || x.num === null || y.num === null);
    if (!title && like < 0.4 && !inPlace) return 0;
    return like + (title ? 1 : 0) + (num ? 0.2 : 0) + (inPlace ? 0.05 : 0);
  };
  const best = Array.from({ length: olds.length + 1 }, () => new Array<number>(news.length + 1).fill(0));
  const gain = olds.map((_, i) => news.map((_, j) => score(i, j)));
  for (let i = olds.length - 1; i >= 0; i--) {
    for (let j = news.length - 1; j >= 0; j--) {
      const pair = gain[i][j] > 0 ? gain[i][j] + best[i + 1][j + 1] : 0;
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], pair);
    }
  }
  const out: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < olds.length && j < news.length) {
    if (gain[i][j] > 0 && best[i][j] === gain[i][j] + best[i + 1][j + 1]) out.push([news[j++], olds[i++]]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

/**
 * Текст правили целиком: разбираем заново и узнаём прежние сцены. `base` —
 * текст, с которого начали: если сцену вырезали и вернули, она всё ещё та же.
 */
export function adoptText(prev: TaskDoc, text: string, base?: TaskDoc): TaskDoc {
  const next = splitTask(text);
  const pairs = matchScenes(prev.scenes, next.scenes);
  const used = new Set(pairs.flatMap((i) => (i === null ? [] : [prev.scenes[i].origin])));
  const lost = base ? matchScenes(base.scenes, next.scenes) : [];
  return {
    ...next,
    scenes: next.scenes.map((s, j) => {
      const i = pairs[j];
      if (i !== null) return { ...s, key: prev.scenes[i].key, origin: prev.scenes[i].origin };
      const back = lost[j] ?? null;
      const origin = back === null ? null : back + 1;
      if (origin === null || used.has(origin)) return { ...s, key: newKey(), origin: null };
      used.add(origin);
      return { ...s, key: newKey(), origin };
    }),
  };
}

/**
 * Пока правили, текст в базе сменился (`theirs`), а оставляем свой: считаем
 * происхождение сцен уже от нового текста — по нему база и переносит отметки.
 * Добавленная здесь сцена остаётся новой, даже если похожа на их сцену: отметку
 * лучше потерять, чем поставить на неснятое.
 */
export function rebase(mine: TaskDoc, base: TaskDoc, theirs: TaskDoc): TaskDoc {
  const now = new Map<number, number>();
  matchScenes(base.scenes, theirs.scenes, "text").forEach((was, i) => {
    if (was !== null) now.set(was + 1, i + 1);
  });
  const known = mine.scenes.map((s) => (s.origin === null ? null : (now.get(s.origin) ?? null)));
  const used = new Set(known);
  const guess = matchScenes(theirs.scenes, mine.scenes, "exact");
  return {
    ...mine,
    scenes: mine.scenes.map((s, i) => {
      const at = s.origin === null ? null : guess[i];
      const origin = known[i] ?? (at !== null && !used.has(at + 1) ? at + 1 : null);
      used.add(origin);
      return { ...s, origin };
    }),
  };
}

// ---------------------------------------------------------------------
// Что изменилось — для предупреждений и сообщения стажёру.
// ---------------------------------------------------------------------

export interface TaskChanges {
  /** Номера сцен в НОВОМ тексте. */
  edited: number[];
  added: number[];
  /** Номера сцен в прежнем тексте. */
  removed: number[];
  moved: boolean;
  /** Поменялось вступление. */
  intro: boolean;
}

/** Та же ли сцена для съёмки: номер и сдвиг тайм-кода без смены длины не считаются. */
export function sameScene(a: Pick<DocScene, "head" | "body">, b: Pick<DocScene, "head" | "body">): boolean {
  const x = readHead(a.head);
  const y = readHead(b.head);
  if (x.title !== y.title || squash(a.body) !== squash(b.body)) return false;
  if (x.time === y.time) return true;
  const p = rangeOf(a.head);
  const q = rangeOf(b.head);
  return Boolean(p && q && p.to - p.from === q.to - q.from);
}

export function changesOf(base: TaskDoc, doc: TaskDoc): TaskChanges {
  const out: TaskChanges = { edited: [], added: [], removed: [], moved: false, intro: squash(base.intro) !== squash(doc.intro) };
  const kept = new Set<number>();
  let last = 0;
  doc.scenes.forEach((s, i) => {
    const old = s.origin === null || kept.has(s.origin) ? undefined : base.scenes[s.origin - 1];
    if (!old || s.origin === null) {
      out.added.push(i + 1);
      return;
    }
    kept.add(s.origin);
    if (s.origin < last) out.moved = true;
    last = Math.max(last, s.origin);
    if (!sameScene(old, s)) out.edited.push(i + 1);
  });
  base.scenes.forEach((_, i) => {
    if (!kept.has(i + 1)) out.removed.push(i + 1);
  });
  return out;
}

/** «2–4 и 7» */
export function numbersText(list: readonly number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    if (j - i > 1) runs.push(`${list[i]}–${list[j]}`);
    else for (let k = i; k <= j; k++) runs.push(String(list[k]));
    i = j;
  }
  return runs.length > 1 ? `${runs.slice(0, -1).join(", ")} и ${runs[runs.length - 1]}` : (runs[0] ?? "");
}
