# Development Rules

These rules govern all phases. They override convenience: when a shortcut conflicts
with a rule, stop and ask rather than proceeding.

## Scope & Process

1. Work phase by phase (`IMPLEMENTATION_PLAN.md`). Do not proceed to the next phase
   without explicit approval.
2. Complete Phase 1 as docs + scaffold only: no Tetris gameplay, no multiplayer
   functionality until their phases.
3. Do not commit, push, tag, or deploy without explicit approval.
4. Keep the six `docs/` documents consistent with each other and with the code;
   update them whenever an approved decision or implementation detail changes.
   Record progress/status changes in `docs/PROGRESS.md`.

## Engineering

5. Do not overengineer. Prefer the simplest design that satisfies the phase's
   acceptance criteria; add abstraction only when a second real use case exists.
6. Avoid unnecessary dependencies. Every dependency must earn its place
   (e.g. Socket.IO replaces hand-rolled reconnect/room code). Justify additions
   in `ARCHITECTURE.md`.
7. Maintain separation of concerns: engine knows nothing of DOM/sockets/UI; server
   knows nothing of rendering; web UI knows nothing of room internals.
8. Prioritize reusable, pure, testable functions — especially in
   `packages/engine`, which must remain deterministic and side-effect free
   (no `Date.now()`/`Math.random()` inside; inject seeded RNG and time).
9. Maintain existing tests when introducing changes; add regression tests for fixes.
10. Consider edge cases and failure scenarios up front (disconnects, invalid input,
    stale state), especially anything reachable from the network: treat all client
    input as untrusted.

## Honesty & Verification

11. Never claim functionality is verified without actual evidence. Always
    distinguish **implemented / verified / failed / not tested**.
12. Run the relevant gates (lint, typecheck, tests, build) and report real output;
    a failed gate is reported as failed, with the error, never hidden.
13. If a claim in the docs turns out wrong, fix the docs and say so explicitly.

## Workspace Hygiene

14. Inspect the existing workspace before making changes; never overwrite unrelated
    files. Prefer editing existing files over creating new ones.
15. Keep secrets out of the repo; configuration comes from the environment.
16. Prefer small, reviewable diffs; one phase's work should not smuggle in the next
    phase's features.
