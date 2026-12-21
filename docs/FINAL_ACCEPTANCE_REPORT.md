# Final Acceptance Report — Phase 8 Audit

> Critical self-review of Phases 1–8. Companion documents: `REQUIREMENTS_TRACEABILITY.md` (requirement-by-
> requirement matrix), `PERFORMANCE_REPORT.md` (measurements), `PROGRESS.md` (evidence log).
> **Nothing in this report rests on earlier completion claims alone**; every verified status below points to
> a test, script, or inspection run during this audit or cited in the traceability matrix.

## 1. Executive summary

The Tetris MVP (single-player + authoritative 2-player multiplayer, CGA Cabinet UI, mobile touch controls,
feedback/SFX, accessibility) is **functionally complete and verified locally** with real automated evidence:
124/124 Vitest tests, 33/33 Playwright tests, axe (0 violations in scanned states), a three-engine smoke
(Chromium/Firefox/WebKit), room-scaling stress to 50 rooms, and a 15-minute endurance run with zero client
errors. The audit found and fixed **two real defects** (one High integration race in this cycle, one High/
Medium countdown-resume defect in Phase 8) plus a Medium accessibility violation and tooling issues.

**MVP acceptance status: ACCEPTED for local MVP scope, with explicitly listed untested corners.**
**Release readiness: NOT approved for public deployment yet** — proceed to Phase 9 only after closing the
prerequisites in §8.

## 2. Requirements coverage (full matrix in `REQUIREMENTS_TRACEABILITY.md`)

| Domain | Coverage summary |
|---|---|
| Core engine (E1–E10) | Verified: pieces/SRS kicks, deterministic 7-bag, collision, gravity/levels, lock delay/reset cap, scoring/combo/B2B, hold/next/ghost, all top-out reasons, garbage insert/cancel/overflow, DOM-free. T-spin (E9) = approved out of scope / post-MVP enhancement. |
| Single player (S1–S8) | Start/pause/resume/restart/game-over, keyboard DAS/ARR, touch, high-score persistence, timing safety all verified. Partial: S8 dedicated soft-drop touch long-press not separately browser-tested (same key map as tested controls). Notes: level-up thresholds verified in engine; reaching level 2 via browser play not scripted. |
| Rooms (R1–R7) | All verified: create/join/link, lobby sync, capacity/ready/start, host migration, TTL + grace (fake clock & env override), token resume/duplicate takeover, server validation, cleanup. |
| Competitive match (M1–M14) | Verified: authoritative simulation, sequencing, prediction/reconciliation (incl. simulated latency/jitter), opponent view, garbage mechanics + cancellation (engine/server tests incl. real-socket garbage stream), outcomes (top-out/forfeit/draw), rematch, refresh/offline recovery, multiple-room isolation, reconnect banner, no duplicate feedback. Partial/bounded: garbage line-clear *journey* and incoming-garbage banner not forced in a browser; draw & grace-expiry not forced in a browser (unit/protocol/emulated-clock); real WAN not measured. |
| UX/accessibility (U1–U10) | Verified: design, touch layout, SFX toggle, hints/summary, axe (0 violations scanned states), reduced-motion rules implemented. Partial: transient cue/flash states not browser-forced; reduced-motion not asserted under emulated preference; manual screen-reader pass not performed. |
| Quality/ops (Q1–Q8) | Verified: source-of-truth architecture, 124 unit + 33 e2e, axe, dependency audit (0 vulns), cross-browser smoke, perf/endurance. Q7 release = pending Phase 9. Q8 T-spin out of scope. |

No requirement was removed or altered to obtain a passing result; T-spin descoping was approved earlier and
is recorded as a post-MVP enhancement (`PROJECT_SPECIFICATION.md` §5, `ARCHITECTURE.md` §12).

## 3. Cross-module integration audit findings

