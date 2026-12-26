# Acceptance audit of open tickets

**26 December 2026 · Hold all 65 open tasks and tracker #107.** The [saved issue index](../measurements/issues.json) contains 366 task checks and 123 tracker checks. Every open task has a wave entry gate. None is eligible for unconditional closure on the evidence reviewed. The [Wave 3 record](../phase-reviews/wave-3.md) still holds #51 for the six manual walkthroughs, fixture approval, land artwork and rights, hardware and named acceptance, even though the issue index marks #51 closed.

This desk audit compared the stored checklists with the [implementation order](../../documentation/IMPLEMENTATION_WAVES.md), test assertions, phase records and saved measurements. It did not rerun the suites, authenticate reviewers or change any ticket. After publication, the GitHub read-back index SHA-256 is `a4a9180cc505cad29929b0afb5ff6c19f7155c99702deefd467745f4a588a71d`. Recheck changed issue bodies and candidate revisions before a closure decision.

- **Technical candidates for recheck.** The [earlier verification register](../phase-reviews/waves-4-5/verification.json) has no outstanding item markers for #52, #53, #55, #63, #66, #68, #72 and #73. It explicitly records a hold and no human reviewer. All 30 body hashes now differ after publication of the engineering notes. The 164 original checklist texts still match the GitHub read-back in order. Keep the earlier review as a historical record.
- **How to read the tables.** The Checks column gives the number of acceptance items, including shared conditions. The links identify relevant tests or measurements. The last column highlights the evidence needed in addition to the section’s gate and the issue’s listed dependencies. A pass needs a result tied to the reviewed revision.
- **Common checks.** Where specified, retain the worked example and two failure cases, including unchanged state. For API work, verify allowed and denied actions, scope, stale writes, synthetic origin, audit and contract coverage against the [role matrix](../../backend/tests/access/test_route_matrix.py). For UI work, retain real-client keyboard, narrow-screen, loading, empty, error and recovery results and the updated guide. For artwork, reconcile unique IDs, rights, revisions, checksums, three detail levels, captions, tested counts and missing counts.

The Git version of the issue index uses LF line endings. Its SHA-256 is `f66e01ed16571469a5443cb70d1974cda5cf1b6fa6c483473232773774a87c9a`. The read-back hash above includes the original Windows line endings. See the [application review](application-review.md) for the subsequent automated runs and open acceptance conditions.

## Wave 4 · 14 tasks and 75 checks

[Planning review](../phase-reviews/wave-4.md) · [Engineering results](../phase-reviews/waves-4-5/results.md) · Entry requires #51. The six automated F04–F06 measurements cannot supply the required manual passes or #65 approval.

