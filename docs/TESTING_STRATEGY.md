# Testing Strategy

## Principles

- Never claim functionality is verified without actual evidence (command output,
  test results, HTTP responses). Distinguish **implemented / verified / failed /
  not tested** in `PROGRESS.md` at all times.
- The engine (`packages/engine`) is pure and deterministic, so most correctness is
  provable headlessly: same seed + same inputs ⇒ same board, on any machine.
- Tests must keep passing when features are added; a failing suite blocks any
  "complete" claim for that phase.

## Layers

1. **Unit tests — Vitest** (from Phase 1). Engine rules (rotation, collision,
   locking, line clears, 7-bag distribution, scoring), seeded-RNG determinism,
   and later: garbage and server validation logic.
2. **End-to-end tests — Playwright** (introduced with gameplay, Phase 3+).
   Single-player flows (start/pause/restart/game-over, score persistence) and
   multiplayer flows using two browser contexts (create/join/ready/start/finish,
   disconnect handling).
3. **Manual verification** where automation is disproportionate: feel/input latency,
   mobile touch controls, visual polish. Manual passes are recorded as manual,
   never upgraded to "automatically verified".
4. **Robustness checks** (Phase 7): malformed/fuzzed socket messages, reconnect
   storms, rapid restart/rematch races. Server must never crash on hostile input.

## Phase 1 Baseline

- One smoke test proving the workspace resolves `@tetris/engine` and exports its
  version (no gameplay logic exists yet).
- Phase 2 adds `packages/engine/src/engine.test.ts` (35 tests): piece/rotation
  invariants, SRS wall/floor kicks, 7-bag distribution + determinism, collisions,
  gravity/soft-drop/lock-delay incl. reset cap, hard drop, 1–4 line clears,
  back-to-back + combo + level-up scoring, hold semantics, both game-over paths,
  invalid-dt handling, and full-game seed determinism — 37 tests total with Phase 1.
- Lint (ESLint), typecheck (`tsc --noEmit` / `svelte-check`), and production build
  are part of the Phase 1 verification gate, alongside `npm test`.

## Commands (workspace root)

| Command | Purpose |
|---|---|
| `npm test` | Vitest unit suite |
| `npm run lint` | ESLint over all packages |
| `npm run typecheck` | TypeScript (+ Svelte) type checking |
| `npm run build` | Engine → web → server production builds |
| `npm run format:check` | Prettier verification (no writes) |

## Rules

- Engine tests must not depend on wall-clock time or unseeded randomness.
- Multiplayer tests use the real server over real sockets (two clients), not mocks
  of the transport, for the flows listed above.
- Regression tests are added for every bug fix discovered in later phases.
- A test that was not run is reported as "not tested", never assumed passing.