| # | Area | Finding | Outcome |
|---|---|---|---|
| I1 | Client ↔ server countdown ↔ resume | Server replayed a match snapshot to a resuming socket even **before** `match.started`; clients treat snapshots as "live", so refreshing during countdown skipped the countdown locally and inputs during it were ignored server-side while repeatedly replayed in pending predictions | **Defect fixed** (§4 D1) + protocol test + browser refresh-during-countdown e2e |
| I2 | Snapshots ↔ result identity | Result title used snapshot-derived `me`; a match ending before the first snapshot (forfeit during countdown) showed DEFEAT to the winner | Fixed earlier cycle via immutable `controller.myId` + `matchEnd.stats`; deterministic regression e2e green |
| I3 | Prediction ↔ feedback | `drainEvents` records local action/tick events only; snapshot reconciliation replays pending inputs without emitting events (unit test) — no duplicate cues or sounds | Verified (unit) |
| I4 | Client reconnect ↔ resume ↔ sequencing | Auto-resume on socket reconnect with retries, `seq = max(seq, lastInputSeq)` on snapshots, `resendPending` after reconnect; offline interruption e2e confirms inputs resume | Verified (§4 D2 in Phase 6/7 log) |
| I5 | Replayed `matchStart` | Idempotence by `seed:startAt` prevents wiping live state; rematch uses a new seed/startAt | Verified |
| I6 | Mode switching | Switching SOLO↔2P unmounts the lobby and disconnects (seat held in grace); returning within grace resumes via stored token. Verified SP isolation; mid-match mode switching specifically is governed by this documented resume path (not separately browser-scripted) | Documented; risk noted |
| I7 | Cleanup | Room close/leave/app-close dispose timers/maps; scale (up to 50 rooms) and 15-min endurance end with 0 rooms/matches and natural process exit | Verified |
| I8 | SFX button accessible name | Visible "SFX ON/OFF" text conflicted with an `aria-label` (WCAG 2.5.3) | Fixed (§4 D3) |
| I9 | Tick pacing | Windows 15.6 ms timer quantum turns 50 ms intervals into ~62.5 ms → ~16 ticks/s/room wall-clock; deterministic tick content unaffected | Documented environment defect-to-verify on Linux (Phase 9); no speculative fix |
| I10 | Measurement tool | Endurance script's direct tick-sum went negative across rematch replacement | Tooling defect fixed in script; report uses snapshot-derived cadence; raw JSON caveat documented |

No engine, protocol, or game-rule changes were made in Phase 8; the only server edit is the scoped resume
gating in `apps/server/src/mp.ts` (I1).

## 4. Defects discovered and resolved

| ID | Severity | Defect | Root cause | Resolution & regression test |
|---|---|---|---|---|
| D1 | High | Refresh/resume during countdown made client live early; inputs during countdown dropped/replayed | Server resume handler emitted `mp:matchSnapshot` unconditionally while `match.started === false` | Emit snapshot on resume only when `match.started`; `mp.test.ts` "resume during countdown…" (deterministic, dedicated 700 ms-countdown app) + reliability e2e "browser refresh during countdown…" |
| D2 | High | Winner shown DEFEAT when match ended before first snapshot (forfeit during countdown); caused an intermittent e2e flake | Victory compared against snapshot-only `me`; no snapshot ⇒ `me = null` | Use immutable `MatchController.myId` + `matchEnd.stats` fallback for scores; deterministic e2e "forfeit before the first snapshot still resolves VICTORY"; competitive+reliability 16/16 ×2 repeats + full suite green |
| D3 | Medium | axe serious violation `label-content-name-mismatch` on SFX toggle (all states with marquee) | Redundant `aria-label` did not include visible text | Removed `aria-label` (visible text + `aria-pressed` + `title`); `e2e/a11y.spec.ts` now runs in suite: 0 violations across SP/MP/mobile states |
| D4 | Low | Endurance raw metric `tickRateAllRoomsPerSec` negative/invalid | Tick sums across rematch replacement reset `Match.tickCount` | Script patched to derive cadence from steady snapshot rate; report documents raw-JSON caveat |
| D7 | Medium | Sound effects effectively inaudible ("I hear nothing") | Peak gain 0.018–0.035 (~−32 dBFS) is near-silent on laptop speakers, and the AudioContext was only lazily created outside a user gesture (Chrome/Safari autoplay may leave it suspended); no audible feedback when enabling SFX | `sound.ts`: `OUTPUT_BOOST ×3.5` (peaks ≈0.06–0.12), `unlockAudio()`/`installAudioUnlock()` on first pointer/key gesture (App `onMount` + on enabling toggle), resume on play; toggle ON plays a confirmation tone. Tests: `sound.test.ts` fake-AudioContext (resume + peak > 0.05), `e2e/ui-polish.spec.ts` instruments real Chromium `AudioContext` (oscillators start after gesture, silent when muted, confirmation on re-enable). Final: 125/125 unit, 34/34 e2e |
| D5 | Low | Unused `Browser` import in a11y spec | Edit slip | Lint clean |
| D6 | Low | Earlier-cycle flakes (forfeit e2e; mobile tap hangs) | Root causes found: pre-snapshot identity race (D2) and Playwright tap hit-target retry under layout shift; mobile overflow & landscape-overlap responsive defects fixed in Phase 6/7 | Deterministic regression tests + CDP-touch test harness + `(pointer: coarse)` media rule; repeated runs green |

