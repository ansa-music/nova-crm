import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import confetti from "canvas-confetti";
import { Loader2, RotateCcw, Trophy, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { useSiteConfig } from "@/config/siteTerms";
import { isCosmosSite } from "@/config/studio";
import { useFinOnly } from "@/hooks/useCurrentPeriodKey";
import { cn } from "@/utils/cn";
import { cosmosConfettiStyle } from "@/utils/confetti";
import { browserNotifyMuted } from "@/utils/browserNotify";
import { flapAt, indexUnderPointer, planWheel, WHEEL_SPIN_MS, wheelAngleAt, wheelTicks } from "@/utils/wheelMotion";
import { playWheelTicks, playWheelWin, setWheelSoundOn, wheelSoundOn } from "@/utils/wheelSound";
import type { OrderCandidate } from "@/services/orderService";
import type { WorkspaceMember } from "@/types";

export type WheelCandidate = OrderCandidate & { member?: WorkspaceMember | null };

interface RandomWheelDialogProps {
  /** Кто крутится в барабане — пул «Рандома», в том же порядке, что и рисуем. */
  pool: WheelCandidate[];
  /** Победитель ВЫБРАН ДО показа (crypto, `pickFromPool`) — колесо его только показывает. */
  winnerUid: string | null;
  orderClient: string;
  /**
   * Записать выдачу. Идёт параллельно вращению: ждать четыре секунды ради
   * записи незачем. Нет — режим зрителя (`watch`): чужой спин, заказ пишет
   * тот, кто крутит.
   * С SQL 20261058 заказ из базы выдан уже самим броском (`random_draw`),
   * и эта запись — безвредный повтор плюс уведомление технарю; её ошибка
   * («Заказ уже выдан: …») показывается под колесом.
   */
  onAssign?: () => Promise<void>;
  /** `pending` — закрыли, не дождавшись базы: итог записи покажет тот, кто открыл барабан. */
  onClose: (pending?: boolean) => void;
  /** Смотрим чужой спин: кто крутит. */
  watch?: { byName: string } | null;
  /** «среди откликнувшихся» / «среди свободных» / «своя рулетка» — в подписи. */
  modeLabel?: string | null;
  /** Заказ выбран из Google-таблицы: технаря туда вписывают руками. */
  fromSheet?: boolean;
}

/** Сколько ждём базу после остановки колеса, прежде чем дать закрыть окно. */
const SLOW_WRITE_MS = 9_000;

const SIZE = 300;
const R = SIZE / 2;
/** Обод с лампочками стоит на месте, внутри него крутится диск. */
const DISC = 128;
const LAMPS = 24;
/** Больше стольких людей — имя по дуге не влезает, пишем вдоль радиуса. */
const ARC_LABEL_MAX = 7;

/** Точка на окружности: 0° — наверху, дальше по часовой (как у стрелки). */
function polar(angleDeg: number, radius: number): [number, number] {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return [R + radius * Math.cos(a), R + radius * Math.sin(a)];
}

function sectorPath(from: number, to: number): string {
  const [x1, y1] = polar(from, DISC);
  const [x2, y2] = polar(to, DISC);
  const large = to - from > 180 ? 1 : 0;
  return `M ${R} ${R} L ${x1} ${y1} A ${DISC} ${DISC} 0 ${large} 1 ${x2} ${y2} Z`;
}

/**
 * Краски. Обычный вид — от бирюзового к синему и обратно, соседние сектора
 * разной светлоты, победитель загорается золотом обода. «Орбита» под
 * «космосом» (воркспейс «NOVA Studio»): тёмные сектора, оранжевая кромка,
 * звёзды за колесом — index.css, `.nova-cosmos-wheel`.
 */
const COSMOS_SECTOR_FILLS = ["hsl(250 34% 11%)", "hsl(250 28% 16%)", "hsl(252 30% 21%)"] as const;

function sectorFill(i: number, count: number, cosmos: boolean): string {
  // У нечётного числа секторов последний берёт третий тон, иначе он сошёлся бы с первым.
  const tone = count % 2 === 1 && i === count - 1 ? 2 : i % 2;
  if (cosmos) return COSMOS_SECTOR_FILLS[tone];
  const t = i / Math.max(count, 1);
  const hue = 176 + 44 * (1 - Math.abs(2 * t - 1));
  return `hsl(${hue.toFixed(0)} 58% ${[30, 19, 25][tone]}%)`;
}

function shortName(name: string, count: number): string {
  const limit = count <= 4 ? 14 : count <= ARC_LABEL_MAX ? 10 : 11;
  const clean = name.trim() || "—";
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

/** Диск с именами. Отдельно и в memo: пока колесо идёт, React его не перерисовывает. */
const WheelDisc = memo(function WheelDisc({
  pool,
  winnerIndex,
  landed,
  cosmos,
  pegStep,
}: {
  pool: WheelCandidate[];
  winnerIndex: number;
  landed: boolean;
  cosmos: boolean;
  pegStep: number;
}) {
  const count = pool.length;
  const seg = 360 / Math.max(count, 1);
  const radial = count > ARC_LABEL_MAX;
  const fontSize = count <= 4 ? 14 : count <= 14 ? 12 : count <= 24 ? 10 : 8;
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-full w-full" role="img" aria-label="Барабан случайного выбора">
      {pool.map((c, i) => {
        const mid = i * seg + seg / 2;
        const lit = landed && i === winnerIndex;
        const fill = lit ? (cosmos ? "hsl(var(--primary) / 0.45)" : "hsl(42 88% 58%)") : sectorFill(i, count, cosmos);
        const edge = cosmos ? (lit ? "hsl(var(--primary))" : "hsl(var(--primary) / 0.5)") : "hsl(205 50% 9%)";
        const [tx, ty] = polar(mid, radial ? DISC - 14 : DISC * 0.7);
        return (
          <g
            key={c.uid}
            className={lit ? "nova-wheel-winner" : undefined}
            data-wheel-winner={lit ? "" : undefined}
            style={{ opacity: landed && !lit ? 0.4 : 1, transition: "opacity 420ms ease" }}
          >
            {/* Один участник — это круг целиком: дуга от 0° до 360°
                вырождается в точку и не рисуется вовсе. */}
            {count === 1 ? (
              <circle cx={R} cy={R} r={DISC} fill={fill} />
            ) : (
              <path d={sectorPath(i * seg, (i + 1) * seg)} fill={fill} stroke={edge} strokeWidth={1} />
            )}
            {/* До 7 человек имя идёт по дуге: у победителя наверху оно стоит
                ровно. Больше — вдоль радиуса, по дуге соседи налезали друг на
                друга; крупно имя под стрелкой всё равно пишется под колесом. */}
            <text
              x={tx}
              y={ty}
              fill={lit && !cosmos ? "hsl(205 60% 10%)" : "hsl(190 40% 96%)"}
              fontSize={fontSize}
              fontWeight={600}
              textAnchor={radial ? "end" : "middle"}
              dominantBaseline="central"
              transform={`rotate(${radial ? mid - 90 : mid} ${tx} ${ty})`}
            >
              {shortName(c.name, count)}
            </text>
          </g>
        );
      })}
      {Array.from({ length: Math.round(360 / pegStep) }, (_, i) => {
        const [x, y] = polar(i * pegStep, DISC - 5);
        return <circle key={i} cx={x} cy={y} r={count > 24 ? 1.6 : 2.4} fill={cosmos ? "hsl(var(--primary))" : "hsl(42 60% 82%)"} />;
      })}
    </svg>
  );
});

/** Неподвижный обод: лампочки бегут, пока колесо идёт, и мигают разом на победителе. */
const WheelRim = memo(function WheelRim({ cosmos }: { cosmos: boolean }) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 h-full w-full" aria-hidden>
      <circle cx={R} cy={R} r={R - 10.5} fill="none" stroke={cosmos ? "hsl(250 34% 9%)" : "hsl(205 48% 11%)"} strokeWidth={21} />
      <circle cx={R} cy={R} r={R - 0.75} fill="none" stroke={cosmos ? "hsl(var(--primary) / 0.7)" : "hsl(42 62% 56%)"} strokeWidth={1.5} />
      <circle cx={R} cy={R} r={DISC + 0.75} fill="none" stroke={cosmos ? "hsl(var(--primary) / 0.5)" : "hsl(42 50% 42%)"} strokeWidth={1.5} />
      {Array.from({ length: LAMPS }, (_, i) => {
        const [x, y] = polar((i + 0.5) * (360 / LAMPS), R - 10.5);
        return (
          <circle
            key={i}
            className="nova-wheel-lamp"
            style={{ "--lamp": i % 3 } as CSSProperties}
            cx={x}
            cy={y}
            r={3.2}
            fill={cosmos ? "hsl(230 100% 86%)" : "hsl(44 100% 72%)"}
          />
        );
      })}
    </svg>
  );
});

