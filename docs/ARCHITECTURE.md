# Architecture

## 1. Recommended Stack (Phase 1 decision)

| Concern | Choice | Rationale |
|---|---|---|
| Language | TypeScript (strict), all packages | Shared types between client/server; compile-time safety for a deterministic engine. |
| Frontend | Vite + Svelte 5 (`apps/web`) | Compiles to small vanilla JS; fine-grained reactivity for HUD without 60fps re-renders; fast on free static hosting. React rejected: larger bundle + re-render management with no ecosystem benefit here. Vanilla TS rejected: lobby/modal/mobile UI becomes boilerplate. |
| Rendering | Canvas 2D + `requestAnimationFrame`; DOM for menus/HUD (`apps/web`) | 10×20 boards are trivial for Canvas 2D. WebGL rejected (complexity, no benefit). DOM grid rejected for active boards (layout cost per frame). |
| Game loop | Fixed-timestep engine step, decoupled from render rate (engine contract) | Gameplay speed must not depend on display refresh rate. |
| Styling | Plain CSS + custom-property design tokens, component-scoped | Zero runtime dependency; full control of arcade theme. Tailwind deferred unless UI size justifies it. |
| State | Svelte runes for UI state; plain TS objects for engine state | No state library needed at this scale. |
| Realtime | Node + Socket.IO behind a transport interface (`apps/server`) | Rooms/reconnect/fallback out of the box replaces hand-rolled reliability code. Native `ws` remains a swap option behind the same interface. Managed realtime (Ably/Pusher/Firebase) rejected: free-tier caps + vendor lock-in for 2-player rooms. |
| Backend | Single Node/TypeScript service; serves built web assets in production | One free-tier deployable, same-origin sockets, no CORS. |
| Persistence | `localStorage` (high scores); in-memory rooms on server | No database in MVP scope. Revisit (SQLite/Postgres) only if accounts/leaderboards are approved. |
| Shared code | npm workspaces: `packages/engine`, `apps/web`, `apps/server` | Identical pure-TS engine runs in browser and on server. |
| Testing | Vitest (Phase 1); Playwright added in later phases | Shares Vite pipeline; e2e added when gameplay exists to drive. |
| Tooling | ESLint (flat) + Prettier + `tsc --noEmit` / `svelte-check` | Minimal, standard configs. |
| Deployment | Free-tier single web service (provider verified in Phase 9) | Pairs with single-service backend above. |

## 2. System Diagram

```
┌──────────────────┐   browser WebSocket    ┌──────────────────────┐
│  apps/web        │◄──────────────────────►│  apps/server (Node)  │
│  Svelte UI       │     typed messages     │  rooms (in-memory)   │
│  Canvas renderer │                        │  validation + seeds  │
│  packages/engine │                        │  packages/engine     │
└──────────────────┘                        └──────────────────────┘
        ▲ SP: engine local only                  ▲ MP: server authoritative
```

## 3. Multiplayer Model — Authoritative Server (decision)

- **Chosen:** authoritative server. It owns room state, generates piece-sequence
  seeds, validates every action and piece lock, applies garbage, and decides the
  winner. Clients predict locally (immediate move/rotate feedback) and reconcile on
  server events, so input feels instant while results stay trustworthy.
- **Rejected — peer-to-peer/WebRTC:** NAT traversal failures, each client owns its
  board so cheating is trivial, no trusted validator for garbage/win conditions,
  game dies when a peer closes.
- **Rejected — managed realtime services:** connection/message caps on free tiers,
  per-message pricing risk, vendor lock-in; unnecessary for 2-player rooms.
- **Rejected — full lockstep:** synchronized ticks are jitter/latency sensitive and
  complicate prediction; event validation fits Tetris better.
- **Rejected — server broadcasts every cell:** wasteful and laggy; events + seeds
  carry far less data.

### Failure & abuse handling (designed in Phase 1, implemented Phases 4–5/7)

- Rooms have TTLs; empty/stale rooms are reaped.
- Disconnects: bounded rejoin window, then forfeit (exact values Phase 4).
- Invalid, out-of-order, or malformed messages are dropped and logged; they must
  never crash the server process.
