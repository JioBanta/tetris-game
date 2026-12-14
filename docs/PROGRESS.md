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

## Known Risks & Unresolved Decisions

- Free-tier hosting may sleep when idle (cold starts); provider chosen and
  re-verified in Phase 9 against then-current terms.
- Multiplayer win condition + garbage tuning: Phase 5.
- DAS/ARR ownership decided (Phase 3 input layer; defaults 150ms/~33ms to confirm there).
  Mobile control scheme: Phase 6. T-spin scoring: Phase 5.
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

## Future Phases

| Phase | Status |
|---|---|
| 2 — Core engine | ✅ verified complete 2026-12-14 |
| 3 — Single-player | not started |
| 4 — Multiplayer infrastructure | not started |
| 5 — Competitive multiplayer | not started |
| 6 — UI/UX refinement | not started |
| 7 — Integration & edge cases | not started |
| 8 — Comprehensive testing | not started |
| 9 — Deployment readiness | not started |