## 5. End-to-end acceptance verification

Final suite: **`npm run test:e2e` 33/33 passed (1.7 min)** — specs: `single-player` (9), `multiplayer` (6),
`competitive` (3), `mobile` (3), `reliability` (6), `ui-polish` (3), `a11y` (3).

- **Single-player:** idle shell, hard-drop scoring, hold, DAS hold vs tap (screenshot diff), pause freezes
  scoring, blur auto-pause, restart reset, ×5 restart loop, game-over → top-5 high score saved → visible after
  reload, game-over run summary, mobile 390×844 no-overflow.
- **Multiplayer:** full invite flow via share link (create→join→ready→countdown→match view), invalid code,
  full room, host migration + room close, reload rejoin in lobby, SP isolation across mode switch; competitive:
  full match to VICTORY/DEFEAT with rematch (new countdown, playable board), forfeit via leave, concurrent
  inputs; reliability: refresh mid-game with sequence-sync regression, refresh at result restoring overlay,
  refresh during countdown, forfeit before first snapshot, offline interruption auto-resume, grace-expiry
  forfeit with opponent-reconnecting banner; mobile: SP 2-row deck (tap, CDP long-press DAS, two-finger
  simultaneous touch, orientation, no scroll), deck hidden on desktop, MP touch match via share link with
  host-visible score.
- **UI/feedback:** keyboard/touch hints, SFX toggle persistence/aria-pressed, paused resume hint, opponent
  reconnect banner, game-over summary.
- **Cross-browser smoke** (`scripts/cross-browser-smoke.mjs`): Chromium 160 / Firefox 162 / WebKit 27.2 all
  pass SP play+pause and MP create/join/ready/start with 0 page/console errors. **Not run:** the 33-test suite
  and axe on Firefox/WebKit (Chromium only).
- **Previously unverified scenarios now covered:** refresh-during-countdown (protocol + browser),
  pre-snapshot forfeit result identity, axe audits, 1–50 room scaling, 15-min endurance, three-engine smoke.
- **Still not browser-verified (explicit):** line-clear cue/flash rendering and combo/level text visually
  forced in a browser (unit-tested mapping/queue + error-free render path); garbage attack → receive →
  warning-banner journey in-browser (engine/server/protocol/real-socket tests only); simultaneous top-out
  DRAW forced in browser (unit/protocol simulation only); dedicated long soft-drop touch press; real-device
  mobile; real WAN latency/loss.

## 6. Automated test quality review

- **Strengths:** engine tests cover rules/boundaries/determinism and are time/randomness-free; controller
  tests include a deterministic simulated latency/jitter reconciliation model; protocol tests use real
  Socket.IO clients against an in-process server; e2e drives real browser contexts, asserts no page errors,
  and fails on console errors in key flows.
- **Weaknesses identified (not hidden):** `mp.test.ts` garbage setup mutates authoritative state directly to
  construct line-clear wells (white-box; acceptable for integration but not black-box gameplay); e2e helpers
  are duplicated across spec files; several browser flows are loop/timing-driven (press Space until
  top-out/score) — stable after prior flake fixes but not deterministic step machines; no code-coverage
  measurement is configured; cross-browser coverage is a smoke script, not part of the main suite; axe covers
  scanned states only; transient feedback states are not browser-forced.
- **Improvements made during this cycle:** deterministic race/regression tests (D1/D2), axe spec added to the
  default e2e run, mobile taps switched to direct CDP touches (removed hit-target retry flake), repeated-run
  checks (competitive+reliability 16/16 ×2; mobile 9/9 ×3 in Phase 6/7), duplicate/obsolete helper further
  tightened, no tests deleted or loosened.

## 7. Accessibility and compatibility

- **Automated axe** (`@axe-core/playwright`, tags wcag2a/2aa/21a/21aa) over SP idle/playing/paused, MP
  join/lobby/countdown/live/result, mobile idle/playing: after D3 fix, **0 violations at any impact level**.
- Manual/code review: visible `:focus-visible` outlines, labelled canvases/inputs/buttons, `role="status"`
  overlays, `aria-live` lobby status + cue layer, `aria-pressed` tabs/SFX, hints keyboard vs touch, contrast
  of palette pairs, touch keys ≥58 px tall / ~90 px wide, reduced-motion CSS overrides (cues static, flashes
  hidden, key press transform off). Gaps: no manual screen-reader pass; reduced-motion not asserted in an
  automated emulated-preference test.
- Compatibility: Chromium emulation (Pixel 7) for mobile—not real iOS Safari/Android hardware. Firefox/WebKit:
  functional smoke only. All three engines' exact versions recorded in `PERFORMANCE_REPORT.md`.

