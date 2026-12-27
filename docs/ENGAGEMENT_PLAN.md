# Engagement plan (2026-12-26)

A fixed, theory-based list of changes. Each one closes a named gap and has a pass/fail check.
**Done means all checks pass.** A new change needs a principle the game fails, not a hunch.

## Principles and sources

- **Flow** (Csikszentmihalyi): clear goals, immediate feedback, challenge matched to skill.
  [Wikipedia](https://en.wikipedia.org/wiki/Flow_(psychology));
  [Larche & Dixon 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC8943660/) found too-easy games gave
  the least flow (a study of Candy Crush, not Tetris).
- **Self-determination theory:** competence, autonomy, relatedness. Helped by easily mastered
  controls, clear feedback and choice of goals
  ([PENS](https://selfdeterminationtheory.org/player-experience-of-needs-satisfaction-pens/)).
- **Goal gradient:** effort rises as a goal gets closer
  ([overview](https://en.wikipedia.org/wiki/Goal_pursuit)).
- **Near-miss:** almost succeeding motivates another try
  ([overview](https://en.wikipedia.org/wiki/Near-miss_effect)). It is best known from gambling, so
  only real, truthful gaps are shown.

## Scorecard before this plan

| Principle                      | Status | Evidence in the game                            |
| ------------------------------ | ------ | ----------------------------------------------- |
| Clear goals                    | Pass   | Three modes, goal bar                           |
| Immediate feedback             | Pass   | Sounds, particles, callouts                     |
| Easily mastered controls       | Pass   | Key guide, adjustable handling, touch deck      |
| Relatedness                    | Pass   | 2P versus with rematch                          |
| Challenge matched to skill     | Fail   | Marathon always starts at level 1 (accepted) |
| Competence: am I improving?    | Fail   | Results say only whether you set a new record   |
| Goal gradient toward your best | Fail   | Your best is a static number in the header      |

## Changes

| ID  | Change                                                                 | Pass check                                                              |
| --- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| C2  | Results state the real gap to your best (points, seconds, or lines)    | Each message is correct for better, worse, first and unfinished runs    |
| C3  | During a run, show the gap to your best and call out passing it once   | With a saved best the gap shows; passing it shows "new best" one time   |

C1 (a Marathon start level picker) was built and then removed on request the same day, so
Marathon starts at level 1 again. That gap stays open by choice.

## Deliberately excluded

Daily streaks, random rewards, loot boxes and notifications. They drive return visits through
pressure or chance rather than through better play.

## Status

C2 and C3 are implemented and their checks pass (`apps/web/src/game/engagement.test.ts`
and the `engagement plan` test in `e2e/single-player.spec.ts`). The list is closed. Whether the
game is now more fun has not been measured; that needs people playing it.
