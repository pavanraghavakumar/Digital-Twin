# Monte Carlo playback for the 3D Battle Library

The 24 fictional Land, Sea and Air practice scenarios calculate their outcomes locally. Each opening runs **1,000 games** with the same starting scenario and choices. The player uses the resulting distribution to select an ending, then animates a complete game that actually produced that ending. The score, team strengths, disabled units, map, phase captions and 3D effects share that game's timeline.

## Start a simulation

The [view guide and latest screenshots](test-rounds/scene-usability.md) show the difference between Battle Library, six-turn practice and the recorded area map. Select **Cinema** to enlarge playback. Press **Escape** to restore the analysis panel.

1. Sign in with exercise read access and open **3D Combat**. The sidebar opens **Practice scenarios**. Choose **Land**, **Sea** or **Air**, then open a scenario. If you followed a link to a saved simulation, use **Back to battles** first.
2. The player calculates automatically. With reduced motion enabled, press **Play** when ready. Use **Pause**, the time slider and the phase buttons to inspect events. **Next exchange** pauses inside the next exchange from the selected trial. It leaves the sample, phase choices and scores at earlier times unchanged. Follow the same exchange on the **Battle blueprint**.
3. Open **Monte Carlo** below the map. On a narrow screen the **Monte Carlo ↓** shortcut pauses playback and moves focus to the results. The coloured strip and text show Blue wins, draws and Red wins across all trials. The team scores below it apply to the current moment of the selected trial.
4. Choose a different move under **Next phase** to recalculate. The current and earlier phases stay fixed. The new estimates describe the remaining phases given that history. Playback pauses for inspection. Press **Play** to continue.
5. **Replay this run** repeats the selected trial with its original events. **New variation** uses a new seed and the initial choices. The trial-count selector supports 1,000, 5,000 and 10,000 games. Changing the count restarts the full calculation at zero and keeps the choices.
6. **Use single run** restores the earlier one-game mode. **Use Monte Carlo** returns to sampling. Both restart at zero. Closing the scene stops any unfinished calculation. The practice player makes no exercise writes.

## Reading a result

The animation shows one game. A less frequent outcome can occur. For example, with Canyon pursuit, variation 1 and the original choices, the first 1,000 trials produced 681 Blue wins, 41 draws and 278 Red wins. The selected game was trial 356, which Red won 20 to 16. The displayed odds still describe all 1,000 games.

| Display | Interpretation |
| --- | --- |
| Blue, Draw, Red | Count in that category divided by the number of completed games. Draws stay in the denominator. |
| Mean score | Average final points for each side, including the objective bonus. |
| Blue lead | The 5th and 95th nearest-rank percentiles of final Blue points minus Red points. Negative numbers mean Red led. |
| Blue wins, 95% interval | Wilson score interval for the game-model win fraction. It measures finite sampling uncertainty under the selected rules. It has no real-world calibration. |
| Playing trial, seed | One-based trial number and the seed for that scenario and variation. The same starting choices and sequence of changes reproduce the same selection. |

The scenario, models, movement paths and game rules are authored. Chapter exchanges, repairs, remaining strength and the resulting points are calculated. The original next-phase previews compare individual branches with the same random inputs. They are separate from the aggregate end-of-game distribution. A preview is not a guarantee of the selected outcome.

## Calculation and safeguards

