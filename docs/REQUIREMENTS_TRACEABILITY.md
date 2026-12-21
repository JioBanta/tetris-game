# Requirements Traceability Matrix (Phases 1–8)

Status legend: **Verified** (automated evidence + observed) · **Partially verified** (evidence exists for part
of the requirement; gap named) · **Out of scope** (approved descoping) · **Failed / Not tested** (explicit).

Automated evidence shorthands: `ENG` = `packages/engine/src/*.test.ts`; `WEB` = web unit tests
(`session`, `storage`, `keyRepeat`, `pointerKeys`, `mp/match`, `feedback`, `sound`); `SRV` = server tests
(`rooms.test.ts`, `match.test.ts`, `mp.test.ts`); `E2E:<file>` = Playwright specs under `e2e/`;
`AXE` = `e2e/a11y.spec.ts`; `XB` = `scripts/cross-browser-smoke.mjs` (chromium/firefox/webkit);
`PERF` = `scripts/measure-*.mjs`, `scale-stress.mjs`, `endurance.mjs`.

## A. Core Tetris engine (shared, deterministic)

| ID | Requirement | Implementation | Tests | Status / observed evidence |
|---|---|---|---|---|
| E1 | 7 standard tetrominoes, SRS rotation + wall/floor kicks, O no-op | `packages/engine/src/pieces.ts` | ENG | Verified: shape cells, rotations, wall/floor kick cases, O no-op |
| E2 | 10×20 board + hidden buffer; collision; bounds | `types.ts`, `engine.ts` (`collides`) | ENG | Verified: walls/floor/ceiling/settled cells, buffer logic |
| E3 | Deterministic seeded 7-bag; no `Math.random`/`Date.now` | `rng.ts`, `engine.ts` | ENG | Verified: bag composition, same seed+inputs ⇒ identical state; grep-clean |
| E4 | Gravity curve, levels (10 lines), soft drop, hard drop scoring | `engine.ts` (`gravityMsPerRow`, `update`) | ENG | Verified: ms table, soft 1/cell, hard 2/cell, remainder accumulation |
| E5 | Lock delay 500ms, max 15 grounded resets, cap stops reset | `engine.ts` | ENG | Verified: boundary, reset cap, move-reset behavior |
| E6 | Line clears 1–4, scoring, combo, B2B Tetris ×1.5, level-up | `engine.ts` (`lockActivePiece`) | ENG, E2E:single-player (game over) | Verified in engine; browser game-over flow observed |
| E7 | Hold, next queue (≥7), ghost Y, top-out (spawn/lock-out/overflow) | `engine.ts` | ENG | Verified: hold swap/re-enable, ghost landing, all 3 game-over reasons, post-over no-ops |
| E8 | Garbage queue/cancel/insert at lock/overflow top-out | `engine.ts` (`queueGarbage`, `cancelQueuedGarbage`) | ENG | Verified: queue cap 8, cancel order, per-chunk holes, overflow |
| E9 | T-spin detection/scoring | — (none) | — | **Approved out of scope** (MVP; recorded as post-MVP enhancement in PROJECT_SPECIFICATION §5, ARCHITECTURE §12/§13) |
| E10 | Framework/DOM independence | `packages/engine` | grep evidence (PROGRESS Phase 2) | Verified: no DOM/socket imports; Node import of built dist |

## B. Single-player experience

| ID | Requirement | Implementation | Tests | Status / observed evidence |
|---|---|---|---|---|
| S1 | Canvas board, active piece, ghost, hold, next previews | `apps/web/src/game/render.ts`, `App.svelte` | E2E:single-player, mobile (canvas screenshots) | Verified: live screenshots + e2e; desktop/mobile visuals inspected |
| S2 | Keyboard controls incl. DAS 150ms/ARR 33ms, soft/hard drop, hold | `game/session.ts`, `game/keyRepeat.ts` | WEB (keyRepeat, session), E2E:single-player (DAS hold) | Verified |
| S3 | Start / pause / resume / restart / game over lifecycle | `App.svelte`, `session.ts` | WEB, E2E:single-player, ui-polish | Verified: pause overlay, P-resume hint, blur auto-pause, restart reset, ×5 restart loop |
| S4 | Timing safety (dt clamp 100ms, paused time no leak, stuck-key clearing) | `session.ts` | WEB session tests | Verified |
| S5 | Persistent personal high scores (top-10, corrupt/storage-safe) | `game/storage.ts` | WEB storage, E2E:single-player reload | Verified |
| S6 | Score/level/stats display, next/hold/stats panels | `App.svelte` | E2E:single-player | Verified (level-up *thresholds* engine-tested; reaching level 2 in browser not played out — engine + HUD wiring verified) |
| S7 | Mobile touch controls (move/rotate/soft/hard/hold, multi-touch, hold DAS, cancellation, orientation, no scroll) | `components/TouchControls.svelte`, `game/pointerKeys.ts` | WEB pointerKeys/keyRepeat, E2E:mobile (Pixel 7 + CDP touches) | Verified in Chromium emulation; real devices not tested |
| S8 | Free-time soft drop / hold touch keys | same | E2E:mobile covers tap-hard-drop, hold-left DAS, 2-finger; soft/hold taps exercised only in SP scripted state? | Partially verified: soft-drop & hold tap handlers wired to same key map; browser e2e exercises hold and multi-touch but not a dedicated long soft-drop press |

