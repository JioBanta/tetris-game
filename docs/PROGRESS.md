# Progress

Status vocabulary: **implemented** (exists) · **verified** (evidence recorded) ·
**failed** (attempted, evidence of failure) · **not tested** (no evidence yet).
No item is marked verified without command/test evidence below.

## Phase 1 — Project Initialization and Architecture

| Item | Status | Evidence |
|---|---|---|
| Workspace inspected before changes | verified | Directory listing showed 0 entries (empty) before any file creation |
| Technology evaluation & stack decision | implemented | See `ARCHITECTURE.md` §1 (alternatives + rationale) |
| System architecture (authoritative server, deterministic engine) | implemented | See `ARCHITECTURE.md` §§2–4 |
| Development roadmap | implemented | See `IMPLEMENTATION_PLAN.md` (Phases 1–9) |
| Documentation set (6 files in `docs/`) | implemented | This file exists alongside `PROJECT_SPECIFICATION.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`, `TESTING_STRATEGY.md`, `DEVELOPMENT_RULES.md` |
| Workspace scaffold (engine/web/server shells) | implemented | `packages/engine`, `apps/web`, `apps/server` created; no gameplay/multiplayer logic |
| Tooling configured (ESLint, Prettier, strict TS, Vitest) | implemented | Root `package.json` scripts + configs |
| Install / lint / typecheck / test / build gates | verified | See Verification Log (2026-12-13): all gates pass |
| Server `/healthz` smoke test | verified | `GET /healthz` → `{"ok":true,"engineVersion":"0.1.0"}`; `GET /` → 200 |
| **Phase 1 completion** | **verified complete** | Scaffold only, as scoped; awaits approval before Phase 2 |

## Verification Log

_(Append command, date, and result for every gate run. Do not edit past entries;
supersede them with a new dated entry.)_

- 2026-12-13 — Environment: node v24.22.1, npm 11.19.1. Workspace verified empty
  before creation.
- 2026-12-13 — `npm install` (workspace) + root tooling
  (typescript, vitest, eslint, @eslint/js, typescript-eslint, eslint-plugin-svelte,
  svelte-eslint-parser, prettier, prettier-plugin-svelte) + server deps
  (socket.io; dev: tsx, @types/node, typescript): **pass** (0 vulnerabilities
  reported). Note: npm printed peer-resolution warnings during root tooling install;
  subsequent gates passed regardless.
- 2026-12-13 — `npm run format` then `npm run lint`: **pass** (no findings).
- 2026-12-13 — `npm run typecheck` first run: **failed** (server `tsc` TS6059:
  engine source path-mapping outside server `rootDir`). Fixed by splitting server
  config: `tsconfig.json` (build, package-types via built engine) +
  `tsconfig.check.json` (typecheck, source path-mapping, `noEmit`).
- 2026-12-13 — `npm run typecheck` second run: **pass** (engine `tsc`, web
  `svelte-check` 0 errors/0 warnings + `tsc`, server `tsc` check config).
- 2026-12-13 — `npm test`: **pass** (Vitest: 1 file, 2/2 tests — engine shell
  version/info smoke tests).
- 2026-12-13 — `npm run build`: **pass** (engine `tsc`; web Vite build —
  `dist/index.html` 0.45 kB, JS 31.27 kB / gzip 12.59 kB; server `tsc`).
- 2026-12-13 — Server smoke test (`PORT=3100 node apps/server/dist/index.js`):
  `GET /healthz` → `{"ok":true,"engineVersion":"0.1.0"}`; `GET /` → HTTP 200
  (built web shell served). **pass**
- 2026-12-13 — `npm run format:check` + `npm run lint` (final): **pass**.
- 2026-12-14 — Phase 2 engine implemented (`types/pieces/rng/engine.ts`, engine v0.2.0).
  First `npm test`: 35/37 pass, 2 failures were test-expectation bugs (RNG-stream reset
  in the test itself; missing +50 combo bonus in expected B2B total) — tests fixed, engine unchanged.
- 2026-12-14 — `npm run lint`: **failed** once (`no-useless-assignment` in `update()` grounded
  branch) — fixed, re-verified pass.
- 2026-12-14 — `npm run typecheck`: **failed** once (TS5097 `.ts` import extensions invalid in
  emitted ESM) — internal imports switched to `.js` specifiers, re-verified pass.
- 2026-12-14 — Final gates: `npm run typecheck` ✅, `npm test` ✅ 37/37, `npm run lint` ✅,
  `npm run build` ✅ (web JS 31.76 kB / gzip 12.82 kB), Node import of built engine ✅
  (`createGame(42)` + `hardDrop` → piecesPlaced 1, score 38), server smoke ✅
  (`/healthz` → `{"ok":true,"engineVersion":"0.2.0"}`, `/` → 200), `npm run format:check` ✅.
- 2026-12-14 — Phase 3 implemented (`apps/web/src/game/{session,render,storage}.ts`,
  `App.svelte`, Playwright config + `e2e/single-player.spec.ts`, `@playwright/test` devDependency,
  Chromium browser installed for tests).
- 2026-12-14 — Defects found & fixed during Phase 3 verification: (1) Svelte snippet invoked as
  component tag → `{@render}` (svelte-check); (2) ESLint `no-undef` for browser globals → scoped
  `globals.browser` override for `apps/web`; (3) Vitest collecting the Playwright spec → `e2e/**`
  excluded in `vitest.config.ts`; (4) mobile layout pushed board/Play below fold → board-first
  ordering; (5) board bottom clipped at short viewports → board width capped by `42dvh`.
- 2026-12-14 — Final Phase 3 gates: `npm run lint` ✅, `npm run typecheck` ✅ (svelte-check 0/0),
  `npm test` ✅ 51/51, `npm run build` ✅ (web JS 60.08 kB / gzip 22.65 kB),
  `npm run test:e2e` ✅ **9/9 in real Chromium** (34.2s; incl. DAS hold, blur auto-pause,
  game-over high-score persistence across reload, mobile no-overflow), desktop + mobile
  screenshots visually inspected, server smoke ✅ (`/healthz` 0.2.0, `/` 200), `format:check` ✅.