## 8. Robustness, release review & Phase 9 prerequisites (must close before public deployment)

1. **Pacing verification on Linux host** (I9): confirm 20 Hz ticks wall-clock; measure gravity feel; document.
2. **Rate limiting/abuse:** per-player 120 inputs/s exists, but room creation/connection floods, message size
   limits, and IP-based limits are absent.
3. **Socket.IO CORS** currently `origin: true` (reflects any origin) — restrict to the deployed origin.
4. **HTTP hardening:** CSP/security headers, HTTPS/WSS termination, HSTS at proxy; no secrets in repo.
5. **Env/config validation:** `PORT`, `MATCH_COUNTDOWN_MS`, `RECONNECT_GRACE_MS`, `SWEEP_INTERVAL_MS` are not
   validated (invalid values could misbehave); fail fast with clear messages.
6. **Observability:** structured logs/metrics (rooms, matches, errors), error reporting; health endpoint and
   SIGINT/SIGTERM graceful shutdown already exist.
7. **Scaling model:** rooms/matches are in-memory single-process; multi-instance requires Socket.IO Redis
   adapter + sticky sessions or single-instance deployment with documented ceiling.
8. **CI/CD & hosting:** pipeline (lint/typecheck/unit/e2e/axe), free-tier provider selection + cold-start
   behavior, deploy/rollback plan. No persistence by design (SP scores local only).
9. **Remaining verification debt** (decide accept-or-fix in Phase 9): real-device mobile pass, manual
   screen-reader pass, full Firefox/WebKit suite run, browser-forced garbage/cue/flash scenarios, WAN
   latency test.

## 9. Outstanding risks & limitations

- Local loopback + emulation only for networking; no WAN/interruption-over-real-network data.
- Windows timer quantum means observed tick pacing ~16/s (nominal 20/s); gameplay ~25% slower in wall time on
  this host until verified/bounded on Linux.
- Two Core i3 laptop; performance numbers include clients in-process; not capacity-planning data.
- T-spin scoring is absent by approved scope; line-clear feedback is delayed by design to local engine events
  only (no snapshot-generated duplication).
- Untested browser corners listed in §5; Chromium-only full suite; real-device ergonomics unproven.
- Endurance raw JSON contains the invalid old tick-rate field (report explains; script fixed).

## 10. Phase 8 acceptance criteria status

| Criterion | Status |
|---|---|
| Requirements traceability matrix created and discrepancies identified | ✅ `docs/REQUIREMENTS_TRACEABILITY.md` (partial/out-of-scope items explicit) |
| Cross-module integration audit; duplicated/misleading feedback check | ✅ Findings I1–I10; I1 fixed; I3 verified |
| End-to-end acceptance testing (previously unverified prioritized) | ✅ 33/33 e2e; new countdown/pre-snapshot/axe flows; remaining gaps explicit |
| Test quality audit | ✅ §6 (strengths, weaknesses, fixes; no weakened tests) |
| Performance/stress/endurance (1–50 rooms, 15-min) with measurements | ✅ `PERFORMANCE_REPORT.md`; limits stated; no extrapolation |
| Accessibility audit (axe) + compatibility evaluation | ✅ axe 0 violations; Chromium/Firefox/WebKit smoke; emulation vs real-device distinguished |
| Robustness/release review; Phase 9 prerequisites | ✅ §8 |
| Defect classification & fixes with regression tests | ✅ D1–D6 (High×2 incl. prior cycle, Medium, Low); tests added |
| Docs updated; gates re-run | ✅ three new docs + living docs; final gates below |
| No commit/push/deploy/deploy-system testing | ✅ none performed |

**Final gate status (after D7 sound fix):** `npm run lint` ✅ · `npm run typecheck` ✅ (svelte-check 0/0) ·
`npm test` ✅ **125/125** (12 files) · `npm run test:e2e` ✅ **34/34** (2.3 min) · `npm run build` ✅
(JS 136.91 kB / gzip 46.50; CSS 20.42 kB / gzip 3.95) · `npm audit` ✅ 0 vulnerabilities (prod + full) ·
`npm ls` ✅ no unmet/invalid/missing · `format:check` ✅ · axe ✅ 0 violations · cross-browser smoke ✅ 3/3.

**MVP acceptance recommendation:** accept the MVP at local-verification scope with the documented gaps; do
**not** treat the application as publicly released. Proceed to Phase 9 deployment readiness only after
approval, closing §8 items before any public launch. **Release readiness: not yet recommended for public
deployment.**
