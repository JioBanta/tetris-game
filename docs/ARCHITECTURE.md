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
  back-to-back Tetris clears ×1.5. **T-spin detection/scoring is deferred** (Phase 5
  competitive tuning) and is not claimed in Phase 2.
- **Input model:** the engine exposes discrete actions (`moveLeft`, `rotateCw`,
  `hardDrop`, `hold`, `softDropOn/Off`, …). DAS/ARR key-repeat belongs to the Phase 3
  input layer (recommended defaults there: DAS 150ms, ARR ~33ms), keeping the engine
  frame- and device-independent. `update(state, dtMs)` ignores invalid deltas.
- **State & events:** `GameState` is plain serializable data (RNG state included);
  functions mutate the passed state and return `GameEvent[]`
  (spawn/lock/lineClear/levelUp/hardDrop/hold/gameOver) for animation/sound/networking.
  Hold, next queue (≥7), and ghost-Y are engine responsibilities reused by all modes.

## 6. Known Limitations

- Free-tier services may sleep when idle (cold starts) — accepted for MVP,
  provider re-verified in Phase 9.
- Single-player high scores in `localStorage` are inherently client-trusted.