- 2026-12-14 — Phase 4 implemented (`packages/protocol`, server `rooms.ts`/`mp.ts`/`app.ts`,
  web `mp/client.ts` + `MultiplayerLobby.svelte`, mode tabs; Playwright backend webServer,
  MP port env override). Defects found & fixed: (1) unit-test helper assumed wrong start
  trigger and had stale setup; (2) protocol tests raced listeners → predicate-based waiter;
  (3) e2e asserted pre-join status after the guest had joined; (4) SP game-over poll pressed
  Space while the overlay was up (Space restarts by design) → guard added; (5) host port 3000
  was occupied by an unrelated project → `MP_SERVER_PORT` env through Vite proxy, e2e on 3900.
- 2026-12-14 — Final Phase 4 gates: `npm run lint` ✅, `npm run typecheck` ✅ (all 4 workspaces),
  `npm test` ✅ **72/72** (21 new: RoomManager fake-clock + real-Socket.IO protocol),
  `npm run build` ✅ (web JS 114.73 kB / gzip 39.84 kB incl. socket.io-client),
  `npm run test:e2e` ✅ **15/15** (34.2s → 51.2s with 6 new two-context MP tests),
  server smoke ✅ `/healthz` → `{"ok":true,"engineVersion":"0.2.0","protocolVersion":1}`,
  lobby UI visually inspected (code, link, presence, ready, leave), `format:check` ✅.
- 2026-12-14 — Visual refresh ("CGA Cabinet" direction, approved on request): CGA palette
  (ink/coal/paper/magenta/cyan/yellow), dithered-stripe signature, Silkscreen + Space Mono
  via Google Fonts with mono fallbacks, full-width marquee that doubles as the score HUD,
  wide 3-column cabinet stage, hard bevels / zero radius, square beveled blocks, ghost
  outlines, faint CRT scanlines on the board bezel, matching multiplayer lobby. All
  testids, accessible names, gameplay logic, and engine usage unchanged. Two e2e
  assertions updated for uppercase overlay copy (PAUSED / GAME OVER); page title checks
  unaffected. Verified: typecheck ✅ (svelte-check 0/0), lint ✅, `npm test` ✅ 72/72,
  `npm run test:e2e` ✅ 15/15, build ✅ (web 116.06 kB / gzip 40.16 kB), format:check ✅;
  desktop idle/playing/game-over, mobile (390×844, no overflow), and lobby screenshots
  visually inspected.
- 2026-12-16 — Phase 4 re-verified before Phase 5: lint/typecheck ✅, 72/72 unit,
  15/15 e2e ✅ — no outstanding Phase 4 defects.
- 2026-12-16 — Phase 5 implemented: engine garbage (v0.3.0: `queueGarbage`,
  `cancelQueuedGarbage`, lock-time insertion, overflow top-out, `'G'` cells);
  protocol v2; `apps/server/src/match.ts` + tests; adapter match orchestration
  (countdown, 20Hz ticks, 10Hz snapshots per socket, input/rematch/forfeit, resume
  replay, disposal); web `mp/match.ts` + `mp/MatchView.svelte` + mini-board renderer +
  client match events; CGA-styled match stage; marquee SP-score hidden in 2P mode.
- 2026-12-16 — Defects found & fixed during Phase 5: (1) second engine test asserted a
  spawn-collision path that actually cleared lines first → rewrote setup; (2) cancellation
  originally ran after the engine had already inserted queued garbage at lock → moved
  incoming garbage to a Match-level queue flushed after each lock, and processed clears
  before flush; (3) unit test expected seq 0 as 'ignored' vs 'rejected' → aligned test
  semantics; (4) lock-out test ignored that hard drop moves the piece first → blocked
  the drop; (5) browser countdown overlay stuck: rAF timestamp compared to a Date.now
  deadline (showed 1797240164) and Svelte cached `controller.live` on non-reactive
  state → clock-safe `remainingCountdown()` + reactive `$state` mirrors; (6) Svelte
  `state_proxy_equality_mismatch` warning storm from comparing proxies every frame →
  `$state.raw` for snapshot objects.
- 2026-12-16 — Final Phase 5 gates: `npm run lint` ✅, `npm run typecheck` ✅ (all 4
  workspaces), `npm test` ✅ **96/96** across 7 files (engine 42, web 14, server
  rooms/match/real-socket protocol 40), `npm run build` ✅ (web JS 125.21 kB / gzip 42.77 kB),
  `npm run test:e2e` ✅ **18/18** (1.1m; 3 new two-context competitive tests),
  server smoke ✅ `/healthz` → `{"ok":true,"engineVersion":"0.3.0","protocolVersion":2}`,
  `format:check` ✅; match UI screenshots visually inspected (dual boards, opponent
  mini-board, stats, FORFEIT).
