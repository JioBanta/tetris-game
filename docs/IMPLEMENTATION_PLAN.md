# Implementation Plan

Each phase requires explicit approval before the next begins. No phase is reported
complete without the verification evidence listed for it (see `TESTING_STRATEGY.md`).

## Phase 1 — Project Initialization and Architecture (current)

- **Scope:** technology evaluation, architecture, this documentation set, workspace
  scaffold (engine/web/server shells), lint/format/typecheck/test configuration,
  initial app shell. **No gameplay, no multiplayer logic.**
- **Dependencies:** none.
- **Deliverables:** `docs/` (6 files), npm-workspace root, `packages/engine` shell
  with smoke test, `apps/web` Vite+Svelte shell, `apps/server` health/static shell,
  ESLint/Prettier/tsconfig setup.
- **Acceptance criteria:** clean install; lint, typecheck, tests, and production
  build pass; server boots and answers `/healthz`; web shell loads and displays the
  shared engine version (proves workspace wiring).
- **Verification:** `npm install`, `npm run lint`, `npm run typecheck`,
  `npm test`, `npm run build`, HTTP smoke test of `/healthz`, web build artifact
  exists. Results recorded in `PROGRESS.md`.

## Phase 2 — Core Tetris Engine ✅ Complete (verified 2026-12-14)

- **Scope:** pieces, rotation + basic wall kicks, collision, gravity, locking,
  line clearing, 7-bag seeded RNG, scoring/levels. Pure, headless, deterministic.
- **Dependencies:** Phase 1.
- **Acceptance:** full rules implemented with zero DOM/socket imports.
- **Verification:** Vitest unit suite incl. determinism tests (same seed+inputs ⇒
  same board), collision/rotation/line-clear cases.
- **Delivered:** `packages/engine/src/{types,pieces,rng,engine}.ts` — SRS rotations
  with full JLSTZ/I wall kicks, 10×20+4-buffer board, guideline gravity/scoring,
  500ms lock delay (max 15 resets), combo + back-to-back Tetris bonus, hold/next/
  ghost, spawn-collision and lock-out top-out, typed game events. Decisions in
  `ARCHITECTURE.md` §7. **Deferred:** DAS/ARR (shipped in Phase 3). T-spin scoring
  is outside the approved MVP scope (see `PROJECT_SPECIFICATION.md` §5, §12).

## Phase 3 — Single-Player Experience ✅ Complete (verified 2026-12-14)

- **Scope:** Canvas rendering, keyboard input, ghost/hold/next, soft/hard drop,
  pause/resume/restart/game-over, `localStorage` high scores.
- **Dependencies:** Phase 2.
- **Acceptance:** complete playable game loop end-to-end.
- **Verification:** manual playthrough + Playwright smoke test; high-score
  persistence check across reload.
- **Delivered:** `apps/web/src/game/{session,render,storage}.ts` + `App.svelte` —
  Canvas board/ghost/hold/next(5), DAS 150ms/ARR 33ms, soft/hard drop, hold,
  pause/resume/restart/game-over overlays, score/lines/level/time/pieces HUD,
  top-10 `localStorage` high scores. All rules consumed from `@tetris/engine`
  (no duplicated logic). Decisions in `ARCHITECTURE.md` §8. Touch controls shipped
  in Phase 6 (`ARCHITECTURE.md` §12).

## Phase 4 — Multiplayer Infrastructure & Rooms ✅ Complete (verified 2026-12-14)

- **Scope:** room create/join via link/code, ready states, synchronized start,
  disconnect/rejoin handling, server-side action validation.
- **Dependencies:** Phases 2 + 3.
- **Acceptance:** two clients complete create → join → ready → synchronized
  start signal (lobby/start infra only; in-match gameplay sync is Phase 5).
- **Verification:** Playwright two-context scenarios + real-Socket.IO protocol
  tests; malformed-message robustness spot checks (full fuzzing in Phase 7).
- **Delivered:** `packages/protocol` (shared wire contract); `apps/server/src/rooms.ts`
  (pure lifecycle/ready/reconnect rules), `mp.ts` (Socket.IO adapter, seat
  validation, broadcasts), `app.ts` (testable app factory); web `mp/client.ts` +
  `MultiplayerLobby.svelte` (create/join/link auto-join, ready, host badge,
  presence, leave, error messages); `sessionStorage` token resume. Decisions in
  `ARCHITECTURE.md` §10. Opponent board streaming intentionally deferred to Phase 5.

## Phase 5 — Competitive Multiplayer Gameplay ✅ Complete (verified 2026-12-16)

- **Scope:** garbage-line attacks (send/cancel rules), win/lose conditions,
  rematch flow, countdown, server-authoritative match simulation, prediction and
  reconciliation, opponent board/stats streaming, forfeit on disconnect/leave.
- **Dependencies:** Phase 4.
- **Acceptance:** garbage and win rules enforced server-side, identical on both clients.
- **Verification:** engine-level Vitest cases + real-Socket.IO protocol tests +
  two-context Playwright gameplay (match completion, rematch, forfeit, concurrent input).
- **Delivered:** engine garbage APIs (`queueGarbage`/`cancelQueuedGarbage`, lock
  insertion, overflow top-out, v0.3.0); protocol v2 (input/snapshot/matchEnd/rematch,
  `matchEnd` room phase, countdown fields); server `match.ts` (authoritative 20Hz
  simulation, sequencer, garbage/cancellation, top-out/draw/forfeit, rematch), adapter
  orchestration and cleanup; web `MatchController` (prediction, reconciliation,
  DAS/ARR), `MatchView` (countdown, dual boards, stats, result, rematch/forfeit) in
  CGA style, `drawMiniBoard`. Decisions in `ARCHITECTURE.md` §11. 96 Vitest tests,
  18 Playwright tests.

