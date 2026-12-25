import { useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown, ClipboardPaste, ExternalLink, Link2, Loader2, MessageCircle, Send } from "lucide-react";
import { InternText } from "@/components/interns/InternParts";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { submitInternTask, type InternTask } from "@/services/internService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { formatCount } from "@/utils/format";
import { XP, gradeXp } from "@/utils/internGame";
import { GameButton, Stars } from "./GameUi";
import { LeaderDial, type Foot } from "./ScenePlayer";
import { copyText, normalizeLink, safeHref, type TaskWork } from "./taskText";

const RING = "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#221f3d]";

const CHECKS = [
  "Все сцены на месте и идут по порядку",
  "Герой одинаковый от начала до конца",
  "Озвучку хорошо слышно, музыка её не глушит",
  "Ссылка открывается без вашего аккаунта",
] as const;

const DRIVE_STEPS = [
  "Загрузите ролик на Google Диск.",
  "Нажмите на файл правой кнопкой (на телефоне — три точки) и выберите «Поделиться».",
  "Поставьте доступ «Все, у кого есть ссылка».",
  "Нажмите «Копировать ссылку» и вставьте её сюда.",
] as const;

export interface SentWork {
  link: string | null;
  note: string | null;
  at: number;
}

export function SubmitStep({
  ws,
  task,
  work,
  sceneTotal,
  readOnly,
  foot,
  onBackToScenes,
  onSent,
}: {
  ws: string;
  task: InternTask;
  work: TaskWork;
  sceneTotal: number;
  readOnly: boolean;
  foot: Foot;
  onBackToScenes: () => void;
  onSent: (sent: SentWork) => Promise<void>;
}) {
  const [help, setHelp] = useState(false);
  const [nudged, setNudged] = useState(false);
  const [checks, setChecks] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const { link, state } = normalizeLink(work.link);
  const left = Math.max(0, sceneTotal - work.done.size);
  const oldLink = task.returns > 0 ? safeHref(task.submitLink) : null;
  const canPaste = typeof navigator !== "undefined" && Boolean(navigator.clipboard?.readText);

  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) work.patch({ link: text.slice(0, 1000) });
    } catch {
      linkRef.current?.focus();
    }
  }

  /** Нет ссылки — сначала показать поле; второе нажатие сдаст и без неё. */
  function finish() {
    if (busy || readOnly) return;
    if (state === "bad" || (state === "empty" && !nudged)) {
      setNudged(true);
      // Не scrollIntoView: он двигает и саму панель, и шапка уровня уезжает за край.
      const box = linkRef.current?.closest<HTMLElement>("[data-ig-scroll]");
      if (box && linkRef.current) box.scrollBy({ top: linkRef.current.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3, behavior: "smooth" });
      window.setTimeout(() => linkRef.current?.focus({ preventScroll: true }), 350);
      return;
    }
    void submit();
  }

  async function submit() {
    const ok = await confirmDialog({
      title: "Сдать работу на проверку?",
      description: [
        "Ответственный получит уведомление.",
        state === "ok" ? "" : "Ссылки нет, ролик он не увидит. Лучше вставить её.",
        work.done.size > 0 && left > 0 ? `Не отмечено сцен: ${left}.` : "",
        "После сдачи изменить нельзя.",
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: "Да, сдать",
      cancelLabel: "Ещё не всё",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      // После сдачи база отметок сцен уже не примет — дописываем их раньше.
      await work.flush();
      await submitInternTask(ws, task.id, link, work.note);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сдать работу");
      setBusy(false);
      return;
    }
    work.clear();
    await onSent({ link: link || null, note: work.note.trim() || null, at: Date.now() });
  }

  return (
    <div className="px-4 pb-6 pt-4 sm:px-5">
      <h3 className="ig-display text-[20px] font-bold leading-tight">Сдать ролик</h3>
      <p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">Ответственный посмотрит его по ссылке и поставит оценку от 1 до 10.</p>

      <div className={cn("mt-4 rounded-2xl border-2 p-3.5 transition-colors", nudged && state !== "ok" ? "border-[#c98a00] bg-[#fff8e4]" : state === "ok" ? "border-success bg-[#f3fbf7]" : "border-[#221f3d] bg-white")}>
        <label htmlFor="ig-link" className="flex items-center gap-2 text-[16px] font-semibold">
          <Link2 className="h-5 w-5 text-[var(--level-ink)]" aria-hidden />
          Ссылка на готовый ролик
        </label>
        <div className="mt-2.5 flex gap-2">
          <Input
            ref={linkRef}
            id="ig-link"
            value={work.link}
            onChange={(e) => {
              setCopied(false);
              work.patch({ link: e.target.value });
            }}
            placeholder="drive.google.com/…"
            inputMode="url"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            maxLength={1000}
            disabled={busy || readOnly}
            aria-invalid={state === "bad"}
            aria-describedby="ig-link-state"
            className="h-12 min-w-0 flex-1 rounded-xl border-2 bg-white text-[16px]"
          />
          {canPaste && state !== "ok" && !readOnly ? (
            <GameButton tone="paper" size="sm" className="shrink-0" onClick={() => void paste()}>
              <ClipboardPaste className="h-4 w-4" aria-hidden />
              Вставить
            </GameButton>
          ) : null}
        </div>
        <div id="ig-link-state" aria-live="polite" className="text-[14px] leading-5">
          {state === "bad" ? (
            <p className="mt-2 font-medium text-destructive">Это не похоже на ссылку. Скопируйте её целиком.</p>
          ) : state === "ok" ? (
            <div className="mt-2">
              <p className="flex items-center gap-1.5 font-semibold text-success">
                <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
                Ссылка на месте
              </p>
              {safeHref(link) ? (
                <>
                  <p className="flex flex-wrap items-center gap-x-4">
                    <a href={safeHref(link)!} target="_blank" rel="noopener noreferrer" className={cn("inline-flex min-h-11 items-center gap-1 rounded-lg font-semibold text-[var(--level-ink)] underline underline-offset-4", RING)}>
                      Открыть ссылку
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                    <button
                      type="button"
                      onClick={() => void copyText(link).then(setCopied)}
                      className={cn("inline-flex min-h-11 items-center gap-1 rounded-lg font-semibold text-[var(--level-ink)] underline underline-offset-4", RING)}
                    >
                      {copied ? "Скопирована" : "Скопировать ссылку"}
                    </button>
                  </p>
                  <p className="text-muted-foreground">Откройте её в окне инкогнито — так ролик увидит ответственный.</p>
                </>
              ) : null}
            </div>
          ) : nudged ? (
            <p className="mt-2 font-medium">Вставьте ссылку и снова нажмите «Сдать работу». Ссылки нет? Просто нажмите ещё раз.</p>
          ) : oldLink ? (
            <p className="mt-2">
              Прошлый раз вы сдавали другую ссылку.{" "}
              <button type="button" onClick={() => work.patch({ link: task.submitLink ?? "" })} className={cn("min-h-11 rounded font-semibold text-[var(--level-ink)] underline underline-offset-4", RING)}>
                Файл тот же, вставить её
              </button>
            </p>
          ) : null}
        </div>
        <button
          type="button"
          aria-expanded={help}
          onClick={() => setHelp((v) => !v)}
          className={cn("-mb-1 mt-1 inline-flex min-h-11 items-center gap-1 rounded-lg text-[14px] font-semibold text-[var(--level-ink)]", RING)}
        >
          Как поделиться с Google Диска
          <ChevronDown className={cn("h-4 w-4 transition-transform", help && "rotate-180")} aria-hidden />
        </button>
        {help ? (
          <ol className="mb-1 mt-1 flex flex-col gap-2.5 rounded-xl bg-[var(--level-tint)] p-3 text-[14px] leading-5">
            {DRIVE_STEPS.map((s, i) => (
              <li key={s} className="flex items-start gap-2.5">
                <span className="ig-display flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--level)] text-[12px] font-bold text-white">{i + 1}</span>
                <span className="min-w-0 pt-0.5">{s}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      {left > 0 && work.done.size > 0 ? (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 rounded-2xl bg-[#fff3d1] px-3.5 py-1.5 text-[14px]">
          <span className="py-1.5">Не отмечено: {formatCount(left, ["сцена", "сцены", "сцен"])}.</span>
          <button type="button" onClick={onBackToScenes} className={cn("inline-flex min-h-11 items-center rounded-lg font-semibold underline underline-offset-4", RING)}>
            Вернуться к съёмке
          </button>
        </p>
      ) : null}

      <fieldset className="mt-5">
        <legend className="text-[16px] font-semibold">Проверьте перед сдачей</legend>
        <div className="mt-1.5 flex flex-col">
          {CHECKS.map((c, i) => {
            const on = checks.has(i);
            return (
              <label key={c} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-1 text-[15px] leading-snug has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-[#221f3d]">
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() =>
                    setChecks((cur) => {
                      const n = new Set(cur);
                      if (!n.delete(i)) n.add(i);
                      return n;
                    })
                  }
                />
                <span aria-hidden className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 border-[#221f3d]", on ? "bg-[#ffc234]" : "bg-white")}>
                  {on ? <Check className="ig-pop h-4 w-4" strokeWidth={3.5} /> : null}
                </span>
                <span className={cn("min-w-0", on && "text-muted-foreground")}>{c}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <label htmlFor="ig-note" className="mt-4 block text-[16px] font-semibold">
        Комментарий <span className="font-normal text-muted-foreground">(если есть что сказать)</span>
      </label>
      <Textarea
        id="ig-note"
        value={work.note}
        onChange={(e) => work.patch({ note: e.target.value })}
        placeholder="Что получилось, что было трудно"
        rows={3}
        maxLength={4000}
        disabled={busy || readOnly}
        className="mt-2 rounded-xl border-2 bg-white text-[16px]"
      />

      {error ? (
        <p className="mt-4 rounded-xl border-2 border-destructive/50 bg-destructive/[0.07] px-3.5 py-2.5 text-[14px] font-medium text-destructive" role="alert">
          {error} Ссылка и комментарий сохранены.
        </p>
      ) : null}

      {foot(
        <GameButton size="lg" className="w-full" disabled={busy || readOnly} onClick={finish}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Send className="h-5 w-5" aria-hidden />}
          {busy ? "Сдаю" : "Сдать работу"}
        </GameButton>
      )}
    </div>
  );
}

function SentSlip({ link, note }: { link: string | null; note: string | null }) {
  const href = safeHref(link);
  return (
    <section className="rounded-2xl border-2 border-[#c9c4e6] bg-white p-3.5" aria-label="Что сдано">
      <h4 className="text-[15px] font-semibold">Что сдано</h4>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={cn("mt-1 flex min-h-11 items-center gap-2 rounded-lg text-[15px] font-medium text-[var(--level-ink)] underline underline-offset-4", RING)}>
          <Link2 className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{href.replace(/^https?:\/\/(www\.)?/, "")}</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
      ) : (
        <p className="mt-1.5 text-[15px] text-muted-foreground">Без ссылки на ролик.</p>
      )}
      {note ? (
        <div className="mt-1 flex items-start gap-2 text-[15px]">
          <MessageCircle className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <InternText text={note} className="min-w-0 flex-1 text-[15px]" />
        </div>
      ) : null}
    </section>
  );
}

/** Бобина крутится, пока ответственный смотрит работу. */
function Reel() {
  const reduced = Boolean(useReducedMotion());
  return (
    <svg viewBox="0 0 220 150" className="mx-auto h-[150px] w-full max-w-[260px]" aria-hidden>
      <path d="M78 128H214" stroke="#221f3d" strokeWidth="14" strokeLinecap="round" />
      <path d="M92 128h118" stroke="#fff" strokeWidth="5" strokeDasharray="7 9" />
      <motion.g animate={reduced ? undefined : { rotate: 360 }} transition={{ duration: 9, ease: "linear", repeat: Infinity }}>
        <circle cx="78" cy="72" r="60" fill="var(--level)" stroke="#221f3d" strokeWidth="5" />
        {[0, 72, 144, 216, 288].map((a) => (
          <circle key={a} cx={78 + 34 * Math.cos((a * Math.PI) / 180)} cy={72 + 34 * Math.sin((a * Math.PI) / 180)} r="13.5" fill="#fff" stroke="#221f3d" strokeWidth="4" />
        ))}
        <circle cx="78" cy="72" r="9" fill="#ffc234" stroke="#221f3d" strokeWidth="4" />
      </motion.g>
    </svg>
  );
}

export function SentView({
  sent,
  queued,
  lessonsLeft,
  foot,
  onLessons,
  onClose,
}: {
  sent: SentWork;
  queued: number;
  lessonsLeft: number;
  foot: Foot;
  onLessons: () => void;
  onClose: () => void;
}) {
  return (
    <div className="px-4 pb-6 pt-5 sm:px-5">
      <Reel />
      <div className="mt-3 text-center" role="status">
        <h3 className="ig-display text-[22px] font-bold leading-tight">Работа у ответственного</h3>
        <p className="mx-auto mt-2 max-w-[38ch] text-[15px] leading-6 text-muted-foreground">
          Сдано {timeAgo(sent.at)}, {formatDate(sent.at, "d MMM, HH:mm")}. Оценка придёт сюда сама, ничего обновлять не нужно.
        </p>
      </div>
      <div className="mt-5 flex flex-col gap-3">
        <SentSlip link={sent.link} note={sent.note} />
        {queued > 0 ? (
          <p className="rounded-2xl bg-[var(--level-tint)] px-3.5 py-3 text-[15px] leading-6">
            Дальше вас ждёт ещё {formatCount(queued, ["задание", "задания", "заданий"])}. Следующее откроется сразу после оценки.
          </p>
        ) : null}
        {lessonsLeft > 0 ? (
          <div className="flex items-center gap-3 rounded-2xl bg-[var(--level-tint)] py-2.5 pl-3.5 pr-2.5">
            <p className="min-w-0 flex-1 text-[15px] leading-6">Пока ждёте, можно пройти {formatCount(lessonsLeft, ["урок", "урока", "уроков"])}.</p>
            <GameButton tone="paper" size="sm" className="shrink-0" onClick={onLessons}>
              К урокам
            </GameButton>
          </div>
        ) : null}
      </div>
      {foot(<MapButton onClose={onClose} />)}
    </div>
  );
}

function MapButton({ onClose }: { onClose: () => void }) {
  return (
    <GameButton tone="level" size="lg" className="w-full" onClick={onClose}>
      На карту
    </GameButton>
  );
}

/** Оценка словами: число без слов новички читают как приговор. */
function scoreWords(score: number): string {
  if (score >= 9) return "Отлично!";
  if (score >= 7) return "Хорошая работа";
  if (score >= 5) return "Неплохо, есть куда расти";
  return "Разберите ошибки, в следующий раз будет лучше";
}

export function GradeView({ task, score, stars, foot, onClose }: { task: InternTask | null; score: number; stars: number; foot: Foot; onClose: () => void }) {
  let extra: ReactNode = null;
  if (task) {
    extra = (
      <p className="mt-2 text-[14px] font-semibold">
        Плюс {gradeXp(task)} очков опыта{task.returns === 0 ? `, из них ${XP.firstTake} за сдачу с первого дубля` : ""}
      </p>
    );
  }
  return (
    <div className="px-4 pb-6 pt-6 sm:px-5">
      <div className="text-center">
        <Stars value={stars} size={52} className="gap-2" />
        <p className="mt-3 flex items-center justify-center gap-3">
          <LeaderDial size={92} lit>
            {score}
          </LeaderDial>
          <span className="ig-display text-left text-[20px] font-bold leading-tight">
            {score} из 10
            <span className="mt-1 block font-[family-name:var(--game-text)] text-[16px] font-medium">{scoreWords(score)}</span>
          </span>
        </p>
        {extra}
      </div>
      <div className="mt-5 flex flex-col gap-3">
        {task?.review ? (
          <section className="rounded-2xl bg-[var(--level-tint)] p-3.5" aria-label="Отзыв ответственного">
            <h4 className="flex items-center gap-2 text-[15px] font-semibold">
              <MessageCircle className="h-4 w-4 text-[var(--level-ink)]" aria-hidden />
              Что сказал ответственный
            </h4>
            <InternText text={task.review} className="mt-1.5 text-[16px] leading-7" />
          </section>
        ) : null}
        {task ? <SentSlip link={task.submitLink} note={task.submitNote} /> : null}
        {task?.gradedAt ? <p className="px-1 text-[14px] text-muted-foreground">Оценка поставлена {formatDate(task.gradedAt, "d MMM, HH:mm")}</p> : null}
      </div>
      {foot(<MapButton onClose={onClose} />)}
    </div>
  );
}
