/* 15-minute endurance: 10 rooms (20 sockets) continuously playing/rematching,
 * plus a headless Chromium single-player loop with mode switches, restarts and
 * per-minute frame/heap sampling. Usage: node scripts/endurance.mjs [minutes] */
import { mkdir, writeFile } from 'node:fs/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const minutes = Number(process.argv[2] ?? '15');
const ROOMS = 10;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
process.env['MATCH_COUNTDOWN_MS'] = '0';

const { chromium } = await import('@playwright/test');
const { createApp } = await import('../apps/server/dist/app.js');
const { io: connect } = await import('socket.io-client');

await mkdir('test-results/perf', { recursive: true });
const app = createApp();
await new Promise((resolve) => app.httpServer.listen(0, resolve));
const url = `http://localhost:${app.httpServer.address().port}`;

const sockets = [];
const drivers = [];
const totals = {
  snapshots: 0,
  snapshotBytes: 0,
  inputsSent: 0,
  matchesEnded: 0,
  rematches: 0,
  clientErrors: 0,
  pageErrors: 0,
};
let snapshots = 0;
let snapshotBytes = 0;
let inputsSent = 0;

function makeDriver(socket, roomIndex, playerIndex, countMatches) {
  const state = { seq: 0, playing: false, timer: null, rematchTimer: null };
  state.stop = () => {
    if (state.timer !== null) clearInterval(state.timer);
    if (state.rematchTimer !== null) clearTimeout(state.rematchTimer);
    state.timer = null;
    state.rematchTimer = null;
    state.playing = false;
  };
  state.start = () => {
    state.stop();
    state.playing = true;
    state.seq = 0;
    state.timer = setInterval(() => {
      if (!state.playing) return;
      state.seq += 1;
      let action = ['moveLeft', 'moveRight', 'rotateCw', 'rotateCcw'][(state.seq + roomIndex) % 4];
      if (state.seq % 23 === 0) action = 'hardDrop';
      else if (state.seq % 31 === 0) action = 'hold';
      socket.emit('mp:input', { seq: state.seq, action });
      inputsSent += 1;
    }, 130);
  };
  socket.on('mp:matchStart', () => state.start());
  socket.on('mp:matchEnd', () => {
    state.stop();
    if (countMatches) totals.matchesEnded += 1;
    // Both players vote for a rematch shortly after the result.
    state.rematchTimer = setTimeout(
      () => {
        state.rematchTimer = null;
        socket.emit('mp:rematch', () => {});
      },
      250 + playerIndex * 80 + Math.random() * 150,
    );
  });
  drivers.push(state);
  return state;
}

