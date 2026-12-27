# Integrated application verification

**27 December 2026 ? Software MVP.** The [subsequent software MVP report](software-mvp.md) adds tests for the updated journal, schedule model, UI and restore path. The figures below describe the earlier candidate.

**27 December 2026 IST · Local engineering build · Release on hold**

The [product crosswalk](../../documentation/PRODUCT_TRACEABILITY.md) and [seven-wave order](../../documentation/IMPLEMENTATION_WAVES.md) still apply. This follow-up covers the combined application on main, including the login, navigation and saved-playback changes. The [ticket audit](ticket-review.md) lists the outstanding evidence for individual reviews. The GitHub count is 91 closed of 116 delivery tasks (78.45%), with 25 open delivery tasks and [tracker #107](https://github.com/pavanraghavakumar/Digital-Twin/issues/107) separate. This is an issue count. The requirements differ in size and the independent checks have no signed completion denominator. No implementation or release percentage can be inferred.

The trials used local synthetic data on Windows 11, two physical cores and 8,379,490,304 bytes of RAM. This machine is below the presentation baseline. Accelerated WebGL 2, unrestricted device performance and physical isolation remain unverified. No direct sensor interface or military protocol is part of this build.

## Capability decisions

| Capability | Issues and waves | Implementation and evidence | Outstanding acceptance |
| --- | --- | --- | --- |
| Authorised information fusion | #26–30, #41, #89–92, #111, #117 · 3, 6–7 | Batch projection avoids rereading covered claims only when one source provides a strictly newer replacement. Equal times, partial reports, corrections, conflicts and intermediate history retain their evidence paths. See the [batch regressions](../../backend/tests/information/test_batch_performance.py) and [source and replay tests](../../frontend/e2e/information.spec.ts). | Recheck mixed writers, rights and recovery under sustained load. |
| Real-time picture | #31–34, #77, #111–112, #116–117 · 3, 5–7 | A durable journal commit wakes readers before the separate session activity commit. Each subscriber authorises before and after reading. One consistent projection can include up to 25 records and a complete reader-specific directory after a source change. Larger sets, gaps, old revisions or an invalid directory trigger the normal API path. [Replay and access tests](../../backend/tests/information/test_compact_stream.py) cover the bounds. | Exactly one delivery per observation in all five trials. End-to-end latency still fails. |
| AI-assisted readiness, allocation and service schedules | #53–60, #81–85, #113, #118 · 4, 6–7 | Local fitted schedule model compares saved plans on shared cases. Show feasibility, budget, deadlines, factor contributions, score range, limitations and links to supporting records. Reject inconsistent model data and exclude unsupported candidates. Archived recommendations check ordered versions and evidence without refitting. [Tests](../../backend/tests/test_recommendations.py) and [model evidence](../measurements/schedule-model.json). | Independent held-out evaluation for each use remains open. Advice cannot approve or change the plan. |
| Adversary behaviour | #109, #118 · 6–7 | A versioned local behaviour tree responds to a competing service queue. Frozen inputs, seed, reasons and replay are separate from fictional battle animations. The [offline evaluator](../offline-model-evaluation.md) checks authority, precommitted inventory, chronology, exclusions, repeat use, disjoint groups and model lineage. [Tests](../../backend/tests/test_offline_model_evaluation.py) include withheld reports on identity or artifact changes. | Unvalidated. No authorised population, approved threshold result or assessor signature. No inference about real combat outcomes. |
| Monte Carlo and comparison | #81–88, #101, #116 · 6 | Seeded paired runs at 100, 1,000 and 2,000 cases per alternative. Saved study selection follows the recorded version. [Raw job results](../measurements/simulation-flow.json) cover cancellation and late publication. | Timing is specific to these workloads. The independent acceptance walkthrough is pending. |
| Offline installation and recovery | #3–7, #15–17, #79, #114, #117 · 1–2, 5–7 | [Signed rehearsal](../measurements/disconnected-flow.json) checks installation, credentials, encrypted backup, quarantine, database consistency, restart and asset integrity. See [procedure](../offline-operation.md). | Independent fresh-cache install, physical egress controls, device encryption, key custody, failure recovery and assessor review remain open. |
| Large entity sets and throughput | #89–90, #101, #111–112, #115, #117 · 6–7 | [100,100 entities](../measurements/information-scale-flow.json) survived restart. Four in-flight batches at most. The burst reached 1,052.58 durable events/s including drain. | 100,000/s failed. A one-second offer cannot establish a 30-minute result. |
| Visible synchronisation | #101, #112, #115–117 · 6–7 | Five Chrome sessions, matching list and map after two frame callbacks. Latest median 58.1 ms, 20 of 500 at or above 100 ms. All attempts below. | Strict deadline failed. Keep every outlier and retain durability and permission checks. |
| Faster-than-real-time simulation | #54, #82, #101, #116–117 · 4, 6–7 | Three 86,400-second fixtures, matching result digests, slowest 1.175 s including queue and durable publication. | Passed the local 900 s fixture and the separate 100× threshold. No claim for arbitrary scenarios or approved hardware. |
| Access, maps, 3D and recorded results | #42–51, #61–80, #86–108 · 3–7 | Updated sign-in, navigation, exercise selection, [scene guide](../scene-guide.md), result selection and playback. Land clearance, terrain, maritime surface and motion, camera controls and playback cutoffs have targeted regressions. | Manual usability, asset provenance, device checks and witnessed exercises remain open. |

## Reading the screens

Use **Information** for incoming authorised data and select its evidence to trace a field. [Business picture](screens/integrated/information-1366.png) and [recorded locations](screens/integrated/desk-records-1440.png) illustrate the distinction. A record without a timeline stays inspectable. The [saved result](screens/integrated/scene-results-sea-1440.png) uses the selected run's activity times. Its illustrative routes cannot establish measured positions or losses. The [practice valley](screens/integrated/combat-fullscreen-1440.png) and [maritime scenario](screens/integrated/moving-strait-1440.png) are fictional. They never write to a saved decision.

The [recommendation screen](screens/integrated/ai-recommendations-1440.png) explains which plans were eligible. The [competitor replay](screens/integrated/behaviour-replay-1440.png) shows the evidence behind each queue action. The two models answer different questions. The scheduling validation file records 576 synthetic training cases and 144 held-out cases, Brier loss 0.0898 against 0.1933 for the constant baseline, approximate 95% interval 0.0556–0.1240, eight outliers and zero exclusions. A smaller loss is better. This evidence supports synthetic ranking only. It does not validate the competitor or establish accuracy on operational data.

## Timing and capacity

Chrome 159.0.8154.113 measured the same-host writer through the receiving DOM, including the first write. Each trial alternated the record status, required the correct value on both surfaces and counted events by operation. The three early runs reflect successive builds. Load and disk delays varied between trials. Changes in duration cannot be attributed solely to one edit.

| Attempt | Observations | Median ms | p95 | p99 | Max | ≥100 ms | Missing / duplicate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Before notification change](../measurements/information-latency-flow-before.json) | 100 | 88.80 | 183.90 | 217.40 | 234.10 | 38 | 0 / 0 |
| [Notify after durable outbox commit](../measurements/information-latency-flow-notify.json) | 100 | 51.25 | 61.50 | 109.30 | 112.50 | 2 | 0 / 0 |
| [Per-reader source directory](../measurements/information-latency-flow-directory.json) | 100 | 82.70 | 125.00 | 156.70 | 157.10 | 29 | 0 / 0 |
| [Longer repeat on the same build](../measurements/information-latency-flow-repeat.json) | 500 | 52.40 | 78.70 | 145.20 | 197.00 | 13 | 0 / 0 |
| [Final viewport build](../measurements/information-latency-flow-viewport.json) | 500 | 58.10 | 88.80 | 122.70 | 144.80 | 20 | 0 / 0 |

