import { runningAlertAudio } from "@/utils/browserNotify";
import type { WheelTick } from "@/utils/wheelMotion";

/**
 * Звук барабана «Рандома»: щелчки штырьков и короткий звон в конце. Файлов
 * нет — всё синтезируется. Контекст общий со звуком заказа: он уже «отперт»
 * первым касанием страницы. Не проснулся — колесо крутится молча.
 */

const KEY = "nova:wheel-sound";

export function wheelSoundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setWheelSoundOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* приватный режим — выбор доживёт до закрытия окна */
  }
}

let noise: AudioBuffer | null = null;
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise;
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.05), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noise = buffer;
  return buffer;
}

/** Один щелчок: сухой удар по штырьку и короткий деревянный призвук. Медленнее колесо — ниже и весомее. */
function click(ctx: AudioContext, out: AudioNode, at: number, speed: number) {
  const level = 0.5 - speed * 0.28;
  const hit = ctx.createBufferSource();
  hit.buffer = noiseBuffer(ctx);
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 2100 + speed * 1500;
  band.Q.value = 1.4;
  const hitGain = ctx.createGain();
  hitGain.gain.setValueAtTime(level, at);
  hitGain.gain.exponentialRampToValueAtTime(0.001, at + 0.022);
  hit.connect(band).connect(hitGain).connect(out);
  hit.start(at);
  hit.stop(at + 0.03);

  const body = ctx.createOscillator();
  body.type = "triangle";
  body.frequency.setValueAtTime(620 + speed * 420, at);
  body.frequency.exponentialRampToValueAtTime(300 + speed * 200, at + 0.04);
  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(level * 0.55, at);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  body.connect(bodyGain).connect(out);
  body.start(at);
  body.stop(at + 0.06);
}

/** Колокольчик: основной тон и неровный обертон, как у металла. */
function bell(ctx: AudioContext, out: AudioNode, at: number, freq: number, level: number, length: number) {
  for (const [ratio, share] of [
    [1, 1],
    [2.76, 0.22],
  ] as const) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq * ratio;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level * share, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length / ratio);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + length);
  }
}

/** Запустить звук; возвращает «выключить сейчас» — окно закрыли или нажали «без звука». */
function play(volume: number, build: (ctx: AudioContext, out: AudioNode) => void): () => void {
  let stopped = false;
  let master: GainNode | null = null;
  void runningAlertAudio().then((ctx) => {
    if (!ctx || stopped) return;
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    build(ctx, master);
  });
  return () => {
    stopped = true;
    master?.disconnect();
    master = null;
  };
}

/** Щелчки вращения. `elapsed` спрашиваем, когда звук проснулся: колесо к этому моменту уже идёт. */
export function playWheelTicks(ticks: WheelTick[], elapsed: () => number, volume: number): () => void {
  return play(volume, (ctx, out) => {
    const passed = elapsed();
    for (const t of ticks) {
      if (t.at >= passed) click(ctx, out, ctx.currentTime + (t.at - passed) / 1000, t.speed);
    }
  });
}

/** Победа: три ступени вверх и аккорд. */
export function playWheelWin(volume: number): () => void {
  return play(volume, (ctx, out) => {
    const start = ctx.currentTime + 0.02;
    [523.25, 659.25, 783.99].forEach((f, i) => bell(ctx, out, start + i * 0.1, f, 0.2, 0.7));
    [523.25, 783.99, 1046.5, 1318.5].forEach((f) => bell(ctx, out, start + 0.32, f, 0.15, 1.6));
  });
}
