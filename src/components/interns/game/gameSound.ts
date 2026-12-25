import { useSyncExternalStore } from "react";
import { runningAlertAudio } from "@/utils/browserNotify";

/**
 * Звуки игры стажёра. Файлов нет — всё синтезируется, и всё в до мажоре:
 * звуки часто идут внахлёст (счёт оценки, звёзды, фанфары) и не должны
 * спорить друг с другом. Контекст общий со звуком заказа — он уже «отперт»
 * первым касанием страницы; не проснулся — игра просто молчит.
 */

export const GAME_SOUNDS = [
  "click",
  "shot",
  "copy",
  "right",
  "wrong",
  "lesson",
  "submit",
  "unlock",
  "star1",
  "star2",
  "star3",
  "grade",
  "rankup",
  "award",
  "premiere",
  "step",
] as const;
export type GameSound = (typeof GAME_SOUNDS)[number];

// ---------------------------------------------------------------------
// Включён ли звук.
// ---------------------------------------------------------------------

const KEY = "nova:intern-sound";
const listeners = new Set<() => void>();
/** Приватный режим: localStorage недоступен — выбор живёт до закрытия вкладки. */
let memory: boolean | null = null;

export function gameSoundOn(): boolean {
  if (memory !== null) return memory;
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setGameSoundOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
    memory = null;
  } catch {
    memory = on;
  }
  // Выключили посреди фанфар — тишина сразу, а не когда доиграет.
  if (!on && desk) desk.master.gain.setTargetAtTime(0, desk.ctx.currentTime, 0.02);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) cb();
  };
  listeners.add(cb);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function useGameSound(): [on: boolean, setOn: (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, gameSoundOn, () => true), setGameSoundOn];
}

// ---------------------------------------------------------------------
// Инструменты.
// ---------------------------------------------------------------------

/** Полутоны от до первой октавы. */
const hz = (semi: number) => 261.63 * 2 ** (semi / 12);
const C4 = 0, G3 = -5, E4 = 4, G4 = 7, A4 = 9, C5 = 12, D5 = 14, E5 = 16, G5 = 19, A5 = 21, C6 = 24, D6 = 26, E6 = 28, G6 = 31;

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noiseOf(ctx: BaseAudioContext): AudioBuffer {
  const have = noiseCache.get(ctx);
  if (have) return have;
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = buffer.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseCache.set(ctx, buffer);
  return buffer;
}

function tone(ctx: BaseAudioContext, out: AudioNode, type: OscillatorType, freq: number, at: number, level: number, length: number, attack = 0.004) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(length, attack + 0.02));
  osc.connect(gain).connect(out);
  osc.start(at);
  osc.stop(at + length + 0.05);
}

/** Маримба: тёплый удар и короткий верхний призвук дерева. */
function mallet(ctx: BaseAudioContext, out: AudioNode, note: number, at: number, level: number, length = 0.35) {
  const f = hz(note);
  tone(ctx, out, "sine", f, at, level, length);
  tone(ctx, out, "triangle", f, at, level * 0.25, length * 0.5);
  tone(ctx, out, "sine", f * 4, at, level * 0.16, length * 0.18, 0.002);
}

/** Колокольчик: неровный обертон, как у металла. */
function bell(ctx: BaseAudioContext, out: AudioNode, note: number, at: number, level: number, length = 0.9) {
  const f = hz(note);
  tone(ctx, out, "sine", f, at, level, length, 0.006);
  tone(ctx, out, "sine", f * 2.76, at, level * 0.2, length / 2.6, 0.004);
  tone(ctx, out, "sine", f * 5.4, at, level * 0.07, length / 6, 0.002);
}

/** Медь: пила через фильтр, который открывается на атаке. */
function brass(ctx: BaseAudioContext, out: AudioNode, note: number, at: number, level: number, length: number) {
  const f = hz(note);
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.Q.value = 0.8;
  low.frequency.setValueAtTime(f * 1.5, at);
  low.frequency.exponentialRampToValueAtTime(f * 5, at + 0.06);
  low.frequency.exponentialRampToValueAtTime(f * 2.2, at + length);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.03);
  gain.gain.setValueAtTime(level, at + Math.max(0.04, length * 0.55));
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  low.connect(gain).connect(out);
  for (const cents of [-6, 6]) {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = f;
    osc.detune.value = cents;
    osc.connect(low);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }
}