- 2026-12-16 — Phase 6 integration review → implemented fixes: (1) duplicated DAS/ARR
  in `session.ts` and `mp/match.ts` → extracted shared `keyRepeat.ts` (+tests),
  both consumers refactored; (2) **real defect**: after reload/resume a fresh
  `MatchController` kept seq at 0 while the server's `lastInputSeq` was higher, so
  inputs were silently ignored → `onSnapshot` now syncs `seq = max(seq, lastInputSeq)`
  (+unit test + browser refresh regression test); (3) **real defect**: client never
  re-claimed its seat after a transient socket reconnect → auto-resume with bounded
  retries, `onReconnected` resend of pending inputs, 8s ack timeout; (4) replayed
  `matchStart` could re-`begin()` a live controller (wiping `me`/pending; suspected
  cause of a flaky forfeit e2e where the guest saw DEFEAT) → Lobby `onMatchStart`
  idempotent by `seed:startAt` key; after fix 8/8 repeats + full suite green;
  (5) stale snapshots could regress state → tick guard in `onSnapshot`;
  (6) touch deck `min-width` keys overflowed 412px viewport causing overlapping tap
  targets → flexible shrink-to-fit keys, then word-label overflow fixed (`word` class);
  (7) ESLint needed browser+node globals for `scripts/*.mjs`; (8) simulated-latency
  unit test initially had an unsorted input script (test bug, fixed);
  (9) **responsive defect**: on touch landscape wider than 900px (915×412) the desktop
  3-column grid applied, the 440px touch deck overflowed its 360px column and the
  right rail painted over the DROP key (`elementFromPoint` returned `ASIDE`) so taps
  were swallowed → mobile layout media query changed to
  `(max-width: 900px), (pointer: coarse)` in `App.svelte` and `MatchView.svelte`
  (re-probed: hit target `BUTTON touch-drop`, drop registers); mobile e2e taps now
  dispatch real CDP touches at measured button centers instead of `locator.tap()`
  retry loops (prevents a stuck hit-target retry from masking results);
  (10) flaky forfeit e2e (guest occasionally saw DEFEAT): traced to state re-begin on
  a late/replayed matchStart start event wiping `me` → fixed by match-key idempotence
  above; 8 consecutive repeats + full suite green afterwards.
- 2026-12-16 — Phase 6 measurements (**env:** Windows, Intel Core i3-1115G4 2C/4T,
  15.8 GB RAM, Node v24.22.1, Chromium 160.0.8195.19 headless, local loopback):
  `engine.applyAction` 0.64 µs/op (100k ops); `Match.tick` 0.003 ms/tick avg
  (5000 ticks, both players); representative `MatchSnapshot` JSON 2,497 B
  (~24.4 KB/s per player at 10Hz); stress run 10 rooms / 20 sockets for 4.17s:
  840 inputs, 644 snapshots delivered, avg 2,668 B, 1,678 KB total (154 snapshots/s),
  652 server ticks, 0 client errors, RSS 66.1 → 70.6 → 77.9 MB, roomsLeft 0,
  matchesLeft 0, clean natural process exit (no lingering timers); browser 1440×900
  gameplay 121 rAF frames over 2s: avg 16.59 ms, p95 16.7 ms, max 16.8 ms (60 fps);
  JS heap 2,459 KB start → 2,725 KB after 20 restarts + 4 mode switches → 2,711 KB
  after idle GC. Limitations: short local runs, headless only, no WAN/latency
  measurement, no capacity planning; stress inputs included hard drops that ended
  some matches early (ticks reflect stopped matches).
- 2026-12-16 — Final Phase 6 gates (on final code after landscape fix): `npm run lint` ✅,
  `npm run typecheck` ✅ (all 4 workspaces), `npm test` ✅ **114/114** (10 files; +18 vs
  Phase 5: keyRepeat 6, pointerKeys 3, match controller 9 incl. simulated latency/jitter),
  `npm run build` ✅ (web JS 129.81 kB / gzip 44.12 kB, CSS 15.88 kB / gzip 3.24 kB),
  `npm run test:e2e` ✅ **25/25** (1.7m: +3 mobile, +4 reliability, all Phase 3–5 specs
  green; mobile spec additionally 9/9 over 3 repeats after the landscape fix),
  server smoke ✅ `/healthz` → `{"ok":true,"engineVersion":"0.3.0","protocolVersion":2}`,
  `format:check` ✅; mobile SP/MP touch screenshots visually inspected (deck fits,
  labels clipped→fixed→fits; landscape MP deck readable; CGA style preserved).

- 2026-12-16 — Phase 7 implemented: audit (`scripts/audit-screens.mjs`, 11 states,
  before/after in `test-results/audit-*`) → presentation-only feedback
  (`game/feedback.ts` cues/queue, `game/sound.ts` Web Audio blips + persisted mute,
  `drainEvents()` on `GameSession`/`MatchController`), in-board cue/flash layers,
  SFX ON/OFF toggle, idle/pause/game-over copy (keyboard/touch hints, pause resume
  hint, run summary), MP incoming-garbage + opponent-reconnecting banners with
  sounds, centered MP match layout (`max-width:780px`, opponent board capped
  `min(260px,30dvh)`), 2-row touch deck grid (~90px keys), compact mobile hold,
  empty idle board preview, ARIA/status improvements, `e2e/ui-polish.spec.ts`.
  Engine/server/protocol untouched.
- 2026-12-16 — Phase 7 defects found & fixed: (1) **real race**: a match ending
  before the first snapshot reached a client (forfeit during countdown) showed
  DEFEAT to the winner because VICTORY compared against snapshot-derived `me`;
  root cause isolated with deterministic reasoning + inspection of a failed e2e
  (result text "You left the match." with me null); fix uses immutable
  `controller.myId` + `matchEnd.stats` fallback; deterministic regression e2e
  'forfeit before the first snapshot still resolves VICTORY' added and passing;
  (2) during implementation three paste slips (wrong `letter-spacing` values for
  `.btn`/`.banner`, stray placeholder conditions in the banner block, a
  `state_referenced_locally` warning on `controller.myId`) were caught by
  typecheck/lint/review and corrected before verification.
- 2026-12-16 — Final Phase 7 gates: `npm run lint` ✅, `npm run typecheck` ✅
  (svelte-check 0 errors / 0 warnings), `npm test` ✅ **123/123** across 12 files
  (+9 vs Phase 6: feedback 5, sound 2, session drain 1, match drain 1),
  `npm run build` ✅ (web JS 136.87 kB / gzip 46.48 kB, CSS 20.42 kB / gzip 3.95 kB),
  `npm run test:e2e` ✅ **29/29** (1.9m; +4: 3 `ui-polish` + pre-snapshot forfeit;
  competitive+reliability also 16/16 over 2 repeats after the race fix),
  audit-after screenshots: 0 page errors, desktop idle/MP-match/mobile-playing
  visually inspected before & after, `format:check` ✅. Perf rerun:
  frame cadence avg 16.61 ms / p95 16.7 / max 16.8 (60 fps); JS heap
  2,468→2,806 KB after 20 restarts+mode switches; server snapshot/tick code
  unchanged this phase.