## C. Multiplayer infrastructure (rooms)

| ID | Requirement | Implementation | Tests | Status / evidence |
|---|---|---|---|---|
| R1 | Private room create/join via code or `?room=` link, guests only | `apps/server/src/rooms.ts`, `mp.ts`, `web/src/mp/client.ts`, `MultiplayerLobby.svelte` | SRV, E2E:multiplayer, competitive, mobile | Verified |
| R2 | Lobby realtime sync (presence, ready, host badge), clear errors | rooms/mp + Lobby | SRV, E2E:multiplayer | Verified: ROOM_FULL/NOT_FOUND/BAD_REQUEST/STARTED; errors shown |
| R3 | Capacity 2; ready gating; synchronized start; joins rejected after start | `rooms.ts` (`setReady`) | SRV, E2E:competitive | Verified: both-connected+ready gate; identical matchStart payloads |
| R4 | Leave/host migration/close room; room TTL 15min + sweep | `rooms.ts`, `mp.ts`, `index.ts` | SRV fake-clock rooms, E2E | Verified (TTL via fake clock; sweep env override exercised in e2e at 400ms) |
| R5 | Guest identity + token resume (sessionStorage), 30s reconnect grace, duplicate takeover | rooms/mp + client | SRV, WEB match tests, E2E:reliability | Verified: forged token, duplicate kick, grace boundary; e2e grace override 6s |
| R6 | Server-side membership/action validation; malformed events inert | `mp.ts` (`currentSeat`), `match.ts` (`applyInput`) | SRV mp/match | Verified: invalid seq/action rejected; non-seat sends ignored; unauthorized errors |
| R7 | Room/match cleanup on close/leave/app close (timers, maps) | `mp.ts` (`disposeMatch`, `disposeAll`) | SRV, PERF (scale/endurance cleanup 0/0, natural exit) | Verified |

## D. Competitive multiplayer gameplay

| ID | Requirement | Implementation | Tests | Status / evidence |
|---|---|---|---|---|
| M1 | Authoritative server simulation, fixed 50ms ticks, 20Hz, deterministic seed | `apps/server/src/match.ts` | SRV match (determinism, tick gravity), SRV mp | Verified content; see tick-cadence note (Windows timer quantum → ~16 ticks/s wall clock) |
| M2 | Client prediction + snapshot reconciliation; seq sync on resume; stale guard; resend | `web/src/mp/match.ts`, `client.ts`, `client.ts` reconnect | WEB match tests (incl. simulated latency/jitter), E2E:reliability | Verified: exact convergence, exactly-once input application, offline auto-resume |
| M3 | Sequenced inputs; duplicate/stale/malformed ignored; rate guard | `match.ts`, `match.test.ts` | SRV match | Verified; rate-guard threshold not explicitly unit-tested (code-reviewed) — minor gap |
| M4 | Independent boards; opponent board/stats streaming; hold/next/active type in snapshots | `match.ts` (`snapshotFor`), `MatchView.svelte`, `drawMiniBoard` | SRV, E2E:competitive, mobile | Verified live in browser |
| M5 | Garbage attacks `[0,0,1,2,4]` + combo + B2B; cancel 1:1; queue cap 8; insert after next lock; deterministic holes | `match.ts` (`#processEvents`, flush deferred) | SRV match (attack sizing/cancel/order/insertion), SRV mp (garbage streamed to opponent over sockets) | Verified at engine + authoritative-server level; full browser line-clear→receive-garbage journey not scripted (not browser-forced) |
| M6 | Win/lose: top-out, same-tick draw, forfeit on leave/grace expiry | `match.ts`, `mp.ts` | SRV match (topOut/draw/forfeit), SRV mp (forfeit leave), E2E:competitive forfeit, reliability grace | Verified (draw and grace-expiry via unit/protocol/emulated clock; explicit forfeit in browser) |
| M7 | Result states VICTORY/DEFEAT/DRAW + reasons + scores; result identity safe before first snapshot | `MatchView.svelte`, `myId` fix | E2E:competitive, reliability pre-snapshot regression | Verified; bug fixed this phase-cycle (see Final Acceptance) |
| M8 | Rematch (both vote, new seed, countdown), rematch disabled when opponent absent | `mp.ts`, `rooms.ts` (`beginRematch`), Lobby | SRV mp (rematch new seed), E2E:competitive, PERF endurance (~453 rematches) | Verified |
| M9 | Countdown + synchronized start; resume during countdown must not deliver early snapshot | `mp.ts`, `MatchView.svelte` | SRV mp (resume-during-countdown test), E2E:reliability (refresh during countdown) | Verified after **defect fix** (Phase 8) |
| M10 | Refresh during gameplay / at result → resume, result restored, inputs accepted | `MultiplayerLobby.svelte`, client reconnect | E2E:reliability (both) + unit | Verified (sequence-sync regression test) |
| M11 | Temporary network interruption → auto-resume, match continues | `client.ts` reconnect resume + retries + ack timeout | E2E:reliability (emulated offline), WEB match unit | Verified in emulation; real WAN interruption untested |
| M12 | Multiple independent rooms isolation | keyed maps by room code, channel per code | SRV, PERF scale-stress (up to 50 rooms), PERF endurance (10 rooms) | Verified |
| M13 | Opponent-reconnecting warning during grace | `MatchView` banner + `MultiplayerLobby` prop | E2E:reliability grace test (`mp-opp-disconnected`) | Verified |
| M14 | No duplicate/misleading feedback from snapshot replay | `drainEvents` excludes snapshot replay | WEB match test (`drainEvents` replay silent) | Verified |

