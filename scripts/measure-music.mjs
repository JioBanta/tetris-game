/**
 * Offline-renders the soundtrack in headless Chromium (same voices/scheduler as live
 * playback) and prints objective mix metrics: peak, RMS, clipped samples, a 2 s loudness
 * profile and a coarse spectrum split. Also writes a WAV per case so it can be auditioned.
 *
 * Usage: start the dev server (`npm run dev`), then
 *   node scripts/measure-music.mjs [http://localhost:5173/] [outputDir]
 * Metrics cannot judge musicality — listen to the WAVs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:5173/';
const OUT = process.argv[3] ?? os.tmpdir();

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(base);
await page.waitForLoadState('networkidle');
await page.waitForTimeout(3000);
await page.goto(base);
await page.waitForLoadState('networkidle');

const cases = [
  { name: 'solo', scene: 'solo', steps: 512, level: 1 },
  { name: 'menu', scene: 'menu', steps: 256, level: 1 },
  { name: 'solo-danger-lv8', scene: 'solo', steps: 256, level: 8, danger: true },
];

for (const c of cases) {
  const res = await page.evaluate(async (c) => {
    const music = await import('/src/game/music.ts');
    const sr = 44100;
    const dt = music.musicStepSeconds(c.scene, c.level, c.danger ?? false);
    const seconds = Math.ceil(c.steps * dt + 3);
    const ctx = new OfflineAudioContext(2, sr * seconds, sr);
    music.renderMusicOffline(ctx, {
      scene: c.scene,
      steps: c.steps,
      level: c.level,
      danger: c.danger,
    });
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    let peak = 0,
      sumSq = 0,
      clipped = 0,
      dc = 0;
    for (let i = 0; i < L.length; i += 1) {
      const m = (L[i] + R[i]) / 2;
      peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      sumSq += m * m;
      dc += m;
      if (Math.abs(L[i]) >= 0.999 || Math.abs(R[i]) >= 0.999) clipped += 1;
    }
    const rms = Math.sqrt(sumSq / L.length);
    // Per-2s loudness profile (RMS dBFS) to spot dropouts / sudden jumps.
    const win = sr * 2;
    const profile = [];
    for (let s = 0; s + win <= L.length; s += win) {
      let q = 0;
      for (let i = s; i < s + win; i += 1) q += ((L[i] + R[i]) / 2) ** 2;
      profile.push(Math.round(20 * Math.log10(Math.sqrt(q / win) + 1e-9) * 10) / 10);
    }
    // Spectrum via radix-2 FFT, averaged over windows.
    const N = 8192;
    const re = new Float64Array(N),
      im = new Float64Array(N);
    const bandEdges = [0, 120, 500, 2000, 6000, 22050];
    const bands = new Array(5).fill(0);
    const fft = () => {
      for (let i = 1, j = 0; i < N; i += 1) {
        let bit = N >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
          [re[i], re[j]] = [re[j], re[i]];
          [im[i], im[j]] = [im[j], im[i]];
        }
      }
      for (let len = 2; len <= N; len <<= 1) {
        const ang = (-2 * Math.PI) / len;
        for (let i = 0; i < N; i += len) {
          for (let k = 0; k < len / 2; k += 1) {
            const wr = Math.cos(ang * k),
              wi = Math.sin(ang * k);
            const ur = re[i + k],
              ui = im[i + k];
            const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
            const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
            re[i + k] = ur + vr;
            im[i + k] = ui + vi;
            re[i + k + len / 2] = ur - vr;
            im[i + k + len / 2] = ui - vi;
          }
        }
      }
    };
    for (let s = sr * 2; s + N < L.length - sr * 3; s += N * 2) {
      for (let i = 0; i < N; i += 1) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
        re[i] = ((L[s + i] + R[s + i]) / 2) * w;
        im[i] = 0;
      }
      fft();
      for (let k = 1; k < N / 2; k += 1) {
        const f = (k * sr) / N;
        const p = re[k] * re[k] + im[k] * im[k];
        for (let b = 0; b < 5; b += 1) if (f >= bandEdges[b] && f < bandEdges[b + 1]) bands[b] += p;
      }
    }
    const total = bands.reduce((a, b) => a + b, 0) || 1;
    // 16-bit stereo WAV
    const frames16 = L.length;
    const pcm = new Int16Array(frames16 * 2);
    for (let i = 0; i < frames16; i += 1) {
      pcm[i * 2] = Math.max(-1, Math.min(1, L[i])) * 32767;
      pcm[i * 2 + 1] = Math.max(-1, Math.min(1, R[i])) * 32767;
    }
    const bytes = new Uint8Array(pcm.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return {
      seconds,
      dt,
      peak,
      peakDb: 20 * Math.log10(peak),
      rmsDb: 20 * Math.log10(rms),
      clipped,
      dc: dc / L.length,
      profile,
      bandsPct: bands.map((b) => Math.round((b / total) * 1000) / 10),
      pcm: btoa(bin),
      sr,
    };
  }, c);

  const pcm = Buffer.from(res.pcm, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(res.sr, 24);
  header.writeUInt32LE(res.sr * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  const wav = path.join(OUT, `soundtrack-${c.name}.wav`);
  fs.writeFileSync(wav, Buffer.concat([header, pcm]));
  delete res.pcm;
  console.log(
    c.name,
    JSON.stringify({ ...res, profile: res.profile.join(' ') }, null, 1),
    '\n ->',
    wav,
  );
}
console.log('page errors:', errors);
await browser.close();
