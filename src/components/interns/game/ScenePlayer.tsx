import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type TouchEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Clapperboard, Copy, Megaphone, Mic, Text, Undo2, Video } from "lucide-react";
import { InternText, TextWindow } from "@/components/interns/InternParts";
import { taskTitle, type InternTask } from "@/services/internService";
import { useAppDialogStore } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { GameButton } from "./GameUi";
import { AskAboutScene } from "./TalkSheet";
import { copyText, sceneName, type RichBlock, type ScenePrompt, type TaskScene, type TaskScript, type TaskWork } from "./taskText";

/** Куда шаг кладёт свою главную кнопку: она одна на весь экран уровня. */
export type Foot = (node: ReactNode) => ReactNode;

const INK = "#221f3d";
const HOLE = 20;

/** Киноплёнка любого цвета: скруглённая перфорация сверху и снизу. */
export function filmStyle(color: string, hole = "#ffffff", pad = 16): CSSProperties {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${HOLE}' height='7'><rect x='5' width='10' height='7' rx='2.2' fill='${hole}'/></svg>`;
  const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  return {
    backgroundColor: color,
    backgroundImage: `${url}, ${url}`,
    backgroundRepeat: "repeat-x",
    backgroundSize: `${HOLE}px 7px`,
    backgroundPositionY: "4.5px, calc(100% - 4.5px)",
    paddingTop: pad,
    paddingBottom: pad,
  };
}

/** Круг с перекрестьем из старого киноракорда: в нём номер сцены, вопроса, пункта. */
export function LeaderDial({ children, size = 56, lit = false, font = 0.36, className }: { children: ReactNode; size?: number; lit?: boolean; /** Размер цифры в долях круга. */ font?: number; className?: string }) {
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 56 56" className="absolute inset-0 h-full w-full" aria-hidden>
        <circle cx="28" cy="28" r="26.5" fill={lit ? "var(--game-sun, #ffc234)" : "#fff"} stroke={INK} strokeWidth="2.5" />
        <path d="M28 2v52M2 28h52" stroke={INK} strokeOpacity="0.2" strokeWidth="1.5" />
        <circle cx="28" cy="28" r="20" fill={lit ? "#ffd876" : "var(--level-tint, #eeedfc)"} stroke={INK} strokeOpacity="0.45" strokeWidth="1.5" />
      </svg>
      <span className="ig-display relative font-bold leading-none text-[#221f3d]" style={{ fontSize: size * font }}>
        {children}
      </span>
    </span>
  );
}