/** Подклад: мягко вплывающий аккорд. */
function pad(ctx: BaseAudioContext, out: AudioNode, notes: readonly number[], at: number, level: number, attack: number, length: number) {
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 1500;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.linearRampToValueAtTime(level, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  low.connect(gain).connect(out);
  for (const n of notes) {
    for (const cents of [-5, 5]) {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = hz(n);
      osc.detune.value = cents;
      osc.connect(low);
      osc.start(at);
      osc.stop(at + length + 0.05);
    }
  }
}

/** Шум через полосу: хлопок, взмах, тарелка. */
function hiss(ctx: BaseAudioContext, out: AudioNode, at: number, level: number, length: number, from: number, to = from, q = 1, attack = 0.002) {
  const src = ctx.createBufferSource();
  src.buffer = noiseOf(ctx);
  src.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = q;
  band.frequency.setValueAtTime(from, at);
  band.frequency.exponentialRampToValueAtTime(to, at + length);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  src.connect(band).connect(gain).connect(out);
  src.start(at);
  src.stop(at + length + 0.02);
}

function thump(ctx: BaseAudioContext, out: AudioNode, at: number, level: number, from = 170) {
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(52, at + 0.12);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
  osc.connect(gain).connect(out);
  osc.start(at);
  osc.stop(at + 0.18);
}

// ---------------------------------------------------------------------
// Партитура.
// ---------------------------------------------------------------------

type Score = (c: BaseAudioContext, o: AudioNode, t: number) => void;

const star = (note: number): Score => (c, o, t) => {
  hiss(c, o, t, 0.05, 0.16, 5200, 8200, 1.4);
  mallet(c, o, note - 12, t, 0.24, 0.3);
  bell(c, o, note, t + 0.012, 0.26, 0.9);
};

const SCORES: Record<GameSound, Score> = {
  click: (c, o, t) => {
    hiss(c, o, t, 0.12, 0.02, 2600);
    mallet(c, o, C6, t, 0.17, 0.1);
  },
  step: (c, o, t) => mallet(c, o, G5, t, 0.16, 0.1),
  copy: (c, o, t) => {
    mallet(c, o, E5, t, 0.15, 0.16);
    mallet(c, o, A5, t + 0.07, 0.17, 0.26);
  },
  right: (c, o, t) => {
    mallet(c, o, G5, t, 0.18, 0.2);
    bell(c, o, C6, t + 0.09, 0.18, 0.7);
  },
  // Ошибка — «попробуй ещё», а не сирена: две тихие ноты вниз.
  wrong: (c, o, t) => {
    mallet(c, o, A4, t, 0.15, 0.22);
    mallet(c, o, E4, t + 0.13, 0.15, 0.4);
  },
  lesson: (c, o, t) => {
    [C5, E5, G5].forEach((n, i) => mallet(c, o, n, t + i * 0.085, 0.17, 0.3));
    bell(c, o, C6, t + 0.27, 0.18, 1);
    bell(c, o, E6, t + 0.27, 0.08, 0.9);
  },
  // Хлопушка: два щелчка дерева почти слитно и удар в грудь.
  shot: (c, o, t) => {
    hiss(c, o, t, 2.4, 0.05, 1900, 1500, 0.9, 0.001);
    hiss(c, o, t + 0.014, 1.7, 0.09, 3100, 1700, 1.1, 0.001);
    thump(c, o, t, 0.55);
  },
  submit: (c, o, t) => {
    hiss(c, o, t, 0.13, 0.55, 420, 3600, 1.6, 0.3);
    [G4, C5, E5, G5].forEach((n, i) => mallet(c, o, n, t + 0.18 + i * 0.09, 0.15, 0.32));
    bell(c, o, C6, t + 0.56, 0.18, 1.2);
  },
  unlock: (c, o, t) => {
    hiss(c, o, t, 0.16, 0.6, 700, 2600, 1.2, 0.22);
    thump(c, o, t + 0.42, 0.16, 120);
    pad(c, o, [C4, G4, D5, E5], t + 0.3, 0.045, 0.5, 2.4);
    [G5, C6, D6, E6].forEach((n, i) => bell(c, o, n, t + 0.5 + i * 0.11, 0.12, 1.2));
  },
  star1: star(E5 + 12),
  star2: star(G5 + 12),
  star3: (c, o, t) => {
    star(C6 + 12)(c, o, t);
    bell(c, o, G6, t + 0.06, 0.07, 1.1);
  },
  grade: (c, o, t) => {
    [G3, D5 - 12, G4].forEach((n) => brass(c, o, n, t, 0.035, 0.2));
    [C4, E4, G4, C5].forEach((n) => brass(c, o, n, t + 0.19, 0.04, 0.95));
    [C6, E6].forEach((n) => bell(c, o, n, t + 0.2, 0.09, 1.3));
  },
  rankup: (c, o, t) => {
    [G4, C5, E5].forEach((n, i) => brass(c, o, n, t + i * 0.12, 0.07, 0.15));
    [C4, E4, G4, C5, G5].forEach((n) => brass(c, o, n, t + 0.38, 0.042, 1.2));
    thump(c, o, t + 0.38, 0.22, 130);
    [C6, E6, G6].forEach((n, i) => bell(c, o, n, t + 0.42 + i * 0.08, 0.1, 1.2));
  },
  award: (c, o, t) => {
    [C5, D5, E5, G5, A5, C6, D6, E6].forEach((n, i) => mallet(c, o, n, t + i * 0.05, 0.12, 0.4));
    pad(c, o, [C4, G4, E5], t + 0.3, 0.05, 0.25, 2.2);
    [C6, E6, G6].forEach((n) => bell(c, o, n, t + 0.44, 0.1, 1.6));
  },
  premiere: (c, o, t) => {
    // Дробь перед занавесом, потом фанфары.
    for (let i = 0; i < 12; i++) hiss(c, o, t + i * 0.045, 0.03 + i * 0.008, 0.05, 1100, 900, 0.8, 0.001);
    const a = t + 0.58;
    thump(c, o, a, 0.26, 140);
    hiss(c, o, a, 0.09, 1.3, 6400, 4200, 0.5);
    [0, 0.15, 0.3].forEach((d) => [G4, C5].forEach((n) => brass(c, o, n, a + d, 0.05, 0.13)));
    [C4, G4, E5].forEach((n) => brass(c, o, n, a + 0.48, 0.05, 0.42));
    [D5 - 12, G4, D5].forEach((n) => brass(c, o, n, a + 0.92, 0.045, 0.28));
    [C4, E4, G4, C5, E5, G5].forEach((n) => brass(c, o, n, a + 1.22, 0.04, 1.7));
    thump(c, o, a + 1.22, 0.26, 140);
    hiss(c, o, a + 1.22, 0.07, 1.6, 7000, 4600, 0.5);
    pad(c, o, [C4, G4, E5], a + 1.22, 0.06, 0.3, 2.4);
    [C6, E6, G6, C6 + 12].forEach((n, i) => bell(c, o, n, a + 1.34 + i * 0.13, 0.09, 1.5));
  },
};

/** Записать звук в любой контекст (в игре — живой, в проверке — OfflineAudioContext). */
export function writeGameSound(ctx: BaseAudioContext, out: AudioNode, name: GameSound, at: number) {
  SCORES[name](ctx, out, at);
}

// ---------------------------------------------------------------------
// Пульт: общая громкость и немного «зала».
// ---------------------------------------------------------------------

const VOLUME = 0.9;

/** Вход пульта; `room` — короткий хвост, чтобы звуки не были сухими. */
export function gameSoundDesk(ctx: BaseAudioContext, destination: AudioNode): GainNode {
  const master = ctx.createGain();
  master.gain.value = VOLUME;
  // Звёзды, фанфары и счёт идут внахлёст: сжатие не даёт сумме захрипеть.
  const squeeze = ctx.createDynamicsCompressor();
  squeeze.threshold.value = -14;
  squeeze.ratio.value = 5;
  const tail = Math.floor(ctx.sampleRate * 1.1);
  const echo = ctx.createBuffer(2, tail, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = echo.getChannelData(ch);
    for (let i = 0; i < tail; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / tail) ** 3.2;
  }
  const room = ctx.createConvolver();
  room.buffer = echo;
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  master.connect(squeeze);
  master.connect(room).connect(wet).connect(squeeze);
  squeeze.connect(destination);
  return master;
}

let desk: { ctx: AudioContext; master: GainNode } | null = null;

/** Тот же звук чаще — уже треск, а не музыка. */
const GAP_MS = 45;
/** Звук, который «проснулся» позже картинки, только путает. */
const LATE_MS = 400;
const lastAt = new Map<GameSound, number>();

export function playGame(name: GameSound): void {
  if (!gameSoundOn()) return;
  const asked = performance.now();
  if (asked - (lastAt.get(name) ?? -1e9) < GAP_MS) return;
  lastAt.set(name, asked);
  void runningAlertAudio()
    .then((ctx) => {
      if (!ctx || !gameSoundOn() || performance.now() - asked > LATE_MS) return;
      if (desk?.ctx !== ctx) desk = { ctx, master: gameSoundDesk(ctx, ctx.destination) };
      desk.master.gain.cancelScheduledValues(ctx.currentTime);
      desk.master.gain.setValueAtTime(VOLUME, ctx.currentTime);
      writeGameSound(ctx, desk.master, name, ctx.currentTime + 0.01);
    })
    .catch(() => undefined);
}