/**
 * Барабан «Рандома»: кого из откликнувшихся выбрал случай.
 *
 * Важно, что это ЧЕСТНАЯ иллюстрация, а не сам розыгрыш: победителя выбирает
 * `pickFromPool` (crypto) ДО открытия, колесо докручивается ровно до его
 * сектора. Рисовать наоборот («куда остановится — тот и выиграл») нельзя:
 * длительность и остановку анимации браузер не гарантирует — вкладку могут
 * свернуть, — и выдача зависела бы от кадров.
 */
export function RandomWheelDialog({ pool, winnerUid, orderClient, onAssign, onClose, watch, modeLabel = null, fromSheet = false }: RandomWheelDialogProps) {
  const open = pool.length > 0 && Boolean(winnerUid);
  const winnerIndex = pool.findIndex((c) => c.uid === winnerUid);
  const winner = winnerIndex >= 0 ? pool[winnerIndex] : null;

  const [landed, setLanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  /** Колесо давно стоит, а база молчит — держать человека в окне дальше незачем. */
  const [slow, setSlow] = useState(false);
  const [soundOn, setSoundOn] = useState(wheelSoundOn);
  /** Номер показа: «Ещё раз» крутит тот же бросок заново. */
  const [run, setRun] = useState(0);
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const rotorRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<HTMLDivElement | null>(null);
  const hubRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLParagraphElement | null>(null);
  /** Когда толкнули колесо (performance.now). */
  const startedAt = useRef(0);
  const stopSound = useRef<() => void>(() => undefined);
  // Только вид (с черновиком Конструктора), механику барабана не трогает.
  const cosmos = isCosmosSite(useSiteConfig());
  const finOnly = useFinOnly();

  const [shift] = useState(() => Math.random() * 2 - 1);
  const plan = useMemo(() => planWheel(pool.length, winnerIndex, shift), [pool.length, winnerIndex, shift]);

  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // Чужой спин — тише, а у того, кто выключил звуки сайта, молча.
  const volume = watch ? (browserNotifyMuted() ? 0 : 0.35) : 0.8;

  const startTicks = useCallback(() => {
    stopSound.current();
    if (volume > 0) stopSound.current = playWheelTicks(wheelTicks(plan), () => performance.now() - startedAt.current, volume);
  }, [plan, volume]);

  // Запись выдачи — один раз на бросок и СРАЗУ, параллельно вращению: победитель
  // уже выбран, и технарь получает заказ раньше, чем остановится колесо.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError(null);
    setSaved(false);
    setSlow(false);
    void (onAssign ? onAssign() : Promise.resolve())
      .then(() => alive && setSaved(true))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Не удалось выдать заказ"));
    return () => {
      alive = false;
    };
    // onAssign меняется на каждый рендер родителя — перезапускать по нему нельзя.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, winnerUid]);

  // Вращение. Угол считается от часов, а не накапливается по кадрам: вкладку
  // свернули и вернулись — колесо стоит там, где должно. Остановку объявляет
  // таймер, от кадров она не зависит.
  useEffect(() => {
    if (!open) return;
    setLanded(false);
    let raf = 0;
    let shown = -1;
    const paint = (ms: number) => {
      const angle = wheelAngleAt(plan, ms);
      if (rotorRef.current) rotorRef.current.style.transform = `rotate(${angle}deg)`;
      if (pointerRef.current) pointerRef.current.style.transform = `rotate(${-24 * flapAt(plan, ms)}deg)`;
      const index = indexUnderPointer(plan, angle);
      if (index === shown) return;
      shown = index;
      hubRef.current?.childNodes.forEach((node, i) => {
        (node as HTMLElement).style.opacity = i === index ? "1" : "0";
      });
      if (nameRef.current) nameRef.current.textContent = pool[index]?.name ?? "";
    };
    if (reduceMotion) {
      paint(WHEEL_SPIN_MS);
      setLanded(true);
      return;
    }
    startedAt.current = performance.now();
    if (wheelSoundOn()) startTicks();
    const loop = () => {
      const ms = performance.now() - startedAt.current;
      paint(ms);
      if (ms < WHEEL_SPIN_MS) raf = requestAnimationFrame(loop);
    };
    loop();
    const timer = window.setTimeout(() => {
      paint(WHEEL_SPIN_MS);
      setLanded(true);
    }, WHEEL_SPIN_MS);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      stopSound.current();
    };
    // Пул зафиксирован на время показа; звук посреди вращения меняет toggleSound.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, winnerUid, run]);

  // Ответ базы может не прийти вовсе (связь пропала): крутим — окно заперто,
  // но после остановки ждём недолго. Повтора записи нет — она ещё может дойти.
  const waiting = landed && !saved && !error && !watch;
  useEffect(() => {
    if (!open || !waiting) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_WRITE_MS);
    return () => window.clearTimeout(timer);
  }, [open, waiting]);

  // Победа — когда колесо встало И заказ записан: при отказе праздновать нечего.
  useEffect(() => {
    if (!open || !landed || error || !saved) return;
    if (wheelSoundOn() && volume > 0) stopSound.current = playWheelWin(volume);
    const rect = wheelRef.current?.getBoundingClientRect();
    const y = rect ? (rect.top + rect.height * 0.55) / window.innerHeight : 0.4;
    // Две хлопушки с боков колеса, навстречу друг другу.
    for (const side of [-1, 1]) {
      void confetti({
        particleCount: 45,
        angle: side < 0 ? 62 : 118,
        spread: 48,
        startVelocity: 36,
        scalar: 0.85,
        ticks: 170,
        disableForReducedMotion: true,
        origin: { x: rect ? (rect.left + rect.width * (side < 0 ? 0.05 : 0.95)) / window.innerWidth : 0.5, y },
        colors: ["#F2C14E", "#7FD6E6", "#3DAFB8", "#F7F3E8"],
        // Под «космосом» — звёзды цветами студии.
        ...cosmosConfettiStyle(),
      });
    }
    return () => stopSound.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, landed, error, saved]);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    setWheelSoundOn(next);
    if (!next) stopSound.current();
    else if (!landed) startTicks();
  }

  const done = landed && (saved || error);
  // Зритель закрывает когда угодно: заказ пишет не он.
  const givenUp = waiting && slow;
  const closable = Boolean(done || watch || givenUp);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closable && onClose(givenUp)}>
      <DialogContent
        className="max-w-sm"
        // Пока крутится — не закрываем ни Esc, ни кликом мимо: заказ в этот
        // момент уже пишется, и закрытый диалог оставил бы человека без ответа.
        onEscapeKeyDown={(e) => !closable && e.preventDefault()}
        onPointerDownOutside={(e) => !closable && e.preventDefault()}
        onInteractOutside={(e) => !closable && e.preventDefault()}
        data-wheel-watch={watch ? "" : undefined}
      >
        <DialogHeader>
          <DialogTitle>{landed && winner ? `Выпал: ${winner.name}` : "Крутим барабан…"}</DialogTitle>
          <DialogDescription>
            {watch && !landed
              ? `${watch.byName || "Выдающий"} крутит барабан · ${orderClient} · в барабане ${pool.length} чел.`
              : landed
              ? error
                ? "Колесо остановилось, но выдать заказ не удалось."
                : givenUp
                ? `${orderClient} — ждём ответ базы.`
                : finOnly
                ? `${orderClient} — заказ уходит технарю.${watch ? "" : " Впишите его имя в Google-таблицу."}`
                : `${orderClient} — заказ уходит в стол.${fromSheet ? " Впишите имя технаря в Google-таблицу." : ""}`
              : `${orderClient} · ${pool.length} чел.${modeLabel ? ` · ${modeLabel}` : ""}`}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-1">
          <div
            ref={wheelRef}
            className={cn("nova-wheel-enter relative aspect-square w-full", cosmos && "nova-cosmos-wheel")}
            // Звёзды «орбиты» расставлены в пикселях под колесо 260.
            style={{ maxWidth: cosmos ? 260 : SIZE }}
            data-wheel-state={landed ? "landed" : "spinning"}
          >
            {/* Обрезка по кругу: углы повёрнутого квадрата иначе дают окну полосу прокрутки. */}
            <div className="h-full w-full overflow-hidden rounded-full">
              <div ref={rotorRef} className="h-full w-full will-change-transform">
                <WheelDisc pool={pool} winnerIndex={winnerIndex} landed={landed} cosmos={cosmos} pegStep={plan.pegStep} />
              </div>
            </div>
            <WheelRim cosmos={cosmos} />
            {/* Ступица стоит на месте и показывает, кто сейчас под стрелкой. Лица
                лежат стопкой и только переключаются: иначе фото мигали бы. */}
            <div
              ref={hubRef}
              aria-hidden
              className="nova-wheel-hub absolute left-1/2 top-1/2 h-[21%] w-[21%] -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                backgroundColor: cosmos ? "hsl(250 34% 8%)" : "hsl(205 48% 11%)",
                boxShadow: `0 0 0 2px ${cosmos ? "hsl(var(--primary) / 0.8)" : "hsl(42 62% 56%)"}, 0 0 0 6px ${cosmos ? "hsl(250 34% 8%)" : "hsl(205 48% 11%)"}, 0 4px 14px 4px rgb(0 0 0 / 0.35)`,
              }}
            >
              {pool.map((c) => (
                <div key={c.uid} className="absolute inset-0 opacity-0">
                  <MemberAvatar
                    id={c.uid}
                    name={c.member?.name ?? c.name}
                    nickname={c.member?.nickname}
                    photoURL={c.member?.photoURL}
                    className="h-full w-full text-base"
                  />
                </div>
              ))}
            </div>
            {/* Язычок закреплён на ободе, кончик цепляет штырьки диска. */}
            <div className={cn("absolute left-1/2 top-[-2%] z-10 w-[9%] -translate-x-1/2", cosmos && "nova-cosmos-wheel-pointer")}>
              <div ref={pointerRef} data-wheel-pointer="" style={{ transformOrigin: "50% 24%" }}>
                <svg viewBox="0 0 26 42" className="block w-full drop-shadow-[0_2px_3px_rgb(0_0_0/0.5)]" aria-hidden>
                  <path
                    d="M13 41 L3.2 15 A10.4 10.4 0 1 1 22.8 15 Z"
                    fill={cosmos ? "hsl(var(--primary))" : "hsl(42 88% 58%)"}
                    stroke={cosmos ? "hsl(250 34% 8%)" : "hsl(205 48% 11%)"}
                    strokeWidth={1.5}
                    strokeLinejoin="round"
                  />
                  <circle cx={13} cy={11} r={3.4} fill={cosmos ? "hsl(250 34% 8%)" : "hsl(205 48% 11%)"} />
                </svg>
              </div>
            </div>
          </div>

          {landed && winner ? (
            <div
              className={cn(
                "nova-wheel-result flex w-full items-center gap-3 rounded-xl border p-3",
                error ? "border-destructive/40 bg-destructive/10" : "border-primary/40 bg-primary/[0.08]"
              )}
            >
              <MemberAvatar
                id={winner.uid}
                name={winner.member?.name ?? winner.name}
                nickname={winner.member?.nickname}
                photoURL={winner.member?.photoURL}
                className="h-10 w-10 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{winner.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {error ?? (watch ? `Выпал заказ «${orderClient}»` : saved ? "Заказ выдан" : "Записываем…")}
                </p>
              </div>
              {!saved && !error ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              ) : error ? null : (
                <Trophy className="h-4 w-4 shrink-0 text-primary" />
              )}
            </div>
          ) : (
            <div className="flex min-h-[4.125rem] w-full flex-col items-center justify-center gap-1 text-center">
              {/* Имя меняется много раз в секунду — экранному диктору его не читаем, итог он услышит в заголовке. */}
              <p ref={nameRef} aria-hidden className="w-full truncate text-xl font-semibold leading-tight">
                {pool[0]?.name ?? ""}
              </p>
              <p className="text-xs text-muted-foreground">Победитель уже выбран — колесо покажет, кто</p>
            </div>
          )}
        </div>

        {givenUp && (
          <p role="status" className="text-sm text-warning">
            База долго не отвечает. Проверьте заказ в «Выданных», прежде чем крутить снова.
          </p>
        )}

        <div className="flex w-full gap-2">
          <Button
            variant="outline"
            size="icon"
            className="h-11 w-11 shrink-0 sm:h-10 sm:w-10"
            onClick={toggleSound}
            aria-pressed={soundOn}
            aria-label="Звук барабана"
            title={soundOn ? "Выключить звук барабана" : "Включить звук барабана"}
          >
            {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </Button>
          {landed && winner && !reduceMotion && (
            <Button
              variant="outline"
              className="min-h-11 shrink-0 gap-1.5 sm:min-h-10"
              onClick={() => setRun((n) => n + 1)}
              title="Показать вращение ещё раз — победитель тот же, заказ не перевыдаётся"
            >
              <RotateCcw className="h-4 w-4" /> Ещё раз
            </Button>
          )}
          <Button className="min-h-11 flex-1 sm:min-h-10" disabled={!closable} onClick={() => onClose(givenUp)}>
            {done ? "Готово" : watch || givenUp ? "Закрыть" : (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Крутится…
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