- 2026-12-16 — Phase 8 audit executed: documents created `FINAL_ACCEPTANCE_REPORT.md`,
  `REQUIREMENTS_TRACEABILITY.md`, `PERFORMANCE_REPORT.md`; new tests/tools:
  `e2e/a11y.spec.ts` (axe), `scripts/scale-stress.mjs`, `scripts/endurance.mjs`,
  `scripts/cross-browser-smoke.mjs`; Firefox 162 / WebKit 27.2 engines installed for smoke.
- 2026-12-16 — Phase 8 defects found & fixed: (D1 High) server resume replayed a snapshot
  before `match.started`, making a client refreshing during countdown think it was live
  early and dropping its countdown inputs → resume now emits snapshot only once started;
  `mp.test.ts` deterministic countdown-resume protocol test + reliability e2e refresh-during-
  countdown; (D2 High) pre-snapshot forfeit showed DEFEAT to the winner (snapshot-derived
  `me`) → fixed via immutable `controller.myId` + `matchEnd.stats` fallback, deterministic
  e2e regression (repeats: competitive+reliability 16/16 ×2); (D3 Medium) axe serious
  `label-content-name-mismatch` on SFX toggle → removed redundant `aria-label`, axe now
  0 violations in all scanned states; (D4 Low) endurance script tick-sum invalid across
  rematch replacement → metric fixed (raw JSON caveat documented); (D5 Low) unused import
  in a11y spec; (D6 Low) prior-cycle flakes root-caused (identity race D2; Playwright tap
  retry under layout shift) and regression-tested.
- 2026-12-16 — Phase 8 measurements (env in `PERFORMANCE_REPORT.md`): scale-stress 1/5/10/
  25/50 rooms active matches — ticks/room/s 16.0–16.2 (Windows 15.6 ms timer quantum;
  nominal 20/s on Linux to verify in Phase 9), snapshots 16→812/s, bandwidth 42→2,137 KB/s,
  elapsed p99 17.6→26.5 ms, RSS 62.7→98.8 MB, CPU ≤16.8% one core, 0 errors, cleanup 0/0.
  15-min endurance (10 rooms + Chromium SP loop with 45 s mode switches/restarts):
  463 matches ended, ~453 rematches, 127,122 inputs, 143,122 snapshots (~371 MB JSON),
  0 client/page errors, cleanup 0/0, RSS 129.8→100.3 MB (no upward trend), SP frames
  constant 60 fps (avg 16.67 ms, p95 16.8, max 16.8), JS heap 2,640→3,148 KB post-GC.
  Cross-browser smoke: chromium 160.0.8195.19 / firefox 162.0 / webkit 27.2 all pass,
  0 errors. `npm audit`: 0 vulnerabilities (prod + full).
- 2026-12-16 — Final Phase 8 gates: `npm run lint` ✅, `npm run typecheck` ✅ (svelte-check
  0/0), `npm test` ✅ **124/124** (12 files; +1 resume-countdown protocol test), `npm run build` ✅
  (JS 136.91 kB / gzip 46.50; CSS 20.42 kB / gzip 3.95), `npm run test:e2e` ✅ **33/33**
  (1.7m: +3 axe, +1 countdown refresh), axe ✅ 0 violations, cross-browser smoke ✅ 3/3,
  `npm audit` ✅ 0 vulns, `npm ls` clean, `format:check` ✅. Release readiness: **not yet
  recommended for public deployment** — Phase 9 prerequisites open.

- 2026-12-16 — Post-audit UX fix (D7, user-reported "I hear nothing"): SFX levels were
  near-silent (gain 0.018–0.035 ≈ −32 dBFS) and the AudioContext was only lazily created
  outside a user gesture. `sound.ts` now applies OUTPUT_BOOST ×3.5, exposes
  `unlockAudio()`/`installAudioUnlock()` (first pointerdown/keydown unlocks the context),
  resumes before scheduling, and the SFX toggle plays a confirmation tone when enabled.
  Verified: `sound.test.ts` fake-AudioContext test (resume + peak > 0.05); new e2e
  `ui-polish` test instrumenting Chromium `AudioContext` (oscillators scheduled after a
  gesture, zero oscillators while muted, confirmation tone on re-enable). Gates: lint ✅,
  typecheck 0/0 ✅, `npm test` **125/125**, `npm run build` ✅ (JS 137.35 kB / gzip 46.61;
  CSS 20.42 / 3.95), `npm run test:e2e` **34/34** (2.3m), `format:check` ✅.

- 2026-12-16 — Feature add (user request): synthesized background music. `game/music.ts`
  schedules a 16-step chiptune loop (Am–F–C–G square arpeggio + triangle bass, ~111 BPM)
  on the shared Web Audio context via lookahead scheduling (resyncs after throttled
  background tabs); `MUSIC ON/OFF` toggle in the marquee persists separately
  (`tetris.music.v1`, default off; starts on toggle gesture or first input if enabled).
  Tests: `music.test.ts` (persistence + fake-AudioContext scheduling/stop, 2 tests) and
  e2e `ui-polish` music test (real Chromium AudioContext: starts only while ON, persists).
  Gates: lint ✅, typecheck 0/0 ✅, `npm test` **127/127** (13 files), build ✅ (JS ≈138 kB),
  `npm run test:e2e` **35/35**, `format:check` ✅.

## Known Risks & Unresolved Decisions

- Free-tier hosting may sleep when idle (cold starts); provider chosen and
  re-verified in Phase 9 against then-current terms.
- T-spin scoring is outside the approved MVP scope (resolved Phase 6); post-MVP candidate.
- Rate limiting / abuse protection is minimal (120 inputs/s per player; random room
  codes): revisit at deployment hardening (Phase 9).
- Reconciliation remains snapshot + action-replay pending inputs (no time rollback):
  verified convergent under simulated jitter, browser offline interruption and
  refresh, but **real WAN latency / packet loss / cross-region play were not measured**
  (loopback + emulation only). Possible visual rubber-banding under sustained latency
  remains; no architectural change was justified by reproducible defects.
