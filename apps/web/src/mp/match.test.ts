import { applyAction, createGame, update, type GameAction, type GameState } from '@tetris/engine';
import type { MatchSnapshot, PlayerPublicState } from '@tetris/protocol';
import { describe, expect, it } from 'vitest';

import { MatchController, MATCH_ARR_MS, MATCH_DAS_MS } from './match.js';

const MY_ID = 'me';

function publicPlayer(state: GameState, id = MY_ID): PlayerPublicState {
  return {
    id,
    score: state.score,
    lines: state.lines,
    level: state.level,
    pieces: state.piecesPlaced,
    board: Array.from({ length: 20 }, () => '.'.repeat(10)),
    activeCells: null,
    activeType: null,
    hold: null,
    next: [],
    gameOver: state.gameOver,
    incomingGarbage: 0,
  };
}

function snapshot(state: GameState, tick: number, lastInputSeq: number): MatchSnapshot {
  return {
    tick,
    tickMs: 50,
    startAt: 0,
    players: [publicPlayer(state), publicPlayer(state, 'opp')],
    self: { lastInputSeq, state: structuredClone(state) },
  };
}

function make(): { controller: MatchController; sent: { seq: number; action: string }[] } {
  const sent: { seq: number; action: string }[] = [];
  const controller = new MatchController({
    myId: MY_ID,
    sendInput: (seq, action) => sent.push({ seq, action }),
  });
  return { controller, sent };
}

const info = { seed: 42, startAt: 0, countdownMs: 0 };

describe('MatchController countdown and lifecycle', () => {
  it('ignores inputs during the countdown; a snapshot forces live (resume/replay)', () => {
    const { controller, sent } = make();
    controller.begin({ seed: 42, startAt: 0, countdownMs: 60_000 });
    expect(controller.live).toBe(false);
    expect(controller.keyDown('Space', 0)).toBe(true); // consumed, not acted
    expect(sent).toEqual([]);

    controller.onSnapshot(snapshot(createGame(42), 1, 0));
    expect(controller.live).toBe(true);
    controller.keyDown('Space', 20);
    expect(sent).toEqual([{ seq: 1, action: 'hardDrop' }]);
  });

  it('setResult stops further input', () => {
    const { controller, sent } = make();
    controller.begin(info);
    controller.onSnapshot(snapshot(createGame(42), 0, 0));
    controller.setResult({ winnerId: MY_ID, reason: 'topOut', stats: [] });
    expect(controller.keyDown('Space', 10)).toBe(true);
    expect(sent).toEqual([]);
  });

  it('begin() clears pending state for a fresh match/rematch', () => {
    const { controller, sent } = make();
    controller.begin(info);
    controller.onSnapshot(snapshot(createGame(42), 0, 0));
    controller.keyDown('Space', 0);
    expect(sent).toHaveLength(1);

    controller.begin({ seed: 7, startAt: 0, countdownMs: 0 });
    const resent: { seq: number; action: string }[] = [];
    controller.resendPending((seq, action) => resent.push({ seq, action }));
    expect(resent).toEqual([]);
    controller.onSnapshot(snapshot(createGame(7), 0, 0));
    controller.keyDown('Space', 5);
    expect(sent.at(-1)).toEqual({ seq: 1, action: 'hardDrop' });
  });
});

