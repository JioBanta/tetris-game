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

## Known Risks & Unresolved Decisions

- Free-tier hosting may sleep when idle (cold starts); provider chosen and
  re-verified in Phase 9 against then-current terms.
- Multiplayer win condition + garbage tuning: Phase 5.
- DAS/ARR implemented in Phase 3 (150ms/33ms; feel tuning may continue in Phase 6).
  Touch/mobile controls: Phase 6 (keyboard play is complete; layout is responsive).
  T-spin scoring: Phase 5.
- Room TTL (15 min) / reconnect grace (30s) chosen; both unit-tested but not yet
  exercised over a real 30s browser disconnect (protocol-level disconnect used).
  Rate limiting / abuse protection for room creation is out of scope until
  deployment hardening (Phase 9) — noted risk.
- Phase 4 matchStart currently leads to a placeholder panel; in-match sync,
  opponent board, garbage, and win conditions are Phase 5.
- Room TTL / disconnect rejoin window: Phase 4.

## Phase 2 — Core Tetris Engine

| Item | Status | Evidence |
|---|---|---|
| Technical decisions (SRS/kicks, buffer board, lock delay, gravity/scoring, DAS/ARR ownership) | implemented | `ARCHITECTURE.md` §7 |
| Engine: pieces, rotation+kicks, collision, gravity, lock delay, line clear, 7-bag, scoring/levels, hold/next/ghost, top-out | implemented | `packages/engine/src/{types,pieces,rng,engine}.ts` (v0.2.0) |
| Deterministic & framework-independent (no DOM/socket/framework imports, no `Math.random`/`Date.now`) | verified | grep over `packages/engine/src`: only a comment mentions DOM/socket; Node import of built `dist/index.js` smoke-tested |
| Unit tests (mechanics, edge cases, determinism) | verified | 37/37 Vitest tests pass (see log) |
| T-spin detection/scoring | deferred | Not in Phase 2 acceptance; planned with Phase 5 competitive tuning — **not claimed** |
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

## Future Phases

| Phase | Status |
|---|---|
| 2 — Core engine | ✅ verified complete 2026-12-14 |
| 3 — Single-player | ✅ verified complete 2026-12-14 |
| 4 — Multiplayer infrastructure | ✅ verified complete 2026-12-14 |
| 4 — Multiplayer infrastructure | not started |
| 5 — Competitive multiplayer | not started |
| 6 — UI/UX refinement | not started |
| 7 — Integration & edge cases | not started |
| 8 — Comprehensive testing | not started |
| 9 — Deployment readiness | not started |