- All lengths/values from clients are treated as untrusted input.

## 4. Engine Contract (`packages/engine`)

- Pure TypeScript: no DOM, no sockets, no Svelte, no rendering.
- Deterministic: seeded PRNG injected by caller; no `Date.now()` / `Math.random()`
  inside the engine. Same seed + same inputs ⇒ same result on any machine.
- Fixed-timestep `step(state, inputs, dt)` semantics: the caller decides how often
  to step; the renderer only draws state.
- Reused identically by single-player (local), multiplayer client (prediction),
  and multiplayer server (validation).

## 5. Repository Layout

```
tetris/
  docs/                  this documentation set (source of truth)
  packages/engine/       pure TS game engine (shell in Phase 1)
  apps/web/              Vite + Svelte 5 shell app
  apps/server/           Node server shell (health endpoint + static stub in Phase 1)
  package.json           workspace root scripts: dev/build/lint/format/typecheck/test
```

Phase 1 contains **no gameplay and no multiplayer room logic** — shells, tooling,
and a smoke test only.

## 7. Engine Decisions (Phase 2, implemented in `packages/engine`)

Files: `types.ts` (state/geometry), `pieces.ts` (shapes, SRS rotations/kicks),
`rng.ts` (mulberry32 + 7-bag), `engine.ts` (rules), `index.ts` (barrel).

- **Board:** 10 × 20 visible cells plus a 4-row hidden buffer (24 internal rows).
  Game over on spawn collision, or on "lock out" (entire piece locked in buffer).
- **Rotation:** SRS rotation states generated from spawn shapes; full SRS wall-kick
  tables for JLSTZ and I. O uses a 2×2 box — rotating O is a no-op.
- **Gravity:** guideline ms-per-row curve by level (1000ms at L1 → 10ms at L20,
  geometric beyond). Level = `floor(lines/10) + 1`. Soft drop = gravity interval / 20.
- **Lock delay:** 500ms grounded; successful grounded move/rotate resets it, max
  15 resets per piece (prevents infinite stall, allows floor play).
- **Scoring (guideline):** lines `[0,100,300,500,800] × level` (level before the
  clear); soft drop 1/cell; hard drop 2/cell; combo bonus `50 × (streak−1) × level`;
  back-to-back "difficult" clears (Tetris or T-spin) get 1.5 times the points.
- **T-spins (post-MVP, approved 2026-12-26):** three-corner rule; the T's last
  successful movement must be a rotation. Full when both corners beside the point are
  blocked or the fifth wall kick was used, otherwise mini. Points times level: full
  400/800/1200/1600, mini 100/200/400 for 0-3 lines. A spin that clears nothing neither
  builds nor breaks back-to-back. Multiplayer attack: full single/double/triple send
  2/4/6 rows, mini double 1, mini single 0, plus the existing combo and B2B bonuses.
- **Handling:** DAS/ARR are client-only. Soft drop speed lives in `GameState`; in
  multiplayer the client sends `mp:handling` and the server accepts only offered values.
- **Input model:** the engine exposes discrete actions (`moveLeft`, `rotateCw`,
  `hardDrop`, `hold`, `softDropOn/Off`, …). DAS/ARR key-repeat belongs to the Phase 3
  input layer (recommended defaults there: DAS 150ms, ARR ~33ms), keeping the engine
  frame- and device-independent. `update(state, dtMs)` ignores invalid deltas.
- **State & events:** `GameState` is plain serializable data (RNG state included);
  functions mutate the passed state and return `GameEvent[]`
  (spawn/lock/lineClear/levelUp/hardDrop/hold/gameOver) for animation/sound/networking.
  Hold, next queue (≥7), and ghost-Y are engine responsibilities reused by all modes.

## 8. Frontend Game Decisions (Phase 3, implemented in `apps/web`)

- **`game/session.ts` — `GameSession`** (DOM-free, unit-tested): owns the engine
  `GameState`, phase (`idle/playing/paused/gameover`), elapsed timer, and all input
  timing. The Svelte shell only feeds it rAF timestamps/key events and renders state.