## E. UX, presentation, feedback, accessibility

| ID | Requirement | Implementation | Tests | Status / evidence |
|---|---|---|---|---|
| U1 | CGA Cabinet design preserved; consistent typography/palette/borders/buttons | `app.css`, all Svelte components | Manual before/after screenshots (`audit-screens.mjs`), E2E | Verified visually (desktop/mobile) |
| U2 | Line-clear cues + bezel flash, combo/level text, sounds | `game/feedback.ts`, `sound.ts`, `App.svelte`, `MatchView.svelte` | WEB feedback/sound, drain tests | **Partially verified**: mapping/queue/sound/mute unit-tested; transient cue/flash UI not forced in a browser scenario |
| U3 | Incoming-garbage warning + sound; opponent reconnect banner; result stingers | `MatchView.svelte`, `sound.ts` | Code review of `incomingGarbage>0`/`connected` rules; E2E opponent banner; garbage rule not browser-forced | Partially verified (opponent banner verified; garbage banner condition logic-reviewed only) |
| U4 | SFX ON/OFF toggle, persisted, focus-safe; permissions | `game/sound.ts`, `App.svelte` | WEB sound tests, E2E:ui-polish | Verified |
| U5 | Discoverability copy: keyboard/touch hints, pause resume hint, game-over run summary | `App.svelte` | E2E:ui-polish, single-player summary assertion | Verified |
| U6 | Mobile layout comfort: 2-row touch deck (~90px keys), compact hold, landscape no-overflow, ≥44px targets | `TouchControls.svelte`, `App.svelte`, `MatchView.svelte` | E2E:mobile, single-player mobile viewport | Verified in Chromium emulation; ≥58px key height; real-device ergonomics not tested |
| U7 | Keyboard navigation, focus indicators, ARIA labels/roles/live regions, error clarity | all components | AXE (`e2e/a11y.spec.ts`): 0 violations across SP/MP/mobile scanned states after fix; E2E:ui-polish | Verified via axe + code review; screen-reader manual pass not performed |
| U8 | Reduced-motion preferences | CSS overrides in App/MatchView/TouchControls/global | Manual code review; not e2e-forced with emulated reduced-motion | Partially verified (implemented; no automated emulated-reduced-motion assertion) |
| U9 | Desktop/mobile portrait & landscape, no overflow/clipping, no console errors | responsive CSS, audit script | E2E:mobile, single-player; audit screenshots (0 page errors) | Verified |
| U10 | Loading/waiting/error/disconnected/completed states communicated | Lobby statuses, banners, overlays, `role=status` | E2E:multiplayer, reliability, competitive | Verified |

## F. Quality, operations, deployment

| ID | Requirement | Implementation | Tests | Status / evidence |
|---|---|---|---|---|
| Q1 | Shared engine/protocol are sources of truth; no client-trusted results | package boundaries, authoritative `Match` | SRV, grep | Verified (only server computes scores/garbage/results) |
| Q2 | Automated unit + e2e coverage with regression protection | 124 Vitest tests (12 files); 33 Playwright tests (7 specs) | `npm test`, `npm run test:e2e` | Verified: 124/124 and 33/33 on final code |
| Q3 | Accessibility automated audit | `e2e/a11y.spec.ts` + `@axe-core/playwright` | AXE | Verified: WCAG 2.0/2.1 A+AA tags, 0 violations in scanned states (Chromium only) |
| Q4 | Cross-browser evaluation | `scripts/cross-browser-smoke.mjs` | XB | Verified smoke on Chromium 160 / Firefox 162 / WebKit 27.2 (0 errors); full e2e suite runs Chromium only |
| Q5 | Performance/stress/endurance measured, reported with limits | `measure-server/browser`, `scale-stress`, `endurance` | PERF | Verified local (1–50 rooms, 15-min endurance); see `PERFORMANCE_REPORT.md` |
| Q6 | Dependency health | npm lockfile | `npm audit` (prod + full), `npm ls` | Verified: 0 vulnerabilities, 0 unmet/invalid/missing |
| Q7 | Release readiness | — | Audit + robustness review | **Not ready for public deployment until Phase 9 prerequisites close** (see `FINAL_ACCEPTANCE_REPORT.md` §8) |
| Q8 | T-spin scoring | — | — | Approved out of scope; post-MVP enhancement |