| Final viewport build stage | Samples | Median ms | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Intake | 100 | 5.99 | 11.75 | 27.09 | 37.99 |
| Processing | 100 | 2.24 | 7.60 | 8.41 | 13.14 |
| Persistence | 100 | 1.73 | 8.90 | 14.97 | 23.11 |
| Commit to browser event | 500 | 17.69 | 35.72 | 80.27 | 105.51 |
| Event to visible list and map | 500 | 24.50 | 31.40 | 34.00 | 60.00 |

| Earlier 500-observation repeat stage | Samples | Median ms | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Intake | 100 | 5.10 | 11.33 | 18.90 | 39.97 |
| Processing | 100 | 1.74 | 6.31 | 10.14 | 18.35 |
| Persistence | 100 | 1.73 | 9.52 | 13.64 | 137.47 |
| Commit to browser event | 500 | 15.07 | 28.76 | 63.41 | 74.31 |
| Event to visible list and map | 500 | 24.10 | 30.50 | 33.10 | 33.90 |

The total uses paired timestamps. Never add independent percentiles. A single persistence operation exceeded the whole deadline. The 101 population batches took 102.144 seconds and the final indexed page took 9.309 ms. Of 100,000 events offered separately in one second, client backpressure prevented 96,000 submissions. The server acknowledged 1,000 in the window and 3,000 during the 2.800-second drain, with zero failed submissions. Restart matched sequence 104,102. Counting entities or accepted requests alone would misrepresent this result.

