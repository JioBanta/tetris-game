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
- Phase 6 adds unit tests: `keyRepeat.test.ts` (shared DAS/ARR: takeover, fallback,
  release, cap), `pointerKeys.test.ts` (multi-touch key ownership, duplicate ids,
  releaseAll), `mp/match.test.ts` (controller: countdown gating, sequencing after
  resume, snapshot reconciliation + pending replay, stale snapshot guard,
  resendPending, DAS repeat sequencing, and a **simulated latency/jitter model** —
  scripted FIFO transports with jittered delays driving the real engine on both
  sides to prove convergence and exactly-once application). Playwright adds
  `e2e/mobile.spec.ts` (Pixel 7 touch: taps, CDP press-and-hold with DAS, two-finger
  simultaneous touch, orientation change, no-scroll, desktop deck hidden, MP touch
  match via shared link) and `e2e/reliability.spec.ts` (refresh mid-game with
  sequence-sync regression, refresh at result, offline interruption auto-resume,
  grace-expiry forfeit) with `RECONNECT_GRACE_MS=6000`/`SWEEP_INTERVAL_MS=400`.
- **Measurement scripts** (not pass/fail gates): `scripts/measure-server.mjs`
  (engine/Match micro-benchmarks, snapshot size, 10-room/20-client stress with
  cleanup assertions) and `scripts/measure-browser.mjs` (frame cadence, JS heap after
  restarts/mode switches). Results are recorded in `PROGRESS.md` with environment specs.
- **Verification taxonomy** used in `PROGRESS.md`: automated (tests/scripts),
  manual (screenshots/code review), simulated (fake clock, simulated latency/jitter
  model, browser offline emulation), and untested/not covered — kept distinct.
- Phase 5 adds `apps/server/src/match.test.ts` (15 tests: input validation,
  duplicate/out-of-order sequences, pre-start/post-end isolation, seed determinism,
  gravity ticks, Tetris/combo attack sizing, cancellation 1:1, garbage insertion with
  deterministic hole, top-out/draw/forfeit, snapshot shape) and engine garbage tests
  (`engine.test.ts`: queue cap, cancel, lock insertion, overflow top-out, holes).
  `mp.test.ts` gains real-Socket.IO competitive cases (sequenced inputs + duplicate/
  malformed inertness, server-computed garbage streamed to opponent, matchEnd +
  rematch new seed, forfeit on leave). Playwright gains `e2e/competitive.spec.ts`
  (three two-context scenarios: full match through VICTORY/DEFEAT and rematch, forfeit
  win, concurrent inputs) with `MATCH_COUNTDOWN_MS=800` for speed.
- Phase 4 adds server tests: `rooms.test.ts` (fake-clock lifecycle: capacity,
  case-insensitive codes, ready→start gating, host migration, leave/close, grace
  window boundaries, forged/duplicate/expired resume, idle TTL, code uniqueness)
  and `mp.test.ts` (real Socket.IO clients against an in-process server: full
  lobby flow, ROOM_FULL, simultaneous joins, invalid codes, unauthorized actions,
  duplicate live connections, disconnect→resume, host migration, room closure,
  repeated creation without leaks). Playwright gains two-context scenarios
  (invite-link join, full room, invalid code, host migration, reload resume,
  SP isolation) running against real Vite + real backend via proxied Socket.IO.
- Phase 3 adds web unit tests (`session.test.ts`, `storage.test.ts`): phase flow,
  DAS/ARR timing with fake timestamps, pause/blur safety, restart reset, game-over
  callback-once; high-score round-trip/corruption/quota handling — 51 Vitest tests total.
  Playwright (`e2e/single-player.spec.ts`, 9 tests) drives the real game in Chromium:
  hard-drop scoring, hold, DAS hold, pause/resume/blur, restart, repeated-restart
  stability, game-over → `localStorage` persistence across reload, mobile overflow —
  and fails on any page console/page error.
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
| `npm test` | Vitest unit suite (engine + web session/storage; excludes `e2e/`) |
| `npm run test:e2e` | Playwright browser suite (`e2e/`, Chromium; starts the Vite dev server) |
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