- Simultaneous top-out draw and browser refresh *during countdown* are verified by
  unit/protocol simulation rather than a forced browser scenario.
- Mobile verification used Chromium emulation (Pixel 7 profile + CDP touch); real
  iOS Safari / Android Chrome hardware were not tested. Touch deck shows only on
  `(pointer: coarse), (hover: none)`.
- No in-match pause online by design (competitive); leaving/forfeit is the exit.
- Performance numbers are one local machine, short headless runs; not capacity data.
- Room TTL 15 min / reconnect grace 30s defaults unchanged; e2e exercises grace at 6s
  via `RECONNECT_GRACE_MS` override.
- Snapshots at 10Hz carry full self-state JSON (~2.5 KB; fine for 1v1 rooms; would
  need delta/compression if scaled beyond small concurrent-room counts).
- Phase 8 audit notes (full list in `FINAL_ACCEPTANCE_REPORT.md`): **not release-ready
  until Phase 9 prerequisites close** — rate limiting/CORS/security headers/env validation/
  structured logging/CI-scaling-model; **Windows timer quantum paces match ticks at ~16/s
  wall-clock** (verify Linux 20 Hz in Phase 9); real WAN latency/loss, real-device mobile,
  manual screen-reader pass, reduced-motion emulated assertions, full Firefox/WebKit suite,
  and browser-forced garbage/cue/flash scenarios remain untested/unclosed; endurance raw
  JSON keeps the invalid old tick-rate field (tool fixed; report explains).
- Phase 7 notes: line-clear/level cue & flash rendering and the incoming-garbage
  banner are unit-tested/code-reviewed and the presentation path ran error-free in
  browser audits, but those exact transient states were **not forced in a browser
  e2e scenario** (requires a scripted line clear / garbage attack in the UI);
  no automated accessibility (axe) audit was run — ARIA/focus/reduced-motion were
  code-reviewed and partly asserted via e2e; sounds are synthesized beeps with no
  device/volume testing beyond headless Chromium; destructive actions
  (restart/forfeit/leave) remain single-action by design to preserve approved
  behavior and tests.

## Phase 2 — Core Tetris Engine

| Item | Status | Evidence |
|---|---|---|
| Technical decisions (SRS/kicks, buffer board, lock delay, gravity/scoring, DAS/ARR ownership) | implemented | `ARCHITECTURE.md` §7 |
| Engine: pieces, rotation+kicks, collision, gravity, lock delay, line clear, 7-bag, scoring/levels, hold/next/ghost, top-out | implemented | `packages/engine/src/{types,pieces,rng,engine}.ts` (v0.2.0) |
| Deterministic & framework-independent (no DOM/socket/framework imports, no `Math.random`/`Date.now`) | verified | grep over `packages/engine/src`: only a comment mentions DOM/socket; Node import of built `dist/index.js` smoke-tested |
| Unit tests (mechanics, edge cases, determinism) | verified | 37/37 Vitest tests pass (see log) |
| T-spin detection/scoring | out of MVP scope | Formally descoped in Phase 6 review (`PROJECT_SPECIFICATION.md` §5, `ARCHITECTURE.md` §12): no T-spin code or bonus exists; post-MVP candidate |
| **Phase 2 completion** | **verified complete** | All repo gates pass (see log); awaits approval before Phase 3 |

## Phase 3 — Single-Player Experience

| Item | Status | Evidence |
|---|---|---|
| Canvas board/ghost/hold/next rendering from engine state | verified | Playwright e2e + desktop/mobile screenshots inspected (stack, ghost outline, hold T, next queue correct) |
| Keyboard controls incl. DAS 150ms / ARR 33ms, soft/hard drop, hold | verified | Session unit tests (fake-timestamp DAS/ARR, OS-repeat guard, direction fallback) + browser hold/move tests |
| Start/pause/resume/restart/game-over lifecycle | verified | Unit tests + e2e (pause freezes scoring, blur auto-pauses, restart resets, ×5 restart loop stable) |
| Timing safety (tab-switch/blur, dt clamp 100ms, no paused-time gravity leak, stuck-key clearing) | verified | Unit tests for resume-dt and autoPause key clearing; e2e blur test |
| Persistent high scores (top-10 `localStorage`) | verified | Storage unit tests (corruption/quota) + e2e game-over→score saved→reload→listed |
| Responsive layout | verified | e2e 390×844 no-overflow + screenshot (board-first after fix); desktop screenshot inspected |
| **Phase 3 completion** | **verified complete** | All gates + browser suite pass (see log); awaits approval before Phase 4 |

## Phase 4 — Multiplayer Infrastructure & Room Management

| Item | Status | Evidence |
|---|---|---|
| Shared protocol package (events, payloads, limits, errors) | implemented | `packages/protocol` v0.1.0, built; consumed by server + web |
| Private rooms, code/link join, no accounts | verified | Protocol tests + e2e full invite flow via shared link |
| Real-time lobby sync (presence, ready, host badge) | verified | Two-context e2e; server broadcasts snapshots |
| Capacity, invalid/expired codes, clear errors | verified | ROOM_FULL/BAD_REQUEST/ROOM_NOT_FOUND unit+protocol+e2e |
| Ready gating + synchronized start signal | verified | Unit (both connected+ready required), protocol (both clients get identical matchStart), e2e |
| Host departure migration, leave/close lifecycle | verified | Unit + protocol + e2e (guest becomes host; closed room unfindable) |
| Disconnect/reconnect with 30s grace, token resume, duplicate takeover | verified | Unit boundaries + protocol (kicked older socket, forged token); e2e reload resume |
| Room TTL sweep (15 min idle, 5s interval) | verified | Unit fake-clock; boundary and activity-postponement cases |
| Server-side membership/action validation | verified | Protocol unauthorized outsider cases; adapter seat checks |
| Single-player unaffected | verified | e2e mode-switch isolation test; full SP suite still green |
| **Phase 4 completion** | **verified complete** | All gates + 15/15 browser tests pass (see log); awaits approval before Phase 5 |

