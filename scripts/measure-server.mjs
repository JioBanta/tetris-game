/* Local server measurement + stress run. Usage: node scripts/measure-server.mjs */
process.env['MATCH_COUNTDOWN_MS'] = '0';

const { createApp } = await import('../apps/server/dist/app.js');
const { Match } = await import('../apps/server/dist/match.js');
const { applyAction, createGame } = await import('../packages/engine/dist/index.js');
const { io: connect } = await import('socket.io-client');

const mb = (bytes) => Math.round((bytes / 1024 / 1024) * 10) / 10;
const rss = () => mb(process.memoryUsage().rss);

// --- 1. Micro-benchmarks -----------------------------------------------------
{
  const state = createGame(123);
  const actions = ['moveLeft', 'moveRight', 'rotateCw', 'rotateCcw', 'hold'];
  const N = 100_000;
  const t0 = performance.now();
  for (let i = 0; i < N; i += 1) applyAction(state, actions[i % actions.length]);
  const t1 = performance.now();
  console.log(`engine.applyAction: ${(((t1 - t0) / N) * 1000).toFixed(2)} us/op (${N} ops)`);
}
{
  const TICKS = 5_000;
  let match = new Match({ roomCode: 'BENCH', playerIds: ['a', 'b'], seed: 7 });
  match.start();
  let seq = 0;
  const actions = ['moveLeft', 'rotateCw', 'moveRight', 'rotateCcw', 'hold'];
  const t0 = performance.now();
  for (let i = 0; i < TICKS; i += 1) {
    if (i % 8 === 0) match.applyInput('a', ++seq, actions[i % actions.length]);
    match.tick();
    if (match.ended) {
      match = new Match({ roomCode: 'BENCH', playerIds: ['a', 'b'], seed: 7 + i });
      match.start();
      seq = 0;
    }
  }
  const t1 = performance.now();
  console.log(
    `Match.tick (both players, 50ms step): ${((t1 - t0) / TICKS).toFixed(3)} ms/tick avg`,
  );
}
{
  // Representative snapshot size mid-game.
  const match = new Match({ roomCode: 'SIZE', playerIds: ['a', 'b'], seed: 99 });
  match.start();
  let seq = 0;
  for (let i = 0; i < 400; i += 1) {
    if (i % 6 === 0) match.applyInput('a', ++seq, 'hardDrop');
    if (i % 9 === 0) match.applyInput('b', ++seq, 'moveLeft');
    match.tick();
  }
  const bytes = JSON.stringify(match.snapshotFor('a')).length;
  console.log(
    `MatchSnapshot JSON size: ${bytes} bytes (~${((bytes * 10) / 1024).toFixed(1)} KB/s per player at 10Hz)`,
  );
}

// --- 2. Concurrent-room stress run -------------------------------------------
const ROOMS = 10; // 10 rooms * 100ms tick+snapshot stream
const DURATION_MS = 4_000;
const app = createApp();
await new Promise((resolve) => app.httpServer.listen(0, resolve));
const port = app.httpServer.address().port;
const url = `http://localhost:${port}`;

const sockets = [];
const snapshots = { count: 0, bytes: 0 };
let inputsSent = 0;
let errors = 0;

function client() {
  return new Promise((resolve, reject) => {
    const s = connect(url, { transports: ['websocket'], forceNew: true });
    sockets.push(s);
    s.on('mp:matchSnapshot', (snap) => {
      snapshots.count += 1;
      snapshots.bytes += JSON.stringify(snap).length;
    });
    s.on('mp:error', () => {
      errors += 1;
    });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}

const rssBefore = rss();
const tStart = performance.now();

const pairs = [];
for (let r = 0; r < ROOMS; r += 1) {
  const a = await client();
  const b = await client();
  const created = await a.emitWithAck('mp:create');
  if (!created.ok) throw new Error('create failed');
  const joined = await b.emitWithAck('mp:join', { code: created.code });
  if (!joined.ok) throw new Error('join failed');
  await a.emitWithAck('mp:ready', { ready: true });
  await b.emitWithAck('mp:ready', { ready: true });
  pairs.push({ a, b, code: created.code });
}

const rssLoaded = rss();

// Drive all 20 players for DURATION_MS with random legal inputs.
const actions = [
  'moveLeft',
  'moveRight',
  'rotateCw',
  'rotateCcw',
  'softDropOn',
  'softDropOff',
  'hardDrop',
  'hold',
];
const seqs = new Map();
const senders = pairs
  .flatMap((p) => [p.a, p.b])
  .map((socket, index) => ({
    socket,
    timer: setInterval(() => {
      const seq = (seqs.get(socket.id) ?? 0) + 1; // placeholder keyed below
      seqs.set(socket.id, seq);
      const action = actions[Math.floor(Math.random() * actions.length)];
      socket.emit('mp:input', { seq, action });
      inputsSent += 1;
      void index;
    }, 90),
  }));

await new Promise((resolve) => setTimeout(resolve, DURATION_MS));
for (const s of senders) clearInterval(s.timer);

const elapsedS = (performance.now() - tStart) / 1000;
const rssAfterPlay = rss();
let ticks = 0;
for (const match of app.matches.values()) ticks += match.tickCount;

// Tear down: every player leaves; rooms/matches must be disposed.
for (const pair of pairs) {
  await pair.a.emitWithAck('mp:leave');
  await pair.b.emitWithAck('mp:leave');
}
await new Promise((resolve) => setTimeout(resolve, 200));

console.log('--- stress summary ---');
console.log(
  JSON.stringify(
    {
      rooms: ROOMS,
      players: ROOMS * 2,
      durationS: Number(elapsedS.toFixed(2)),
      inputsSent,
      snapshotsReceived: snapshots.count,
      snapshotAvgBytes: snapshots.count > 0 ? Math.round(snapshots.bytes / snapshots.count) : 0,
      snapshotTotalKB: Math.round(snapshots.bytes / 1024),
      snapshotRatePerSec: Math.round(snapshots.count / elapsedS),
      serverTicksTotal: ticks,
      clientErrors: errors,
      rssMB: { before: rssBefore, afterLoad: rssLoaded, afterPlay: rssAfterPlay },
      roomsLeft: app.rooms.roomCount,
      matchesLeft: app.matches.size,
    },
    null,
    2,
  ),
);

for (const s of sockets) s.disconnect();
await app.close();
console.log('disposed cleanly; process should exit without lingering timers');
