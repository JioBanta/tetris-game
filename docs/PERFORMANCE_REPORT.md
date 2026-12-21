# Performance, Stress & Endurance Report (Phase 8)

All numbers below are **actual local measurements** taken on the final Phase 8 code. They are not capacity
planning data and must not be extrapolated to production loads.

## Environment

| Item | Value |
|---|---|
| Machine | Windows, Intel Core i3-1115G4 (2 cores / 4 threads), 15.8 GB RAM |
| Runtime | Node v24.22.1, npm 11.19.1 |
| Browsers | Chromium 160.0.8195.19 (playwright, headless), Firefox 162.0, WebKit 27.2 |
| Network | Loopback only (`localhost`); no real WAN/latency testing |
| Tooling | `scripts/measure-server.mjs`, `measure-browser.mjs`, `scale-stress.mjs`, `endurance.mjs`, `cross-browser-smoke.mjs` |

**Key environment limitation:** on this Windows host, Node/libuv timer granularity (~15.6 ms) quantizes a
requested 50 ms `setInterval` to ~62.5 ms. All match runs therefore tick at **≈16 ticks/s per room** in
wall-clock time instead of the nominal 20/s (matching the event-loop delay histogram baseline mean of
~15.6 ms). Simulation content per tick is unchanged and deterministic (fixed 50 ms engine step), so on
Windows gravity/lock delays play ~25% slower in real time than the engine table. This must be re-measured
on the Phase 9 Linux host; no code workaround was introduced (avoiding speculative optimization).

## 1. Micro-benchmarks (Node, in-process)

| Metric | Result |
|---|---|
| `engine.applyAction` | 0.64 µs/op (100,000 ops) |
| `Match.tick` (both players, 50 ms step) | 0.003 ms/tick avg (5,000 ticks) |
| Representative `MatchSnapshot` JSON | 2,497 B (≈24.4 KB/s per player at 10 Hz nominal) |
| Snapshot avg in stress/endurance (progressed boards) | ≈2,695 B |

## 2. Room-scaling stress (`scripts/scale-stress.mjs`)

Method: for each room count a fresh server, 2 WebSocket clients per room, both ready, active matches for 8 s.
Inputs are move/rotate/hold actions only (no hard drops/soft drop) at ~1/140 ms per player so matches stay
active rather than topping out. Server **and all clients run in one Node process** (conservative overcount
for server CPU share; cross-process behaviour differs). Event-loop delay via `monitorEventLoopDelay`
(10 ms resolution); tick cadence from authoritative `Match.tickCount` deltas.

| Rooms / players | Ticks/room/s | Inputs/s | Snapshots/s | Avg snapshot | Snapshot KB/s | CPU (% of 1 core, whole proc) | Event-loop delay mean/p99/max ms | RSS MB | Client errors | Rooms/matches left |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 / 2 | 16.00 | 14 | 16 | 2,698 B | 42 | 6.8% | 15.63 / 17.60 / 20.04 | 62.7 | 0 | 0 / 0 |
| 5 / 10 | 16.12 | 68 | 80 | 2,694 B | 211 | 5.8% | 15.63 / 19.84 / 24.22 | 67.4 | 0 | 0 / 0 |
| 10 / 20 | 16.12 | 135 | 160 | 2,696 B | 422 | 1.4% | 15.60 / 19.91 / 20.77 | 72.1 | 0 | 0 / 0 |
| 25 / 50 | 16.24 | 338 | 409 | 2,694 B | 1,077 | 5.7% | 15.89 / 23.90 / 25.54 | 80.9 | 0 | 0 / 0 |
| 50 / 100 | 16.23 | 674 | 812 | 2,695 B | 2,137 | 16.8% | 17.18 / 26.48 / 27.90 | 98.8 | 0 | 0 / 0 |

Observations: tick cadence is flat across room counts (≈16.1–16.2/s, matching the Windows timer quantum);
snapshot bandwidth/s and RSS scale linearly; event-loop p99 stays ≤27 ms even at 50 rooms/100 sockets;
all runs cleaned up to 0 rooms / 0 matches with zero client errors. CPU at small room counts is noisy
(2-core host with OS background; readings include all client sockets in the same process).

## 3. 15-minute endurance (`scripts/endurance.mjs 15`)

Workload: **10 rooms (20 sockets) continuously playing and auto-rematching** (realistic inputs incl. hard
drops every ~23rd action) **plus** a headless Chromium single-player loop in the same run: random keys every
0.5 s, mode switches (SOLO→2P→SOLO) + restart every 45 s, per-minute rAF/heap sampling.
All server + socket clients + Playwright driver share one Node process; browser runs as a separate Chromium
process. Wall time: 15 minutes.