- The [sampling code](../frontend/src/app/dt/encounters/sampling.ts) derives a separate seeded stream for each unlocked chapter of each trial. It reuses earlier chapter streams on a changed choice. Each trial uses the same [simulation and score functions](../frontend/src/app/dt/encounters/battles.ts) as playback. The final scoring function applies the objective bonus once.
- A seeded draw selects Blue, draw or Red in proportion to the observed counts. The player chooses a real trial at the lower median score margin within that category. It uses seeded tie-breaking between matching trials. This produces a representative animation of the chosen outcome. The displayed score is neither an average nor a claim that the particular score has the highest probability.
- The [job controller](../frontend/src/app/dt/encounters/sampling-job.ts) reconstructs the trial and rechecks its seed, streams, counts, final score and winner before publishing. Only score margins and aggregates are retained during sampling. No network model or external data source is involved.
- The bundled worker runs locally. If it cannot load or stops responding, the browser repeats the identical calculation in batches of 32, yielding between batches. A failed consistency check pauses playback and offers a retry. Switching to the original single-game mode requires an explicit user action.
- The exercise data, readiness projections, Monte Carlo scheduling studies, approvals, AI-01 model, six-turn Valley crossing rules and evidence-bound Lantern scorecard are unchanged. A saved readiness projection contains no real combat result. Practice odds cannot supply a result for a missing or inaccessible saved projection.

## Verification

[Sampling tests](../frontend/src/app/dt/encounters/sampling.spec.ts) reconstruct the counts, scores, intervals, chosen trial, tie cases, branch history, replay and one-trial boundaries. [Job tests](../frontend/src/app/dt/encounters/sampling-job.spec.ts) cover cancellation, stale responses, invalid results and local recovery. The [complete library check](../frontend/e2e/library-guidance.spec.ts) opens each of the 24 scenarios and verifies its selected trial at the final frame. [Browser checks](../frontend/e2e/scene-sampling.spec.ts) recompute the sample outside the player and compare the visible result, score, bonus and timeline across all three domains.

Run the frontend lint, unit tests and production build first. With the disposable test backend and AIMI_BASE_URL unset, run the following from the frontend directory.

    npm run e2e -- e2e/scene-sampling.spec.ts e2e/encounters.spec.ts e2e/library-guidance.spec.ts --workers=1

Use the [release checklist](test-rounds/ticket-review.md) for outstanding device, rights, security and user acceptance. These game frequencies are independent of model validation in #109 and #118.

## Local engineering evidence

In a production build using disposable test accounts, frontend lint and 276 unit tests passed. Chrome opened all 24 scenarios and checked the final frame of each selected trial. The first seven browser checks passed. After adding the mobile shortcut, six checks passed and a close action timed out during a 10,000-game calculation. The unchanged close and reopen test passed three consecutive repeats with its original timeout. Each repeat also compared the results of a 5,000-game calculation with a separate execution of the sampler in Node.

| Observation | Captured screen |
| --- | --- |
| Dust ridge with the original choices and seed 46410 produced 976 Blue wins, 7 draws and 17 Red wins. Trial 664 ended 28–13. | [Distribution and interval](test-rounds/screens/sampling/sampled-distribution-1440.png) |
| After a change to Guard, the display shows 93.1% Blue, 2.0% draw and 4.9% Red. The score at 00:18 is still a single moment in the chosen trial. | [Map, score, next choice and 3D scene](test-rounds/screens/sampling/battle-land-1440.png) |
| The game remains usable if WebGL is unavailable. The shortcut pauses the animation and moves keyboard focus to the results. | [390 px playback](test-rounds/screens/sampling/battle-mobile-390.png) |
| With workers and WebGL disabled at 360 px, Orchard line produced 867 Blue wins, 14 draws and 119 Red wins. | [360 px results](test-rounds/screens/sampling/sampled-mobile-360.png) |

These observations apply to the game rules and variations tested. A different scenario, variation or choice history can change the distribution.

### Rapid reset regression

In Dust ridge, jump to the end and immediately switch from 1,000 to 5,000 trials. The simulation clock, map and slider must all return to 00:00 and playback must stay paused. Repeat with **Use single run**. Changing a next-phase choice still keeps the current time and the completed phases.

A [Windows run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52007189948) caught the slider at 72 seconds after a reset. The [browser regression](../frontend/e2e/scene-sampling.spec.ts) reproduced it by seeking and resetting before the next paint. The player now updates the native slider as part of the explicit reset. The original sequence and the same-frame regression both passed in Chrome along with the other four sampling checks.