## Phase 5 — Competitive Multiplayer Gameplay

| Item | Status | Evidence |
|---|---|---|
| Engine garbage queue/cancel/insert/overflow | verified | 5 new engine tests (44 engine tests total) |
| Authoritative Match simulation (fixed 20Hz ticks, sequencing, garbage, outcomes) | verified | 15 `match.test.ts` tests incl. determinism, same-tick draw, forfeit |
| Protocol v2 (input/snapshot/matchEnd/rematch, matchEnd phase, countdown) | verified | `packages/protocol` v2, typechecked across web+server |
| Real-Socket.IO competitive flow: inputs, duplicate/malformed inertness, garbage stream, matchEnd+rematch, forfeit | verified | 4 new `mp.test.ts` cases (18 protocol tests total) |
| Client prediction + snapshot reconciliation + DAS/ARR | verified | Playwright simultaneous-input scenario; manual live play (score synced, opponent view matched seed) |
| Match UI: countdown, dual boards, stats, opponent mini-board, VICTORY/DEFEAT/DRAW, rematch/forfeit (CGA style) | verified | e2e competitive spec + screenshots `match-playing.png`; countdown overlay confirmed live (`mp-countdown` count 0 after start) |
| Full match → result → rematch in two browser contexts | verified | `competitive.spec.ts` first test (25.6s) |
| Forfeit on leave; forfeit on grace sweep | verified | e2e forfeit test; `match.test.ts`; sweep hook in `mp.ts` |
| Regression: SP + lobby suites | verified | 18/18 e2e (SP 9, lobby 6, competitive 3) |
| **Phase 5 completion** | **verified complete** | All gates pass (see log); awaits approval before Phase 6 |

## Phase 6 — Integration, Reliability, Mobile & Performance

| Item | Status | Evidence |
|---|---|---|
| Integration review (engine↔SP↔MP↔protocol↔server↔rendering) + deferred items | verified | Findings & fixes logged 2026-12-16; DAS/ARR deduplicated via `keyRepeat.ts`; garbage timing docs/code aligned; T-spin formally descoped |
| MatchController sequencing/reconciliation hardening | verified | `mp/match.test.ts` (9 tests): seq sync from `lastInputSeq`, pending replay, stale snapshot ignored, `resendPending`, DAS repeats, simulated latency/jitter convergence (all inputs applied once; final state === authoritative) |
| Reconnect auto-resume + ack timeout + match-key idempotence | verified | `e2e/reliability.spec.ts` reload-mid-game (sequence-sync regression) & offline-interruption tests; unit tests |
| Refresh during countdown / gameplay / match completion | verified (gameplay + result in browser; countdown covered by same resume path + unit snapshot-forces-live) | `e2e/reliability.spec.ts`; countdown-during-resume not forced separately in a browser — **simulated/unit only** |
| Disconnection grace-period expiration | verified | e2e with `RECONNECT_GRACE_MS=6000`/sweep 400ms → host VICTORY 'Opponent left'; fake-clock boundary unit tests |
| Mobile touch controls, both modes | verified | `e2e/mobile.spec.ts` (Pixel 7: taps, CDP press-and-hold DAS, two-finger simultaneous touch, orientation change, no-scroll, MP via shared link, desktop deck hidden) + screenshots `mobile-touch-sp.png`, `mobile-touch-mp.png`; `pointerKeys.test.ts`; `keyRepeat.test.ts` |
| Simultaneous top-outs / repeated rematches | verified (automated: unit/protocol/e2e from Phase 5; rematch e2e re-run green in 25-test suite) | `match.test.ts` draw; `mp.test.ts`; `competitive.spec.ts` |
| Performance & resource measurements | measured | See "Performance Measurements" below (local machine, headless Chromium) |
| Cleanup (timers, listeners, rooms, matches) | verified | Stress run: roomsLeft 0 / matchesLeft 0, process exits naturally; browser heap stable post-GC across 20 restarts/switches; e2e mode-switch/restart loops |
| Regression: SP, lobby, competitive suites | verified | 114/114 unit; 25/25 e2e |
| **Phase 6 completion** | **verified complete** | All gates green (see log). Remaining untested corners listed under Known Risks. |

## Phase 7 — UI/UX Refinement

| Item | Status | Evidence |
|---|---|---|
| Browser audit of all states (desktop SP/MP + mobile portrait/landscape) | verified | `scripts/audit-screens.mjs` before/after runs (11 screens, 0 page errors); before screenshots inspected (idle/game-over/lobby/match/countdown/mobile) |
| Visual refinement within CGA design (hierarchy, MP composition, fold clipping, compact mobile hold) | verified | After screenshots: MP match centered + rail/FORFEIT above fold; idle board empty; mobile deck 2-row grid ~90px keys |
| Gameplay feedback: line-clear cues/flash, combo/level text, sounds | verified (logic unit-tested; browser cue/flash not forced visually in e2e) | `feedback.ts` + 5 tests, `sound.ts` + 2 tests, drain tests; in-board layers code-reviewed & rendered screenshot pass with 0 errors; **visual cue/flash state not forced in a browser scenario** |
| Incoming garbage + opponent-reconnecting warnings | verified | `mp-opp-disconnected` asserted in grace-forfeit e2e before result; garbage banner rule `incomingGarbage > 0` code-reviewed (not forced in browser — requires line clear setup) |
| SFX toggle + persistence | verified | `e2e/ui-polish.spec.ts` aria-pressed toggles + persists across reload; `sound.test.ts` storage round-trip/tolerance |
| Control discoverability & copy (keyboard/touch hints, pause hint, run summary) | verified | `ui-polish.spec.ts` (desktop/mobile hints, paused hint); game-over summary asserted in `single-player.spec.ts` |
| Accessibility (role=status overlays, aria-live lobby status, aria-pressed tabs/sfx, focus-visible, touch targets, reduced-motion) | verified (ARIA/focus code-reviewed + e2e attribute assertions; no automated axe audit) | `ui-polish.spec.ts`; CSS reduced-motion overrides; keys ≥58px tall |
| Regression fix: result identity when match ends before first snapshot (real defect, root cause found) | verified | `MatchView` uses `controller.myId` + `matchEnd.stats` fallback; deterministic e2e forfeit-during-countdown → VICTORY; competitive+reliability specs 16/16 ×2 repeats |
| Regression protection: engine/server/protocol unchanged; all prior suites green | verified | No engine/server/protocol edits in Phase 7; 123/123 unit, 29/29 e2e |
| Performance impact | measured | Browser: avg 16.61 ms / p95 16.7 / max 16.8 per frame (60 fps, unchanged); heap 2,468→2,806 KB after 20 restarts+switches (was 2,459→2,725); bundle JS 136.87 kB (gzip 46.48), CSS 20.42 kB (gzip 3.95) |
| **Phase 7 completion** | **verified complete** | All gates green (see log). Noted gaps above are explicitly simulated/not-forced, not claimed as browser-verified. |

