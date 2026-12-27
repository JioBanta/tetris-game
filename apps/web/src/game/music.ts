/**
 * Original adaptive chiptune-synthwave soundtrack (no audio assets), built on
 * the public-domain Russian folk tune "Korobeiniki" — the melody Tetris is
 * known for — with our own arrangement and sound design.
 *
 * Form: 32 bars (two passes of a 16-bar tune; pass two is denser and adds an
 * octave shimmer, so the loop doesn't wear thin). Harmony: Am–Am–E–Am–Dm–C–E–Am /
 * Am–G–F–E–Am–G–Am–E. Five layers (bass, pad, drums, lead, danger) are
 * gain-crossfaded per scene so transitions never restart the loop. Tempo
 * follows the player's level. Voices: 25% pulse lead with vibrato + dotted
 * echo, detuned filtered saw pad (sidechain-pumped by the kick), plucked
 * 8th/16th arpeggio, filtered-saw bass, synthesized kick/snare/hats, shared
 * reverb. Everything is feature-detected so a minimal AudioContext still plays.
 */
import {
  createLimiter,
  createReverbImpulse,
  getAudioContext,
  getAudioSettings,
  getMusicBus,
  getMusicReverbIn,
} from './audio.js';

export const MUSIC_KEY = 'tetris.music.v1';
export const BASE_BPM = 140;
export const STEP_SECONDS = 60 / BASE_BPM / 4; // one 16th note at the base tempo
const LOOKAHEAD_S = 0.3;
const TICK_MS = 80;
const STEPS_PER_BAR = 16;
const BARS = 32;
const LOOP_STEPS = STEPS_PER_BAR * BARS;