Keep the Angular client and the local Python/SQLite install for disconnected exercises. The current single durable writer has no evidence supporting the advertised sustained rate. Before selecting a replacement, benchmark partitioned durable ingestion by exercise, ordered per-key projection, idempotent receipts and bounded replay on the target storage. Reconcile accepted, quarantined, backpressured and replayed inputs after power interruption. Preserve the existing access checks, history and atomic publication. No external broker is required for the current build.

## Reproduction and test limits

Run `python tools/verify_product.py` to reconcile the retained evidence. Run `python tools/check.py` in the locked build environment for the regression suite. Use disposable exercises for performance and recovery. See [operator workflows](../expanded-workflows.md) and the [offline rehearsal](../offline-operation.md). No user credentials, signing material, private records or installation homes are in these attachments.

* The 6,206 measured jobs had zero failures, missing jobs or duplicates. Paired execution took 0.794, 25.301 and 95.843 seconds for 200, 2,000 and 4,000 jobs. A separate cancellation covered 4,000 jobs and denied late publication. The day trials took 1.174785, 0.050949 and 0.056060 seconds. These are sparse scheduling workloads, independent of visual playback.
* The offline rehearsal used temporary keys and a local dependency cache. It verified 1,680 signed files, 113 served assets, 120 API paths, both logical stores, schema `v24_analysis`, login after restore and 12 records at sequence 13. The original data stayed intact. An earlier asset comparison mishandled per-request CSP nonces. The rehearsal now uses the runtime verifier and checks the static bytes separately.
* Earlier regressions caught a redundant status refresh during keyboard use and a changing source tree during model verification. The refresh now respects an already applied sequence. The evaluator continues to reject source drift. Retests use a byte-checked isolated copy. The first desktop browser run had 99 passes and one failure, with nine opt-in tests skipped. A focused rerun including the failure passed all 13 cases. The two register tests, one retry test and five-session permission, race, CSRF and audit checks also passed separately.
* Two later Chrome runs were interrupted by long host suspensions. One timed out waiting for the exercise clock and one waiting for a saved run. Each completed 12 of 13 tests. The uninterrupted rerun on the final production build passed all 13 in 2.4 minutes, including both interrupted paths, with unchanged timeouts. Only a trailing space in the font license differed between the last two production builds. The signed recovery attachment is from the final build.
* All 323 frontend unit tests passed in 41 files. The initial full backend pass reported 763 passing and one source-integrity failure during edits. The 141 related model, information, recovery and recommendation cases passed on a frozen copy. Eleven delivery tests also passed after the final stream changes. These runs overlap and must not be added together.