/** Готовый промпт: огромная «Копировать» и текст под ней. */
export function PromptCard({ prompt, title, compact = false }: { prompt: ScenePrompt; title?: string; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const textRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = textRef.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 4);
  }, [open, prompt.text]);
  useEffect(() => {
    if (state !== "ok") return;
    const t = window.setTimeout(() => setState("idle"), 2600);
    return () => window.clearTimeout(t);
  }, [state]);

  async function copy() {
    if (await copyText(prompt.text)) {
      setState("ok");
      return;
    }
    setState("fail");
    setOpen(true);
    // Буфер закрыт браузером — выделяем текст, останется нажать «Копировать» самому.
    const el = textRef.current;
    const sel = window.getSelection();
    if (el && sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  const label = title ?? (prompt.name ? `Промпт: ${prompt.name.toLowerCase()}` : null);
  return (
    <div>
      {label ? <p className="mb-1.5 text-[13px] font-semibold text-[#221f3d]">{label}</p> : null}
      <GameButton tone={state === "ok" ? "mint" : "sun"} size={compact ? "md" : "lg"} className="relative z-[1] w-full" onClick={() => void copy()}>
        {state === "ok" ? <Check className="ig-pop h-5 w-5" strokeWidth={3} aria-hidden /> : <Copy className="h-5 w-5" aria-hidden />}
        {state === "ok" ? "Скопировано" : "Копировать промпт"}
      </GameButton>
      <div className="relative -mt-3 rounded-b-2xl border-2 border-t-0 border-[#c9c4e6] bg-[#f7f6fd] px-3.5 pb-2.5 pt-6">
        <pre
          ref={textRef}
          className={cn(
            "whitespace-pre-wrap break-words font-mono text-[12.5px] leading-5 text-[#221f3d]",
            open ? "max-h-[46dvh] overflow-y-auto" : "max-h-[80px] overflow-hidden"
          )}
        >
          {prompt.text}
        </pre>
        {long || open ? (
          <button
            type="button"
            className="mt-1 inline-flex min-h-11 items-center gap-1 rounded-lg text-[13px] font-semibold text-[#221f3d] underline decoration-[#c9c4e6] decoration-2 underline-offset-4 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#221f3d]"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Свернуть промпт" : "Показать промпт целиком"}
          </button>
        ) : null}
        {compact ? null : <p className="mt-1 text-[13px] leading-5 text-muted-foreground">Вставьте его в нейросеть, где делаете видео.</p>}
        <p className="sr-only" role="status">
          {state === "ok" ? "Промпт скопирован" : ""}
        </p>
        {state === "fail" ? (
          <p className="mt-1 text-[13px] font-medium text-destructive" role="alert">
            Браузер не дал скопировать. Текст выделен, скопируйте его вручную.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Текст и промпты вперемешку, как написал ответственный. */
export function RichBlocks({ blocks, className }: { blocks: readonly RichBlock[]; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {blocks.map((b, i) =>
        b.kind === "prompt" ? <PromptCard key={i} prompt={b} compact /> : <InternText key={i} text={b.text} className="text-[15px] leading-6" />
      )}
    </div>
  );
}

const HAS_FOCUS_RING = "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#221f3d]";

function RoundButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[#221f3d] bg-white text-[#221f3d] transition-transform hover:bg-[#eeedfc] active:translate-y-0.5 disabled:border-[#c9c4e6] disabled:text-[#c9c4e6]",
        HAS_FOCUS_RING
      )}
    >
      {children}
    </button>
  );
}

/** Уголки видоискателя вокруг «Что в кадре». */
function Viewfinder({ children }: { children: ReactNode }) {
  const corner = "pointer-events-none absolute h-4 w-4 border-[var(--level)]";
  return (
    <div className="relative rounded-xl px-4 py-3.5" style={{ background: "var(--level-tint)" }}>
      <span aria-hidden className={cn(corner, "left-1.5 top-1.5 rounded-tl-md border-l-[3px] border-t-[3px]")} />
      <span aria-hidden className={cn(corner, "right-1.5 top-1.5 rounded-tr-md border-r-[3px] border-t-[3px]")} />
      <span aria-hidden className={cn(corner, "bottom-1.5 left-1.5 rounded-bl-md border-b-[3px] border-l-[3px]")} />
      <span aria-hidden className={cn(corner, "bottom-1.5 right-1.5 rounded-br-md border-b-[3px] border-r-[3px]")} />
      {children}
    </div>
  );
}

function FieldLabel({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--level-ink)]">
      {icon}
      {children}
    </p>
  );
}