## Phase 6 — Integration, Reliability, Mobile & Performance ✅ Complete (verified 2026-12-16)

- **Scope:** cross-system integration review, multiplayer reliability hardening,
  mobile touch controls (single- and multiplayer), performance/resource measurement,
  verification and documentation. (The CGA visual identity was delivered in the
  Phase 4-era refresh and preserved here.)
- **Dependencies:** Phases 3, 4, 5.
- **Acceptance:** touch controls work in both modes (multi-touch, long-press DAS/ARR,
  cancellation, orientation, no scroll), reconnect/refresh flows resume reliably,
  no layout overflow on mobile/landscape, measurements recorded, all gates green.
- **Verification:** automated unit (113→114 Vitest incl. keyRepeat/pointerKeys/match
  controller/simulated-latency), Playwright two-context mobile + reliability specs,
  `scripts/measure-server.mjs` / `scripts/measure-browser.mjs`, screenshots inspected.
- **Delivered:** `apps/web/src/game/{keyRepeat,pointerKeys}.ts` (+tests, shared
  DAS/ARR used by `GameSession` and `MatchController`); `components/TouchControls.svelte`
  integrated in `App.svelte` and `MatchView.svelte`; client reconnect auto-resume with
  retries + ack timeout; `MatchController` seq sync / stale-snapshot guard /
  `resendPending` / match-key idempotence; configurable `RECONNECT_GRACE_MS`;
  `e2e/{mobile,reliability}.spec.ts`; measurement scripts; docs §12.
  T-spin formally descoped from MVP (no code). Decisions in `ARCHITECTURE.md` §12.

## Phase 7 — UI/UX Refinement ✅ Complete (verified 2026-12-16)

- **Scope (approved re-scoped):** full UI/UX audit in browser, CGA Cabinet visual
  polish, gameplay feedback (line-clear cues/flash, combo/level text, incoming
  garbage & opponent-reconnecting banners, countdown/result feedback), optional
  lightweight SFX with persistent mute, accessibility/usability fixes, mobile
  comfort (2-row touch deck, compact hold), regression protection.
  The earlier "cross-mode integration/edge-case fuzzing" scope moves to the
  remaining hardening/testing phases (see Phase 8/9 below).
- **Dependencies:** Phases 3–6.
- **Acceptance:** improved hierarchy/consistency within the existing CGA design,
  clear feedback for clears/levels/garbage/connection states, no layout
  overflow/clipping on desktop/mobile portrait+landscape, keyboard/touch/ARIA
  improvements, existing tests green, no engine/server/protocol changes.
- **Verification:** before/after screenshots via `scripts/audit-screens.mjs`
  (11 states, 0 page errors), `e2e/ui-polish.spec.ts`, pre-snapshot forfeit
  regression e2e, 123/123 unit, 29/29 e2e, lint/typecheck/build/perf rerun.
- **Delivered:** `game/feedback.ts` (+tests), `game/sound.ts` (+tests),
  `drainEvents()` on session/controller, cues+flash+toggle+hints+summary in
  `App.svelte`, garbage/reconnect banners + centered rail + result identity fix in
  `MatchView.svelte`, 2-row `TouchControls.svelte` grid, `MultiplayerLobby`
  a11y/props, `e2e/ui-polish.spec.ts`, audit script. Details `ARCHITECTURE.md` §13.

## Phase 8 — Final System Verification & Acceptance Audit ✅ Complete (verified 2026-12-16, local scope)

- **Scope (approved re-scoped):** requirements traceability across Phases 1–7, cross-module
  integration audit, end-to-end acceptance testing prioritizing unverified scenarios, test
  quality review, performance/stress/endurance measurement (1–50 rooms, 15-minute run),
  automated accessibility (axe) and cross-engine smoke, robustness/release review, defect
  classification/fixes with regression tests, and final acceptance documentation.
- **Dependencies:** Phases 1–7.
- **Deliverables:** `docs/FINAL_ACCEPTANCE_REPORT.md`, `docs/REQUIREMENTS_TRACEABILITY.md`,
  `docs/PERFORMANCE_REPORT.md`; `e2e/a11y.spec.ts`; `scripts/{scale-stress,endurance,
  cross-browser-smoke}.mjs`; server resume-countdown fix + tests; SFX accessibility fix.
- **Acceptance/verification:** 124/124 unit, 33/33 e2e (incl. axe 0 violations), cross-engine
  smoke 3/3, scale-stress 1–50 rooms clean, 15-minute endurance clean, `npm audit` 0
  vulnerabilities, all gates green. Remaining untested corners and **Phase 9 deployment
  prerequisites** are listed in `FINAL_ACCEPTANCE_REPORT.md` §5/§8/§9.
- **Result:** MVP accepted at local-verification scope; **release readiness NOT granted**
  for public deployment until the Phase 9 prerequisites are closed.

## Phase 9 — Deployment Readiness

- **Scope:** production build hardening, environment config, health checks,
  free-tier provider selection (verified against current terms at that time),
  rollback note.
- **Dependencies:** Phase 8.
- **Acceptance:** public URL playable by a second person joining via room link.
- **Verification:** live two-person room test on the deployed URL.
  (Deployment itself requires explicit approval.)