export type MusicScene = 'menu' | 'lobby' | 'solo' | 'versus';
export type MusicLayer = 'bass' | 'pad' | 'drums' | 'lead' | 'danger';
export type LayerTargets = Record<MusicLayer, number>;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function getMusicEnabled(storage: StorageLike | null = defaultStorage()): boolean {
  try {
    // On unless the player has turned it off.
    return storage?.getItem(MUSIC_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setMusicEnabled(
  enabled: boolean,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(MUSIC_KEY, enabled ? 'on' : 'off');
  } catch {
    // Best-effort preference.
  }
}

// ---------- musical material ----------

const mtof = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

interface Chord {
  bass: number;
  tones: readonly [number, number, number];
}

const CHORDS = {
  Am: { bass: 45, tones: [57, 60, 64] },
  E: { bass: 40, tones: [56, 59, 64] },
  Dm: { bass: 38, tones: [53, 57, 62] },
  C: { bass: 48, tones: [55, 60, 64] },
  G: { bass: 43, tones: [55, 59, 62] },
  F: { bass: 41, tones: [53, 57, 60] },
} as const satisfies Record<string, Chord>;

// prettier-ignore
export const PROGRESSION: readonly (keyof typeof CHORDS)[] = [
  'Am', 'Am', 'E', 'Am', 'Dm', 'C', 'E', 'Am',
  'Am', 'G', 'F', 'E', 'Am', 'G', 'Am', 'E',
];

/** [step in bar, MIDI note, length in 16ths] — Korobeiniki, 16 bars. */
// prettier-ignore
export const MELODY: readonly (readonly (readonly [number, number, number])[])[] = [
  [[0, 76, 4], [4, 71, 2], [6, 72, 2], [8, 74, 4], [12, 72, 2], [14, 71, 2]],
  [[0, 69, 4], [4, 69, 2], [6, 72, 2], [8, 76, 4], [12, 74, 2], [14, 72, 2]],
  [[0, 71, 6], [6, 72, 2], [8, 74, 4], [12, 76, 4]],
  [[0, 72, 4], [4, 69, 4], [8, 69, 8]],
  [[0, 74, 6], [6, 77, 2], [8, 81, 4], [12, 79, 2], [14, 77, 2]],
  [[0, 76, 6], [6, 72, 2], [8, 76, 4], [12, 74, 2], [14, 72, 2]],
  [[0, 71, 4], [4, 71, 2], [6, 72, 2], [8, 74, 4], [12, 76, 4]],
  [[0, 72, 4], [4, 69, 4], [8, 69, 8]],
  [[0, 76, 8], [8, 72, 8]],
  [[0, 74, 8], [8, 71, 8]],
  [[0, 72, 8], [8, 69, 8]],
  [[0, 68, 8], [8, 71, 8]],
  [[0, 76, 8], [8, 72, 8]],
  [[0, 74, 8], [8, 71, 8]],
  [[0, 72, 4], [4, 76, 4], [8, 81, 8]],
  [[0, 80, 16]],
];

// Bass patterns per 8th note: semitone offset above the chord root, null = rest.
const BASS_A: readonly (number | null)[] = [0, 12, 0, 12, 0, 12, 0, 12];
const BASS_A2: readonly (number | null)[] = [0, 12, 0, 12, 0, 12, 7, 12];
const BASS_B: readonly (number | null)[] = [0, 0, null, 12, 0, null, 12, 0];
const ARP_ORDER = [0, 1, 2, 1] as const;

/** Pure mapping from scene/danger/adaptive flag to per-layer gain targets. */
export function layerTargets(scene: MusicScene, danger: boolean, adaptive: boolean): LayerTargets {
  if (!adaptive) return { bass: 0.9, pad: 0.8, drums: 0.85, lead: 0.9, danger: 0 };
  const base: LayerTargets =
    scene === 'menu'
      ? { bass: 0.55, pad: 1, drums: 0, lead: 0.4, danger: 0 }
      : scene === 'lobby'
        ? { bass: 0.7, pad: 0.9, drums: 0.25, lead: 0.55, danger: 0 }
        : scene === 'solo'
          ? { bass: 0.95, pad: 0.7, drums: 0.85, lead: 1, danger: 0 }
          : { bass: 1, pad: 0.7, drums: 1, lead: 1, danger: 0 };
  return { ...base, danger: danger && (scene === 'solo' || scene === 'versus') ? 1 : 0 };
}

/** Per-layer trim, so a target of 1 is a well-balanced mix. */
const LAYER_BASE: LayerTargets = { bass: 1.2, pad: 1.1, drums: 1, lead: 1.1, danger: 1.1 };
/** How much of each layer feeds the shared reverb. */
const REVERB_SEND: LayerTargets = { bass: 0, pad: 0.55, drums: 0.12, lead: 0.3, danger: 0.15 };

let scene: MusicScene = 'menu';
let danger = false;
let level = 1;

export function setMusicScene(next: MusicScene): void {
  if (scene === next) return;
  scene = next;
  applyLiveGains();
}

export function setMusicDanger(next: boolean): void {
  if (danger === next) return;
  danger = next;
  applyLiveGains();
}

/** Game level drives tempo during play (menu/lobby always run at the base tempo). */
export function setMusicLevel(next: number): void {
  level = Number.isFinite(next) ? Math.max(1, Math.floor(next)) : 1;
}

/** Seconds per 16th for a scene/level/danger combination (pure). */
export function musicStepSeconds(
  forScene: MusicScene,
  forLevel: number,
  inDanger: boolean,
): number {
  const playing = forScene === 'solo' || forScene === 'versus';
  const level = Number.isFinite(forLevel) ? Math.max(forLevel, 1) : 1;
  const lift = playing ? Math.min(level - 1, 12) * 0.018 + (inDanger ? 0.04 : 0) : 0;
  return STEP_SECONDS / (1 + lift);
}

function currentTargets(): LayerTargets {
  return layerTargets(scene, danger, getAudioSettings().adaptive);
}

// ---------- graph + low-level voices ----------

interface LayerGraph {
  ctx: BaseAudioContext;
  layers: Record<MusicLayer, GainNode>;
  /** Pad voices pass through here so the kick can duck them (sidechain pump). */
  padDuck: GainNode;
  echoDelay: DelayNode | null;
  noise: AudioBuffer | null;
  pulse25: PeriodicWave | null;
  pulse125: PeriodicWave | null;
}

function makeNoise(ctx: BaseAudioContext): AudioBuffer | null {
  try {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.4));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x1234567;
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  } catch {
    return null;
  }
}

/** Band-limited pulse wave (classic NES-style duty cycles), via Fourier partials. */
function makePulse(ctx: BaseAudioContext, duty: number): PeriodicWave | null {
  if (typeof ctx.createPeriodicWave !== 'function') return null;
  try {
    const partials = 48;
    const real = new Float32Array(partials + 1);
    const imag = new Float32Array(partials + 1);
    for (let n = 1; n <= partials; n += 1) {
      real[n] = Math.sin(2 * Math.PI * n * duty) / (Math.PI * n);
      imag[n] = (1 - Math.cos(2 * Math.PI * n * duty)) / (Math.PI * n);
    }
    return ctx.createPeriodicWave(real, imag);
  } catch {
    return null;
  }
}