/** Озвучка — облачко реплики; копируем без внешних кавычек, диктору они не нужны. */
function VoiceBubble({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const clean = /^«([^«»]*)»\.?$/.exec(text)?.[1] ?? text;
  return (
    <div className="relative ml-2 rounded-2xl rounded-tl-md border-2 border-[#c9c4e6] bg-white py-2.5 pl-3.5 pr-1.5">
      <span aria-hidden className="absolute -left-[9px] top-2 h-4 w-4 rotate-45 rounded-[3px] border-b-2 border-l-2 border-[#c9c4e6] bg-white" />
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <FieldLabel icon={<Mic className="h-4 w-4" aria-hidden />}>Озвучка</FieldLabel>
          <InternText text={text} className="text-[16px] leading-6" />
        </div>
        <button
          type="button"
          aria-label={copied ? "Озвучка скопирована" : "Копировать озвучку"}
          title="Копировать озвучку"
          onClick={async () => {
            if (!(await copyText(clean))) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          }}
          className={cn("inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#5a567a] hover:bg-[#eeedfc]", copied && "text-success", HAS_FOCUS_RING)}
        >
          {copied ? <Check className="ig-pop h-5 w-5" strokeWidth={3} aria-hidden /> : <Copy className="h-[18px] w-[18px]" aria-hidden />}
        </button>
      </div>
    </div>
  );
}

/** Хлопушка поверх кадра: щёлк — и сцена снята. */
function ClapOverlay({ name }: { name: string }) {
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden rounded-[14px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: [0, 1, 1, 0] }}
      transition={{ duration: 0.95, times: [0, 0.08, 0.78, 1] }}
    >
      <motion.div className="absolute inset-0 bg-[#221f3d]" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.34, 0.34, 0] }} transition={{ duration: 0.95, times: [0, 0.1, 0.75, 1] }} />
      <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0, 0.85, 0] }} transition={{ duration: 0.95, times: [0, 0.25, 0.28, 0.45] }} />
      <motion.svg
        viewBox="-30 -40 300 270"
        className="relative w-[min(78%,320px)]"
        initial={{ scale: 0.6, rotate: -8 }}
        animate={{ scale: [0.6, 1.04, 1.1, 1], rotate: [-8, -2, 2, 0] }}
        transition={{ duration: 0.5, times: [0, 0.4, 0.55, 1], ease: "easeOut" }}
      >
        <motion.g
          stroke="#ffc234"
          strokeWidth="9"
          strokeLinecap="round"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 0, 1, 0] }}
          transition={{ duration: 0.95, times: [0, 0.26, 0.3, 0.62] }}
        >
          <path d="M120 22V-24M58 28L34 -10M182 28L206 -10M10 46L-20 24M230 46L260 24" />
        </motion.g>
        <rect x="16" y="82" width="208" height="126" rx="14" fill="#221f3d" stroke="#fff" strokeWidth="5" />
        <rect x="16" y="66" width="208" height="28" rx="6" fill="#fff" stroke="#221f3d" strokeWidth="4" />
        <path d="M34 68l18 24M74 68l18 24M114 68l18 24M154 68l18 24M194 68l18 24" stroke="#221f3d" strokeWidth="14" />
        <motion.g
          style={{ originX: 0, originY: 1 }}
          initial={{ rotate: -28 }}
          animate={{ rotate: [-28, -34, 0, -5, 0] }}
          transition={{ duration: 0.45, times: [0, 0.3, 0.58, 0.78, 1], ease: "easeIn" }}
        >
          <rect x="16" y="36" width="208" height="28" rx="6" fill="#fff" stroke="#221f3d" strokeWidth="4" />
          <path d="M52 38l-18 24M92 38l-18 24M132 38l-18 24M172 38l-18 24M212 38l-18 24" stroke="#221f3d" strokeWidth="14" />
        </motion.g>
        <circle cx="26" cy="66" r="7" fill="#ffc234" stroke="#221f3d" strokeWidth="4" />
        <path d="M32 134h176M32 166h176M120 134v32" stroke="#fff" strokeOpacity="0.4" strokeWidth="2" />
        <text x="120" y="123" textAnchor="middle" fill="#fff" className="ig-display" fontSize="21" fontWeight="700">
          {name.length > 14 ? `${name.slice(0, 13)}…` : name}
        </text>
        <text x="120" y="194" textAnchor="middle" fill="#ffc234" className="ig-display" fontSize="19" fontWeight="700">
          Снято!
        </text>
      </motion.svg>
    </motion.div>
  );
}