## Phase 8 — Final System Verification & Acceptance Audit

| Item | Status | Evidence |
|---|---|---|
| Requirements traceability (all phases, discrepancies & gaps explicit) | verified | `docs/REQUIREMENTS_TRACEABILITY.md` (verified / partially verified / out-of-scope labels; T-spin recorded post-MVP enhancement) |
| Cross-module integration audit (incl. no duplicate reconciliation feedback) | verified | `docs/FINAL_ACCEPTANCE_REPORT.md` §3, I1–I10; drainEvents replay-silent unit test; resume-during-countdown defect fixed + regression tests |
| E2E acceptance journeys (previously unverified prioritized) | verified | 33/33 Playwright (1.7m): SP, lobby, competitive, mobile, reliability incl. refresh-during-countdown, axe, ui-polish; remaining non-browser-forced corners listed in report §5 |
| Test quality audit | verified | Report §6: strengths, weaknesses, cycle fixes; no tests weakened/removed |
| Performance/stress/endurance with actual measurements | verified (local, limits stated) | `docs/PERFORMANCE_REPORT.md`: micro-bench, 1–50 rooms scale-stress, 15-min endurance (463 matches, ~453 rematches, 0 errors, cleanup 0/0), browser frame/heap |
| Accessibility (axe) & compatibility | verified (scanned states / smoke) | `e2e/a11y.spec.ts`: 0 violations after SFX aria fix; Chromium 160 / Firefox 162 / WebKit 27.2 smoke pass; real devices & full non-Chromium suite not tested |
| Robustness/release review + Phase 9 prerequisites | verified | Report §8: rate limits, CORS, headers, env validation, observability, scaling model, CI/hosting, Linux pacing, verification debt |
| Defects classified & fixed with regression tests | verified | D1 High (resume-countdown snapshot), D2 High (pre-snapshot result identity), D3 Medium (axe label mismatch), D4–D6 Low (tooling/slips/prior-cycle flakes) |
| Final gates on final code | verified | lint ✅, typecheck 0/0 ✅, `npm test` **124/124**, `npm run test:e2e` **33/33**, build ✅ (JS 136.91 kB/gzip 46.50; CSS 20.42/3.95), `npm audit` 0 vulns, `npm ls` clean, `format:check` ✅ |
| **Phase 8 completion** | **verified complete (local scope)** | **MVP accepted for local scope; NOT approved for public deployment** — close `FINAL_ACCEPTANCE_REPORT.md` §8 in Phase 9 |

## Future Phases

| Phase | Status |
|---|---|
| 2 — Core engine | ✅ verified complete 2026-12-14 |
| 3 — Single-player | ✅ verified complete 2026-12-14 |
| 4 — Multiplayer infrastructure | ✅ verified complete 2026-12-14 |
| 5 — Competitive multiplayer | ✅ verified complete 2026-12-16 |
| 6 — Integration, reliability, mobile & performance | ✅ verified complete 2026-12-16 |
| 7 — UI/UX refinement | ✅ verified complete 2026-12-16 |
| 8 — Final verification & acceptance audit | ✅ verified complete 2026-12-16 (local scope; release NOT yet recommended) |
| 9 — Deployment readiness | not started (prerequisites in `FINAL_ACCEPTANCE_REPORT.md` §8) |

- Audio refinement (post-Phase-8 scope): licensing review of user-listed assets (OpenGameArt 5 Chiptunes
  CC0; Eric Skiff CC-BY 4.0 attribution; itch packs unverified ? not adopted) ? original procedural
  direction. New `game/audio.ts` (shared context + master/music/sfx buses + `tetris.audio.v2` prefs),
  rewritten `sound.ts` (19 soft synthesized SFX, noise transients, cooldowns, hardDrop/lock dedupe,
  `renderSfx`/`playSoundAt`), rewritten `music.ts` (16-bar adaptive chiptune-synthwave, 5 crossfaded
  layers, scenes menu/lobby/solo/versus + danger), `onAction` hooks on session/controller, AUDIO panel
  (3 sliders + ADAPTIVE checkbox) in App, scene/danger wiring in App/Lobby/MatchView, countdown/GO ticks,
  soft-drop row ticks. Tests: audio/sound/music unit (135/135), `e2e/audio.spec.ts` + updated
  ui-polish (37/37 e2e), build JS 149.40 kB (gzip 50.45; +3.84 gzip), CSS 21.20/4.08, frames 16.53 ms
  avg (60 fps), heap 2,619?2,864 KB. **Listening check not possible in headless environment � human
  listening pass remains open** (documented in AUDIO_DESIGN �5). Docs: AUDIO_DESIGN.md, ARCHITECTURE �14,
  PROJECT_SPECIFICATION �4, TESTING_STRATEGY audio bullet. No engine/server/protocol changes.