- **Input:** DAS **150ms**, ARR **33ms**; immediate first step on press; opposite
  direction takes over immediately, releasing falls back to the still-held direction;
  OS key-repeat ignored. Keys: ←/→ move, ↑/X rotate CW, Z rotate CCW, ↓ soft drop,
  Space hard drop (start on idle/game-over), C/Shift hold, P/Esc pause, R restart, Enter start/resume.
- **Loop & lifecycle:** one rAF loop for the component lifetime, cancelled on unmount
  with all listeners removed. Any single frame delta is clamped to **100ms**; pausing
  restarts the clock so paused time never becomes gravity. Window blur or tab-hidden
  auto-pauses **and clears held keys/soft-drop** (no stuck inputs after refocus).
  Restart creates a fresh engine state and clears input — repeated restarts cannot
  accumulate loops or listeners (single loop, no per-restart subscriptions).
- **Rendering:** Canvas 2D (`game/render.ts`) draws settled cells, ghost outline, and
  active piece from engine state each frame; hold/next are Canvas previews of engine
  queue data (next shows 5). No game rules are duplicated in the frontend.
- **Scores:** top-10 in `localStorage` under `tetris.highscores.v1`
  (`game/storage.ts`), defensively parsed (corrupt data ⇒ empty table, never throws);
  saved exactly once per game-over via the session callback. Run seeds are random
  per restart (presentation-layer concern; engine determinism is unaffected).
- **Responsive:** board-first layout on narrow viewports (panels below), board sized
  against viewport height so the play field fits without scrolling; touch controls
  shipped in Phase 6 (see §12).

## 10. Multiplayer Infrastructure Decisions (Phase 4, implemented)

