# Project Specification — Browser Tetris (Single-Player + 2-Player Multiplayer)

> Source of truth for product scope. See `ARCHITECTURE.md` for technical decisions,
> `IMPLEMENTATION_PLAN.md` for phased delivery, `TESTING_STRATEGY.md` for verification rules.

## 1. Vision

A modern, browser-based Tetris game supporting classic single-player gameplay and
real-time, room-based two-player competitive multiplayer. No accounts for multiplayer;
a private room is joined via a shareable link or unique room code.

## 2. Single-Player Mode

- Standard seven tetromino shapes (I, O, T, S, Z, J, L) using a 7-bag randomizer.
- Movement, rotation (with wall kicks), soft drop, hard drop.
- Collision detection, locking, line clearing.
- Scoring, levels, and increasing difficulty (gravity speed).
- Next-piece preview, hold piece, ghost piece.
- Pause, resume, restart, game-over flow.
- T-spins (three-corner rule, full and mini) with guideline scoring; T-spin line clears
  keep the back-to-back chain (approved after the MVP, 2026-12-26).
- Adjustable handling: slide delay, slide repeat and soft drop speed, saved per browser.
- Persistent personal high scores (`localStorage`; no account, no server DB).
- Three run types: Marathon (endless), Sprint (40 lines, ranked by time) and Ultra
  (two minutes, ranked by score), each with its own local records. Sprint and Ultra
  records count only when the run is played to its end.

## 3. Multiplayer Mode (real-time, 2 players)

- Create a private room; share link or room code; opponent joins without an account.
- Each player has an independent board; both boards and live statistics are visible
  to both players in real time.
- Ready states, synchronized game start, rematch flow.
- Player disconnection handling (rejoin window / forfeit — exact rules in Phase 4).
- Competitive win conditions (exact rules in Phase 5).
- Garbage-line attacks as the competitive mechanic (tuning in Phase 5).
- Server is authoritative: validates actions, piece sequences, garbage, and results.

## 4. User Experience

- Dark-themed, arcade-inspired, polished interface.
- Clear controls; responsive gameplay (60fps-fixed-timestep decoupled rendering).
- Desktop keyboard controls and mobile touch controls: an on-screen CGA deck on
  touch devices with move left/right (DAS/ARR on hold), rotate CW/CCW, soft drop,
  hard drop, and hold, supporting multi-touch, long presses, input cancellation,
  orientation changes, and no browser scroll/zoom during play — in both single-
  and multiplayer modes. This is the approved Phase 6 scheme.
- Responsive layout for desktop and mobile viewports.
- Audio: refined synthesized SFX (move/rotate/soft-drop/lock/hard-drop/hold/spawn/clear/Tetris/combo/level/garbage/countdown/result), adaptive layered background music (menu/lobby/solo/versus/danger) and AUDIO panel (master/music/SFX volumes + adaptive toggle) with persisted prefs � original procedural Web Audio, no external assets (see docs/AUDIO_DESIGN.md).
- Presentation feedback: line-clear/score/combo/level cues and board flash,
  incoming-garbage and opponent-reconnecting warnings during multiplayer,
  countdown/result feedback, and optional lightweight retro sound effects with a
  persistent SFX ON/OFF toggle (Phase 7). These are cosmetic only and never feed
  back into game state; reduced-motion preferences are respected.

## 5. Out of Scope (Phase 1–9 MVP unless explicitly approved later)

- Advanced scoring extensions beyond T-spins (e.g. Perfect Clear bonus points).
- User accounts, authentication, profiles, friends lists.
- Public matchmaking / ranked ladders / global leaderboards.
- More than 2 players per room; bots/AI opponents.
- Chat, spectating beyond the two players, replays.
- Native mobile apps (browser-responsive only).
- Database persistence beyond `localStorage` high scores and in-memory rooms.

## 6. Constraints

- Hosting budget: free tier only. Deployment provider is chosen and re-verified in
  Phase 9; no provider or price is locked in earlier.
- No functionality is claimed "verified" without command/test evidence
  (see `TESTING_STRATEGY.md`, `PROGRESS.md`).
- No commits, pushes, or deployments without explicit approval.

## 7. Open Decisions (deferred to their phases, tracked in `PROGRESS.md`)

- Exact multiplayer win condition and garbage tuning (Phase 5).
- DAS/ARR values and mobile control scheme (Phases 2/6).
- Room TTL and disconnect rejoin window (Phase 4).
- Deployment provider under current free-tier terms (Phase 9).
