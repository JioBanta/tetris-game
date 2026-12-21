/* Room-scaling stress: 1, 5, 10, 25, 50 concurrent rooms with active matches.
 * Usage: node scripts/scale-stress.mjs  (clients + server share one process; see docs) */
import { mkdir, writeFile } from 'node:fs/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';

process.env['MATCH_COUNTDOWN_MS'] = '0';
const { createApp } = await import('../apps/server/dist/app.js');
const { io: connect } = await import('socket.io-client');

const ACTIONS = ['moveLeft', 'moveRight', 'rotateCw', 'rotateCcw', 'hold'];
const SAMPLE_MS = 8000;

async function run(rooms) {
  const app = createApp();
  await new Promise((resolve) => app.httpServer.listen(0, resolve));
  const url = `http://localhost:${app.httpServer.address().port}`;
  const sockets = [];
  let snapCount = 0;
  let snapBytes = 0;
  let errors = 0;
  let inputsSent = 0;

  const connectOne = () =>
    new Promise((resolve, reject) => {
      const socket = connect(url, { transports: ['websocket'], forceNew: true });
      sockets.push(socket);
      socket.on('mp:matchSnapshot', (snap) => {
        snapCount += 1;
        snapBytes += JSON.stringify(snap).length;
      });
      socket.on('mp:error', () => {
        errors += 1;
      });
      socket.on('connect', () => resolve(socket));
      socket.on('connect_error', reject);
    });

  const pairs = [];
  for (let i = 0; i < rooms; i += 1) {
    const a = await connectOne();
    const b = await connectOne();
    const created = await a.emitWithAck('mp:create');
    if (!created.ok) throw new Error('create failed');
    const joined = await b.emitWithAck('mp:join', { code: created.code });
    if (!joined.ok) throw new Error('join failed');
    await a.emitWithAck('mp:ready', { ready: true });
    await b.emitWithAck('mp:ready', { ready: true });
    pairs.push([a, b]);
  }
  await new Promise((resolve) => setTimeout(resolve, 350));

  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  const cpuStart = process.cpuUsage();
  const t0 = performance.now();
  const ticksAtStart = new Map([...app.matches.entries()].map(([code, m]) => [code, m.tickCount]));
  snapCount = 0;
  snapBytes = 0;
  inputsSent = 0;

  const seqBySocket = new Map();
  const timers = sockets.map((socket, index) => {
    let seq = 0;
    return setInterval(() => {
      seq += 1;
      seqBySocket.set(socket, seq);
      socket.emit('mp:input', {
        seq,
        action: ACTIONS[(seq + index) % ACTIONS.length],
      });
      inputsSent += 1;
    }, 140);
  });

  await new Promise((resolve) => setTimeout(resolve, SAMPLE_MS));
  for (const timer of timers) clearInterval(timer);
  const elapsed = (performance.now() - t0) / 1000;
  const cpu = process.cpuUsage(cpuStart);
  histogram.disable();

  let ticks = 0;
  for (const [code, match] of app.matches.entries()) {
    ticks += match.tickCount - (ticksAtStart.get(code) ?? 0);
  }
  const cpuPct = ((cpu.user + cpu.system) / 1000 / (elapsed * 1000)) * 100;

  // Cleanup: everyone leaves, resources must be released.
  for (const [a, b] of pairs) {
    await a.emitWithAck('mp:leave');
    await b.emitWithAck('mp:leave');
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  const result = {
    rooms,
    players: rooms * 2,
    elapsedS: Number(elapsed.toFixed(2)),
    ticksPerRoomPerSec: Number((ticks / rooms / elapsed).toFixed(2)),
    inputsPerSec: Math.round(inputsSent / elapsed),
    snapshotsPerSec: Math.round(snapCount / elapsed),
    snapshotAvgBytes: snapCount > 0 ? Math.round(snapBytes / snapCount) : 0,
    snapshotKBPerSec: Math.round(snapBytes / 1024 / elapsed),
    cpuOneCorePct: Number(cpuPct.toFixed(1)),
    eventLoopDelayMs: {
      mean: Number((histogram.mean / 1e6).toFixed(2)),
      p99: Number((histogram.percentile(99) / 1e6).toFixed(2)),
      max: Number((histogram.max / 1e6).toFixed(2)),
    },
    rssMB: Number((process.memoryUsage().rss / 1048576).toFixed(1)),
    clientErrors: errors,
    roomsLeft: app.rooms.roomCount,
    matchesLeft: app.matches.size,
  };
  for (const socket of sockets) socket.disconnect();
  await app.close();
  return result;
}

const results = [];
for (const rooms of [1, 5, 10, 25, 50]) {
  const result = await run(rooms);
  results.push(result);
  console.log(JSON.stringify(result));
}
await mkdir('test-results/perf', { recursive: true });
await writeFile('test-results/perf/scale-stress.json', JSON.stringify(results, null, 2));