const connectOne = () =>
  new Promise((resolve, reject) => {
    const socket = connect(url, { transports: ['websocket'], forceNew: true });
    sockets.push(socket);
    socket.on('mp:matchSnapshot', (snap) => {
      snapshots += 1;
      snapshotBytes += JSON.stringify(snap).length;
    });
    socket.on('mp:error', () => {
      totals.clientErrors += 1;
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });

for (let r = 0; r < ROOMS; r += 1) {
  const a = await connectOne();
  const b = await connectOne();
  makeDriver(a, r, 0, true);
  makeDriver(b, r, 1, false);
  const created = await a.emitWithAck('mp:create');
  if (!created.ok) throw new Error('create failed');
  const joined = await b.emitWithAck('mp:join', { code: created.code });
  if (!joined.ok) throw new Error('join failed');
  const started = new Promise((resolve) => a.once('mp:matchStart', resolve));
  await a.emitWithAck('mp:ready', { ready: true });
  await b.emitWithAck('mp:ready', { ready: true });
  await started;
}

// ---------- Headless browser single-player endurance ----------
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on('pageerror', () => {
  totals.pageErrors += 1;
});
page.on('console', (m) => {
  if (m.type() === 'error') totals.pageErrors += 1;
});
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
await page.goto(url);
await page.getByRole('button', { name: 'Play', exact: true }).click();
await page.evaluate(() => {
  window.__frames = [];
  let last = performance.now();
  const loop = (now) => {
    window.__frames.push(now - last);
    last = now;
    if (window.__frames.length > 1200) window.__frames.splice(0, window.__frames.length - 1200);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
});
let switching = false;
const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyC', 'Space', 'Space'];
const pingTimer = setInterval(() => {
  if (switching) return;
  void page.keyboard.press(keys[Math.floor(Math.random() * keys.length)]).catch(() => {});
}, 500);
const switchTimer = setInterval(() => {
  if (switching) return;
  switching = true;
  void (async () => {
    try {
      await page.getByTestId('mode-multi').click({ timeout: 2000 });
      await sleep(400);
      await page.getByTestId('mode-single').click({ timeout: 2000 });
      await sleep(200);
      await page.keyboard.press('KeyR');
      await page.keyboard.press('Space');
    } catch {
      totals.pageErrors += 1;
    } finally {
      switching = false;
    }
  })();
}, 45_000);

// ---------- Measurement loop ----------
const histogram = monitorEventLoopDelay({ resolution: 10 });
histogram.enable();
const samples = [];
const minuteMs = 60_000;
const startedAt = Date.now();

for (let minute = 1; minute <= minutes; minute += 1) {
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  let lastTicks = 0;
  for (const m of app.matches.values()) lastTicks += m.tickCount;
  snapshots = 0;
  snapshotBytes = 0;
  inputsSent = 0;
  histogram.reset();

  const remaining = startedAt + minute * minuteMs - Date.now();
  await sleep(Math.max(remaining, 0));

  const elapsed = (performance.now() - t0) / 1000;
  const cpu = process.cpuUsage(cpu0);
  let ticks = 0;
  for (const m of app.matches.values()) ticks += m.tickCount;
  const tickDelta = ticks - lastTicks;
  const matches = [...app.matches.values()];
  const activeMatches = matches.filter((m) => !m.ended).length;

  const frameStats = await page
    .evaluate(() => {
      const frames = (window.__frames ?? []).slice(-600);
      if (frames.length === 0) return null;
      const sorted = [...frames].sort((a, b) => a - b);
      const avg = frames.reduce((s, v) => s + v, 0) / frames.length;
      return {
        n: frames.length,
        avgMs: Number(avg.toFixed(2)),
        p95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
        maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
        approxFps: Math.round(1000 / avg),
      };
    })
    .catch(() => null);
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const metrics = await cdp.send('Performance.getMetrics').catch(() => ({ metrics: [] }));
  const heapMetric = metrics.metrics?.find((m) => m.name === 'JSHeapUsedSize');
  const heapKB = heapMetric ? Math.round(heapMetric.value / 1024) : -1;

  const sample = {
    minute,
    activeMatches,
    rooms: app.rooms.roomCount,
    tickRateAllRoomsPerSec: Number((tickDelta / Math.max(elapsed, 0.1)).toFixed(1)),
    inputsPerSec: Math.round(inputsSent / elapsed),
    snapshotsPerSec: Math.round(snapshots / elapsed),
    snapshotKBPerSec: Math.round(snapshotBytes / 1024 / elapsed),
    cpuOneCorePct: Number((((cpu.user + cpu.system) / 1000 / (elapsed * 1000)) * 100).toFixed(1)),
    eventLoopDelayMs: {
      mean: Number((histogram.mean / 1e6).toFixed(2)),
      p99: Number((histogram.percentile(99) / 1e6).toFixed(2)),
      max: Number((histogram.max / 1e6).toFixed(2)),
    },
    rssMB: Number((process.memoryUsage().rss / 1048576).toFixed(1)),
    browser: { frames: frameStats, heapKB, pageErrors: totals.pageErrors },
  };
  totals.snapshots += snapshots;
  totals.snapshotBytes += snapshotBytes;
  totals.inputsSent += inputsSent;
  samples.push(sample);
  console.log(JSON.stringify(sample));
}

// ---------- Cleanup + final state ----------
clearInterval(pingTimer);
clearInterval(switchTimer);
for (const d of drivers) d.stop();
await context.close().catch(() => {});
await browser.close().catch(() => {});
for (const socket of sockets) {
  if (socket.connected) socket.emit('mp:leave', () => {});
}
await sleep(600);
const cleanup = { roomsLeft: app.rooms.roomCount, matchesLeft: app.matches.size };
for (const socket of sockets) socket.disconnect();
await app.close();
const summary = {
  minutes,
  rooms: ROOMS,
  env: {
    node: process.version,
    browser: 'chromium (playwright)',
    platform: process.platform,
    tickCadencePerRoomPerSecApprox: samples.length
      ? Number((samples.at(-1).snapshotsPerSec / ROOMS).toFixed(2))
      : null,
  },
  totals: {
    ...totals,
    snapshotTotalKB: Math.round(totals.snapshotBytes / 1024),
    // Each finished match is followed by a rematch; currently-active matches count too.
    rematchesApprox: Math.max(totals.matchesEnded + cleanup.matchesLeft - ROOMS, 0),
  },
  cleanup,
  samples,
};
await writeFile('test-results/perf/endurance.json', JSON.stringify(summary, null, 2));
console.log('ENDURANCE_SUMMARY ' + JSON.stringify({ totals: summary.totals, cleanup, minutes }));