function filterNode(
  ctx: BaseAudioContext,
  type: BiquadFilterType,
  freq: number,
  q = 0.7,
): BiquadFilterNode | null {
  if (typeof ctx.createBiquadFilter !== 'function') return null;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  return filter;
}

function buildGraph(ctx: BaseAudioContext, bus: AudioNode, reverbIn: AudioNode | null): LayerGraph {
  const layers = {
    bass: ctx.createGain(),
    pad: ctx.createGain(),
    drums: ctx.createGain(),
    lead: ctx.createGain(),
    danger: ctx.createGain(),
  };
  const padDuck = ctx.createGain();
  padDuck.connect(layers.pad);

  for (const key of Object.keys(layers) as MusicLayer[]) {
    layers[key].gain.value = 0;
    layers[key].connect(bus);
    if (reverbIn !== null && REVERB_SEND[key] > 0) {
      const send = ctx.createGain();
      send.gain.value = REVERB_SEND[key];
      layers[key].connect(send);
      send.connect(reverbIn);
    }
  }

  // Dotted-eighth echo on the lead (tempo-synced in updateEcho()).
  let echoDelay: DelayNode | null = null;
  if (typeof ctx.createDelay === 'function') {
    echoDelay = ctx.createDelay(1);
    echoDelay.delayTime.value = STEP_SECONDS * 3;
    const echoIn = ctx.createGain();
    echoIn.gain.value = 0.3;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.34;
    const tone = filterNode(ctx, 'lowpass', 2600);
    layers.lead.connect(echoIn);
    echoIn.connect(echoDelay);
    if (tone !== null) {
      echoDelay.connect(tone);
      tone.connect(bus);
      tone.connect(feedback);
    } else {
      echoDelay.connect(bus);
      echoDelay.connect(feedback);
    }
    feedback.connect(echoDelay);
  }

  return {
    ctx,
    layers,
    padDuck,
    echoDelay,
    noise: makeNoise(ctx),
    pulse25: makePulse(ctx, 0.25),
    pulse125: makePulse(ctx, 0.125),
  };
}

interface Voice {
  out: AudioNode;
  start: number;
  dur: number;
  freq: number;
  peak: number;
  wave: OscillatorType | PeriodicWave;
  attack?: number;
  /** Fraction of the peak held through the body of the note (0 = pure decay). */
  sustain?: number;
  cents?: number;
  vibrato?: boolean;
  /** Exponential pitch glide target (kick drum etc.). */
  glideTo?: number;
  glideDur?: number;
  filter?: { type: BiquadFilterType; freq: number; to?: number; q?: number };
}

function voice(g: LayerGraph, v: Voice): void {
  const { ctx } = g;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  if (typeof v.wave === 'string') osc.type = v.wave as OscillatorType;
  else osc.setPeriodicWave(v.wave);
  osc.frequency.setValueAtTime(v.freq, v.start);
  if (v.glideTo !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(v.glideTo, v.start + (v.glideDur ?? 0.1));
  }
  if (osc.detune !== undefined) {
    const cents = v.cents ?? 0;
    osc.detune.setValueAtTime(cents, v.start);
    if (v.vibrato === true && v.dur > 0.3) {
      // Late-onset vibrato, like a player leaning into a held note.
      for (let t = 0.16, dir = 1; t < v.dur - 0.05; t += 0.075, dir = -dir) {
        osc.detune.linearRampToValueAtTime(cents + dir * 13, v.start + t);
      }
    }
  }

  const attack = v.attack ?? 0.006;
  const end = v.start + v.dur;
  amp.gain.setValueAtTime(0.0001, v.start);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, v.peak), v.start + attack);
  if (v.sustain !== undefined && v.sustain > 0) {
    amp.gain.exponentialRampToValueAtTime(
      Math.max(0.0002, v.peak * v.sustain),
      v.start + Math.min(v.dur * 0.4, attack + 0.12),
    );
  }
  amp.gain.exponentialRampToValueAtTime(0.0001, end);

  const filter = v.filter ? filterNode(ctx, v.filter.type, v.filter.freq, v.filter.q) : null;
  if (filter !== null && v.filter?.to !== undefined) {
    filter.frequency.setValueAtTime(v.filter.freq, v.start);
    filter.frequency.exponentialRampToValueAtTime(v.filter.to, end);
  }
  if (filter !== null) {
    osc.connect(filter);
    filter.connect(amp);
  } else {
    osc.connect(amp);
  }
  amp.connect(v.out);
  osc.start(v.start);
  osc.stop(end + 0.03);
}