| Issue | Checks | Test or record | Validation scope | Evidence still needed |
| --- | ---: | --- | --- | --- |
| [#52](https://github.com/pavanraghavakumar/Digital-Twin/issues/52) | 5 | [Simulation][] · [Options][] | Freeze checks reject invalid horizons, incomplete snapshots and named graph cycles. Staffing and event-time changes affect distinct digests. | Reconcile the changed issue body against the tested objective, resource and no-queue failure cases. |
| [#53](https://github.com/pavanraghavakumar/Digital-Twin/issues/53) | 4 | [Engine][] · [Essential][] | Property tests cover ties, capacity, blocked work and partial charging. The rehearsal records all three North Hall finishes. | Reconfirm the 90% branch floor on the reviewed engine. The earlier 139/140 result covers the simulation module. |
| [#55](https://github.com/pavanraghavakumar/Digital-Twin/issues/55) | 5 | [Options][] | Version 2, retained old runs, stale edit rejection, reference switching, dismissal and no-reference search are covered. | Show that simultaneous head edits produce one successor and no misleading event. The version collision test resubmits a stale edit sequentially. |
| [#54](https://github.com/pavanraghavakumar/Digital-Twin/issues/54) | 7 | [Simulation][] · [Planning capture][] | Lease recovery, stale completions, immutable results, repeat digests and later reports have executable tests. | Record the two manual F04 passes, including request-to-persistence timing and the frozen value after a new report. |
| [#56](https://github.com/pavanraghavakumar/Digital-Twin/issues/56) | 7 | [Options][] · [Planning capture][] | Tests compare staffing, Pareto choices, shortage explanations and the 2,000/2,001 search boundary. | Record both manual F05 results, including edited version 2, and link the 90% search coverage check to this revision. |
| [#57](https://github.com/pavanraghavakumar/Digital-Twin/issues/57) | 5 | [Planning UI][] · [Planning browser][] | Two snapshots, projection results, elapsed effort and navigation are exercised. | Record the 360 px keyboard path for incomplete, never-started, failed and unavailable-engine states, including recovery and return. |
| [#58](https://github.com/pavanraghavakumar/Digital-Twin/issues/58) | 5 | [Planning UI][] · [Planning browser][] | Generation, activity validation and draft protection are exercised. | Demonstrate stale edit recovery, preserved focus, no reference, insufficient budget and an inconclusive search in the real client. |
| [#59](https://github.com/pavanraghavakumar/Digital-Twin/issues/59) | 6 | [Decisions][] · [Planning capture][] | Compared runs show five minutes saved for 45 extra staff-minutes. A different baseline excludes ranking. | Record manual F06.A1, including a changed event time, incomplete result and immutable comparison membership. |
| [#63](https://github.com/pavanraghavakumar/Digital-Twin/issues/63) | 5 | [Simulation][] · [Recovery][] | Repeated playback leaves evidence counts unchanged. Tests cover missing artwork, historical pins and incomplete intervals. | Confirm the reviewed package upgrade and scene-metadata cases preserve every original timing, effort and attainment value. |
| [#60](https://github.com/pavanraghavakumar/Digital-Twin/issues/60) | 6 | [Decisions][] · [Integrity][] | Role denial, audit rollback, racing revisions, retained evidence and attempt pinning are exercised. | Record manual F06.A2 with separate identities, original evidence and the successor’s author, reason and time. |
| [#61](https://github.com/pavanraghavakumar/Digital-Twin/issues/61) | 5 | [Planning UI][] · [Planning browser][] | Signed deltas, suppressed missing finishes and comparison replay are exercised. | Demonstrate live results preserving an open draft and owner controls after replay at narrow width and zoom. |
| [#62](https://github.com/pavanraghavakumar/Digital-Twin/issues/62) | 5 | [Draft controls][] · [Planning browser][] | Owner selection, draft invalidation and previous approval history are exercised. | Record planner and administrator denial, reconciliation after a stale revision, and navigation to the earlier assumption and reports. |
| [#64](https://github.com/pavanraghavakumar/Digital-Twin/issues/64) | 6 | [Planning UI][] · [Planning browser][] | Fast replay, comparison switching and cursor sampling are exercised. | Complete DR-13 for all three plans from both origins and repeat with delayed, revised and sampled runs, missing models and failed cases. |
| [#65](https://github.com/pavanraghavakumar/Digital-Twin/issues/65) | 4 | [Essential][] · [Asset trial][] | Local rehearsal records Restricted, Current, Fast and Lean. The asset trial inspected isolated aircraft and harbour samples. | Obtain the planning walkthrough, preliminary air and harbour review and independent finding retests. Resolve the earlier #51 hold. |

## Wave 5 · 16 tasks and 89 checks

[Execution review](../phase-reviews/wave-5.md) · Entry requires #65. The automated North Hall rehearsal and the timed Lantern playback runs do not provide unaided observer results. Record R2, R3, R4 and all four DR-14 checks separately.

| Issue | Checks | Test or record | Validation scope | Evidence still needed |
| --- | ---: | --- | --- | --- |
| [#66](https://github.com/pavanraghavakumar/Digital-Twin/issues/66) | 6 | [Decisions][] · [Execution races][] | Changing the approval leaves the active attempt pinned. Corrections, duplicate confirmations and foreign attempts are exercised. | After #65, reconcile attempt windows, rejected publications and selected-branch-only outcomes against DR-02.T5. |
| [#72](https://github.com/pavanraghavakumar/Digital-Twin/issues/72) | 5 | [Stories][] · [Lantern report][] | A arrives at 37/39, B at 37/incomplete and changed A at 37/41. Reopening A returns the original count. | After #65, retain DR-14.T4 evidence for the changed map, timeline and held deadline with identical scripted cues. |
| [#74](https://github.com/pavanraghavakumar/Digital-Twin/issues/74) | 5 | [Story frames][] · [Lantern report][] | Tests compare opening poses, reveal timing, damage persistence and captioned frames. | Obtain signed provenance and near/far review of both crew, contact, captions, model detail, impacts and pristine reset. |
| [#67](https://github.com/pavanraghavakumar/Digital-Twin/issues/67) | 5 | [Decisions][] · [Feed][] | Rate-parametrized tests cover Fast and Lean. The clock trial checks receipt timing and shortened stops. | Retain a reviewed DR-02.T3 record for each speed, reset and branch with the 09:40 receipt and Fast 09:49 completion. |
| [#68](https://github.com/pavanraghavakumar/Digital-Twin/issues/68) | 5 | [Decisions][] · [Picture][] | As-of replay tests cover the late report, conflicts, corrections and withdrawal. | Compare a complete rebuild with the last live state and verify earlier decision visibility and read-only replay on the reviewed version. |
| [#73](https://github.com/pavanraghavakumar/Digital-Twin/issues/73) | 6 | [Stories][] | Pair checks cover duplicate and wrong runs, invalid versions, revoked access, restored bindings and unchanged evidence. | Reconcile DR-14.T3 reads and negative cases with the reviewed package and restored revision. |
| [#69](https://github.com/pavanraghavakumar/Digital-Twin/issues/69) | 7 | [Decisions][] · [Execution capture][] | A 20-minute projection and 24-minute observation resolve to the source report. North Hall tests also cover missing outcomes and note corrections. | Record manual F07.A1 and A2, including ambiguous outcomes, competing edits and preserved owners after reopening. |
| [#77](https://github.com/pavanraghavakumar/Digital-Twin/issues/77) | 5 | [Interruption][] · [Soak][] | Interruption stages, lost replies and one-minute cadence have local evidence. The older 4× soak recorded 589 confirmations per exercise. | Repeat the 30-minute run on the qualified machine after the fixes and retain R2, power, contention and restart observations. |
| [#70](https://github.com/pavanraghavakumar/Digital-Twin/issues/70) | 5 | [Planning browser][] · [Draft controls][] | Review cursor, source fields, lessons and follow-ups have client checks. | Walk through two attempts reusing activity codes, field errors, protected drafts, keyboard focus and restored selection. |
| [#71](https://github.com/pavanraghavakumar/Digital-Twin/issues/71) | 7 | [Execution capture][] · [Recovery][] | Loopback tests open, import, run and decide, then restart API, worker and feed and recover the decision and note times. | Record manual F08.A1 and A2 with physical disconnection, local-only browser traffic and the ordered-update failure cases. |
| [#75](https://github.com/pavanraghavakumar/Digital-Twin/issues/75) | 6 | [Lantern browser][] · [Score tests][] | Browser checks cover both orders, seek credit, return context, text fallback and reduced motion. | Record the full DR-14.T2 keyboard and accessibility review, including both entry points, refresh, interrupted playback and sign-out. |
| [#78](https://github.com/pavanraghavakumar/Digital-Twin/issues/78) | 5 | [Decisions][] · [Execution races][] | Revision races, per-attempt variance and rejection without partial writes are exercised. | Supply named R3 HTTP and browser results for ambiguous, superseded and stale evidence at each cursor, including no false stream events. |
| [#79](https://github.com/pavanraghavakumar/Digital-Twin/issues/79) | 5 | [Recovery][] · [Archives][] | Tests cover lost processes, pinned versions, legacy migration, retention and storage fault injection. | Supply named R4 evidence for separate scoped and global resets, disconnected real restore, missing artwork, rollback and inactive leases. |
| [#108](https://github.com/pavanraghavakumar/Digital-Twin/issues/108) | 8 | [Score browser][] · [Stories][] | Scorecard tests cover original, changed, tied and incomplete arrivals, input isolation and access loss. | Attach approved provenance, both disconnected viewing orders and accessible fallback evidence, including focus restoration and session invalidation. |
| [#76](https://github.com/pavanraghavakumar/Digital-Twin/issues/76) | 5 | [Lantern report][] · [Stories][] | Automated DR-14 evidence includes deadline holds, changed arrivals and invalid pair checks. | A first-time observer must complete DR-14.T1. Obtain separate T2–T4 reviews, rights clearance and a retest record. |
| [#80](https://github.com/pavanraghavakumar/Digital-Twin/issues/80) | 4 | [Essential][] · [Planning browser][] | The automated sequence covers Fast twice with scoped reset, then Lean, with decisions and recorded results. | Complete unaided DR-05.T2, verify the eight-minute limit and attach DR-05.T1, R2–R4, F07–08, ground and both Lantern orders. |

## Wave 6 · 29 tasks and 169 checks

[Advanced review](../phase-reviews/wave-6.md) · Entry requires #76 and #80. For #81–88 link restart digests and queue-to-commit measurements to #101 and the independent offline work in #117. For #89, #90 and #115 keep the 1,000-record transfer, large-population reconciliation and sustained write-rate trials separate.

The [picture routes](../../backend/aimi/dt/picture_routes.py) support `GET /changes?field=area` and `GET /records?ref=`. The [transfer test](../../backend/tests/test_analysis_captures.py) compares area changes with individual histories, follows the original report and rejects conflicting filters and invalid cursors. The [area changes panel tests](../../frontend/src/app/dt/picture/area-changes.spec.ts) cover paging, retry, access loss and replacement coordinates.

| Issue | Checks | Test or record | Validation scope | Evidence still needed |
| --- | ---: | --- | --- | --- |
| [#81](https://github.com/pavanraghavakumar/Digital-Twin/issues/81) | 7 | [Batches][] | Fixed and seeded cases exercise stable sample IDs, ordering, allowed ranges, invalid draws and frozen membership. | Review units and distributions, reproduce the same draws after restart and reconcile cross-option inputs with #101 and #117. |
| [#86](https://github.com/pavanraghavakumar/Digital-Twin/issues/86) | 7 | [Engine][] · [Rehearsal][] | Pending, active and already completed targets, temporary shortages and ignored events have scheduler tests. | Reproduce the frozen event digest across restart and trace simultaneous and blocked work through intermediate resource waits. |
| [#89](https://github.com/pavanraghavakumar/Digital-Twin/issues/89) | 8 | [Profiles][] · [Analysis capture][] | One transfer changes 400/350/250 to 399/351/250. The history link opens the source and the old point clears. | Record manual F11.A1, laptop p95 ≤1 s, mixed concurrent moves and restart reconciliation. |
| [#91](https://github.com/pavanraghavakumar/Digital-Twin/issues/91) | 8 | [Profiles][] · [Information boundaries][] | Six profile families, duplicate imports, conflicting evidence and the late correction have synthetic tests. | Complete DR-19 with reviewed units, unsupported versions, older packages and the two-source replay and resolution races. |
| [#93](https://github.com/pavanraghavakumar/Digital-Twin/issues/93) | 5 | [Environment][] · [Training browser][] | The twelve light and weather combinations, seeks and stable selected position are exercised. | Check pause, camera recovery, context restoration, keyboard, low detail, 360 px and zoom with no clock or evidence mutation. |
| [#95](https://github.com/pavanraghavakumar/Digital-Twin/issues/95) | 5 | [Training][] · [Training browser][] | The fixture checks placements, attachments and digest changes. The browser opens a station report. | Verify infrastructure counts, near/far detail and rights. Review imagery, a stale status and recovery in both 3D and accessible views. |
| [#98](https://github.com/pavanraghavakumar/Digital-Twin/issues/98) | 5 | [Training][] · [Training browser][] | Vessel counts, deck aircraft, depth at 44 seconds and resurfacing at 56 seconds have checks. | Review waterlines, hull attachment, tug route, berth, wakes and low-detail cutaway on pause and seek. Obtain rights clearance. |
| [#109](https://github.com/pavanraghavakumar/Digital-Twin/issues/109) | 7 | [Behaviour][] · [Behaviour browser][] | Local tests vary service contention, repeat inputs, revoke grants, reject future data and replay prior model versions. | Complete AI-01.T5 with authorised held-out data, an independent assessor and the predeclared threshold. Synthetic tests leave the model unvalidated. |
| [#111](https://github.com/pavanraghavakumar/Digital-Twin/issues/111) | 3 | [Fusion][] · [Projection][] | Tests cover resolution, authority, contradictory and corrected inputs, quarantine and batch rollback. | Supply authorised representative records and reconcile every winner after restart, including racing resolutions and denial with unchanged evidence. |
| [#114](https://github.com/pavanraghavakumar/Digital-Twin/issues/114) | 3 | [Offline][] · [Restore trial][] | Temporary-key recovery matched local stores. Tests reject changed media, bad pins, schema drift and partial writes. | Demonstrate clean-cache installation with physical egress isolation. Independently verify custody, rotation, loss, permissions and recovery in #117. |
| [#82](https://github.com/pavanraghavakumar/Digital-Twin/issues/82) | 8 | [Batches][] · [Analysis capture][] | Five cases with a forced failure yield four evaluated. Selective retry, racing requests, cancellation and lease fencing are tested. | Record manual F09.A2 and reconcile at least 1,000 paired cases through process loss, duplicate replies and resource pressure. |
| [#87](https://github.com/pavanraghavakumar/Digital-Twin/issues/87) | 8 | [Rehearsal][] · [Analysis capture][] | The six-minute handover traces to sign-off. The revised schedule retains the event ID and changes attainment. | Record manual F10.A1, including effort, failed and retried attempts, reload and unchanged recorded outcomes. |
| [#90](https://github.com/pavanraghavakumar/Digital-Twin/issues/90) | 7 | [Virtual records][] · [Profiles][] | API keyset enumeration and transfer filters are tested. A virtual record list is present. | Prove first-to-last keyboard scrolling with no gaps, focus and filter preservation under writes, linked totals and laptop timing. |
| [#92](https://github.com/pavanraghavakumar/Digital-Twin/issues/92) | 7 | [Training browser][] · [Information browser][] | Browser scenarios inspect original evidence and historical updates under changed visibility. | Check all six layer toggles, accessible legend, receipt-time corrections and offline reconnect without changing totals, focus or evidence. |
| [#94](https://github.com/pavanraghavakumar/Digital-Twin/issues/94) | 5 | [Training][] · [Training browser][] | Aircraft inventory, cockpit state, transport parking and deterministic seeks are exercised. | Inspect eight aircraft near and far, including lift, landing, gear, loading and rotor clearance. Obtain rights and motion approval. |
| [#99](https://github.com/pavanraghavakumar/Digital-Twin/issues/99) | 5 | [Training][] · [Training browser][] | The inventory checks shore actors and equipment. The station exposes the unconfirmed service state. | Verify eight crew, lift and line contact, boarding, crane poses and the berth board after a recorded completion and graphics failure. |
| [#112](https://github.com/pavanraghavakumar/Digital-Twin/issues/112) | 3 | [Fusion][] · [Information browser][] | Two-session tests exercise report visibility, source grants, history, gaps and revocation. | Prove reconnect across reset and clock-only expiry with no focus jump or duplicate. Reconcile paired client timings and breaches with #116. |
| [#115](https://github.com/pavanraghavakumar/Digital-Twin/issues/115) | 3 | [Scale trial][] · [Load trial][] | 100,100 records reconciled after reopening. A separate 60-second test committed 46,000 events at 706.63/s including drain. | The 100,000/s target was missed. Retest mixed writers, backpressure, restart mid-load, outages and durable reconciliation with resource readings. |
| [#83](https://github.com/pavanraghavakumar/Digital-Twin/issues/83) | 8 | [Batches][] · [Analysis capture][] | Three of five cases meet the objective. Tests separate activity ranges from whole-plan ranges and count retries once. | Record manual F09.A1, calculation branch coverage of at least 90%, and independent checks of tied, empty and partial distributions. |
| [#88](https://github.com/pavanraghavakumar/Digital-Twin/issues/88) | 7 | [Analysis UI][] · [Planning browser][] | The UI exercises a prepared event, three-way comparison and revised plan. | Check no-effect, failed and denied actions, rejected edits, replay return and focus restoration in the client after reload. |
| [#96](https://github.com/pavanraghavakumar/Digital-Twin/issues/96) | 5 | [Training][] | Inventory tests cover air personnel, attachment anchors, clips and continuity. | Review eight people at 1× and after seeking, including boarding, seat and prop contact, marshal cues and reduced motion. Rights remain pending. |
| [#100](https://github.com/pavanraghavakumar/Digital-Twin/issues/100) | 5 | [Training][] · [Training browser][] | Plans finish at 11:28/84 and 11:20/80. The selected service finishes at 11:22/88 with a linked receipt. | Complete DR-17 with an independent walkthrough, two intermediate seeks, original source IDs and unaffected neighbouring exercises. |
| [#101](https://github.com/pavanraghavakumar/Digital-Twin/issues/101) | 6 | [Day trial][] · [Latency][] | The 48-activity day took 1.145326 s cold. Runs with 100, 1,000 and 2,000 paired samples completed. | Review the queue-inclusive, sync and scale trials separately. Include F04, F11 and demo-laptop query timings. Retain the throughput and latency misses. |
| [#113](https://github.com/pavanraghavakumar/Digital-Twin/issues/113) | 3 | [Advice][] · [Model trial][] | Synthetic schedule tests cover lineage, invalid models, changed inputs and infeasible options. | Obtain authorised held-out evaluation, calibration or error against the declared baseline, exclusions and independent #118 review. |
| [#116](https://github.com/pavanraghavakumar/Digital-Twin/issues/116) | 3 | [Latency][] · [Day trial][] | Across 100 paired observations, median was 79.75 ms and maximum 173.30 ms. The bounded day workload repeated with identical digests. | Five updates breached the strict 100 ms bound. Repeat all stages and the day run on the reviewed workload with independent evidence. |
| [#84](https://github.com/pavanraghavakumar/Digital-Twin/issues/84) | 7 | [Analysis UI][] · [Planning browser][] | The client tests exercise fixed and sampled studies, filtering, progress and confidence intervals. | Verify retry races, cancellation, empty ranges, return from replay, logout and restart with keyboard focus and selections retained. |
| [#85](https://github.com/pavanraghavakumar/Digital-Twin/issues/85) | 8 | [Batches][] · [Planning browser][] | The six-minute sensitivity case changes Fast to 09:56/144 and Lean to 10:01/87. | Review DR-20 across paired distributions, list, model, timeline and Cloud Field. Keep projected sensitivity separate from the recorded four-minute slip. |
| [#97](https://github.com/pavanraghavakumar/Digital-Twin/issues/97) | 5 | [Training][] · [Training browser][] | Receipt windows show Current at 14:05, Stale at 14:06, blocked work at 14:07 and completion at 14:10 after receipt. | Complete DR-16 with the full air inventory, reporting evidence, extended transport return and two seeks against uninterrupted poses. |
| [#102](https://github.com/pavanraghavakumar/Digital-Twin/issues/102) | 8 | [Wave 6][] · [Product gates][] | The phase index maps the tour, event, sampling, transfer, model and performance suites. | Complete DR-16–21, the three-feed recovery tour, full asset and rights inventory, #101, AI-01.T1–T5 and independent retests. |

## Wave 7 · 6 tasks and 33 checks

[Final review](../phase-reviews/wave-7.md) · Entry requires #101 and #102. For this wave preserve separate clean-install and migrated-store results, five-session races, 30-minute sustained load, interruption and recovery, assessor identity, dates, revision, environment, findings, severity and retest ownership. Keep the two model decisions separate.

| Issue | Checks | Test or record | Validation scope | Evidence still needed |
| --- | ---: | --- | --- | --- |
| [#103](https://github.com/pavanraghavakumar/Digital-Twin/issues/103) | 7 | [Route matrix][] · [Browser results][] | Route classification, permission checks and browser workflows have engineering results. | Complete R5 on 17 named pages plus authentication, dialogs and players. Record unaided answers, assistive use, redirects, contract and documentation checks. |
| [#104](https://github.com/pavanraghavakumar/Digital-Twin/issues/104) | 6 | [Yard trial][] · [Training browser][] | Local renderer and playback checks ran on a two-core, 8 GB host. | On the disconnected presentation laptop, verify ≤5 s interaction, 95% of frames ≤33.3 ms, ≤200 ms controls, ≤2 s updates, Low 3D and ≤10% retained growth across three cycles. |
| [#117](https://github.com/pavanraghavakumar/Digital-Twin/issues/117) | 3 | [Restore trial][] · [Load trial][] | Recovery, local session races, a feed soak and a short business load have separate engineering records. | An independent assessor must repeat fresh and migrated installs, isolation, five-session races, 30-minute sustained load, interruption and recovery on the candidate. |
| [#118](https://github.com/pavanraghavakumar/Digital-Twin/issues/118) | 3 | [Behaviour][] · [Model trial][] | Behaviour and schedule-model checks have separate synthetic evidence. | Validate both models separately on authorised held-out populations. Record rights, split, baseline, subgroup errors, uncertainty, limitations and independent decisions. |
| [#105](https://github.com/pavanraghavakumar/Digital-Twin/issues/105) | 7 | [Operators][] · [Offline guide][] | Published guides cover setup, roles, demos, model limits and recovery. | After #103, #104, #117 and #118, observe a new operator offline through setup, scoped reset and non-initial restore. Record interventions and correct all examples. |
| [#106](https://github.com/pavanraghavakumar/Digital-Twin/issues/106) | 7 | [Product gates][] · [Round checks][] | The validator checks candidate identity, evidence, required checks, findings and retests. | Freeze one candidate and pass all 20 criteria, 11 manual features, screens, R1–R5, DR checks, independent reviews and two successive human and automated demos with reset. Require a clean repeat. |

## Master tracker · 123 checks

The [handoff procedure](wave-handoff.md) requires one consistent candidate and review evidence for each phase. A partial engineering round still has missing checks. Keep the public designation **Core preview** until the full acceptance conditions are met.

| Issue | Checks | Test or record | Validation scope | Evidence still needed |
| --- | ---: | --- | --- | --- |
| [#107](https://github.com/pavanraghavakumar/Digital-Twin/issues/107) | 123 | [Tracker][] · [Handoff][] | The tracker indexes 116 tasks, three carried review items and four overall acceptance requirements. | Keep open for the named R1 review, artwork and rights review, signed inventory, all remaining tasks and the complete #106 round, including optional-on-stage Lantern acceptance. |

[Advice]: ../../backend/tests/test_recommendations.py
[Analysis UI]: ../../frontend/src/app/dt/analysis/analysis.spec.ts
[Analysis capture]: ../../backend/tests/test_analysis_captures.py
[Archives]: ../../backend/tests/test_archives.py
[Asset trial]: ../phase-reviews/waves-4-5/asset-trial.json
[Batches]: ../../backend/tests/test_batches.py
[Behaviour]: ../../backend/tests/adversary/test_contention.py
[Behaviour browser]: ../../frontend/e2e/adversary.spec.ts
[Browser results]: ../measurements/regression.json
[Day trial]: ../measurements/simulation.md
[Decisions]: ../../backend/tests/test_decision_path.py
[Draft controls]: ../../frontend/src/app/dt/planning/wave4-guards.spec.ts
[Engine]: ../../backend/tests/test_simulation_engine.py
[Environment]: ../../frontend/src/app/dt/geography/environment.spec.ts
[Essential]: ../phase-reviews/waves-4-5/essential.json
[Execution capture]: ../../backend/tests/test_execution_captures.py
[Execution races]: ../../backend/tests/test_execution_races.py
[Feed]: ../../backend/tests/test_wave3.py
[Fusion]: ../../backend/tests/information/test_information.py
[Handoff]: wave-handoff.md
[Information boundaries]: ../../backend/tests/information/test_information_boundaries.py
[Information browser]: ../../frontend/e2e/information.spec.ts
[Integrity]: ../../backend/tests/test_decision_integrity.py
[Interruption]: ../phase-reviews/waves-4-5/interruption.json
[Lantern browser]: ../../frontend/e2e/lantern/verify.spec.ts
[Lantern report]: ../storyboard-verification.md
[Latency]: ../measurements/information-latency-repeat.json
[Load trial]: ../measurements/information-load.json
[Model trial]: ../measurements/schedule-model.json
[Offline]: ../../backend/tests/test_offline_recovery.py
[Offline guide]: ../offline-operation.md
[Operators]: ../expanded-workflows.md
[Options]: ../../backend/tests/test_options.py
[Picture]: ../../backend/tests/test_picture.py
[Planning UI]: ../../frontend/src/app/dt/planning/planning.spec.ts
[Planning browser]: ../../frontend/e2e/planning.spec.ts
[Planning capture]: ../../backend/tests/test_planning_captures.py
[Product gates]: ../../backend/aimi/core/verification/product.py
[Profiles]: ../../backend/tests/information/test_synthetic_profiles.py
[Projection]: ../../backend/tests/information/test_batch_projection.py
[Recovery]: ../../backend/tests/test_wave45_recovery.py
[Rehearsal]: ../../backend/tests/test_analysis_rehearsal.py
[Restore trial]: ../measurements/disconnected-recovery.json
[Round checks]: ../../backend/aimi/core/verification/__init__.py
[Route matrix]: ../../backend/tests/access/test_route_matrix.py
[Scale trial]: ../measurements/information-scale.json
[Score browser]: ../../frontend/e2e/story-scorecard/lantern.spec.ts
[Score tests]: ../../frontend/src/app/shared/playback/story-scorecard/score.spec.ts
[Simulation]: ../../backend/tests/test_simulation.py
[Soak]: ../phase-reviews/waves-4-5/soak.json
[Stories]: ../../backend/tests/test_storyboard.py
[Story frames]: ../../frontend/src/app/shared/playback/fictional/story.spec.ts
[Tracker]: ../measurements/issues.json
[Training]: ../../backend/tests/test_training.py
[Training browser]: ../../frontend/e2e/training.spec.ts
[Virtual records]: ../../frontend/src/app/dt/picture/virtual-records.ts
[Wave 6]: ../phase-reviews/wave-6.md
[Yard trial]: ../../tools/yard_trial.py
