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

## 6. Known Limitations

- Free-tier services may sleep when idle (cold starts) — accepted for MVP,
  provider re-verified in Phase 9.
- Single-player high scores in `localStorage` are inherently client-trusted.
