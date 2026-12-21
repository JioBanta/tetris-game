import { describe, expect, it, vi } from 'vitest';

import { ARR_MS, DAS_MS, GameSession } from './session.js';

function makeSession(seed = 42) {
  const onGameOver = vi.fn();
  const session = new GameSession({ seedFactory: () => seed, onGameOver });
  return { session, onGameOver };
}

describe('GameSession phase flow', () => {
  it('starts idle, starts a run, pauses and resumes', () => {
    const { session } = makeSession();
    expect(session.phase).toBe('idle');
    session.keyDown('Space', 0);
    expect(session.phase).toBe('playing');
    session.keyDown('KeyP', 16);
    expect(session.phase).toBe('paused');
    session.keyDown('KeyP', 32);
    expect(session.phase).toBe('playing');
  });

  it('restart during play resets score, board, and timer', () => {
    const { session } = makeSession();
    session.start(0);
    session.keyDown('Space', 16); // hard drop: score > 0
    expect(session.state.score).toBeGreaterThan(0);
    session.tick(100);
    session.keyDown('KeyR', 116);
    expect(session.phase).toBe('playing');
    expect(session.state.score).toBe(0);
    expect(session.state.piecesPlaced).toBe(0);
    expect(session.elapsedMs).toBe(0);
  });

  it('paused time does not leak into gravity on resume (no giant dt)', () => {
    const { session } = makeSession();
    session.start(0);
    session.tick(16);
    const y = session.state.active!.y;
    session.pause();
    session.tick(5000); // long pause: frames still arrive but phase is paused
    session.resume(5000);
    session.tick(5016); // one normal frame after resume
    expect(session.state.active!.y).toBe(y); // 16ms << 1000ms gravity interval
  });

  it('autoPause (blur/hidden) pauses and clears held keys', () => {
    const { session } = makeSession();
    session.start(0);
    session.keyDown('ArrowDown', 0);
    expect(session.state.softDropping).toBe(true);
    session.autoPause();
    expect(session.phase).toBe('paused');
    expect(session.state.softDropping).toBe(false);
    session.resume(100);
    // Stale ArrowDown must not still be soft-dropping after resume.
    expect(session.state.softDropping).toBe(false);
  });

  it('notifies game over exactly once and stops accepting play input', () => {
    const { session, onGameOver } = makeSession();
    session.start(0);
    // Hard-drop straight down the centre until the stack tops out.
    for (let i = 0; i < 40 && session.phase === 'playing'; i += 1) {
      session.keyDown('Space', i * 16);
      session.keyUp('Space');
    }
    expect(session.phase).toBe('gameover');
    expect(onGameOver).toHaveBeenCalledTimes(1);
    const score = session.state.score;
    session.keyDown('ArrowLeft', 10_000);
    expect(session.state.score).toBe(score);
  });
});

describe('GameSession DAS/ARR', () => {
  it('moves immediately on press, then repeats only after DAS, then every ARR', () => {
    const { session } = makeSession();
    session.start(0);
    session.tick(0);
    const x0 = session.state.active!.x;
    session.keyDown('ArrowLeft', 10);
    expect(session.state.active!.x).toBe(x0 - 1); // immediate step
    session.tick(10 + DAS_MS - 1);
    expect(session.state.active!.x).toBe(x0 - 1); // still in DAS window
    session.tick(10 + DAS_MS);
    expect(session.state.active!.x).toBe(x0 - 2); // first repeat
    session.tick(10 + DAS_MS + ARR_MS);
    expect(session.state.active!.x).toBe(x0 - 3); // ARR pace
    session.keyUp('ArrowLeft');
    const x = session.state.active!.x;
    session.tick(10 + DAS_MS + ARR_MS * 5);
    expect(session.state.active!.x).toBe(x); // released: no more repeats
  });

  it('repeated keydown events (OS key repeat) do not double-step', () => {
    const { session } = makeSession();
    session.start(0);
    session.tick(0);
    const x0 = session.state.active!.x;
    session.keyDown('ArrowLeft', 10);
    session.keyDown('ArrowLeft', 20);
    session.keyDown('ArrowLeft', 30);
    expect(session.state.active!.x).toBe(x0 - 1);
  });

  it('pressing the opposite direction takes over immediately; releasing falls back', () => {
    const { session } = makeSession(7);
    session.start(0);
    session.tick(0);
    // Use a wide-margin piece position for reliable movement.
    session.state.active!.x = 4;
    const x0 = session.state.active!.x;
    session.keyDown('ArrowLeft', 10);
    session.keyDown('ArrowRight', 20);
    expect(session.state.active!.x).toBe(x0); // -1 then +1
    session.keyUp('ArrowRight');
    expect(session.state.active!.x).toBe(x0 - 1); // fallback step left
    session.keyUp('ArrowLeft');
  });

  it('soft drop starts on keydown and stops on keyup', () => {
    const { session } = makeSession();
    session.start(0);
    session.keyDown('ArrowDown', 0);
    expect(session.state.softDropping).toBe(true);
    session.keyUp('ArrowDown');
    expect(session.state.softDropping).toBe(false);
  });
});

describe('presentation event drain', () => {
  it('buffers key-initiated action events once without duplicating them', () => {
    const { session } = makeSession();
    session.start(0);
    session.keyDown('Space', 16); // hard drop locks and spawns synchronously
    const events = session.drainEvents();
    const types = events.map((event) => event.type);
    expect(types).toEqual(expect.arrayContaining(['hardDrop', 'lock', 'spawn']));
    expect(session.drainEvents()).toEqual([]);
  });
});
