/**
 * Движение барабана «Рандома» — чистая математика, без DOM и React.
 *
 * Угол в любой момент известен заранее (`wheelAngleAt`), поэтому картинка,
 * язычок стрелки и щелчки берут его из ОДНОГО места и не расходятся.
 * Победителя здесь не выбирают: посадка на его сектор задана снаружи.
 */

/** Замах назад — как рукой перед толчком. */
const WINDUP_MS = 420;
/** Раскрутка и долгий выкат. */
const ROLL_MS = 4900;
/** Последний штырёк не пустил — колесо чуть откатилось назад. */
const SETTLE_MS = 380;
export const WHEEL_SPIN_MS = WINDUP_MS + ROLL_MS + SETTLE_MS;

const WINDUP_DEG = 9;
const TURNS = 5;
/** Доля выката, за которую колесо набирает скорость. */
const RAMP = 0.1;
const DECAY = 1.45;
const STEPS = 600;

/** Пройденный путь 0..1 по времени 0..1: быстрый разгон и мягкое затухание скорости. */
const ROLL_PATH: number[] = (() => {
  const speed = (u: number) => {
    if (u < RAMP) {
      const k = u / RAMP;
      return k * k * (3 - 2 * k);
    }
    return Math.pow(1 - (u - RAMP) / (1 - RAMP), DECAY);
  };
  const path = [0];
  for (let i = 1; i <= STEPS; i++) path.push(path[i - 1] + (speed((i - 1) / STEPS) + speed(i / STEPS)) / 2);
  const total = path[STEPS];
  return path.map((v) => v / total);
})();

function rollPath(u: number): number {
  const x = Math.min(Math.max(u, 0), 1) * STEPS;
  const i = Math.min(Math.floor(x), STEPS - 1);
  return ROLL_PATH[i] + (ROLL_PATH[i + 1] - ROLL_PATH[i]) * (x - i);
}

const easeInOut = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);

export interface WheelPlan {
  count: number;
  /** Градусов на одного человека. */
  seg: number;
  /** Градусов между штырьками: граница сектора всегда на штырьке. */
  pegStep: number;
  /** Где колесо остановится. */
  final: number;
  /** Насколько проскочит перед откатом. Всегда внутри сектора победителя. */
  over: number;
}

/** `shift` −1..1 — куда внутри сектора попадёт стрелка, чтобы не вставала по центру каждый раз. */
export function planWheel(count: number, winnerIndex: number, shift: number): WheelPlan {
  const n = Math.max(count, 1);
  const seg = 360 / n;
  const pegStep = seg / Math.max(1, Math.ceil(12 / n));
  // Не дальше 12° от середины: сектор победителя стоит под стрелкой, и
  // подпись, наклонённая сильнее, читалась бы боком.
  const jitter = Math.max(-1, Math.min(1, shift)) * Math.min(seg * 0.3, 12);
  const final = winnerIndex < 0 ? 0 : TURNS * 360 - (winnerIndex * seg + seg / 2) - jitter;
  // До границы сектора по ходу вращения остаётся seg/2 + jitter.
  const over = Math.min(4, (seg / 2 + jitter) * 0.5);
  return { count: n, seg, pegStep, final, over };
}

export function wheelAngleAt(plan: WheelPlan, ms: number): number {
  if (ms <= 0) return 0;
  if (ms < WINDUP_MS) return -WINDUP_DEG * easeInOut(ms / WINDUP_MS);
  const top = plan.final + plan.over;
  const rolled = ms - WINDUP_MS;
  if (rolled < ROLL_MS) return -WINDUP_DEG + (top + WINDUP_DEG) * rollPath(rolled / ROLL_MS);
  const settled = rolled - ROLL_MS;
  if (settled < SETTLE_MS) return top - plan.over * easeInOut(settled / SETTLE_MS);
  return plan.final;
}

/** Кто под стрелкой при таком повороте (0° наверху, сектора по часовой). */
export function indexUnderPointer(plan: WheelPlan, angle: number): number {
  const under = ((-angle % 360) + 360) % 360;
  return Math.min(Math.floor(under / plan.seg), plan.count - 1);
}

const contactOf = (plan: WheelPlan) => Math.min(plan.pegStep * 0.5, 7);

/** Наклон язычка 0..1: штырёк отводит его и отпускает, тот отскакивает. К остановке выпрямляется. */
export function flapAt(plan: WheelPlan, ms: number): number {
  if (ms < WINDUP_MS || ms >= WHEEL_SPIN_MS) return 0;
  const angle = wheelAngleAt(plan, ms);
  const since = ((angle % plan.pegStep) + plan.pegStep) % plan.pegStep;
  const contact = contactOf(plan);
  const bend = since < contact ? since / contact : Math.max(0, 1 - ((since - contact) / (plan.pegStep - contact)) * 2.5);
  const left = WHEEL_SPIN_MS - ms;
  return bend * Math.min(1, left / SETTLE_MS);
}

export interface WheelTick {
  at: number;
  /** 0..1 — насколько быстро идёт колесо в этот момент. */
  speed: number;
}

/** Моменты щелчков. Чаще раза в 48 мс ухо слышит гул, а не щелчки, — такие пропускаем. */
export function wheelTicks(plan: WheelPlan): WheelTick[] {
  const contact = contactOf(plan);
  const pegAt = (ms: number) => Math.floor((wheelAngleAt(plan, ms) - contact) / plan.pegStep);
  const raw: WheelTick[] = [];
  let last = pegAt(WINDUP_MS);
  let lastAt = -Infinity;
  let top = 0;
  for (let ms = WINDUP_MS; ms <= WINDUP_MS + ROLL_MS; ms += 4) {
    const peg = pegAt(ms);
    if (peg <= last) continue;
    last = peg;
    if (ms - lastAt < 48) continue;
    lastAt = ms;
    const speed = (wheelAngleAt(plan, ms + 8) - wheelAngleAt(plan, ms - 8)) / 16;
    top = Math.max(top, speed);
    raw.push({ at: ms, speed });
  }
  return raw.map((t) => ({ at: t.at, speed: top > 0 ? Math.max(0, Math.min(1, t.speed / top)) : 0 }));
}