function SceneFrame({ taskId, scene, position, total, shot, onStep, canUnmark, onUnmark }: { taskId: string; scene: TaskScene; position: number; total: number; shot: boolean; onStep: (d: 1 | -1) => void; canUnmark: boolean; onUnmark: () => void }) {
  const empty = !scene.visual && !scene.voice && !scene.prompts.length && !scene.notes;
  return (
    <div className="flex flex-col gap-3 p-3.5 sm:p-4">
      <div className="flex items-center gap-3">
        <LeaderDial lit={shot}>{shot ? <Check className="ig-pop h-6 w-6" strokeWidth={3.5} aria-hidden /> : (scene.num ?? "•")}</LeaderDial>
        <div className="min-w-0 flex-1">
          <h3 className="ig-display text-[19px] font-bold leading-tight text-[#221f3d]">{sceneName(scene)}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
            {scene.time ? (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#221f3d] px-1.5 py-0.5 font-mono text-[12px] font-medium text-white">
                <span aria-hidden className={cn("h-2 w-2 rounded-full bg-[#ff4d5e]", !shot && "ig-rec")} />
                {scene.time}
              </span>
            ) : null}
            {scene.num !== null && scene.title ? <span className="min-w-0 font-medium text-[#221f3d]">{scene.title}</span> : null}
            {shot ? <span className="font-semibold text-success">снята</span> : null}
          </p>
        </div>
        <div className="flex gap-1.5">
          <RoundButton label="Предыдущая сцена" disabled={position === 0} onClick={() => onStep(-1)}>
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </RoundButton>
          <RoundButton label="Следующая сцена" disabled={position === total - 1} onClick={() => onStep(1)}>
            <ChevronRight className="h-5 w-5" aria-hidden />
          </RoundButton>
        </div>
      </div>

      {scene.visual ? (
        <Viewfinder>
          <FieldLabel icon={<Video className="h-4 w-4" aria-hidden />}>Что в кадре</FieldLabel>
          <InternText text={scene.visual} className="text-[17px] font-medium leading-[1.5]" />
        </Viewfinder>
      ) : null}
      {scene.voice ? <VoiceBubble text={scene.voice} /> : null}
      {scene.prompts.map((p, i) => (
        <PromptCard key={i} prompt={p} title={scene.prompts.length > 1 ? (p.name ?? `Промпт ${i + 1}`) : undefined} />
      ))}
      {scene.notes ? <InternText text={scene.notes} className="rounded-xl bg-[#f7f6fd] px-3.5 py-2.5 text-[15px] leading-6" /> : null}
      {empty ? <p className="text-[15px] text-muted-foreground">В этом разделе только заголовок.</p> : null}
      <AskAboutScene taskId={taskId} scene={scene.id} />
      {shot && canUnmark ? (
        <button
          type="button"
          onClick={onUnmark}
          className={cn("inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg px-1 text-[14px] font-semibold text-[#221f3d] underline decoration-[#c9c4e6] decoration-2 underline-offset-4", HAS_FOCUS_RING)}
        >
          <Undo2 className="h-4 w-4" aria-hidden />
          Переснять эту сцену
        </button>
      ) : null}
    </div>
  );
}