describe('MatchController sequencing, prediction and reconciliation', () => {
  it('continues sequencing from the server lastInputSeq (resume after reload)', () => {
    const { controller, sent } = make();
    controller.begin(info);
    const server = createGame(42);
    controller.onSnapshot(snapshot(server, 50, 37));
    controller.keyDown('Space', 10);
    expect(sent).toEqual([{ seq: 38, action: 'hardDrop' }]);
  });

  it('replaces predicted state with the snapshot and replays only unacked inputs', () => {
    const { controller } = make();
    controller.begin(info);
    const server = createGame(7);
    controller.onSnapshot(snapshot(server, 0, 0));

    // seq 1 reaches the server; seq 2 (hard drop) is still in flight.
    controller.keyDown('ArrowLeft', 0);
    applyAction(server, 'moveLeft');
    controller.keyDown('Space', 10);

    controller.onSnapshot(snapshot(server, 1, 1));

    const expected = structuredClone(server);
    applyAction(expected, 'hardDrop');
    expect(JSON.stringify(controller.state)).toBe(JSON.stringify(expected));

    // Only the unacknowledged input is offered for resend after a reconnect.
    const resent: { seq: number; action: string }[] = [];
    controller.resendPending((seq, action) => resent.push({ seq, action }));
    expect(resent).toEqual([{ seq: 2, action: 'hardDrop' }]);
  });

  it('ignores stale snapshots delivered after a newer one', () => {
    const { controller } = make();
    controller.begin(info);
    const newer = createGame(42);
    newer.score = 500;
    const older = createGame(42);
    older.score = 999;

    controller.onSnapshot(snapshot(newer, 10, 3));
    controller.onSnapshot(snapshot(older, 4, 1));

    expect(controller.me?.score).toBe(500);
    expect(controller.state.score).toBe(500);
  });

  it('emits DAS/ARR repeats as sequenced inputs and stops on release', () => {
    const { controller, sent } = make();
    controller.begin(info);
    controller.onSnapshot(snapshot(createGame(42), 0, 0));
    controller.tick(1000); // establish frame clock
    controller.keyDown('ArrowLeft', 1000);
    expect(sent).toHaveLength(1);
    controller.tick(1000 + MATCH_DAS_MS - 1);
    expect(sent).toHaveLength(1);
    controller.tick(1000 + MATCH_DAS_MS);
    expect(sent).toHaveLength(2);
    controller.tick(1000 + MATCH_DAS_MS + MATCH_ARR_MS);
    expect(sent).toHaveLength(3);
    controller.keyUp('ArrowLeft');
    controller.tick(3000);
    expect(sent).toHaveLength(3);
    expect(sent.map((s) => s.action)).toEqual(['moveLeft', 'moveLeft', 'moveLeft']);
    expect(sent.map((s) => s.seq)).toEqual([1, 2, 3]);
  });

  it('pressing the opposite direction steps once and releases back to the held key', () => {
    const { controller, sent } = make();
    controller.begin(info);
    controller.onSnapshot(snapshot(createGame(42), 0, 0));
    controller.keyDown('ArrowLeft', 0);
    controller.keyDown('ArrowRight', 10);
    controller.keyUp('ArrowRight');
    expect(sent.map((s) => s.action)).toEqual(['moveLeft', 'moveRight', 'moveLeft']);
  });
});

