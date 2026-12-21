/**
 * Synthesized retro SFX (no assets). Soft triangle/sine voices + noise
 * transients instead of harsh square beeps; short envelopes, per-sound
 * cooldowns, and hard-drop/lock dedupe. Presentation only.
 */
import { getAudioContext, getSfxBus } from './audio.js';

export const SOUND_KEY = 'tetris.sfx.v1';

export type SoundName =
  | 'move'
  | 'rotateCw'
  | 'rotateCcw'
  | 'softDrop'
  | 'lock'
  | 'hardDrop'
  | 'hold'
  | 'spawn'
  | 'clear'
  | 'tetris'
  | 'combo'
  | 'level'
  | 'garbage'
  | 'countdown'
  | 'go'
  | 'gameOver'
  | 'win'
  | 'lose'
  | 'draw'
  | 'start';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function getSoundMuted(storage: StorageLike | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(SOUND_KEY) === 'muted';
  } catch {
    return false;
  }
}

export function setSoundMuted(
  muted: boolean,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(SOUND_KEY, muted ? 'muted' : 'on');
  } catch {
    // Best-effort; mute state simply resets next time.
  }
}

/** Create/resume the audio context from a real user gesture handler. */
export function unlockAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx !== null && ctx.state === 'suspended') void ctx.resume().catch(() => {});
  } catch {
    // Audio is optional.
  }
}

let unlockInstalled = false;

/** Unlock audio on the first pointer/key gesture anywhere in the app. */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const handler = (): void => {
    unlockAudio();
    window.removeEventListener('pointerdown', handler, true);
    window.removeEventListener('keydown', handler, true);
  };
  window.addEventListener('pointerdown', handler, true);
  window.addEventListener('keydown', handler, true);
}

// ---------- synthesis primitives ----------

const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

function noiseBuffer(ctx: AudioContext): AudioBuffer | null {
  try {
    const cached = noiseBuffers.get(ctx);
    if (cached !== undefined) return cached;
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.4));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    noiseBuffers.set(ctx, buffer);
    return buffer;
  } catch {
    return null;
  }
}

