# Digital Twin release checks · 31 December 2026

**Release on hold.** The software retained the submitted records in these trials. Intake and visible synchronisation missed their targets. There is no approved historical evaluation, independent security decision or human release acceptance. All measured exercises used synthetic data and temporary accounts. The operator service on port 8765 was outside the tests.

## What changed

- [e92f688](https://github.com/pavanraghavakumar/Digital-Twin/commit/e92f688ca07a6d9b8aacbc094bbac22d96ba80ec) reduced redundant scope checks within a single database snapshot, preserved permission checks at publication, limited live receipt decoding and fixed availability chart labels and planner-only instructions. It also tightened release signing, restore comparisons, key rotation tests and the model evaluator.
- [51ed7a5](https://github.com/pavanraghavakumar/Digital-Twin/commit/51ed7a517d97ade99a90a34c0afeb2bc14a69fc1) orders active receipts once per record and source, then loads only the latest contributing payloads in groups of up to 900. It changes the multi-source and correction query. The single-source rate trial follows the same path on both revisions.
- [748eb20](https://github.com/pavanraghavakumar/Digital-Twin/commit/748eb20905f57676f78fa5838ca31e347b7a7870) restored the separately identifiable count inside each full chart label. A new unit assertion and the original Chrome test check all four counts before and after selection. No test thresholds changed.
- The first two hosted installs served identical frontend assets. The final build contains the chart markup correction. The backend is identical on 51ed7a5 and 748eb20. Each result below belongs to its own trial. The [measurement file](../measurements/release-retest-31.json) gives exact build digests, stage timings, rates, every late trial/session pair and the source report hashes. The issue numbers link engineering evidence to the existing release process.

## Intake and recovery · #101, #115 and #117

The three hosted Windows Server 2025 runs each reported two physical cores, four logical CPUs and approximately 16 GiB of RAM. Each run used two independently authenticated loopback sessions, concurrent reads and writes, a synthetic business source and the real journal. The driver scheduled 100 batches of 1,000 reports each second for 60 seconds. It allowed four unfinished batches and kept a count of work it could not send on schedule.

| Measurement | [e92f688](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52935857041) | [51ed7a5](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52938902470) | [748eb20](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52942780436) |
|---|---:|---:|---:|
| Planned arrivals | 6,000,000 | 6,000,000 | 6,000,000 |
| Held back by the client | 5,887,000 | 5,940,000 | 5,899,000 |
| Submitted and durable after drain | 113,000 | 60,000 | 101,000 |
| Acknowledged inside 60 seconds | 109,000 | 56,000 | 97,000 |
| Acknowledged during drain | 4,000 | 4,000 | 4,000 |
| Drain duration | 1.553 s | 3.462 s | 2.215 s |
| In-window acknowledgements/s | 1,816.67 | 933.33 | 1,616.67 |
| Durable reports/s including drain | 1,835.82 | 945.45 | 1,623.39 |
| HTTP retries / final failures | 0 / 0 | 2 / 0 | 0 / 0 |
| Peak unfinished batches | 4 | 4 | 4 |
| Batch admission wait p95 | 2,100.32 ms | 4,315.64 ms | 2,393.84 ms |
| Batch processing p95 | 173.57 ms | 238.25 ms | 262.27 ms |
| Batch persistence p95 | 864.37 ms | 1,973.65 ms | 986.38 ms |
| Records after the final restart | 100,100 | 100,100 | 100,100 |
| Receipts and matching history entries | 213,101 | 160,101 | 201,101 |
| Audited batches | 216 | 163 | 204 |
| Filtered reads during population, p95 | 312.09 ms | 548.84 ms | 351.00 ms |

Each midpoint restart reconciled 50,051 receipts for 50,050 entities. The first 1,000 records moved from 400/350/250 to 399/351/250 exactly once despite retry. All three final totals equal 100,100 original reports, one transfer and the durable burst submissions. The load driver did not measure browser delivery at burst speed. Different hosted machines prevent attributing the difference in rates to the code change.

[Separate Chrome population tests](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52936010987) on e92f688 passed keyboard selection, transfer, paging and local marker checks. The 25 read samples per population had p95 times of 19.8 ms at 1,000, 29.3 ms at 10,000 and 23.1 ms at 100,000. These populations count entities. Connected users and event rates have separate denominators.

### Multi-source query check

On a local two-source record with 512 prior receipts per source, the initial window query reduced decoding to four existing payloads. Across two early sequential trials it was slower in wall time than the original loader. We changed the query and interleaved all three versions against the same journal. After six warm-up writes, 32 blocks each applied two updates per implementation in rotating forward and reverse order. Each version handled both sources, with 64 timed updates. Replaying all 198 saved versions from the receipt history reproduced the stored fields, conflicts and expiry. SQLite integrity and foreign key checks passed.

| Loader | Median update | p95 |
|---|---:|---:|
| b2c79bb | 40.54 ms | 52.29 ms |
| e92f688 | 35.36 ms | 46.67 ms |
| 51ed7a5 | 21.81 ms | 29.43 ms |

Timing included a transaction, journal publication and commit. This is a single-record engineering experiment. HTTP, browser rendering and a sustained stream require their own trials. The backend suite passed 83 information tests including corrections, old timestamps, detached points and 1,810 source heads across 905 records.

## Visible updates · #101 and #116

One server and five foreground clients ran on each host. Two planners, a viewer, a reviewer and a decision owner observed every change. Each duration spans admission through the matching list and map and two animation frame callbacks on one machine. The first write counts. Every observation must be below 100 ms. The stage summaries overlap, so only paired totals determine the result. No round showed a missing, hidden or duplicate observation.

| Host and trial | Observations | Median ms | p95 ms | p99 ms | Max ms | ≥100 ms |
|---|---:|---:|---:|---:|---:|---:|
| Hosted e92f688 · Chrome | 1,250 | 39.20 | 55.60 | 70.90 | 85.50 | 0 |
| Hosted e92f688 · Edge | 1,250 | 38.70 | 45.30 | 55.80 | 87.60 | 0 |
| Hosted 51ed7a5 · Chrome | 1,250 | 41.70 | 87.30 | 128.10 | 163.50 | 44 |
| Hosted 51ed7a5 · Edge | 1,250 | 41.60 | 55.00 | 101.40 | 135.00 | 13 |
| Hosted 748eb20 · Chrome | 1,250 | 46.20 | 54.20 | 71.10 | 130.00 | 7 |
| Hosted 748eb20 · Edge | 1,250 | 45.60 | 55.40 | 62.40 | 83.20 | 0 |
| b2c79bb · Chrome baseline | 500 | 56.30 | 106.60 | 163.60 | 432.50 | 30 |
| e92f688 working copy · Chrome 1 | 500 | 65.85 | 331.60 | 1625.60 | 3261.40 | 132 |
| e92f688 working copy · Chrome 2 | 500 | 62.65 | 177.50 | 321.80 | 388.10 | 68 |
| e92f688 working copy · Edge 1 | 500 | 57.70 | 116.00 | 183.50 | 461.60 | 40 |
| e92f688 · Chrome 3 | 500 | 60.10 | 99.20 | 144.30 | 180.10 | 25 |
| e92f688 · Edge 2 | 500 | 70.15 | 104.30 | 124.50 | 279.30 | 35 |
| 51ed7a5 · Chrome | 500 | 77.40 | 186.80 | 329.30 | 1392.70 | 129 |
| 51ed7a5 · Edge | 500 | 70.25 | 169.20 | 255.20 | 327.80 | 88 |
| 748eb20 · Chrome | 500 | 64.60 | 91.40 | 119.90 | 184.10 | 14 |
| 748eb20 · Edge | 500 | 70.80 | 188.60 | 263.90 | 363.40 | 114 |

The local host ran Windows 11 on two physical cores with approximately 8 GB RAM, shared with other work. Local tests used the specified isolated build. The second hosted run had 52 late observations dominated by persistence and five dominated by processing. In the final hosted run, all seven late observations were in Chrome and had persistence as their longest stage. In the final local trials 128 of 1,000 observations missed the deadline. Delivery was the longest stage in 95 of those observations, ingestion in 21, persistence in 10 and processing in two. The delivery interval includes the local server and browser scheduling. The measurements do not isolate network time. All stage measurements are in the accompanying JSON. The first hosted run passed the threshold on that particular machine. The repeated failures rule out a general timing claim.

The next capacity experiment should isolate storage latency and writer queueing on the same reserved machine, then repeat the full authenticated workload with foreground browser sessions. The current Python and SQLite path cannot be advertised at 100,000 durable reports/s on this evidence. Preserve full synchronous writes, queue bounds, the audit ledger, replay protection and recovery in any alternative design. Ordinary scheduling, signed packaging and the Angular interface can be evaluated separately from a high-rate intake service.

## Calculations and review · #65, #77, #78, #80, #101 and #116

The [rehearsal jobs](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52936015474) ran on e92f688. Three HTTP walkthroughs exercised Fast twice and Lean once, two resets, rollback and a restart. Fast finished at 09:54 with 136 staff-minutes both times. Lean finished at 09:59 with 83. Interruption coverage included reservation, two partial deliveries, rollback, a lost reply and reconnection. The unaffected exercise retained its original generation. Chrome played both fictional Lantern Basin story orders at normal speed.

| Measured workload | Elapsed time | Evidence |
|---|---:|---|
| 24-hour support schedule, 48 activities | 0.7640, 0.0461, 0.0481 s | Three identical result hashes. All three met 900 seconds and 100×. |
| 30-minute Fast schedule | 0.1130, 0.0548, 0.0459 s | Three identical result hashes. |
| 100, 1,000 and 2,000 paired cases | 3.19, 62.58, 138.90 s | 200, 2,000 and 4,000 jobs with no failures, omissions or duplicates. |
| Cancellation of a separate 4,000-job batch | 1.80 s | Late publication was denied. |

These workloads include queueing, computation, publication and retrieval. The day result measures a discrete schedule with two worker processes. It cannot establish animation speed, real-world tactical predictions or arbitrary scenario throughput. [All 20 engineering criteria](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52936006161) were measured. The result is explicitly engineering only.

## AI, signed installation and recovery · #79, #109, #114, #117 and #118

The [model report](ai-retest-31.md) covers 98 evaluator and reproducibility checks. The scheduling model correctly classified 1,051 of 1,080 synthetic labels at the 0.5 cutoff. Brier loss was 0.01859 against 0.19788 for the constant comparator. A separate choice test had 1,257 successful recommendations, 294 misses and 2,769 abstentions. The two queue model versions each replayed 1,200 workloads. Actual historical model accuracy remains unknown. A custodian must supply approved held-out outcomes and a separate reviewer must assess both models before sign-off.

The [security report](security-retest-31.md) records local access, migration, signing and recovery checks. The three hosted installations each verified 1,901 signed files, 130 routes, 205 assets and two restored stores. Each retained all 12 receipt identities on retry, rejected crossed keys and prior sessions, verified rotation and recovered the original backup. The offline client had empty package caches. The builder acquired locked dependencies before the drill. Python socket controls recorded no unexpected denials. These checks leave native network isolation, protected storage, key custody and independent assessment open. No production credentials or private records were used.

## Endurance and operator checks · #77, #103, #104, #106 and #117

The first 30-minute mixed-source trial on e92f688 verified 90,000 receipts across 3,600 batches and 10,000 records, including 5,200 conflicts, 25 replayed reports and restart. Of 1,800 one-second cycles, 55 finished late. In 36 of those cycles the work itself took at most one second. The longest run of missed deadlines was 36 cycles. The rate averaged 50 reports/s with the deliberate pacing. That average hides the delays.

The repeat on 51ed7a5 recovered all 90,000 receipts, verified the 3,600 batches, reproduced 5,200 conflicts and replayed 25 reports. It had 41 late cycles. The longest stretch was 18 cycles and 32 late cycles spent at most one second doing the work. The p95 cycle lasted 124.35 ms, p99 was 6.97 seconds and the maximum was 13.10 seconds. These are schedule-relative deadlines, measured separately from visible browser updates. The final chart-only commit retained this backend.

A separate 30-minute exercise clock trial on e92f688 ran two exercises at 4×. Each confirmed 597 batches with no reissued batch, report duplication or sequence gap. The p95 confirmation intervals were 3.232 and 3.393 seconds with maxima of 8.807 and 9.362 seconds. Prepared-report cadence and visible business-record latency are separate measures.

A Fast rehearsal logged a Windows 10054 during asynchronous socket shutdown. Two Edge resets also logged HTTP 409 on a mapping request. The reset checks confirmed a new exercise generation, ten fresh records and no stale comparison. The Chrome repeat logged a successful reset and completed the full workflow. The retry did not reproduce the transport warning. No old data was displayed and no error handler or permission check was suppressed.

The Edge journey suite passed all 20 tests on 51ed7a5 and all 20 again on 748eb20 using isolated production bundles. Coverage included offline worksheet checks, service queue branches, delayed and cancelled studies, automatic analysis, live record revision, two-session receipt history and access after reset, Fast twice and Lean, administrative and audit roles, matched Monte Carlo replay, land/sea/air scene playback and restricted fictional battle access. Superseded decisions retained only their timeline. The earlier six-test Edge subset overlaps this suite. On 748eb20 the final Edge tests logged three mapping HTTP 409 responses during reset and one Windows 10054 connection close during a page change. The final CI logged two mapping conflicts. All North Hall transitions passed. A follow-up Edge trial repeated five scope resets from Compare through Site picture. Every reset and mapping response in that short trial returned 200, the exercise generation changed and the ten initial records and four availability counts matched each time.

To check the longer route, extra browser listeners compared the generation on each mapping request to the generation before reset. They logged only match flags, response codes and request timing relative to the reset submission. In the two completed Fast rehearsals the reset returned 200 for the original generation and the mapping read returned 200 for the new generation. An additional Fast 2 attempt timed out waiting for the enabled Run projection button to stabilise in the 12-second trial click. No projection was submitted by that click. The unchanged case passed in a fresh Edge profile. The server requests a resynchronisation when the generation changes. An in-flight read with an old generation could account for a 409, but neither instrumented completion reproduced it. Preserve that uncertainty, both browser timeouts and the connection shutdown diagnostics under #103.

The [Firefox ESR report](firefox31.md) covers six roles, native zoom through 200%, keyboard interaction, read-only guidance and computed names for all four chart values on e92f688. The final 748eb20 test passed on its first profile, including separate numeric count checks. The same targeted access test passed in both Chrome and Edge on the final bundle. An earlier Firefox trial timed out at the overview before the final chart correction. A fresh profile completed. Chrome checked all 24 catalogue entries on the isolated frontend. A local Chrome Lean rehearsal on 748eb20 timed out while clicking an enabled control under CPU contention. The unchanged test passed in a fresh run with the original timeouts. Retain the timeout as a reliability finding. No individual browser pass covers every release configuration.

### Additional checks on 748eb20

- **Exercise creator.** Two Chrome tests used the installed Qwen2.5 0.5B Q4_K_M model. Separate descriptions produced equipment-readiness and air exercises. Editing, event regeneration, validation, saving, simulation, playback, decision-owner approval and reviewer access after reload passed. [The test procedure](connected-mvp.md) uses the UI for creation, approval and replay and authorised API calls for feed, baseline, projection and comparison setup. No external model service was used. These checks establish integration only.
- **3D navigation.** Chrome 159.0.8154.113 visited Glass Yard, Cloud Field and Blue Quay four times each in one page lifetime. Playback advanced and the canvas was removed on every return. All 12 area entries opened the scripted tour within 2.57 seconds. In three of 12 visits the Play click through the visible Pause assertion exceeded 200 ms. Those measurements were 269.87 ms in Glass Yard, 333.04 ms in Cloud Field and 259.41 ms in Blue Quay. They include browser-driver interaction. Of 720 browser animation callback intervals, 719 were at most 33.3 ms. One interval in the cold Glass Yard visit exceeded that budget. After garbage collection each cycle retained two documents, 995 DOM nodes and 103 listeners. The JavaScript heap grew from 11,666,256 to 12,831,736 bytes. This short headless test cannot exclude a longer-term leak or establish GPU memory, actual presentation timing or disconnected display quality. The timing file includes all 12 visits.

A separate 1280×720 Chrome test reused the navigation test with two timing listeners on the real Play button. Each activation measured from the pointer-down event timestamp to the animation callback after the visible Pause label had a nonzero width. The 12 input timings ranged from 18.3 to 44.2 ms. During the same visits, the automation timer exceeded 200 ms once, at 243.86 ms for an input timing of 24.1 ms. All 720 intervals were within the browser callback budget in this additional trial. This isolates some test-driver overhead. Keep the original three delays in the record. Neither headless trial measures frame presentation on the disconnected laptop.

## Regression results for 748eb20

[Offline foundation](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52942724740) passed in Windows CI. The [first](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52935857346) and [second](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52938877716) versions each failed the original chart-count test. The final revision restored the four separate numeric values, retained their full accessible labels and passed the same check.

| Check | Result |
|---|---|
| Backend | 1,215 passed. The test client emitted one Starlette deprecation warning. |
| Angular | 879 passed. |
| Default Playwright run | 148 passed. 31 tests required separate settings. |
| Conditional Playwright runs in the same job | Registration 2/2, analysis retry 1/1, exercise collection, accessibility and review 19/19. Together with the default run this gives 170 passes. |
| Session checks | Five sessions passed the race, retry, CSRF, permission revocation and audit checks. Presentation review requested at least four physical cores and verification of hardware-accelerated WebGL 2. |

Nine cases were outside the normal CI job. Chrome ran the two local-model exercises and navigation test on 748eb20. The four unattended Lantern passes and population trial ran separately on e92f688. The five-session latency test ran on all three versions and failed on the final one. A green regression run leaves these separate release gates in place.

All [18 hosted playback checks](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52936015474/job/163890259452) passed on e92f688. They included Geography A→B, Geography B→A, Review A→B and Review B→A at 1×. A new viewer must still explain the events without assistance. The 748eb20 collection tests verified approval, observation, evidence retention and review in Glass Yard, Lantern Basin, Cloud Field and Blue Quay using test accounts.

## Scene inventory and playback

The read-only `python tools/scene_inventory.py` check matched the [preserved inventory](../measurements/scene-inventory.json). The checker and all three source packages were identical to 748eb20. It verified 212 detail digests for 53 families across 89 placements. Each family includes near, medium, far and proxy geometry.

| Exercise | Placements | Detail digests | Remaining approval |
|---|---:|---:|---|
| Lantern Basin | 13 including both crew | 24 | Internal provenance only for all six families |
| Cloud Field | 42 including eight aircraft and eight people | 100 | 25 families awaiting review |
| Blue Quay | 34 including eight vessels, a parked aircraft and eight people | 88 | 22 families awaiting review |

The [seek tests](../../frontend/e2e/scene-tracks.spec.ts) passed on 748eb20. They sample both 90-second air and harbour tracks every half second, including both endpoints. They check finite poses, source IDs, captions, parent bindings, reverse seeks and reduced motion. Visual checks must still confirm continuous body and prop contact, visibility, detail transitions and placement on the presentation device. The integrity result does not grant distribution rights.

## Issue closure review

The live repository had 124 issues on 31 December, including [the tracker](https://github.com/pavanraghavakumar/Digital-Twin/issues/107). Of 123 delivery issues, 98 were closed. The remaining 25 had 50 checked and 79 unchecked acceptance items. Each fraction below records existing GitHub checklist marks. Some tickets also require release conditions outside their checklist. In particular, the measurements in #116 are complete while the latency target remains unmet. None of these 25 tickets has evidence for final closure. The tracker stays open with them.

| Issue | Checked | Evidence still required for closure |
|---|---:|---|
| [#65](https://github.com/pavanraghavakumar/Digital-Twin/issues/65) | 2/4 | Planning rehearsals ran. The initial air and harbour asset review, named walkthrough and independent retest of findings are outstanding. |
| [#74](https://github.com/pavanraghavakumar/Digital-Twin/issues/74) | 3/5 | Both story orders played in the trial. Verify the two crew members, caption timing, impact transitions, pristine reset, detail levels and signed asset rights at both viewing distances. |
| [#76](https://github.com/pavanraghavakumar/Digital-Twin/issues/76) | 2/5 | Record all four DR-14 tests, both deadlines and the 45-second hold. Obtain the first-time viewer’s unaided answers and the named offline review. |
| [#77](https://github.com/pavanraghavakumar/Digital-Twin/issues/77) | 4/5 | The hosted 4× feed ran 30 minutes and recovered from interruptions in separate checks. Obtain the named R2 review of the worked example and both edge cases. |
| [#78](https://github.com/pavanraghavakumar/Digital-Twin/issues/78) | 4/5 | The browser exercised decisions, supersession and review. Obtain named R3 HTTP and browser evidence for ambiguous and stale inputs at each replay cursor. |
| [#79](https://github.com/pavanraghavakumar/Digital-Twin/issues/79) | 3/5 | The restore comparison and key rotation were retested. Verify the complete R4 legacy, missing-asset, interruption, rollback and offline replay matrix on one installation. |
| [#80](https://github.com/pavanraghavakumar/Digital-Twin/issues/80) | 1/4 | Fast repeated and Lean completed separately. Record the unaided presenter’s DR-05.T2 runs, both reset checks and the complete Phase 4 review. |
| [#94](https://github.com/pavanraghavakumar/Digital-Twin/issues/94) | 1/5 | Cloud Field playback ran. Inspect all eight aircraft near and far, including boarding, lift, cockpit occupancy, landing gear, clearance and two seeks. Confirm rights and levels of detail. |
| [#95](https://github.com/pavanraghavakumar/Digital-Twin/issues/95) | 1/5 | Verify infrastructure counts, source evidence, stale status, recovery and the accessible alternative at the reviewed detail levels. Sign off on asset rights. |
| [#96](https://github.com/pavanraghavakumar/Digital-Twin/issues/96) | 1/5 | Inspect pilots, marshals, technicians and the operator at normal speed, after seeks and with reduced motion. Check prop contact, no duplicate occupancy and asset rights. |
| [#98](https://github.com/pavanraghavakumar/Digital-Twin/issues/98) | 1/5 | Blue Quay playback ran. Inspect eight vessels and the separate parked aircraft, waterlines, deck attachment, submerged views, wake behaviour, two seeks and provenance. |
| [#99](https://github.com/pavanraghavakumar/Digital-Twin/issues/99) | 1/5 | Check all eight shore and deck personnel, lift and line contact, crane motion, berth evidence with graphics disabled, recorded completion and rights. |
| [#101](https://github.com/pavanraghavakumar/Digital-Twin/issues/101) | 5/6 | The day schedule and queue checks passed on the bounded workload. Retain the measured shortfalls and obtain the named F04 and F11 reviews. |
| [#102](https://github.com/pavanraghavakumar/Digital-Twin/issues/102) | 1/8 | The three-area loop ran. Reconcile all scene assets, seek and recovery cases, presentation requirements and AI-01.T5 on the reviewed installation. |
| [#103](https://github.com/pavanraghavakumar/Digital-Twin/issues/103) | 0/7 | Browser role and keyboard checks ran. The full R5 route, dialog, fallback and error review, unaided answers and independent finding retests remain. |
| [#104](https://github.com/pavanraghavakumar/Digital-Twin/issues/104) | 0/6 | Measure the complete low-detail and full-cast runs on the disconnected presentation machine. Review delayed controls, retained GPU resources and visible updates with all feeds active. |
| [#105](https://github.com/pavanraghavakumar/Digital-Twin/issues/105) | 3/7 | An operator must independently follow the guides through rehearsal, scoped reset and restoration of an older archive using the original assets. |
| [#106](https://github.com/pavanraghavakumar/Digital-Twin/issues/106) | 0/7 | Freeze a candidate. Repeat automated and human rounds on the same revision after outstanding defects, performance and independent approvals are resolved. |
| [#108](https://github.com/pavanraghavakumar/Digital-Twin/issues/108) | 5/8 | Both story orders ran in Chrome. Verify approved fictional asset provenance, disconnected entry through Geography and Review and accessible fallback on the same build. |
| [#109](https://github.com/pavanraghavakumar/Digital-Twin/issues/109) | 4/7 | Both versions replayed synthetic inputs. AI-01.T5 requires independent evaluation on authorised held-out observations. |
| [#114](https://github.com/pavanraghavakumar/Digital-Twin/issues/114) | 1/3 | The signed installation and rotated-key restore passed in isolation. Confirm native egress restrictions, protected storage, ACLs and key custody with the assessor. |
| [#115](https://github.com/pavanraghavakumar/Digital-Twin/issues/115) | 2/3 | The original transfer, duplicate and midpoint restart checks passed. The presentation-laptop p95 filter and summary evidence and 100,000/s durable rate remain outstanding. |
| [#116](https://github.com/pavanraghavakumar/Digital-Twin/issues/116) | 3/3 | The three reporting tasks are checked. The strict synchronisation target failed again. Repeat both the timing and day tests independently on the reviewed workload. |
| [#117](https://github.com/pavanraghavakumar/Digital-Twin/issues/117) | 1/3 | Obtain separate review of fresh and migrated installations, OS-level isolation, access controls, saturation, interruption, recovery and residual risks. |
| [#118](https://github.com/pavanraghavakumar/Digital-Twin/issues/118) | 1/3 | Evaluate each frozen model separately using approved outcomes and independent reviewers. Synthetic calibration leaves both historical decisions open. |

## Decision and handoff

- The application team owns the missed intake and synchronisation targets. Keep #101, #115 and #116 open and retain failed rounds. Use the same workload, thresholds and durability checks during the next run.
- The data custodian, model reviewers and security assessor own the independent checks in #109, #114, #117 and #118. Pending approval continues to block release.
- The operator and customer must complete #103, #104 and #106 on one frozen candidate. The offline worksheet contains the 129 criteria from 25 open delivery issues. They were checked against the live issue text on 31 December. #107 remains the master tracker. No customer or reviewer result was entered by automation.
- Production verification must use an identified bundle and process revision. The live service on port 8765 returned a healthy database and running worker. The final poll found four unexpired sessions, including two recently active. The login page served `main-XJDCSLTP.js` at that check. The isolated final browser trials used `main-HA5QRLEF.js`. The live application and its records were left untouched.

### Reproducing these checks

Run with the locked project dependencies on an isolated Windows installation. The GitHub workflows linked above record the exact commands. Use `tools/check.py` for contracts, tests, browser scenarios and session checks. Use `tools/scale_information.py --entities 100100 --restart-midway --burst --seconds 60` and `tools/soak_information.py --seconds 1800` on separate runs with sufficient free space. For each browser, set `AIMI_PROFILE_SYNC=1`, `AIMI_PROFILE_SAMPLES=250`, `AIMI_ENFORCE_SYNC=1` and `AIMI_BROWSER` to `chrome` or `msedge`. Run `node tools/e2e.mjs e2e/performance/information.spec.ts` from the frontend directory. Retain each output before the next run. Use `AIMI_E2E_WEB` to pin an isolated production build. The [offline model](ai-retest-31.md) and [recovery](security-retest-31.md) reports give their own prerequisites.