Totals: **463 matches ended**, **≈453 rematches** (matchesEnded + active − initial), **127,122 inputs sent**,
**143,122 snapshots received** (~371,439 KB JSON total), **0 client errors**, **0 page errors**, cleanup
**roomsLeft 0 / matchesLeft 0**, process exited naturally (no lingering timers).

| Sample | Active matches | Snapshots/s | Snapshot KB/s | Inputs/s | CPU (% 1 core, whole proc) | EL delay mean/p99/max ms | RSS MB | SP frames avg/p95/max ms | SP heap KB |
|---|---|---|---|---|---|---|---|---|---|
| min 1 | 10 | 160 | 416 | 142 | 5.6% | 15.56 / 17.89 / 23.10 | 129.8 | 16.67 / 16.8 / 16.8 | 2,640 |
| min 8 | 10 | 159 | 413 | 141 | 4.6% | 15.58 / 17.32 / 25.87 | 116.2 | 16.67 / 16.8 / 16.8 | 2,988 |
| min 15 | 10 | 158 | 411 | 141 | 3.7% | 15.57 / 17.19 / 21.14 | 100.3 | 16.67 / 16.8 / 16.8 | 3,148 |

Across all 15 minutes: every sample had 10 active matches and steady ~158–160 snapshots/s (≈16 ticks/s per
room derived from the 10 Hz nominal snapshot cadence: 2 players × snapshot every 2 ticks ⇒ ~1 snapshot per
tick per room — consistent with the scaling run); snapshot bandwidth ~411–416 KB/s; input processing
~141–142 inputs/s with 0 errors; CPU 3.7–5.6% of one core averaged over the whole Node process; RSS started
at 129.8 MB and settled at 100–116 MB with **no upward trend**; event-loop p99 17.2–17.9 ms with max spikes
21–26 ms (baseline mean ~15.6 ms = Windows quantum); single-player browser ran at a constant **60 fps**
(avg 16.67 ms, p95 16.7–16.8 ms, max 16.8 ms in every minute) through ~20 mode switches/restarts; JS heap
2,640 → 3,148 KB over 15 min after per-minute forced GC (bounded; repeated mode switches and restarts show
no runaway growth).

**Tooling caveat (fixed in script):** the script's direct per-minute tick-sum metric was invalid across
rematches (a rematch replaces the `Match` instance and resets `tickCount`), producing impossible negative
deltas. The script now derives cadence from the steady snapshot rate; the raw `endurance.json` artifact
retains the old invalid field — ignore `tickRateAllRoomsPerSec`. This was a measurement-tool defect, not an
application defect (matches/rematches and cleanup behaved correctly: 463 ended, 10 active at every sample).

## 4. Browser interaction measurements

| Metric | Value | Source |
|---|---|---|
| Frame cadence (1440×900, active input, Phase 7 code) | 121 frames / 2 s: avg 16.61 ms, p95 16.7, max 16.8 (60 fps) | `measure-browser.mjs` |
| JS heap after 20 restarts + 4 mode switches | 2,468 → 2,806 KB (post-GC), idle 2,799 KB | `measure-browser.mjs` |
| Mobile (Pixel 7 emulation) layout | No horizontal overflow portrait/landscape; touch deck 2-row grid, keys ≥58 px tall / ~90 px wide; no scroll on held touches | `e2e/mobile.spec.ts` |
| Build output | JS 136.91 kB (gzip 46.50 kB), CSS 20.42 kB (gzip 3.95 kB) | `npm run build` |
| Snapshot memory/network per player | ≈2.7 KB per snapshot at 10 Hz nominal ⇒ ≈27 KB/s down per player (+ ≈1.4 inputs/s upstream per player at 140 ms cadence) | stress/endurance |

## 5. Limitations & interpretation

- Loopback only; **no real WAN latency/loss/interruption** was measured (latency/jitter verified by a
  deterministic simulated-transport unit model, browser offline emulation, and local reconnect tests).
- Server and clients share one process in the scaling/endurance scripts; CPU numbers include client sockets
  (and the Playwright driver during endurance) and are not a server-only benchmark.
- 2-core laptop; Windows timer quantum dominates tick pacing (~16/s observed vs 20/s nominal). Re-measure on
  the Phase 9 Linux deployment host before making any capacity or pacing claims.
- 15-minute endurance ran concurrently with light documentation I/O only; no other heavy workloads.
- Accessibility/perf were measured in Chromium; Firefox/WebKit got a functional smoke only (see
  `FINAL_ACCEPTANCE_REPORT.md`).
- No production capacity claims: 50 rooms/100 sockets in one Node process is a local observation, not a
  supported maximum.
