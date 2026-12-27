# Tetris

A modern Tetris game with single-player and real-time 2-player multiplayer, built as a TypeScript npm-workspaces monorepo. The server is authoritative in multiplayer: it owns rooms, seeds, validation, garbage, and win conditions, while clients predict locally for instant input feel.

## Features

- **Solo modes** — endless Marathon, 40-line Sprint (fastest time) and two-minute Ultra (highest score), each with its own local records.
- **Single-player** — guideline-style play with hold, next queue, ghost piece, lock delay, combos, back-to-back Tetris scoring, levels, and local high scores (`localStorage`).
- **Multiplayer (2 players)** — create/join rooms by code, ready-up countdown, server-seeded matches, garbage attacks, rematch voting, reconnect grace with seat resume, and forfeit on timeout/leave.
- **T-spins and handling** - rotate a T into a tight slot for bonus points and stronger 2P attacks; adjust slide delay, slide speed and soft drop under CONTROLS. Music is on by default.
- **Deterministic engine** — seeded 7-bag randomizer; same seed + same inputs produce the same game on any machine. The identical pure-TypeScript engine runs in the browser and on the server.
- **Controls** — keyboard (←/→ move, ↑/X rotate CW, Z rotate CCW, ↓ soft drop, Space hard drop, C hold, P/Esc pause, R restart) with DAS/ARR key repeat, plus on-screen touch controls on touch devices.
- **Presentation** — Canvas 2D board rendering, DOM menus/HUD, sound effects, and adaptive music (mutable, persisted locally).

## Tech stack

| Layer       | Choice                                                                            |
| ----------- | --------------------------------------------------------------------------------- |
| Language    | TypeScript (strict) everywhere                                                    |
| Frontend    | Vite + Svelte 5, Canvas 2D + `requestAnimationFrame`                              |
| Backend     | Node.js + Socket.IO (single service; also serves the built web app in production) |
| Shared code | npm workspaces: `packages/engine`, `packages/protocol`, `apps/web`, `apps/server` |
| Testing     | Vitest (unit) + Playwright (e2e)                                                  |
| Tooling     | ESLint (flat) + Prettier + `svelte-check` / `tsc`                                 |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for design decisions and rationale.

## Prerequisites

- Node.js 22 LTS recommended (20+ works)
- npm (lockfile is committed — use `npm ci` for reproducible installs)

## Quick start (development)

Single-player only needs the web app; multiplayer also needs the server. Run both in separate terminals:

```bash
npm ci

# Terminal 1 — backend (builds engine + protocol, then watch mode on :3000)
npm run dev:server

# Terminal 2 — frontend (Vite dev server on http://localhost:5173)
npm run dev
```

Open http://localhost:5173. In development, Vite proxies `/socket.io` and `/healthz` to the backend (port from `MP_SERVER_PORT`, default `3000` — see `apps/web/vite.config.ts`).

## Production

The backend serves the built frontend, the `/healthz` endpoint, and Socket.IO from a single port — one deployable, same-origin sockets, no CORS setup needed:

```bash
npm ci
npm run build                    # engine → protocol → web → server, in order
npm run start -w @tetris/server  # http://localhost:3000
```

Verify with `curl http://localhost:3000/healthz` → `{"ok":true,"engineVersion":"...","protocolVersion":"..."}`.

## Scripts

Run from the repo root:

| Command                                   | What it does                                                    |
| ----------------------------------------- | --------------------------------------------------------------- |
| `npm run dev`                             | Start the web app (Vite dev server)                             |
| `npm run dev:server`                      | Build engine/protocol, then run the server in watch mode        |
| `npm run build`                           | Build engine, protocol, web, and server (in that order)         |
| `npm run start -w @tetris/server`         | Run the production server (`node apps/server/dist/index.js`)    |
| `npm run typecheck`                       | Type-check all workspaces                                       |
| `npm run lint`                            | ESLint over the repo                                            |
| `npm run format` / `npm run format:check` | Prettier write / check                                          |
| `npm test`                                | Unit tests (Vitest)                                             |
| `npm run test:e2e`                        | End-to-end tests (Playwright; boots server + web automatically) |

There is intentionally no root `start` script — start the server workspace as above.

## Environment variables

Backend (read at startup; all optional except where noted):

| Variable             | Default | Used in                    | Notes                                                        |
| -------------------- | ------- | -------------------------- | ------------------------------------------------------------ |
| `PORT`               | `3000`  | `apps/server/src/index.ts` | Hosting platforms inject this — don't hardcode in production |
| `MATCH_COUNTDOWN_MS` | `3000`  | `apps/server/src/mp.ts`    | Countdown before a match starts                              |
| `RECONNECT_GRACE_MS` | `30000` | `apps/server/src/mp.ts`    | How long a disconnected seat is held before forfeit          |
| `SWEEP_INTERVAL_MS`  | `5000`  | `apps/server/src/index.ts` | Room reaping interval                                        |
| `NODE_ENV`           | —       | convention                 | Set to `production` when deploying                           |

Frontend: `VITE_SERVER_URL` (optional, read at **build** time) is the backend's URL when the web app is hosted separately; leave it unset for same-origin. `MP_SERVER_PORT` exists only for the Vite dev proxy.

## Deployment

Recommended: **one web service** (Render, Railway, Fly.io, or a VPS/Docker host with WebSocket support):

- **Root directory:** repo root (npm workspaces require it)
- **Build command:** `npm ci && npm run build`
- **Start command:** `npm run start -w @tetris/server`
- **Env:** `NODE_ENV=production` only — `PORT` is provided by the platform
- **Health check:** `/healthz`

Important: rooms and matches are held **in memory only** (no database). Run **exactly one instance** — multiple replicas can't see each other's rooms, and restarts clear active games.

### Hiding cold starts (Render free tier)

A sleeping web service cannot serve its own loading screen, so host the page separately:

1. Keep the web service above as the backend.
2. Add a Render **Static Site** from the same repo:
   - **Build command:** `npm ci && npm run build -w @tetris/web`
   - **Publish directory:** `apps/web/dist`
   - **Env:** `VITE_SERVER_URL=https://<your-backend>.onrender.com`
3. Share the Static Site URL with players.

The page then loads immediately and shows a "waking the blocks" screen until `/ready` answers, with solo play available in the meantime. Deploy the backend no later than the page, so `/ready` exists with the CORS header the page needs.

The page asks for `/ready`, not `/healthz`, on purpose: EasyPrivacy (used by Brave Shields and other blockers) refuses `onrender.com/health*` requests from another site. Keep `/healthz` for Render's own health check.

## Project structure

```
tetris/
├── apps/
│   ├── web/        Vite + Svelte 5 app (single-player, multiplayer client, touch controls)
│   └── server/     Node + Socket.IO server (rooms, authoritative matches, static hosting)
├── packages/
│   ├── engine/     Pure TypeScript deterministic Tetris engine (SRS, 7-bag, scoring)
│   └── protocol/   Shared wire types/constants between client and server
├── docs/           Architecture, plans, reports (design source of truth)
├── e2e/            Playwright end-to-end tests
└── scripts/        Load / endurance / audit helper scripts
```

## Testing

```bash
npm test            # Vitest unit tests (engine, rooms, matches, client logic)
npm run test:e2e    # Playwright — starts the server on :3900 and web on :5173 itself
```

## Notes & limitations

- No accounts or database: high scores are per-browser (`localStorage`); multiplayer rooms are ephemeral and in-memory.
- Multiplayer is 2-player rooms with an authoritative server; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §3 for the model and rejected alternatives.