function tone(
  ctx: AudioContext,
  dest: AudioNode,
  start: number,
  type: OscillatorType,
  f0: number,
  f1: number,
  dur: number,
  peak: number,
): void {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, start);
  if (f1 !== f0) osc.frequency.linearRampToValueAtTime(f1, start + dur);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(peak, start + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(amp);
  amp.connect(dest);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

function noise(
  ctx: AudioContext,
  dest: AudioNode,
  start: number,
  dur: number,
  peak: number,
  hold = 0.004,
  lowpassHz?: number,
): void {
  const buffer = noiseBuffer(ctx);
  if (buffer === null) return;
  const src = ctx.createBufferSource();
  const amp = ctx.createGain();
  src.buffer = buffer;
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(peak, start + 0.004);
  amp.gain.setValueAtTime(peak, start + Math.max(0.004, hold));
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  // Optional lowpass turns white-noise hiss into a thud-friendly "body" (feature-detected).
  if (lowpassHz !== undefined && typeof ctx.createBiquadFilter === 'function') {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowpassHz;
    src.connect(filter);
    filter.connect(amp);
  } else {
    src.connect(amp);
  }
  amp.connect(dest);
  src.start(start);
  src.stop(start + dur + 0.02);
}

function arp(
  ctx: AudioContext,
  dest: AudioNode,
  start: number,
  notes: readonly number[],
  spacing: number,
  dur: number,
  peak: number,
  type: OscillatorType = 'triangle',
): void {
  notes.forEach((f, i) => tone(ctx, dest, start + i * spacing, type, f, f, dur, peak));
}

/**
 * Pure(ish) renderer used by playSound and the offline signal check.
 * `start` is an AudioContext timestamp; caller supplies destination node.
 */
export function renderSfx(
  ctx: AudioContext,
  dest: AudioNode,
  name: SoundName,
  start: number,
  /** Optional intensity: lines cleared for 'clear' (1–3), combo level for 'combo'. */
  variant = 1,
): void {
  switch (name) {
    case 'move':
      tone(ctx, dest, start, 'sine', 300, 250, 0.032, 0.09);
      break;
    case 'rotateCw':
      tone(ctx, dest, start, 'triangle', 470, 620, 0.045, 0.15);
      break;
    case 'rotateCcw':
      tone(ctx, dest, start, 'triangle', 470, 360, 0.045, 0.15);
      break;
    case 'softDrop':
      tone(ctx, dest, start, 'sine', 170, 150, 0.022, 0.075);
      break;
    case 'lock':
      tone(ctx, dest, start, 'triangle', 150, 70, 0.085, 0.32);
      noise(ctx, dest, start, 0.045, 0.14, 0.003, 1800);
      break;
    case 'hardDrop':
      tone(ctx, dest, start, 'sine', 190, 48, 0.14, 0.48);
      tone(ctx, dest, start, 'triangle', 96, 60, 0.06, 0.2);
      tone(ctx, dest, start, 'triangle', 1500, 320, 0.03, 0.09); // crisp "tick" on impact
      noise(ctx, dest, start, 0.08, 0.28, 0.003, 2600);
      break;
    case 'hold':
      tone(ctx, dest, start, 'triangle', 330, 392, 0.05, 0.18);
      tone(ctx, dest, start + 0.055, 'triangle', 440, 523, 0.06, 0.18);
      break;
    case 'spawn':
      tone(ctx, dest, start, 'sine', 220, 247, 0.045, 0.075);
      break;
    case 'clear': {
      // More lines, longer rising run: single = 3 notes, double = 4, triple = 5.
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5].slice(
        0,
        2 + Math.max(1, Math.min(3, Math.round(variant))),
      );
      arp(ctx, dest, start, notes, 0.07, 0.1, 0.22);
      tone(ctx, dest, start + notes.length * 0.05, 'sine', 1568, 1568, 0.08, 0.05);
      break;
    }
    case 'tetris':
      arp(ctx, dest, start, [523.25, 659.25, 783.99, 1046.5, 1318.5], 0.07, 0.11, 0.24);
      arp(ctx, dest, start, [1046.5, 1318.5, 1568, 2093], 0.105, 0.12, 0.07, 'sine');
      noise(ctx, dest, start + 0.05, 0.3, 0.05, 0.08);
      break;
    case 'combo': {
      // Each consecutive clear lifts the blip a whole tone (capped), so streaks "climb".
      const lift = 2 ** ((Math.max(1, Math.min(8, Math.round(variant))) * 2) / 12);
      tone(ctx, dest, start, 'sine', 880 * lift, 1320 * lift, 0.075, 0.16);
      tone(ctx, dest, start + 0.04, 'triangle', 1320 * lift, 1760 * lift, 0.06, 0.08);
      break;
    }
    case 'level':
      arp(ctx, dest, start, [440, 554.37, 659.25, 880], 0.075, 0.1, 0.22);
      tone(ctx, dest, start + 0.3, 'sine', 1760, 1760, 0.09, 0.05);
      break;
    case 'garbage':
      tone(ctx, dest, start, 'sawtooth', 110, 98, 0.15, 0.2);
      tone(ctx, dest, start + 0.17, 'sawtooth', 98, 92, 0.17, 0.18);
      noise(ctx, dest, start, 0.3, 0.05, 0.08);
      break;
    case 'countdown':
      tone(ctx, dest, start, 'triangle', 660, 660, 0.05, 0.2);
      break;
    case 'go':
      tone(ctx, dest, start, 'triangle', 990, 990, 0.11, 0.24);
      break;
    case 'gameOver':
      arp(ctx, dest, start, [392, 329.63, 261.63], 0.14, 0.15, 0.22);
      tone(ctx, dest, start + 0.42, 'sine', 65.41, 55, 0.3, 0.3);
      break;
    case 'win':
      arp(ctx, dest, start, [523.25, 659.25, 783.99, 1046.5, 1318.5], 0.1, 0.13, 0.25);
      tone(ctx, dest, start + 0.5, 'sine', 2093, 2093, 0.1, 0.05);
      break;
    case 'lose':
      arp(ctx, dest, start, [392, 349.23, 311.13, 261.63], 0.13, 0.16, 0.22);
      tone(ctx, dest, start + 0.52, 'sine', 110, 98, 0.3, 0.18);
      break;
    case 'draw':
      arp(ctx, dest, start, [440, 523.25, 440], 0.16, 0.15, 0.2);
      break;
    case 'start':
      arp(ctx, dest, start, [392, 523.25, 659.25, 783.99], 0.055, 0.1, 0.2);
      tone(ctx, dest, start, 'sine', 98, 82, 0.18, 0.3);
      break;
  }
}

// ---------- live playback: throttle + hard-drop/lock dedupe ----------

const COOLDOWN_MS: Partial<Record<SoundName, number>> = {
  move: 26,
  rotateCw: 26,
  rotateCcw: 26,
  softDrop: 38,
  lock: 28,
  hold: 30,
  spawn: 40,
  garbage: 140,
  combo: 60,
};

let lastPlayed: Partial<Record<SoundName, number>> = {};
let hardDropGuardUntil = -1;

export function resetSoundTiming(): void {
  lastPlayed = {};
  hardDropGuardUntil = -1;
}

/** Deterministic-clock entry point (tests use this directly). */
export function playSoundAt(name: SoundName, nowMs: number, variant = 1): void {
  try {
    if (getSoundMuted()) return;
    if (name === 'lock' && nowMs < hardDropGuardUntil) return; // hard drop already sounded
    const cooldown = COOLDOWN_MS[name] ?? 0;
    if (nowMs < (lastPlayed[name] ?? Number.NEGATIVE_INFINITY) + cooldown) return;
    lastPlayed[name] = nowMs;
    if (name === 'hardDrop') hardDropGuardUntil = nowMs + 55;
    const ctx = getAudioContext();
    const bus = getSfxBus();
    if (ctx === null || bus === null) return;
    renderSfx(ctx, bus, name, ctx.currentTime + 0.005, variant);
  } catch {
    // Audio is decorative; ignore any platform failure.
  }
}

export function playSound(name: SoundName, variant = 1): void {
  playSoundAt(name, performance.now(), variant);
}