function noiseHit(
  g: LayerGraph,
  out: AudioNode,
  start: number,
  dur: number,
  peak: number,
  filt?: { type: BiquadFilterType; freq: number; q?: number },
  offset = 0,
): void {
  if (g.noise === null) return;
  const { ctx } = g;
  const src = ctx.createBufferSource();
  const amp = ctx.createGain();
  src.buffer = g.noise;
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + 0.002);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  const filter = filt ? filterNode(ctx, filt.type, filt.freq, filt.q) : null;
  if (filter !== null) {
    src.connect(filter);
    filter.connect(amp);
  } else {
    src.connect(amp);
  }
  amp.connect(out);
  src.start(start, offset);
  src.stop(start + dur + 0.02);
}

function kick(g: LayerGraph, t: number, strength: number): void {
  voice(g, {
    out: g.layers.drums,
    start: t,
    dur: 0.26,
    freq: 165,
    glideTo: 46,
    glideDur: 0.11,
    peak: 0.44 * strength,
    attack: 0.002,
    wave: 'sine',
  });
  noiseHit(g, g.layers.drums, t, 0.014, 0.1 * strength, { type: 'highpass', freq: 3200 });
  // Sidechain pump: duck the pad on every kick so the groove "breathes".
  g.padDuck.gain.setValueAtTime(0.42, t);
  g.padDuck.gain.setTargetAtTime(1, t + 0.012, 0.075);
}

function snare(g: LayerGraph, t: number, strength: number, step: number): void {
  const off = (step * 0.031) % 0.2;
  noiseHit(
    g,
    g.layers.drums,
    t,
    0.16,
    0.2 * strength,
    { type: 'bandpass', freq: 1900, q: 0.8 },
    off,
  );
  noiseHit(g, g.layers.drums, t, 0.2, 0.07 * strength, { type: 'highpass', freq: 4200 }, off);
  voice(g, {
    out: g.layers.drums,
    start: t,
    dur: 0.1,
    freq: 210,
    glideTo: 150,
    glideDur: 0.08,
    peak: 0.13 * strength,
    attack: 0.002,
    wave: 'triangle',
  });
}

function hat(g: LayerGraph, t: number, open: boolean, peak: number, step: number): void {
  noiseHit(
    g,
    g.layers.drums,
    t,
    open ? 0.11 : 0.03,
    peak,
    { type: 'highpass', freq: 8200, q: 0.5 },
    (step * 0.047) % 0.25,
  );
}

// ---------- scheduler ----------

let timer: ReturnType<typeof setInterval> | null = null;
let nextStepTime = 0;
let stepIndex = 0;
let graph: LayerGraph | null = null;
let activeCtx: AudioContext | null = null;

function ensureGraph(ctx: AudioContext): LayerGraph | null {
  const bus = getMusicBus();
  if (bus === null) return null;
  if (graph === null || graph.ctx !== ctx) graph = buildGraph(ctx, bus, getMusicReverbIn());
  return graph;
}

function applyGains(g: LayerGraph, targets: LayerTargets, now: number, smooth: boolean): void {
  for (const key of Object.keys(g.layers) as MusicLayer[]) {
    const value = targets[key] * LAYER_BASE[key];
    try {
      if (smooth) g.layers[key].gain.setTargetAtTime(value, now, 0.35);
      else g.layers[key].gain.value = value;
    } catch {
      g.layers[key].gain.value = value;
    }
  }
}

function applyLiveGains(): void {
  if (timer === null || activeCtx === null || graph === null) return;
  applyGains(graph, currentTargets(), activeCtx.currentTime, true);
}