describe('simulated latency and jitter (deterministic network model)', () => {
  it('predicts locally, survives jittered FIFO delivery, and converges on server state', () => {
    const { controller, sent } = make();
    controller.begin({ seed: 4242, startAt: 0, countdownMs: 0 });

    // Pseudo-authoritative server: same engine, 50ms ticks, seq validation.
    const server = createGame(4242);
    let serverTick = 0;
    let serverLastSeq = 0;
    controller.onSnapshot(snapshot(server, 0, 0)); // live + initial authoritative state

    // Scripted player input timeline (ms).
    const script: { t: number; kind: 'down' | 'up'; code: string }[] = [
      { t: 100, kind: 'down', code: 'ArrowLeft' },
      { t: 300, kind: 'up', code: 'ArrowLeft' },
      { t: 260, kind: 'down', code: 'ArrowUp' },
      { t: 290, kind: 'up', code: 'ArrowUp' },
      { t: 420, kind: 'down', code: 'Space' },
      { t: 450, kind: 'up', code: 'Space' },
      { t: 700, kind: 'down', code: 'ArrowRight' },
      { t: 760, kind: 'up', code: 'ArrowRight' },
      { t: 820, kind: 'down', code: 'KeyC' },
      { t: 850, kind: 'up', code: 'KeyC' },
      { t: 980, kind: 'down', code: 'ArrowUp' },
      { t: 1010, kind: 'up', code: 'ArrowUp' },
      { t: 1200, kind: 'down', code: 'Space' },
      { t: 1230, kind: 'up', code: 'Space' },
      { t: 1600, kind: 'down', code: 'ArrowLeft' },
      { t: 1850, kind: 'up', code: 'ArrowLeft' }, // long hold -> DAS/ARR repeats
      { t: 2100, kind: 'down', code: 'Space' },
      { t: 2130, kind: 'up', code: 'Space' },
      { t: 3000, kind: 'down', code: 'ArrowRight' },
      { t: 3050, kind: 'up', code: 'ArrowRight' },
      { t: 3600, kind: 'down', code: 'Space' },
      { t: 3630, kind: 'up', code: 'Space' },
    ];

    // FIFO transports with per-message latency jitter (as TCP would deliver).
    const UP_JITTER = [60, 140, 90, 170, 110, 130, 70, 150];
    const DOWN_JITTER = [80, 60, 140, 100, 170, 70, 90, 120];
    const uplink: { at: number; seq: number; action: string }[] = [];
    const downlink: { at: number; snap: MatchSnapshot }[] = [];
    let upIdx = 0;
    let downIdx = 0;
    let lastUpAt = 0;
    let lastDownAt = 0;
    let sentRead = 0;

    const TICK = 50;
    const FRAME = 1000 / 60;
    const END = 4400;
    const SIM_END = 4400;
    let nextFrame = 0;
    let nextTick = TICK;
    let nextScript = 0;
    let predictedAhead = false;
    let snapshotsDelivered = 0;

    for (let t = 0; t <= END; t += 1) {
      // Player input script + local prediction.
      while (nextScript < script.length && script[nextScript]!.t <= t) {
        const ev = script[nextScript]!;
        if (ev.kind === 'down') controller.keyDown(ev.code, t);
        else controller.keyUp(ev.code, t);
        nextScript += 1;
      }
      // Drain newly produced local inputs into the jittered uplink.
      while (sentRead < sent.length) {
        const entry = sent[sentRead]!;
        const at = Math.max(lastUpAt, t + UP_JITTER[upIdx % UP_JITTER.length]!);
        upIdx += 1;
        lastUpAt = at;
        uplink.push({ at, seq: entry.seq, action: entry.action });
        sentRead += 1;
      }
      if (t < SIM_END) controller.tick(nextFrame);
      while (nextFrame <= t) nextFrame += FRAME;

      // Server: apply due inputs, tick fixed steps, emit 10Hz snapshots.
      while (uplink.length > 0 && uplink[0]!.at <= t) {
        const ev = uplink.shift()!;
        if (ev.seq > serverLastSeq) {
          serverLastSeq = ev.seq;
          applyAction(server, ev.action as GameAction);
        }
      }
      while (nextTick <= t && t <= SIM_END) {
        update(server, TICK);
        serverTick += 1;
        if (serverTick % 2 === 0) {
          const at = Math.max(lastDownAt, t + DOWN_JITTER[downIdx % DOWN_JITTER.length]!);
          downIdx += 1;
          lastDownAt = at;
          downlink.push({ at, snap: snapshot(server, serverTick, serverLastSeq) });
        }
        nextTick += TICK;
      }
      // Check prediction: right after the first hard drop, before the server
      // can possibly have received it, the local state already locked a piece.
      if (t === 425) predictedAhead = controller.state.piecesPlaced > server.piecesPlaced;

      while (downlink.length > 0 && downlink[0]!.at <= t) {
        controller.onSnapshot(downlink.shift()!.snap);
        snapshotsDelivered += 1;
      }
    }

    // Drain any trailing scheduled deliveries in FIFO order.
    while (downlink.length > 0) {
      controller.onSnapshot(downlink.shift()!.snap);
      snapshotsDelivered += 1;
    }

    expect(predictedAhead).toBe(true);
    expect(serverLastSeq).toBe(sent.length); // every local input applied exactly once
    expect(snapshotsDelivered).toBeGreaterThan(20);
    // With all inputs acknowledged, the prediction equals the authoritative state.
    expect(JSON.stringify(controller.state)).toBe(JSON.stringify(server));
    const resent: unknown[] = [];
    controller.resendPending((seq, action) => resent.push({ seq, action }));
    expect(resent).toEqual([]);
  });
});

describe('presentation event drain (predicted feedback)', () => {
  it('records local actions/ticks once and never emits on snapshot replay', () => {
    const { controller } = make();
    controller.begin(info);
    const server = createGame(42);
    controller.onSnapshot(snapshot(server, 0, 0));
    controller.drainEvents();

    controller.keyDown('Space', 0);
    const types = controller.drainEvents().map((event) => event.type);
    expect(types).toEqual(expect.arrayContaining(['hardDrop', 'lock', 'spawn']));
    expect(controller.drainEvents()).toEqual([]);

    // A pending input replayed during snapshot reconciliation must stay silent.
    controller.keyUp('Space');
    controller.keyDown('Space', 10); // seq 2 stays unacknowledged
    controller.drainEvents();
    controller.onSnapshot(snapshot(server, 1, 1));
    expect(controller.drainEvents()).toEqual([]);
  });
});
