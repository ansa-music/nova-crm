import { useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { HeroBadge } from "@/components/interns/desk/HeroBadge";
import { useDesk } from "@/components/interns/desk/deskContext";
import { errorText, tap } from "@/components/interns/desk/program/bits";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { giveTaskOnce } from "@/services/internDeskService";
import { internLabel, internStateOf, openTaskOf, queuedTasksOf, sortInterns, stageLabel, type Intern, type InternTemplate } from "@/services/internService";
import { cn } from "@/utils/cn";
import { pluralRu } from "@/utils/format";

interface Person {
  intern: Intern;
  /** Увидит сразу; иначе задание встанет в очередь. */
  now: boolean;
  /** Чем занят — почему в очередь. */
  why: string;
  given: boolean;
  /** Прошёл все уровни: выдать можно, но сам он ничего не ждёт. */
  done: boolean;
}

function personOf(intern: Intern, template: InternTemplate): Person {
  const open = openTaskOf(intern.tasks);
  const queued = queuedTasksOf(intern.tasks).length;
  const given = intern.tasks.some((t) => t.status !== "cancelled" && t.scenario.trim() === template.scenario.trim());
  const base = { intern, given, done: internStateOf(intern) === "done" };
  if (!intern.approvedAt) return { ...base, now: false, why: intern.uid ? "ждёт вашего подтверждения" : "ещё нет входа" };
  if (open) {
    const what = open.status === "submitted" ? `«${stageLabel(open.stage)}» ждёт вашей оценки` : `делает «${stageLabel(open.stage)}»`;
    return { ...base, now: false, why: queued ? `${what}, в очереди ещё ${queued}` : what };
  }
  if (queued) return { ...base, now: false, why: `в очереди уже ${queued}` };
  return { ...base, now: true, why: base.done ? "все уровни пройдены" : "ждёт задание" };
}

const toInterns = (n: number) => `${n} ${pluralRu(n, ["стажёру", "стажёрам", "стажёрам"])}`;

/** Выдать готовое задание сразу нескольким: свободные увидят его сейчас, занятым — в очередь. */
export function GiveDialog({ template, onClose }: { template: InternTemplate; onClose: () => void }) {
  const { ws, data, game, openIntern } = useDesk();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [hint, setHint] = useState(false);
  const [failed, setFailed] = useState<{ names: string; reason: string } | null>(null);

  const people = sortInterns(data.interns.filter((i) => !i.archived && !i.promotedAt)).map((i) => personOf(i, template));
  // Выдаём по одному, и каждый тут же стал бы «занятым»: строки не прыгают, пока не закончим.
  const shownRef = useRef(people);
  if (!progress) shownRef.current = people;
  const shown = shownRef.current;
  const groups = [
    { title: "Увидят сразу", list: shown.filter((p) => p.now) },
    { title: "Увидят, когда дойдёт очередь", list: shown.filter((p) => !p.now) },
  ].filter((g) => g.list.length);
  const chosen = shown.filter((p) => picked.has(p.intern.id));

  function toggle(ids: readonly string[], on: boolean) {
    setHint(false);
    setPicked((cur) => {
      const next = new Set(cur);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function give() {
    if (progress) return;
    if (!chosen.length) {
      setHint(true);
      return;
    }
    setFailed(null);
    const miss: Intern[] = [];
    let now = 0;
    let queued = 0;
    let reason = "";
    for (const [i, { intern }] of chosen.entries()) {
      setProgress({ at: i + 1, of: chosen.length });
      try {
        if ((await giveTaskOnce(ws, intern, template)) === "queued") queued++;
        else now++;
      } catch (e) {
        miss.push(intern);
        reason = errorText(e, "Не удалось выдать задание");
      }
    }
    setProgress(null);
    if (now + queued) {
      const only = chosen.length === 1 ? chosen[0].intern : null;
      toast.success(
        only ? `${internLabel(only)}: ${queued ? "задание встало в очередь" : "задание выдано"}` : `Выдано ${toInterns(now + queued)}`,
        {
          description: only || !queued ? undefined : now ? `Увидят сразу: ${now}, в очереди: ${queued}` : "Увидят, когда дойдёт очередь",
          action: only ? { label: "Открыть", onClick: () => openIntern(only.id) } : undefined,
        }
      );
    }
    if (!miss.length) {
      onClose();
      return;
    }
    // Кому выдали — галочку снимаем: повтор не выдаст им второй раз.
    setPicked(new Set(miss.map((i) => i.id)));
    setFailed({ names: miss.map(internLabel).join(", "), reason });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !progress && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-3 overflow-hidden p-0">
        <div className="min-w-0 px-5 pr-14 pt-5">
          <DialogTitle className="leading-6">Кому выдать?</DialogTitle>
          <DialogDescription className="mt-0.5 line-clamp-2 break-words">
            «{template.title}», уровень «{stageLabel(template.stage)}»
          </DialogDescription>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3">
          {groups.map((g) => {
            // У кого задание уже было или пройдено всё, под «Отметить всех» не попадает — только по одному.
            const fresh = g.list.filter((p) => !p.given && !p.done).map((p) => p.intern.id);
            const all = fresh.length > 0 && fresh.every((id) => picked.has(id));
            return (
              <section key={g.title} aria-label={g.title}>
                <div className="flex min-h-9 items-center justify-between gap-3 px-2">
                  <h3 className="text-[13px] font-semibold text-muted-foreground">{g.title}</h3>
                  {fresh.length > 1 ? (
                    <button
                      type="button"
                      disabled={progress !== null}
                      onClick={() => toggle(fresh, !all)}
                      className={cn(tap, "rounded-md text-[13px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                    >
                      {all ? "Снять всех" : "Отметить всех"}
                    </button>
                  ) : null}
                </div>
                {g.list.map(({ intern, why, given }) => {
                  const hero = game?.interns[intern.id]?.hero ?? null;
                  return (
                    <label key={intern.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 hover:bg-accent">
                      <Checkbox checked={picked.has(intern.id)} disabled={progress !== null} onCheckedChange={(v) => toggle([intern.id], v === true)} className="border-muted-foreground/60" />
                      {hero ? <HeroBadge hero={hero} size={32} /> : <MemberAvatar id={intern.id} name={intern.name} className="h-8 w-8" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {internLabel(intern)}
                          {intern.nick?.trim() && intern.nick.trim() !== intern.name ? <span className="font-normal text-muted-foreground"> · {intern.name}</span> : null}
                        </span>
                        <span className="block text-[12px] leading-4 text-muted-foreground">{why}</span>
                      </span>
                      {given ? <span className="shrink-0 text-[12px] text-warning">уже было</span> : null}
                    </label>
                  );
                })}
              </section>
            );
          })}
          {!people.length ? <p className="px-2 py-6 text-center text-sm text-muted-foreground">Стажёров пока нет. Добавьте первого — кнопка «+ Стажёр» вверху.</p> : null}
        </div>

        <div className="flex flex-col gap-2 border-t border-border px-5 py-4">
          {hint ? (
            <p role="alert" className="text-[13px] font-medium text-warning">
              Отметьте хотя бы одного стажёра.
            </p>
          ) : null}
          {failed ? (
            <p role="alert" className="text-[13px] font-medium text-destructive">
              Не выдано: {failed.names}. {failed.reason}
            </p>
          ) : null}
          <Button className="min-h-11 w-full" disabled={progress !== null || !people.length} onClick={() => void give()}>
            {progress ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
            {progress ? (progress.of > 1 ? `Выдаю ${progress.at} из ${progress.of}…` : "Выдаю…") : chosen.length ? `Выдать ${toInterns(chosen.length)}` : "Выдать"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
