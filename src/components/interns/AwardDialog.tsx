import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { AwardArt } from "@/components/interns/game/AwardArt";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { giveInternAward } from "@/services/internGameService";
import { cn } from "@/utils/cn";
import { AWARD_ICONS, type InternAwardIcon } from "@/utils/internGame";

/** Награда ответственного: значок, за что и сколько опыта. Стажёр увидит её целым экраном. */

const LOOK: Record<InternAwardIcon, { label: string; titles: string[] }> = {
  star: { label: "Звезда", titles: ["Отличная работа", "Работа дня"] },
  trophy: { label: "Кубок", titles: ["Лучший ролик недели", "Лучшая идея"] },
  rocket: { label: "Ракета", titles: ["Вау-кадр", "Рывок вперёд"] },
  flame: { label: "Огонь", titles: ["Упорство", "Не сдаётся"] },
  heart: { label: "Сердце", titles: ["Помощь команде", "Тронул до слёз"] },
  bolt: { label: "Молния", titles: ["Быстрая съёмка", "Быстро учится"] },
  crown: { label: "Корона", titles: ["Лучший монтаж", "Мастер уровня"] },
  diamond: { label: "Алмаз", titles: ["Чистая картинка", "Внимание к деталям"] },
};

const SUGGESTED = new Set(Object.values(LOOK).flatMap((l) => l.titles));
const XP_OPTIONS = [10, 30, 50, 100] as const;

/** Рисунок награды на светлой плитке: контур у него тёмный, на тёмной теме иначе пропадает. */
export function AwardBadge({ icon, size = 40, className }: { icon: InternAwardIcon; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center bg-[#EEEDFC]", className)}
      style={{ width: size, height: size, borderRadius: size * 0.28 }}
    >
      <AwardArt icon={icon} size={size * 0.86} />
    </span>
  );
}

export function AwardDialog({
  ws,
  internId,
  name,
  onGiven,
  onClose,
}: {
  ws: string;
  internId: string;
  name: string;
  onGiven: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [icon, setIcon] = useState<InternAwardIcon>("star");
  const [title, setTitle] = useState(LOOK.star.titles[0]);
  const [note, setNote] = useState("");
  const [xp, setXp] = useState<number>(30);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const id = useId();

  function pickIcon(next: InternAwardIcon) {
    setIcon(next);
    // Своё название не трогаем — меняем только подсказку прошлого значка.
    if (!title.trim() || SUGGESTED.has(title)) {
      setTitle(LOOK[next].titles[0]);
      setMissing(false);
    }
  }

  async function give() {
    if (busy) return;
    if (!title.trim()) {
      setMissing(true);
      titleRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await giveInternAward(ws, internId, { icon, title: title.trim(), note: note.trim(), xp });
      toast.success(`${name}: награда «${title.trim()}»`);
      await onGiven();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось наградить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-4 overflow-y-auto p-4 sm:p-6" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="min-w-0 pr-8">
          <DialogTitle className="truncate leading-5">Наградить: {name}</DialogTitle>
          <DialogDescription className="mt-1">Награда займёт весь экран стажёра и останется у него на полке.</DialogDescription>
        </div>

        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 p-3" aria-hidden>
          <AwardBadge key={icon} icon={icon} size={68} className="animate-in zoom-in-75 duration-200 motion-reduce:animate-none" />
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold leading-5">{title.trim() || "Название награды"}</p>
            {note.trim() ? <p className="mt-0.5 line-clamp-2 break-words text-[13px] leading-5 text-muted-foreground">{note.trim()}</p> : null}
          </div>
          <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-primary">+{xp}</span>
        </div>

        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8" role="radiogroup" aria-label="Значок">
          {AWARD_ICONS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={icon === k}
              aria-label={LOOK[k].label}
              title={LOOK[k].label}
              onClick={() => pickIcon(k)}
              className={cn(
                "flex h-14 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-12",
                icon === k ? "border-primary bg-primary/12" : "border-border hover:bg-accent"
              )}
            >
              <AwardBadge icon={k} size={38} />
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-title`}>
            Название
          </label>
          <Input
            id={`${id}-title`}
            ref={titleRef}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setMissing(false);
            }}
            maxLength={60}
            placeholder="Например, «Вау-кадр»"
            aria-invalid={missing}
            aria-describedby={missing ? `${id}-title-err` : undefined}
            className={cn("min-h-11 sm:min-h-10", missing && "border-destructive")}
          />
          {missing ? (
            <p id={`${id}-title-err`} role="alert" className="text-[13px] font-medium text-destructive">
              Назовите награду — стажёр увидит это крупно.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            {LOOK[icon].titles.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={title === t}
                onClick={() => {
                  setTitle(t);
                  setMissing(false);
                }}
                className={cn(
                  "min-h-9 rounded-md border px-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11",
                  title === t ? "border-primary/40 bg-primary/12 text-primary" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-note`}>
            За что
            <span className="ml-2 text-[12px] font-normal text-muted-foreground">необязательно, но приятно</span>
          </label>
          <Textarea
            id={`${id}-note`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={300}
            placeholder="Сцена на мосту — прямо как в кино"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium" id={`${id}-xp`}>
            Опыт
          </p>
          <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-labelledby={`${id}-xp`}>
            {XP_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={xp === n}
                onClick={() => setXp(n)}
                className={cn(
                  "min-h-11 rounded-lg border font-mono text-sm font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10",
                  xp === n ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"
                )}
              >
                +{n}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <p role="alert" className="text-[13px] font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <Button className="min-h-11 w-full shrink-0" disabled={busy} onClick={() => void give()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {busy ? "Награждаю…" : "Наградить"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