function scheduleStep(
  g: LayerGraph,
  step: number,
  time: number,
  targets: LayerTargets,
  dt: number,
): void {
  const bar = Math.floor(step / STEPS_PER_BAR) % BARS;
  const inBar = step % STEPS_PER_BAR;
  const pass = bar >= 16 ? 1 : 0;
  const tune = bar % 16;
  const sectionB = tune >= 8;
  const chord: Chord = CHORDS[PROGRESSION[tune]!];
  const { layers } = g;
  const drive = pass === 1 || sectionB; // denser feel: four-on-the-floor + off-beat hats

  // --- bass: filtered saw + sub, 8th-note pump ---
  if (targets.bass > 0.01 && inBar % 2 === 0) {
    const pattern = sectionB ? BASS_B : pass === 1 ? BASS_A2 : BASS_A;
    const offset = pattern[inBar / 2];
    if (offset !== null && offset !== undefined) {
      const f = mtof(chord.bass + offset);
      const dur = dt * 1.85;
      voice(g, {
        out: layers.bass,
        start: time,
        dur,
        freq: f,
        peak: 0.2,
        attack: 0.004,
        wave: 'sawtooth',
        filter: { type: 'lowpass', freq: 1100, to: 260, q: 1.4 },
      });
      voice(g, {
        out: layers.bass,
        start: time,
        dur,
        freq: f,
        peak: 0.17,
        attack: 0.004,
        wave: 'sine',
      });
    }
  }

  // --- pad: detuned saw pair per chord tone, slow filter swell, ducked by the kick ---
  if (targets.pad > 0.01 && inBar === 0) {
    const len = dt * STEPS_PER_BAR * 1.02;
    for (const note of chord.tones) {
      for (const cents of [-9, 9]) {
        voice(g, {
          out: g.padDuck,
          start: time,
          dur: len,
          freq: mtof(note),
          peak: 0.05,
          attack: 0.22,
          sustain: 0.9,
          cents,
          wave: 'sawtooth',
          filter: { type: 'lowpass', freq: 650, to: 1700, q: 0.6 },
        });
      }
    }
  }

  // --- drums ---
  if (targets.drums > 0.01) {
    const kickSteps = drive ? [0, 4, 8, 12] : bar % 2 === 1 ? [0, 8, 14] : [0, 8];
    if (kickSteps.includes(inBar)) kick(g, time, inBar === 0 ? 1 : 0.88);
    if (inBar === 4 || inBar === 12) snare(g, time, 1, step);
    // Fill: a rising snare roll into every fourth bar.
    if (
      tune % 4 === 3 &&
      (pass === 1 || tune === 7 || tune === 15) &&
      inBar >= 12 &&
      inBar !== 12
    ) {
      snare(g, time, 0.45 + (inBar - 12) * 0.14, step);
    }
    if (drive) {
      if (inBar % 4 === 2) hat(g, time, true, 0.11, step);
      else if (inBar % 2 === 1) hat(g, time, false, 0.06, step);
      else if (inBar % 4 === 0) hat(g, time, false, 0.08, step);
    } else if (inBar % 2 === 0) {
      hat(g, time, false, inBar % 4 === 2 ? 0.11 : 0.07, step);
    }
  }

  // --- lead: the melody (25% pulse, vibrato on held notes) ---
  if (targets.lead > 0.01) {
    for (const [at, midi, len] of MELODY[tune]!) {
      if (at !== inBar) continue;
      const f = mtof(midi);
      const dur = len * dt * 0.96;
      voice(g, {
        out: layers.lead,
        start: time,
        dur,
        freq: f,
        peak: 0.26,
        attack: 0.005,
        sustain: 0.68,
        vibrato: len >= 6,
        wave: g.pulse25 ?? 'square',
        filter: { type: 'lowpass', freq: 4300, q: 0.8 },
      });
      voice(g, {
        out: layers.lead,
        start: time,
        dur,
        freq: f / 2,
        peak: 0.09,
        attack: 0.008,
        wave: 'triangle',
      });
      if (pass === 1) {
        // Second pass: a soft octave-up shimmer so the repeat feels lifted.
        voice(g, {
          out: layers.lead,
          start: time,
          dur: dur * 0.85,
          freq: f * 2,
          peak: 0.075,
          attack: 0.006,
          cents: 6,
          wave: g.pulse125 ?? 'square',
          filter: { type: 'lowpass', freq: 5200 },
        });
      }
    }

    // Plucked arpeggio underneath, only once the drums are in.
    const arpEvery = pass === 1 ? 1 : 2;
    if (targets.drums > 0.3 && inBar % arpEvery === 0) {
      const idx = ARP_ORDER[(inBar / arpEvery) % ARP_ORDER.length]!;
      voice(g, {
        out: layers.lead,
        start: time,
        dur: dt * 1.6,
        freq: mtof(chord.tones[idx]! + 12),
        peak: 0.07,
        attack: 0.003,
        wave: g.pulse125 ?? 'square',
        filter: { type: 'lowpass', freq: 3000, to: 900, q: 0.7 },
      });
    }
  }

  // --- danger: urgent high 16th pulse + hat ticks ---
  if (targets.danger > 0.01) {
    const tone = chord.tones[(inBar >> 1) % 3]! + 24;
    voice(g, {
      out: layers.danger,
      start: time,
      dur: dt * 0.7,
      freq: mtof(tone),
      peak: inBar % 4 === 0 ? 0.3 : 0.2,
      attack: 0.003,
      wave: g.pulse125 ?? 'square',
      filter: { type: 'lowpass', freq: 3600 },
    });
    if (inBar % 4 === 2) hat(g, time, false, 0.1, step);
  }
}