/** Ряд лампочек: снятая сцена зажжена. */
function Bulbs({ scenes, index, done, onPick }: { scenes: readonly TaskScene[]; index: number; done: ReadonlySet<number>; onPick: (i: number) => void }) {
  const rowRef = useRef<HTMLDivElement>(null);
  // Не влезли — края тают: видно, что ряд продолжается.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const ro = new ResizeObserver(() => setWide(row.scrollWidth > row.clientWidth + 2));
    ro.observe(row);
    return () => ro.disconnect();
  }, [scenes.length]);
  useEffect(() => {
    const row = rowRef.current;
    const el = row?.children[index] as HTMLElement | undefined;
    if (row && el) row.scrollTo({ left: el.offsetLeft - row.clientWidth / 2 + el.clientWidth / 2, behavior: "smooth" });
  }, [index]);
  return (
    <div
      ref={rowRef}
      role="group"
      aria-label="Все сцены"
      className="relative flex overflow-x-auto px-3 pb-2 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={wide ? { maskImage: "linear-gradient(90deg, transparent, #000 18px, #000 calc(100% - 40px), transparent)" } : undefined}
    >
      {scenes.map((s, i) => {
        const lit = done.has(s.id);
        const here = i === index;
        return (
          <button
            key={s.id}
            type="button"
            onClick={() => onPick(i)}
            aria-current={here ? "true" : undefined}
            aria-label={`${sceneName(s)}${lit ? ", снята" : ", не снята"}`}
            className={cn("group flex h-12 min-w-[44px] flex-1 items-center justify-center rounded-xl", HAS_FOCUS_RING, "focus-visible:outline-offset-[-3px]")}
          >
            <span
              className={cn(
                "ig-display flex items-center justify-center rounded-full border-2 text-[13px] font-bold leading-none transition-[transform,background-color,box-shadow] duration-300 motion-reduce:transition-none",
                here ? "h-10 w-10 border-[3px] border-[#221f3d]" : "h-8 w-8 group-hover:scale-110",
                lit
                  ? "bg-[#ffc234] text-[#221f3d] shadow-[0_0_0_4px_rgb(255_194_52/0.32)]"
                  : here
                    ? "bg-white text-[#221f3d]"
                    : "bg-[#eceaf7] text-[#5a567a]",
                !here && (lit ? "border-[#c98a00]" : "border-[#c9c4e6]")
              )}
            >
              {s.num ?? "•"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Коротко о ролике и просьба ответственного — над кадром, целиком по нажатию. */
function Brief({ title, intro, instructions }: { title: string; intro: string; instructions: string }) {
  const [open, setOpen] = useState(false);
  const more = intro.replace(/\s+/g, " ").trim() !== title.trim() || instructions.length > 110 || instructions.includes("\n") || title.length > 80;
  if (!title && !instructions) return null;
  return (
    <div className="mx-3 mt-3 rounded-2xl border-2 border-[#c9c4e6] bg-white px-3.5 py-2.5 sm:mx-4">
      {open ? (
        intro ? (
          <InternText text={intro} className="text-[15px] leading-6" />
        ) : null
      ) : title ? (
        <p className="line-clamp-2 text-[15px] font-semibold leading-snug">{title}</p>
      ) : null}
      {instructions ? (
        <div className={cn("flex gap-2 text-[14px] leading-[1.45]", (title || intro) && "mt-1.5")}>
          <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-[var(--level-ink)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <span className="sr-only">Ответственный просит: </span>
            {open ? <InternText text={instructions} className="text-[14px] leading-[1.45]" /> : <p className="line-clamp-2">{instructions.replace(/^#+\s*/gm, "").replace(/`{3}/g, "")}</p>}
          </div>
        </div>
      ) : null}
      {more ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn("-mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg text-[13px] font-semibold text-[var(--level-ink)]", HAS_FOCUS_RING)}
        >
          {open ? "Свернуть" : "Читать целиком"}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/** Задание вернули — что исправить, первым на экране. */
export function ReturnedCard({ note, take }: { note: string; take: number }) {
  return (
    <section className="mx-3 mt-3 overflow-hidden rounded-2xl border-2 border-[#221f3d] bg-[#fff3d1] sm:mx-4" aria-label="Что исправить">
      <div aria-hidden className="h-2.5" style={{ background: `repeating-linear-gradient(115deg, ${INK} 0 14px, #ffc234 14px 28px)` }} />
      <div className="px-3.5 pb-3 pt-2.5">
        <h3 className="ig-display flex items-center gap-2 text-[16px] font-bold">
          <Undo2 className="h-5 w-5" aria-hidden />
          Дубль {take}: что исправить
        </h3>
        <InternText text={note} className="mt-1 max-h-[30dvh] overflow-y-auto text-[15px] leading-6" />
      </div>
    </section>
  );
}

export function ScenePlayer({
  task,
  script,
  work,
  mode,
  foot,
  onSpark,
  onToSubmit,
  onClose,
}: {
  task: InternTask;
  script: TaskScript;
  work: TaskWork;
  /** work — снимает; view — уже сдано, только посмотреть; preview — глазами стажёра у ответственного. */
  mode: "work" | "view" | "preview";
  foot: Foot;
  onSpark: () => void;
  onToSubmit: () => void;
  onClose: () => void;
}) {
  const { scenes } = script;
  const total = scenes.length;
  const { done, mark } = work;
  const reduced = Boolean(useReducedMotion());
  const [index, setIndex] = useState(() => {
    if (mode === "view") return 0;
    const first = scenes.findIndex((s) => !done.has(s.id));
    return first < 0 ? 0 : first;
  });
  const [dir, setDir] = useState<1 | -1>(1);
  const [clap, setClap] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const bandRef = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const touch = useRef<{ x: number; y: number; side: boolean | null } | null>(null);

  const scene = scenes[Math.min(index, Math.max(0, total - 1))];
  const doneCount = done.size;
  const allDone = total > 0 && doneCount >= total;

  const go = useCallback(
    (to: number) => {
      if (to < 0 || to >= total) return;
      setDir(to >= index ? 1 : -1);
      setIndex(to);
      // Читали промпт внизу кадра — новая сцена должна начаться с начала.
      const band = bandRef.current;
      const box = band?.closest<HTMLElement>("[data-ig-scroll]");
      if (band && box) {
        const d = band.getBoundingClientRect().top - box.getBoundingClientRect().top;
        if (d < 0) box.scrollBy({ top: d - 56, behavior: "smooth" });
      }
    },
    [index, total]
  );

  const nextUnshot = useMemo(() => {
    for (let k = 1; k <= total; k++) {
      const i = (index + k) % total;
      if (i !== index && !done.has(scenes[i].id)) return i;
    }
    return -1;
  }, [done, index, scenes, total]);

  function take() {
    if (clap || !scene) return;
    const last = nextUnshot < 0;
    mark(scene.id, true);
    const finish = () => {
      if (last) void salute();
      else go(nextUnshot);
    };
    if (reduced) {
      onSpark();
      finish();
      return;
    }
    setClap(sceneName(scene));
    timers.current.push(
      window.setTimeout(onSpark, 260),
      window.setTimeout(() => {
        setClap(null);
        finish();
      }, 900)
    );
  }

  async function salute() {
    if (reduced) return;
    const box = bandRef.current?.getBoundingClientRect();
    const { default: confetti } = await import("canvas-confetti");
    void confetti({
      particleCount: 90,
      spread: 80,
      startVelocity: 38,
      zIndex: 60,
      origin: box ? { x: (box.left + box.width / 2) / window.innerWidth, y: Math.min(0.8, (box.top + 120) / window.innerHeight) } : undefined,
      colors: ["#ffc234", "#ef4b5f", "#3e8bf2", "#2bb98b", "#8a5be8"],
      disableForReducedMotion: true,
    });
  }

  useEffect(() => {
    if (whole || total < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || useAppDialogStore.getState().active) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      if (!clap) go(index + (e.key === "ArrowRight" ? 1 : -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clap, go, index, total, whole]);

  const onTouchStart = (e: TouchEvent) => {
    touch.current = e.touches.length === 1 && !clap ? { x: e.touches[0].clientX, y: e.touches[0].clientY, side: null } : null;
  };
  const onTouchMove = (e: TouchEvent) => {
    const t = touch.current;
    if (!t) return;
    const dx = e.touches[0].clientX - t.x;
    const dy = e.touches[0].clientY - t.y;
    if (t.side === null && Math.hypot(dx, dy) > 8) t.side = Math.abs(dx) > Math.abs(dy) * 1.4;
    if (t.side) setPull((index === 0 && dx > 0) || (index === total - 1 && dx < 0) ? dx * 0.25 : dx);
  };
  const onTouchEnd = () => {
    const t = touch.current;
    touch.current = null;
    if (t?.side && Math.abs(pull) > 60) go(index + (pull < 0 ? 1 : -1));
    setPull(0);
  };

  const title = taskTitle(script.intro, 200);
  // Начал снимать — кадр важнее: вводная уезжает под него. Решаем один раз, чтобы экран не прыгал.
  const [briefFirst] = useState(() => mode !== "view" && done.size === 0 && !task.returnNote);
  const brief = <Brief title={title} intro={script.intro} instructions={task.instructions} />;
  const returned = task.status === "active" && task.returnNote ? <ReturnedCard note={task.returnNote} take={task.returns + 1} /> : null;
  const mapButton = (
    <GameButton tone="level" size="lg" className="w-full" onClick={onClose}>
      На карту
    </GameButton>
  );

  // Задание без сцен: один кадр со всем текстом.
  if (!scene) {
    return (
      <div className="pb-5">
        {returned}
        {task.instructions ? <Brief title="" intro="" instructions={task.instructions} /> : null}
        <div className="mt-3" style={filmStyle(INK)}>
          <div className="mx-3 rounded-[14px] bg-white p-4 sm:mx-4">
            <FieldLabel icon={<Clapperboard className="h-4 w-4" aria-hidden />}>Что снять</FieldLabel>
            <InternText text={task.scenario} className="text-[16px] leading-7" />
          </div>
        </div>
        {foot(
          mode === "view" ? (
            mapButton
          ) : (
            <GameButton
              size="lg"
              className="w-full"
              disabled={mode === "preview"}
              onClick={() => {
                if (!work.read) {
                  work.patch({ read: true });
                  onSpark();
                }
                onToSubmit();
              }}
            >
              {work.read ? "К сдаче работы" : "Задание понятно, к сдаче"}
            </GameButton>
          )
        )}
      </div>
    );
  }

  const shot = done.has(scene.id);
  return (
    <div className="pb-5">
      {returned}
      {briefFirst ? brief : null}

      <div className="mt-1.5 flex items-center justify-between gap-2 px-4 sm:px-5">
        <p className="text-[14px] font-semibold" role="status">
          {allDone ? "Все сцены сняты" : `Снято ${doneCount} из ${total}`}
        </p>
        <button
          type="button"
          onClick={() => setWhole((v) => !v)}
          aria-pressed={whole}
          className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-[14px] font-semibold text-[var(--level-ink)]", HAS_FOCUS_RING)}
        >
          {whole ? <Clapperboard className="h-4 w-4" aria-hidden /> : <Text className="h-4 w-4" aria-hidden />}
          {whole ? "По сценам" : "Весь текст"}
        </button>
      </div>
      {work.offline ? (
        <p role="status" className="mx-4 mb-2 rounded-xl bg-[#fff3d1] px-3 py-2 text-[13.5px] font-medium leading-[1.4] sm:mx-5">
          Нет связи — отметки сохранены на этом устройстве, отправим сами.
        </p>
      ) : null}

      {whole ? (
        <TextWindow tall className="mx-3 sm:mx-4">
          <InternText
            text={task.scenario}
            className="text-[15px]"
            checks={mode === "work" ? { done, onToggle: (i) => mark(i, !done.has(i)) } : undefined}
          />
        </TextWindow>
      ) : (
        <>
          <Bulbs scenes={scenes} index={index} done={done} onPick={(i) => !clap && go(i)} />
          <motion.div
            ref={bandRef}
            className="relative touch-pan-y overflow-hidden"
            style={filmStyle(INK)}
            initial={false}
            animate={{ backgroundPositionX: `${-index * HOLE * 9 + pull}px` }}
            transition={{ duration: reduced || pull ? 0 : 0.45, ease: [0.25, 0.8, 0.3, 1] }}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchEnd}
          >
            {index > 0 ? <span aria-hidden className="absolute bottom-4 left-0 top-4 w-2 rounded-r-lg bg-white/85" /> : null}
            {index < total - 1 ? <span aria-hidden className="absolute bottom-4 right-0 top-4 w-2 rounded-l-lg bg-white/85" /> : null}
            <AnimatePresence mode="popLayout" initial={false} custom={dir}>
              <motion.article
                key={scene.id}
                aria-label={`${sceneName(scene)}, ${index + 1} из ${total}`}
                custom={dir}
                variants={{
                  in: (d: number) => ({ x: reduced ? 0 : `${d * 104}%`, opacity: reduced ? 0 : 1 }),
                  on: { x: 0, opacity: 1 },
                  out: (d: number) => ({ x: reduced ? 0 : `${d * -104}%`, opacity: reduced ? 0 : 1 }),
                }}
                initial="in"
                animate="on"
                exit="out"
                transition={{ duration: reduced ? 0.01 : 0.45, ease: [0.25, 0.8, 0.3, 1] }}
                className="relative mx-4 sm:mx-5"
              >
                <div
                  className={cn("relative rounded-[14px] bg-white transition-shadow duration-300", shot && "shadow-[0_0_0_4px_#ffc234]")}
                  style={pull ? { transform: `translateX(${pull}px)` } : undefined}
                >
                  <SceneFrame
                    taskId={task.id}
                    scene={scene}
                    position={index}
                    total={total}
                    shot={shot}
                    onStep={(d) => !clap && go(index + d)}
                    canUnmark={mode === "work" && !clap}
                    onUnmark={() => mark(scene.id, false)}
                  />
                  {clap ? <ClapOverlay name={clap} /> : null}
                </div>
              </motion.article>
            </AnimatePresence>
          </motion.div>
          {total > 1 ? (
            <p className="px-4 pt-2 text-center text-[13px] text-muted-foreground">
              <span className="[@media(pointer:coarse)]:hidden">Листайте стрелками на клавиатуре</span>
              <span className="hidden [@media(pointer:coarse)]:inline">Листайте кадр пальцем в сторону</span>
            </p>
          ) : null}
        </>
      )}
      {briefFirst ? null : brief}

      {foot(
        mode === "view" ? (
          mapButton
        ) : whole ? (
          <GameButton tone="level" size="lg" className="w-full" onClick={() => setWhole(false)}>
            <Clapperboard className="h-5 w-5" aria-hidden />
            Вернуться к сценам
          </GameButton>
        ) : clap || !shot ? (
          <GameButton size="lg" className="w-full" onClick={take} disabled={mode === "preview"} aria-disabled={Boolean(clap)}>
            <Clapperboard className="h-6 w-6" aria-hidden />
            <span className="flex flex-col items-start text-left">
              <span className="text-[1.1rem]">Снято</span>
              <span className="font-[family-name:var(--game-text)] text-[13px] font-medium">
                {scene.num === index + 1 ? `Сцена ${scene.num} из ${total}` : sceneName(scene)}
              </span>
            </span>
          </GameButton>
        ) : nextUnshot >= 0 ? (
          <GameButton tone="level" size="lg" className="w-full" onClick={() => go(nextUnshot)}>
            Дальше: {sceneName(scenes[nextUnshot]).toLowerCase()}
          </GameButton>
        ) : (
          <GameButton tone="mint" size="lg" className="w-full" onClick={onToSubmit}>
            <Check className="h-6 w-6" strokeWidth={3} aria-hidden />
            Всё снято, к сдаче
          </GameButton>
        )
      )}
    </div>
  );
}
