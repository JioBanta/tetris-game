/**
 * @tetris/engine — pure Tetris rules engine (Phase 1 shell).
 *
 * No gameplay is implemented yet (see docs/IMPLEMENTATION_PLAN.md, Phase 2).
 * The engine must stay free of DOM, socket, and UI dependencies so the same
 * code runs in the browser and on the server, deterministically.
 */
export const ENGINE_VERSION = '0.1.0';

export interface EngineInfo {
  readonly version: string;
}

export function getEngineInfo(): EngineInfo {
  return { version: ENGINE_VERSION };
}
