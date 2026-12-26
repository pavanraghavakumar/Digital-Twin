# Wave 4 · Planning, decisions and run replay

**27 December 2026 · [Engineering handoff](../test-rounds/engineering-handoff.md).** 13 of 14 tickets closed. #65 needs the witnessed planning round and preliminary artwork review, including the #51 carry-over. The [current audit](../test-rounds/ticket-review.md) supersedes earlier ticket states on this page.

**Engineering evidence, 25–26 December 2026. Release remains on hold.** The [issue checklist](waves-4-5/verification.json) covers #52 through #65 and links each issue to its implementation step and verification sources. The review used the local working tree including the existing interface changes. The [previous review](wave-3.md) and the independent acceptance requirements still apply. No reviewer's signature has been inferred from an automated result.

The [engineering retest](../test-rounds/retest-4caa0e9.md) closed #52, #53, #55 and #63 against all 19 scoped checks. The phase review remains open.

## What changed

The [engineering results](waves-4-5/results.md) identify the tested builds, regressions and limits of the browser and hardware evidence.

| Step | Issues | Handoff and verification |
| --- | --- | --- |
| 4.1 | #52 | Validate the exercise, snapshot, adopted assumptions, resources, activity graph, objective, limits, deadline, horizon, case and event times before queueing. Freeze both the plan and its external conditions. |
| 4.2 | #53, #55 | The pure simulator consumes those inputs. Option versions and their single reference are stored separately. A changed version or a dismissal leaves saved runs readable. |
| 4.3 | #54, #56 | The lease owner publishes a completed projection and evidence in one transaction. Search uses the same simulator, checks the current reference at publication and distinguishes bounded, inconclusive search from infeasibility. |
| 4.4 | #57, #58, #59, #63 | Baseline and run forms, the option editor and generation cards consume the generated API. Compare only matching conditions. Playback reads the pinned version and saved intervals. |
| 4.5 | #60, #61 | Seal comparison membership. Store the independent owner's primary and supporting runs, rationale, assumptions and reconsideration rule. A reasoned revision appends a successor. |
| 4.6 | #62, #64 | Recheck authority and the current head on submission. Switching runs preserves the projected cursor. Returning restores the original source. A playback read creates no observed activity. |
| 4.7 | #65 | Rehearse the integrated path and inspect the preliminary models. Independent acceptance is still required. |

The [operator guide](../../frontend/src/app/dt/planning/README.md) covers navigation. The [North Hall rehearsal](../presenter/essential.md) separates the planner, owner and reviewer. [Saved measurements](waves-4-5/essential.json) include per-run digests, elapsed microseconds, speed ratios and the two distinct snapshot digests. The [integration round](../test-rounds/phase3/README.md) records the defects, repairs and independent follow-ups.

## Worked results

At 09:30, Restricted blocks INSPECT and yields no overall completion. The Readiness snapshot includes the TF-02 assumption. Both snapshots retain ten records and three readiness gaps. The objective deadline is 10:00.

| Saved plan | Projected finish | Staff-minutes | Margin | Result |
| --- | --- | ---: | ---: | --- |
| Current | 10:15 | 75 | −15 minutes | Miss |
| Fast | 09:50 | 120 | +10 minutes | Met |
| Lean | 09:55 | 75 | +5 minutes | Met |

Fast saves five minutes over Lean for 45 more staff-minutes, or 0.75 staff-hours. The signed differences from Current are −25 minutes and +45 staff-minutes for Fast, and −20 minutes and zero additional staff-minutes for Lean. A missing completion has no time delta. The six-minute sensitivity event belongs to a later phase.

| Named checks | Evidence |
| --- | --- |
| DT-F04.A1 and A2 | [Simulation API](../../backend/tests/test_simulation.py) and [engine tests](../../backend/tests/test_simulation_engine.py) cover queue time, repeatability, stable ordering, cycle errors, exact horizon boundaries and blocked work. |
| DT-F05.A1 and A2 | [Option tests](../../backend/tests/test_options.py) cover single reference, mode choices, mixed staffing, infeasibility, bounded search, pruning and saved evidence on revision. |
| DT-F06.A1 and A2 | [Decision tests](../../backend/tests/test_decision_path.py) cover unlike conditions, signed comparisons, invalid primaries, sealed membership, audit failure, competing revisions and independent authorization. |
| Integrated browser path | [Planning scenarios](../../frontend/e2e/planning.spec.ts) drive real sessions and the worker. They include projected playback, approval and recorded review. |

## Preliminary aircraft and harbour checks

The [local render trial](waves-4-5/asset-trial.json) and [contact sheet](waves-4-5/asset-trial.png) cover 20 variants, including placeholders at proxy scale. The trial used Three.js with the machine's Intel UHD Graphics D3D11 renderer, checked local-only loading and verified the catalogue anchors and clip samples. The illustration shows each model by itself. The attachment checks use transformed parent models.

| Family | Observed checks | Remaining owner review |
| --- | --- | --- |
| field-quadcopter | The survey clip, camera and pad anchors load across the model levels. | Air artwork owner to review rotor motion, clearance, readable distance and provenance. |
| quay-tug | The underway clip and waterline, deck, seat and handle anchors load. | Harbour artwork owner to review water contact and natural motion. |
| quay-deckhand | The look clip and the seat, grip and foot attachment checks pass for the three detailed levels. | Crew artwork owner to review contact and clipping throughout motion. |

These are preliminary samples. Keep missing rights receipts, complete production families and independent motion review open in the [asset register](../assets/README.md). The local display supplied GPU acceleration for this trial. The machine falls below the four-core and 16 GB presentation profile.

## Reproduction

Use the locked Python and Node environments from the [repository setup](../../README.md). Run the stages separately on a memory-constrained laptop. The rehearsals create their own private stores and use loopback only.

~~~powershell
.\backend\.venv\Scripts\python.exe tools/check.py backend
.\backend\.venv\Scripts\python.exe tools/check.py packages
.\backend\.venv\Scripts\python.exe tools/check.py frontend
.\backend\.venv\Scripts\python.exe tools/check.py smoke
.\backend\.venv\Scripts\python.exe tools/assets_trial.py --output artifacts/phase3-assets
.\backend\.venv\Scripts\python.exe tools/essential_rehearsal.py
~~~

Retain the exact candidate, record each independent result using the [test-round procedure](../test-rounds/README.md), and verify all dependent screens after a repair. Continue with [Wave 5 evidence](wave-5.md) for execution and recovery.
