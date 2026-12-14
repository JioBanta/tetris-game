/**
 * @tetris/engine — pure, deterministic Tetris rules engine (Phase 2).
 *
 * Zero DOM / socket / framework dependencies: the same code runs in the
 * browser (single-player + multiplayer prediction) and on the server
 * (multiplayer validation). All functions operate on a plain-data GameState
 * created by createGame(seed); identical seeds and inputs reproduce games
 * exactly on any platform.
 */
export * from './engine.js';
export * from './pieces.js';
export * from './rng.js';
export * from './types.js';

export const ENGINE_VERSION = '0.2.0';

export interface EngineInfo {
  readonly version: string;
}

export function getEngineInfo(): EngineInfo {
  return { version: ENGINE_VERSION };
}
