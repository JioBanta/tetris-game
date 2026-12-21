/**
 * Shared Web Audio graph + persisted volume/adaptive settings.
 * Audio is presentation-only: it never touches engine/server/net state.
 * Graph: [sfxBus, musicBus] -> masterGain -> limiter -> destination, plus a
 * shared reverb (musicReverbIn -> convolver -> musicBus) the music layers feed.
 */
export interface AudioSettings {
  master: number;
  music: number;
  sfx: number;
  adaptive: boolean;
}

export const AUDIO_KEY = 'tetris.audio.v2';
export const DEFAULT_AUDIO: AudioSettings = { master: 0.8, music: 0.55, sfx: 0.85, adaptive: true };

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function clamp01(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : fallback;
}

export function readAudioSettings(storage: StorageLike | null = defaultStorage()): AudioSettings {
  try {
    const raw = storage?.getItem(AUDIO_KEY);
    if (raw === null || raw === undefined) return { ...DEFAULT_AUDIO };
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_AUDIO };
    return {
      master: clamp01(parsed['master'], DEFAULT_AUDIO.master),
      music: clamp01(parsed['music'], DEFAULT_AUDIO.music),
      sfx: clamp01(parsed['sfx'], DEFAULT_AUDIO.sfx),
      adaptive:
        typeof parsed['adaptive'] === 'boolean' ? parsed['adaptive'] : DEFAULT_AUDIO.adaptive,
    };
  } catch {
    return { ...DEFAULT_AUDIO };
  }
}

let cache: AudioSettings | null = null;

export function getAudioSettings(): AudioSettings {
  if (cache === null) cache = readAudioSettings();
  return { ...cache };
}

export function writeAudioSettings(
  settings: AudioSettings,
  storage: StorageLike | null = defaultStorage(),
): void {
  cache = {
    master: clamp01(settings.master, DEFAULT_AUDIO.master),
    music: clamp01(settings.music, DEFAULT_AUDIO.music),
    sfx: clamp01(settings.sfx, DEFAULT_AUDIO.sfx),
    adaptive: Boolean(settings.adaptive),
  };
  try {
    storage?.setItem(AUDIO_KEY, JSON.stringify(cache));
  } catch {
    // Best-effort preference.
  }
  applyGains();
}

export function updateAudioSettings(
  patch: Partial<AudioSettings>,
  storage: StorageLike | null = defaultStorage(),
): AudioSettings {
  writeAudioSettings({ ...getAudioSettings(), ...patch }, storage);
  return getAudioSettings();
}

let context: AudioContext | null = null;
let masterGain: GainNode | null = null;
let musicBus: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicReverbIn: GainNode | null = null;

/**
 * Synthetic room reverb impulse: decaying stereo noise (seeded, so identical
 * on every run). ~1.5 s keeps the tail musical rather than washy.
 */
export function createReverbImpulse(ctx: BaseAudioContext): AudioBuffer {
  const seconds = 1.5;
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = impulse.getChannelData(channel);
    let seed = 0x2545f491 + channel * 7919;
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed / 0xffffffff) * 2 - 1;
      const decay = (1 - i / length) ** 3.2;
      data[i] = noise * decay;
    }
  }
  return impulse;
}

/** Output limiter shared by live playback and the offline mix check (null if unsupported). */
export function createLimiter(ctx: BaseAudioContext): DynamicsCompressorNode | null {
  if (typeof ctx.createDynamicsCompressor !== 'function') return null;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 8;
  limiter.ratio.value = 10;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.18;
  return limiter;
}

/** Create/resume the shared context and gain graph (idempotent). */
export function getAudioContext(): AudioContext | null {
  try {
    if (context === null) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor === undefined) return null;
      context = new Ctor();
      masterGain = context.createGain();
      musicBus = context.createGain();
      sfxBus = context.createGain();
      sfxBus.connect(masterGain);
      musicBus.connect(masterGain);
      // Brickwall-ish limiter: the music + stacked SFX can never clip the output.
      // Optional nodes are feature-detected so a minimal AudioContext still works.
      const limiter = createLimiter(context);
      if (limiter !== null) {
        masterGain.connect(limiter);
        limiter.connect(context.destination);
      } else {
        masterGain.connect(context.destination);
      }
      if (typeof context.createConvolver === 'function') {
        const convolver = context.createConvolver();
        convolver.buffer = createReverbImpulse(context);
        musicReverbIn = context.createGain();
        musicReverbIn.gain.value = 0.9;
        musicReverbIn.connect(convolver);
        convolver.connect(musicBus);
      }
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
    applyGains();
    return context;
  } catch {
    return null;
  }
}

export function getMusicBus(): GainNode | null {
  return getAudioContext() === null ? null : musicBus;
}

/** Input of the shared music reverb, or null when the platform has no convolver. */
export function getMusicReverbIn(): GainNode | null {
  return getAudioContext() === null ? null : musicReverbIn;
}

export function getSfxBus(): GainNode | null {
  return getAudioContext() === null ? null : sfxBus;
}

function applyGains(): void {
  if (masterGain === null || musicBus === null || sfxBus === null) return;
  const s = getAudioSettings();
  try {
    masterGain.gain.value = s.master;
    musicBus.gain.value = s.music;
    sfxBus.gain.value = s.sfx;
  } catch {
    // Ignore platforms with restricted gain nodes.
  }
}

// Lightweight modal-state signal so multiplayer input handlers ignore keys while the dialog is open.
let dialogOpen = false;

export function setAudioDialogOpen(open: boolean): void {
  dialogOpen = open;
}

export function isAudioDialogOpen(): boolean {
  return dialogOpen;
}