function updateEcho(g: LayerGraph, dt: number, now: number): void {
  if (g.echoDelay === null) return;
  try {
    g.echoDelay.delayTime.setTargetAtTime(dt * 3, now, 0.15);
  } catch {
    // Echo timing is a nicety.
  }
}

function tick(): void {
  try {
    const ctx = getAudioContext();
    if (ctx === null) return;
    activeCtx = ctx;
    const g = ensureGraph(ctx);
    if (g === null) return;
    applyGains(g, currentTargets(), ctx.currentTime, true);
    if (nextStepTime < ctx.currentTime - 0.3) nextStepTime = ctx.currentTime + 0.06;
    const targets = currentTargets();
    let dt = musicStepSeconds(scene, level, danger);
    while (nextStepTime < ctx.currentTime + LOOKAHEAD_S) {
      dt = musicStepSeconds(scene, level, danger);
      scheduleStep(g, stepIndex, nextStepTime, targets, dt);
      stepIndex = (stepIndex + 1) % LOOP_STEPS;
      nextStepTime += dt;
    }
    updateEcho(g, dt, ctx.currentTime);
  } catch {
    // Music is decorative; never break gameplay.
  }
}

export function isMusicPlaying(): boolean {
  return timer !== null;
}

/** Start/continue the loop. Call from a user gesture. */
export function startMusic(): void {
  if (timer !== null) return;
  try {
    const ctx = getAudioContext();
    if (ctx === null) return;
    activeCtx = ctx;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    nextStepTime = ctx.currentTime + 0.06;
    stepIndex = 0;
    timer = setInterval(tick, TICK_MS);
    tick();
  } catch {
    timer = null;
  }
}

export function stopMusic(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

export interface OfflineRenderOptions {
  scene: MusicScene;
  danger?: boolean;
  level?: number;
  adaptive?: boolean;
  /** Explicit layer targets (e.g. a single stem), overriding scene/danger/adaptive. */
  targets?: LayerTargets;
  /** Number of 16th-note steps to render from the top of the loop. */
  steps: number;
}

/**
 * Render the arrangement into an (Offline)AudioContext using the exact same
 * voices and scheduler as live playback. Used for loudness/clipping checks and
 * for auditioning the mix without a browser UI.
 */
export function renderMusicOffline(ctx: BaseAudioContext, options: OfflineRenderOptions): void {
  // Same chain as live playback: music bus (default gain) -> master -> limiter.
  const master = ctx.createGain();
  master.gain.value = 0.55 * 0.8;
  const limiter = createLimiter(ctx);
  if (limiter !== null) {
    master.connect(limiter);
    limiter.connect(ctx.destination);
  } else {
    master.connect(ctx.destination);
  }

  let reverbIn: GainNode | null = null;
  if (typeof ctx.createConvolver === 'function') {
    const convolver = ctx.createConvolver();
    convolver.buffer = createReverbImpulse(ctx);
    reverbIn = ctx.createGain();
    reverbIn.gain.value = 0.9;
    reverbIn.connect(convolver);
    convolver.connect(master);
  }
  const g = buildGraph(ctx, master, reverbIn);
  const targets =
    options.targets ??
    layerTargets(options.scene, options.danger ?? false, options.adaptive ?? true);
  applyGains(g, targets, 0, false);

  let time = 0.05;
  for (let step = 0; step < options.steps; step += 1) {
    const dt = musicStepSeconds(options.scene, options.level ?? 1, options.danger ?? false);
    scheduleStep(g, step % LOOP_STEPS, time, targets, dt);
    time += dt;
  }
}
