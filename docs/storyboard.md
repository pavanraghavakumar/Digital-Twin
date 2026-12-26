# Lantern Basin

**Fictional demonstration · 100% synthetic data**
**SYNTHETIC DATA · DEMONSTRATION**
**SYNTHETIC DATA · FICTIONAL SCENARIO**

Lantern Basin is an optional, self-contained presentation. All places, characters, camera moves, scripts and times belong to EX-LANTERN-01. The player has no scenario editor, live input, external map, remote asset or write operation. Every point describes a saved fictional arrival schedule. The chapter supplies no operational recommendation or decision.

## Presenter guide

1. Use an account with exercise read access to the starting exercise and to the open Lantern Basin generation. From **Geography** or **Review**, choose **Lantern Basin**. A missing assignment hides entry. The player checks the two run IDs and the local inventory before offering either story. **Skip** returns immediately. The underlying page remains mounted with its evidence cursor, filter and selection. A running Geography tour pauses while the chapter is open.
2. Pick **Story A** or **Story B**. These are independent of the Fast and Lean options. Read each run ID under its choice. At normal speed one presentation second is one exercise minute. The shared objective is to bring Luma and Vale to Lantern Hall by minute 40.
3. Select **Director** for the close views or **Fixed overview** for a consistent view. The map is north up in fictional local metres. L and V mark teams, S and D mark numbered vehicles, and a cross marks scripted damage. Captions, the damage list and **Cast and positions** provide text equivalents. Inspect the two attached crew separately in that list.
4. Use **Play**, **Pause**, **Reset**, **Previous event**, **Next event**, the time slider, or the speed menu. Use Tab, Enter or Space on buttons and arrows on sliders and menus. **Reduced motion** holds a still between events, suppresses animated effects and locks the wide view. When WebGL fails, use captions, map, cast list and the same event controls. **Retry 3D** recreates graphics at the current cursor.
5. Both stories start in the same view. The scripted forecast appears at second 12. The stories diverge after 18. The verdict appears at 22. The encounter concludes at 30. The simulated schedule determines the team positions that follow. At 40 the deadline frame holds through 45. A later completion can appear on the timeline while the map and score remain fixed.
6. Watch or step through all intervals in both stories. Jumping the slider gives no credit for skipped time. **Reset**, story switching and replay preserve intervals already reviewed. **Compare endings** becomes available only after both complete viewings. The two maps have the same scale, orientation and deadline. Use **Replay A**, **Replay B** or **Back**. The trigger regains keyboard focus on return.
7. To demonstrate a timing change, expand **Saved schedule variant** and choose **Load changed A**. This loads a separate, precomputed option and clears both viewing records. Review both stories again. **Restore original pair** retrieves the original runs. No live plan or saved decision is edited.

A temporary loss of the local service pauses presentation and preserves the last verified time. The player rechecks access and the specific run pair before enabling controls. A missing, mixed, stale or altered pair withholds both scores. Use **Retry** to request fresh verification or **Skip** to return. Leaving, reloading, changing exercise or generation, signing out or losing permission removes viewing credit and protected graphics. Reopening starts paused. The chapter never saves a preference.

## Scheduling and boundaries

The original and changed options share one sealed baseline, engine `readiness-1`, a 45-minute horizon, a deadline at minute 40 and two available slots. The one-slot INTRO runs from minute 0 to 30. LUMA and VALE each use one slot after INTRO and start together. The engine writes successful runs before presentation. The incomplete interval counts effort only through the horizon and never supplies an estimated arrival. Team figures and crew do not create extra resource use.

| Saved option | LUMA duration | VALE duration | Saved arrivals | Projected at 40 |
| --- | ---: | ---: | --- | --- |
| Story A | 7 | 9 | 37 and 39 | Met, 2/2 |
| Story B | 7 | 18 | 37 and incomplete at 45 | Missed, 1/2 |
| Changed A | 7 | 11 | 37 and 41 | Missed, 1/2 |
| Equality test only | 7 | 10 | 37 and 40 | Met, 2/2 |

A distinct team earns one point for a completed interval ending **at or before** the deadline. A and B differ by one point. Changed A and B tie. Completion after the deadline adds no point. Missing or inconsistent evidence suppresses the comparison. The scripted forecast, damage, captions, camera, playback speed and presentation order have no role in the calculation.

## Setup and integrity

The initial demo installation includes the three independent exercises. For a separate authoring check from the repository root, use a new output path with the locked backend environment.

```powershell
backend\.venv\Scripts\aimi.exe build-package fixtures\EX-LANTERN-01 "$env:TEMP\lantern-reviewed.aimiex"
```

The builder validates import in a disposable database. An authorised package manager can install the resulting archive using the normal package flow. Assign the separate exercise to the intended viewers. Installation freezes the baseline and runs all three schedules in the import transaction. If preparation fails the publication does not complete. Normal playback never invokes the scheduler.

The canonical local art and schedule source is `backend/aimi/dt/storyboard/authored.py`. It produces all eleven fixture files, including four empty arrays for sources, reports, events and cases. The sole synthetic site carries no availability. The archive builder adds the manifest. Validation checks the exact reviewed structure and every file digest. Unknown channels, unofficial revisions and extra reports fail even when a replacement archive recalculates its manifest. Every read checks the open generation, package and placement hierarchy. The browser verifies the SHA-256 of the original branch payload before parsing or rendering it. A future content revision requires a new provenance review and updated pins.

The Three.js viewer converts local east, north, up metres to renderer X, negative Z, Y respectively. Each actor has one absolute pose per sampled cursor. The minimap and accessible list use those same poses. The two crew follow transformed seat anchors. The scene has no physical exchange model. Timed effects are cosmetic. Direct seeks reconstruct cues, wheel phase, gestures, damage, labels and held positions independently of previous frames.

### Read contract

Each resource is below `/api/v1/dt/exercises/{xid}/scenes/lantern-basin`. Use the Lantern logical exercise ID and its own `X-Generation` header with a session holding `dt.exercise.read`. Never reuse the originating exercise ID for these reads.

| GET resource | Result |
| --- | --- |
| `/stories` | Verified generation, baseline, package, objective, deadlines, content pins, original A, B and changed A run IDs |
| `/storyboard?run_id={run}` | One authorised successful run, immutable milestones, script bytes represented as an exact UTF-8 JSON string and its digest |
| `/endings?left={A}&right={B}` | Distinct matching A and B runs at the deadline, team positions and completion evidence, counts, verdicts and scripted damage |

An inaccessible or retired run cannot be used as a recovery path. Restoring an archive remaps the generation and run IDs. Reload and reselect using the active catalogue. See [the verification record](storyboard-verification.md) for evidence and outstanding release checks.