- Audio dialog + HOLD note (user request): inline audio strip converted to a modal **Audio Settings dialog**
  (`role="dialog"`, `aria-modal`, labelled, Escape / CLOSE ? / backdrop close, initial focus on MASTER,
  focus restored to AUDIO; opening pauses solo play and sets `isAudioDialogOpen()` so MatchView ignores
  keys while open; body scroll locked). Tests: extended `e2e/audio.spec.ts` (dialog role/name, focus,
  solo pause behind dialog, Escape/close/backdrop) + `e2e/a11y.spec.ts` scans the open dialog (0 axe
  violations); unit 135/135; full e2e **38/38** after raising e2e countdown window to 1500 ms and making
  the competitive start helper wait for countdown *completion* instead of asserting the brief overlay
  (fix for a slow-machine timing flake; countdown visibility remains asserted in reliability/a11y).
  Build: JS 150.95 kB (gzip 50.98), CSS 22.17 kB (gzip 4.27). HOLD is the standard hold slot � empty
  until C / touch HOLD is used; no code change.


- Game-feel + soundtrack pass (user request: crisper, more engaging, better music; presentation only):
  **Visuals** — new `game/fx.ts` (`BoardFx`, `BoardSnapshot`, pure `clearedRowsFor`/`collapseShifts`):
  line-clear beams, colored particle bursts, stack-collapse easing (display only; engine timing untouched),
  lock pulse, hard-drop streaks + dust, distance/lines-scaled screen shake, disabled under
  `prefers-reduced-motion`. `render.ts`: bevel glint, glowing active piece, filled ghost, floor glow,
  `rowOffset` hook. App/MatchView: danger pulse (stack high), game-over desaturate + delayed overlay, level-up
  ring, score bump, GO! cue, blinking PRESS SPACE, button press feel (global CSS in `app.css`).
  **Audio** — `music.ts` rewritten (Korobeiniki-based 32-bar arrangement, filtered voices, sidechain pump,
  reverb/echo, level-driven tempo; see AUDIO_DESIGN §6), `audio.ts` limiter + reverb bus, `sound.ts`
  line-count-scaled clears, pitch-climbing combos, `start` sound, lowpassed impact noise.
  **Verification:** lint ✅, typecheck 0/0 ✅, unit **154/154** (was 135; new fx/musicMix tests + updated
  music/sound tests), `npm run test:e2e` **38/38**, build ✅ (JS 150.95→162.89 kB, gzip 50.98→55.37; CSS
  24.56 kB). Offline mix measurements in AUDIO_DESIGN §6; visual frames/screenshots reviewed manually in
  headless Chromium. **Not verified:** by-ear musicality (headless), real-device touch performance of the
  particle layer, multiplayer visual effects in a live 2-browser match beyond the existing e2e (which pass).
  Tooling note: with Node 24.22.1, `npx vitest run` fails at suite load for *every* file (pre-existing,
  unrelated to this work: "Cannot read properties of undefined (reading 'config')"); `--pool=vmThreads`
  runs all tests. Repo config left unchanged.

## Cold-start loading screen (2026-12-26)

- **Implemented:** optional `VITE_SERVER_URL` for hosting the web app apart from the server,
  a "waking the blocks" screen with solo fallback, and CORS on `/healthz`.
- **Verified locally:** unit tests, typecheck, lint, build, 38 e2e tests, and a simulated cold
  start (server launched after the page).
- **Not tested:** a real Render cold start; the Static Site is not deployed yet.

## Solo run modes and HUD (2026-12-26)

- **Implemented:** Sprint (40 lines) and Ultra (2:00) alongside Marathon, each with its own
  local records; goal bar with combo and back-to-back indicators; per-level well colour;
  Perfect Clear callout (no bonus points); pieces-per-second stat; main-menu button.
  Engine, protocol and multiplayer rules are unchanged.
- **Verified locally:** 167 unit tests, 39 e2e tests, typecheck, lint, build; an Ultra run to
  time-up in a browser with a fast-forwarded clock.
- **Not tested:** a finished 40-line Sprint in a browser (end condition covered by unit tests);
  real phone hardware.

## T-spins, handling settings, music default (2026-12-26)

- **Implemented:** T-spins in solo and 2P (approved scope change), Controls dialog for slide
  delay, slide repeat and soft drop speed, background music on by default. Engine 0.4.0.
- **Verified locally:** 178 unit tests, 40 e2e tests, typecheck, lint, build. The desktop
  accessibility e2e test timed out once and passed on every rerun.
- **Not tested:** T-spins and custom handling by hand, or in a live 2P match in a browser.

## Visual restyle and engagement plan (2026-12-26)

- **Implemented:** new fonts and cards, rounded blocks, window-fitted layout on desktop and
  phone; comparison with your best, and the live best-score target
  (see `ENGAGEMENT_PLAN.md`).
- **Verified locally:** 183 unit tests, 41 e2e tests, typecheck, lint, build, screenshots.
- **Not tested:** real phone hardware; player response.
- **Removed on request:** the Marathon start level picker and the key hint line on the main menu.
- **Header and mode picker:** a SOLO / 2P switch plus icon buttons for music, sound,
  audio settings and controls; run types listed one per row. Removed "EST. 1984" and the
  run description line.
- **Menus:** arrow keys choose the run type and move between pause / game-over buttons;
  Space starts the selected run even when its button still has focus.
- **Blocks:** restored the original bevelled style on request.
- **Background:** a still, faint block grid and a soft glow in the level colour.
  Drifting pieces were tried and dropped as distracting.
- **Pause:** the side panel buttons show only during play, not beside the pause menu.

## Fix: Brave Shields stuck on "Waking the Blocks"

- **Cause:** EasyPrivacy rule `||onrender.com/health` refuses the cross-site `/healthz`
  poll (`net::ERR_BLOCKED_BY_CLIENT`). Socket.IO was never blocked.
- **Fix:** the page polls `/ready`; the server answers `/ready` and `/healthz` alike.
- **Verified:** two-player match in Brave (default Shields) and Chrome against local
  `*.onrender.com` stand-ins; the old build fails in Brave, the new one passes.
  Not yet deployed.