## Integrated browser and graphics retest

[Hosted regression for fcbe4aa](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52107202387) passed 796 backend tests, 323 frontend tests, 100 default browser cases, two register cases, one retry case and the five-session race, retry, CSRF, revocation and audit exercise. The default browser group skipped nine opt-in cases by design. The separate results below identify where each was run. This run preceded the fractional viewport change.

The repeat on [fcbe4aa](https://github.com/pavanraghavakumar/Digital-Twin/commit/fcbe4aae4799c38e230bbc8bd5c9d3e16cca5c9c) passed 143 targeted backend tests and eight Edge cases covering the two model workflows, analysis, gallery source, reset, evidence, saved playback and sign-in reflow. Chrome passed all four uninterrupted 1× Lantern cases from Geography and Review in both branch orders. Each case played both stories to the end. This checks timing and completion mechanics. A first-time observer still needs to assess comprehension.

After the registered restart, every original primary key checked in ten tables remained present. Both stores passed integrity and foreign-key checks. Schema, worker, running feed, 120 API paths and 113 assets matched the installation checks. Chrome exercised the served sign-in page at widths 1920, 1536, 1366, 1280, 1024, 768, 683, 390 and 320 px. The test checked keyboard focus, local image decoding, form bounds, horizontal overflow, console errors and failed requests. Authenticated write tests used isolated exercises.

An older keyboard check looked for an unscoped gallery after an exercise had been selected. The corrected check follows the accessible link and asserts the exercise ID and generation before and after navigation. The mobile Chrome test also opens combat from Glass Yard and verifies fresh practice history. Firefox ESR 153.9.0 passed native 125%, 150% and 200% zoom checks, plus administrator, auditor and planner flows, evidence, planning, decision history, Yard playback, combat instructions and a keyboard move at 200%. This is focused coverage, not full browser parity.

The first headless compatibility run exposed a mismatch between a rounded WebGL viewport and the integer drawing buffer. The renderer now uses the allocated size and clips both minimap edges together. This covers the area view, valley, scenario viewer, projected stage and fictional story player. The repeat removed the viewport warning. The driver still warns that depth comparison filtering may differ on some devices. A Firefox component logged an internal exception during process shutdown. Neither warning establishes presentation-device suitability. The new viewport and driver detection tests bring the frontend suite to **326 passing tests in 42 files**.

| Chrome trial | Visits | Intervals ≤33.3 ms | Slowest interaction | Slowest playback feedback | Retained JS heap change |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Before viewport fix](../measurements/scene-cycles-fcbe4aa.json) | 12 | 720 / 720 | 1,603.23 ms | 163.67 ms | +7.03% |
| [After viewport fix](../measurements/scene-cycles-viewport.json) | 12 | 720 / 720 | 1,244.23 ms | 199.87 ms | +7.04% |

Each browser trial visited Glass Yard, Cloud Field and Blue Quay four times without reloading. It recorded 60 animation callback intervals per visit and no page errors. Heap growth compares the last cycle to the first cycle after warm-up. This short sample excludes GPU memory. It cannot rule out a long-run leak, prove hardware acceleration or establish the separate information synchronisation target. The updated [recovery receipt](../measurements/disconnected-flow.json) covers the viewport build.

The viewport build passed 36 targeted Chrome cases covering mapped records, history, guided and sampled playback, resource projections, training, saved-run selection, planning and review. The four opt-in Lantern 1? trials were excluded from this command. The headless keyboard and zoom rerun passed. A separate strict five-session timing rerun failed on 20 of 500 observations. No application test or timing assertion was relaxed.