Shared wire contract lives in **`packages/protocol`** (event maps, payloads, limits,
error codes) so web and server cannot drift. Server splits into pure rules
(`rooms.ts` — injectable clock, no socket imports), transport adapter (`mp.ts` —
Socket.IO only, all actions validated against the caller's own seat), and app
factory (`app.ts` — HTTP + static + Socket.IO, used by both `index.ts` and tests).

- **Private rooms, 2 seats.** 6-char Crockford-style base32 codes (no I/L/O/U),
  case-insensitive, validated server-side. Share link = `/?room=CODE`; joining
  needs no account. Room codes are short by design (private-match convenience,
  not a security boundary).
- **Identity & recovery.** Guests get a server-generated `playerId` + secret
  `token` in the create/join ack; the client stores them in `sessionStorage`
  (per-tab) and resumes via `mp:resume` after a reload or socket reconnect.
  Tokens are never broadcast; room snapshots expose only id/host/ready/connected.
- **Reconnect window: 30s.** A dropped socket keeps its seat (marked
  disconnected, ready reset) for 30s; resume reattaches it. After the window the
  sweeper forfeits the seat. Duplicate live resume (same token, new socket)
  takes over the seat and force-disconnects the older socket.
- **Room TTL: 15 min idle**, swept every 5s (`SWEEP_INTERVAL_MS` overridable).
  Empty rooms close immediately. `mp:roomClosed` notifies remaining clients.
- **Host = first seated player; migration automatic** — when the host leaves or
  is forfeited, the next player becomes host (snapshot `host` flag).
- **Ready/start.** Both seats filled + connected + ready ⇒ room phase `playing`
  and `mp:matchStart {seed, startedAt}` broadcast to both. Ready resets on
  disconnect so a match can never start with an absent player. Joins after start
  → `ROOM_STARTED`. Phase 4 stops at the start signal; board sync/garbage/win
  conditions are Phase 5.
- **Validation.** All mutations are acks returning `ok`/`error` with codes
  `BAD_REQUEST | ROOM_NOT_FOUND | ROOM_FULL | ROOM_STARTED | INVALID_SESSION |
  NOT_IN_ROOM`. Outsiders cannot ready/leave; sockets can only act on their own
  seat. Creating/joining/resuming while seated leaves the prior room first.
- **Single-player isolation.** Multiplayer is a separate tab/view; SP input
  handlers are disabled outside SP mode, so the existing experience is unchanged
  (verified by e2e). Dev/test backend port is configurable (`PORT`,
  `MP_SERVER_PORT` through the Vite proxy) to avoid host port collisions.

## 11. Competitive Gameplay Decisions (Phase 5, implemented)

- **Authoritative simulation**: server `Match` (`apps/server/src/match.ts`) owns both
  engine `GameState`s and advances fixed 50ms ticks (20Hz). Clients predict locally
  (`apps/web/src/mp/match.ts`): inputs apply immediately, then each 10Hz snapshot
  replaces state and replays unacknowledged inputs (`seq > lastInputSeq`). Clients
  never report scores, boards, garbage, or results; those come only from server
  snapshots/`mp:matchEnd`.
- **Input integrity**: `mp:input {seq, action}` is fire-and-forget; the server
  accepts strictly increasing positive integer `seq` per player and a fixed action
  whitelist. Duplicates, stale sequences, malformed payloads, non-seated senders,
  pre-start and post-end inputs are ignored (no throw, no state change). Flood guard:
  120 inputs/rolling second per player. Soft-drop on/off and DAS/ARR repeats are
  ordinary sequenced actions.
- **Garbage rules**: line clears send `[0,0,1,2,4]` rows for 1–4 lines, `+min(streak−1,3)`
  combo bonus, `+1` for a back-to-back Tetris (from the engine's own events/state).
  Outgoing attacks cancel your pending incoming garbage 1:1 first; the remainder
  queues on the opponent (cap 8 rows). Incoming garbage is flushed into the player's
  engine queue right after their next lock — **after** that lock's own clears have
  been cancelled — and lands on the lock after that, so it never bisects a piece.
  Hole columns come from a per-match seeded LCG (deterministic server-side). The
  engine owns insertion/cancellation/overflow (`queueGarbage`, `cancelQueuedGarbage`;
  at lock time the engine inserts whatever is already queued, after line clears and
  before the next spawn; overflow above the buffer = top-out). Because the server
  only flushes its Match queue *after* a lock completes, an attack never resolves on
  the piece that is locking — exact timing in the garbage rules bullet above.
- **Win conditions**: first top-out (spawn collision, lock-out, or garbage overflow)
  loses; both in the same tick = draw. Forfeit: leaving mid-match, or a disconnected
  seat past the 30s grace sweep, awards the opponent the win (`reason:'forfeit'`).
  Leaving after the match ended is a normal leave.
- **Match lifecycle**: both ready → `matchStart {seed, startAt, countdownMs}` →
  countdown (default 3000ms, `MATCH_COUNTDOWN_MS` override) → ticks + snapshots →
  `matchEnd {winnerId, reason, stats}` → room phase `matchEnd`. Both players request
  `mp:rematch` → new seed, fresh countdown, new `Match`. Joins remain rejected
  outside `lobby`. Mid-match resume replays `matchStart` + current snapshot (+
  `matchEnd` if finished); a resumed socket rejoins live play.
- **Client UI**: `MatchView` mirrors controller state into reactive `$state`
  (`$state.raw` for snapshot objects to avoid proxy identity mismatches), renders
  own board via the shared renderer and the opponent's compact board via
  `drawMiniBoard`, shows YOU/OPPONENT stats, incoming-garbage counter, countdown
  overlay, and VICTORY/DEFEAT/DRAW overlay with REMATCH/FORFEIT in the CGA cabinet
  style. No pause in online play (competitive). Snapshots carry `activeType` for
  colored opponent pieces.
- **Cleanup/isolation**: per-room match timers are disposed on room close, rematch,
  leave, and app close (`disposeAll`); match objects are keyed by room code and
  inputs resolve the caller's seat first, so rooms/matches cannot cross-talk.
- **Scalability note**: JSON snapshots (~2–4 KB) per player at 10Hz are trivial for
  1v1 rooms on one Node process; tick processing is O(2 boards × 10×24 cells).

## 12. Phase 6 Decisions (Integration, Reliability, Mobile, Performance)

- **T-spin scope resolved**: not in the approved MVP at the time. Added later with
  explicit approval (see the rules section); earlier deferral notes are historical.
- **Garbage timing clarified** (§7/§11): one engine insert point (lock step, after
  clears, before spawn); server Match queue flushes only after a lock, so attacks
  sent before lock N can be cancelled by N's clears, are flushed after N, and are
  inserted at lock N+1. Docs and code now describe the same sequence.
- **Shared DAS/ARR**: `apps/web/src/game/keyRepeat.ts` (`KeyRepeat`) owns held-direction
  timing; `GameSession` and `MatchController` both delegate to it (no duplicated
  timing policy). `pointerKeys.ts` maps touch pointer ids → key codes (multi-touch,
  one key per pointer, idempotent release).
- **Touch controls**: `components/TouchControls.svelte` renders a CGA deck (move ◀ ▶,
  rotate ↺ ↻, soft ▼, DROP, HOLD) shown via `(pointer: coarse), (hover: none)` in both
  single-player (while playing) and multiplayer (live, not ended). Buttons emit the
  same key codes as the keyboard (so menus/resume/repeat logic is identical), use
  pointer events + `setPointerCapture` + `pointercancel`/`lostpointercapture` and
  window-blur `releaseAll` (no stuck keys), `touch-action: none` (no scroll/zoom),
  and keys shrink-to-fit so 7 keys fit 412px without overflow. Keyboard layout is
  untouched (deck hidden on fine pointers).
- **Reconnect/reliability hardening** (integration review fixes): the web client
  now auto-resumes the stored session after a socket reconnect (bounded retries on
  transient failures, clears on definitive errors) and ack calls time out after 8s;
  `MatchController` syncs its input sequence from `snapshot.self.lastInputSeq` (fixes
  inputs being ignored after reload/resume), ignores stale snapshots (tick guard),
  and exposes `resendPending` for unacknowledged local inputs (called on reconnect);
  Lobby `onMatchStart` is idempotent by match key (`seed:startAt`) so replayed starts
  cannot wipe live predictive state. Server seat-hold window is configurable via
  `RECONNECT_GRACE_MS` (default 30s; e2e uses 6s + 400ms sweep) — behavior unchanged
  in production defaults.
- **Reconciliation strategy** kept (authoritative snapshots + action-replay pending
  inputs); no architectural change was needed for the MVP — verified by a
  deterministic simulated-latency/jitter model plus browser offline/refresh tests.
- **Measurement tooling**: `scripts/measure-server.mjs` (engine/Match micro-bench,
  snapshot size, concurrent-room stress, cleanup) and `scripts/measure-browser.mjs`
  (frame cadence, JS heap across restarts/mode switches). Results recorded in
  `PROGRESS.md`; environment: Windows, Intel i3-1115G4 (2C/4T), 15.8 GB RAM,
  Node 24.22.1, Chromium 160.0.8195.19 headless.

## 13. UI/UX Refinement Decisions (Phase 7, implemented)

- **Presentation-only feedback**: engine/server/protocol/game rules were not
  changed. `GameSession.drainEvents()` and `MatchController.drainEvents()` expose
  local events (key/action + tick-derived for SP; locally predicted for MP — never
  snapshot replay). `apps/web/src/game/feedback.ts` maps events to cue text
  (`SINGLE/DOUBLE/TRIPLE/TETRIS +points`, `B2B`, `· COMBO +n`, `LEVEL n`) with a
  small timestamped `FeedbackQueue` (TTL 1200ms, max 3). `App.svelte` and
  `MatchView.svelte` render cues in a pointer-events-none layer above the canvas
  and below overlays, plus a short line/tetris bezel flash, using `$state.raw`
  mirrors to avoid proxy-identity churn. Under `prefers-reduced-motion` cues show
  statically and flashes are hidden.
- **Sound**: `apps/web/src/game/sound.ts` — Web Audio oscillator blips (drop,
  clear, tetris, level, game over, win/lose/draw, garbage). No assets, no network.
  Mute persists in `localStorage` (`tetris.sfx.v1`, default on) via the marquee
  `SFX ON/OFF` toggle (`aria-pressed`); every audio call is failure-swallowed and
  the context is created lazily on first gesture. Sound is presentation-only and
  never blocks simulation/multiplayer sync.
- **Multiplayer indicators**: `MatchView` shows an `INCOMING ×N` banner (with a
  low buzz on increase) while `me.incomingGarbage > 0`, and an
  `OPPONENT RECONNECTING…` banner while the room snapshot reports the opponent
  disconnected (grace window) or missing (handled with the rematch-disabled note
  and a periodic alert). Result stinger plays once per finish.
- **Audit-driven bug fix (real defect)**: a match that ended before the first
  snapshot reached a client (e.g., forfeit during countdown) rendered DEFEAT for
  the winner because result identity compared against snapshot-derived `me`.
  `MatchController.myId` (immutable) is now used for VICTORY/DEFEAT, with final
  scores falling back to `matchEnd.stats`. Deterministic regression e2e added.
- **Layout/visual refinements**: MP match grid centered (`max-width: 780px`) with
  opponent mini-board capped at `min(260px, 30dvh)` so the rail + FORFEIT stay
  above the fold; touch deck rebuilt as a 2-row grid (HOLD spans two columns,
  rotate keys top-right, ◀ ▶ ▼ DROP bottom row → ~90px keys on 412px); compact
  mobile HOLD preview (110px); mobile layout media query also triggers on
  `(pointer: coarse)`; idle board renders an empty preview (no pre-spawned piece).
- **Copy/a11y**: keyboard-control hint on idle overlay (hidden on coarse pointers)
  with a touch hint replacing it; "P or Enter to resume" on pause; game-over run
  summary (`LINES · LEVEL · TIME`); overlay/result containers `role="status"`;
  lobby status `aria-live="polite"`; mode tabs `aria-pressed`; focus-visible
  outlines and existing labelled controls preserved; touch keys remain ≥58px tall.
- **Not changed (deliberately)**: restart/forfeit/leave remain single-action
  explicit buttons because existing approval + e2e flows depend on immediate
  actions; a destructive-action confirmation would change approved behavior.
- **Audit tooling**: `scripts/audit-screens.mjs <outDir>` captures 11 state
  screenshots (desktop idle/playing/paused/game-over; MP join/lobby/countdown/
  match/result; mobile portrait/landscape) and reports page errors.

## 9. Known Limitations

- Free-tier services may sleep when idle (cold starts) — accepted for MVP,
  provider re-verified in Phase 9.
- Single-player high scores in `localStorage` are inherently client-trusted.

## 14. Audio Architecture (refinement)

Presentation-only, zero assets. `game/audio.ts` owns the shared AudioContext, persisted settings
(`tetris.audio.v2`: master/music/sfx 0�1, adaptive) and graph `sfxBus, musicBus -> masterGain ->
destination`. `game/sound.ts`: 19 synthesized SFX (soft triangle/sine + deterministic noise transients,
peaks =0.5, short envelopes, per-sound cooldowns, hardDrop?lock 55 ms dedupe, `renderSfx` reusable,
`playSoundAt(name, now)` deterministic for tests). `game/music.ts`: original 16-bar adaptive
chiptune-synthwave loop (Am�F�C�G / Am�F�Em�G, ~111 BPM, bass/pad/drums/lead/danger layer GainNodes on
the music bus, crossfaded with setTargetAtTime; pure `layerTargets(scene, danger, adaptive)`); scenes are
driven by App (solo/menu + stack-height danger), MultiplayerLobby (lobby/menu) and MatchView
(versus/danger). Action feedback uses presentation hooks `GameSession.onAction`/`MatchController.onAction`
plus predicted `drainEvents()`; snapshot reconciliation never triggers sound. Full design + candidate
track/licensing evaluation: `docs/AUDIO_DESIGN.md`.
