# Wave 5 · Execution, offline review and Lantern Basin

**27 December 2026 · [Engineering handoff](../test-rounds/engineering-handoff.md).** 9 of 16 tickets closed. Keep #74, #76–80 and #108 open for rights, independent review, disconnected operation, the R2–R4 records and unaided demonstration. The [current audit](../test-rounds/ticket-review.md) supersedes earlier ticket states on this page.

**Core preview. Release remains on hold.** This review covers #66–80 and #108, including the dependencies from [Wave 4](wave-4.md). See the [issue checklist](waves-4-5/verification.json) for the original acceptance text and verification files. Engineering runs used synthetic records in isolated on-disk stores. They did not change the operator's data or confer independent acceptance.

The [engineering retest](../test-rounds/retest-4caa0e9.md) adds execution, replay, story and browser evidence to #66, #68, #72 and #73. Entry still requires #65.

## Implementation and verification order

See [engineering results](waves-4-5/results.md) for the separate browser, session, unit and integration runs.

| Step | Issues | Integration boundary |
| --- | --- | --- |
| 5.1 | #66, #72, #74 | Pin the selected decision, run and generation at first start. Author the two fictional schedules and the separate local story and animation cues. |
| 5.2 | #67, #68, #73 | Confirm only the approved branch, reconstruct as-of knowledge, validate paired run bindings and resolve deadline frames against the actual saved schedules. |
| 5.3 | #69, #77 | Resolve each attempt separately and append review actions. Test real feed interruptions, lease expiry and repeated publication. |
| 5.4 | #70, #71 | Connect the history cursor and review actions. Keep prepared updates ordered, version-checked and subject to feed and pending-work exclusion. |
| 5.5 | #75, #78, #79 | Keep playback state local to the viewer. Exercise the evidence invariants and restore old and current stores with the current permissions. |
| 5.5a | #108 | Use the same validated pair and watch coverage for the read-only deadline scorecard. |
| 5.6 | #76 | Exercise both orders, changed arrival, tied score, invalid inputs, fallback and return context. Record each independent viewing requirement. |
| 5.7 | #80 | Rehearse North Hall using separate planner, owner and reviewer identities. Keep the optional Lantern tour separate. |

## North Hall

The [presenter guide](../presenter/essential.md) describes the eight-minute path. The [automated rehearsal](waves-4-5/essential.json) records Fast twice and Lean separately, per-generation hashes, selected decisions, attempt identities, reset protection and reopening after all programs restart.

| Criterion | Observations and evidence |
| --- | --- |
| DT-F07.A1 | [Branch and variance tests](../../backend/tests/test_decision_path.py) check Fast at 09:54 with 136 staff-minutes and Lean at 09:59 with 83. Both finish four minutes later than planned. The respective deadline margins are six and one minutes. A pending observation contributes no fabricated time or effort. |
| DT-F07.A2 | The 09:26 STF-1 report first appears at 09:40, with a conflict. AER-1 closes it at 09:45. Rewinding restores the earlier picture, including then-current assumptions, selected decisions, source links and notes. |
| DT-F08.A1 | Apply the next verified prepared update once with an expected version. A stale, out-of-order, unauthorised or conflicting request has no partial effect. A late application keeps the original observation and does not rewrite earlier knowledge. |
| DT-F08.A2 | [Archive and reopening tests](../../backend/tests/test_wave45_recovery.py) compare times, hashes, replay, evidence and grants after recovery. A restored generation receives new internal keys. Original evidence remains bound to its original package. |

## R2 · Transaction and feed recovery

The [process interruption test](../../tools/interrupt_rehearsal.py) used a disposable API, worker and HTTP client. It stopped the processes after reservation, after each of two parts, after a forced audit failure, and after publication before the client read the reply. The [capture](waves-4-5/interruption.json) lists all 204 expected references. The pending states kept receipt sequence 102 and published zero reports. Confirmation advanced one six-minute interval to sequence 306. Reconnection returned the same receipt and the other exercise remained unchanged.

| Run | CONT-A | CONT-B | Observations |
| --- | ---: | ---: | --- |
| [60 seconds at 1×](waves-4-5/continuous.json) | 19 confirmations | 20 confirmations | Both exceeded the minimum of 18. First delivery took 380 and 551 ms. |
| [60 seconds after the notification fix](waves-4-5/continuous-after-notification.json) | 20 confirmations | 20 confirmations | First delivery took 27 and 19 ms. No pending batch was reissued. The paused exercises were untouched. |
| [30 uninterrupted minutes at 4×](waves-4-5/soak.json) | 589 confirmations | 589 confirmations | First delivery took 596 and 753 ms. The 95th percentile between confirmations was 3.744 and 3.409 seconds. Maximums reached 9.500 and 10.509 seconds under concurrent test load. |

The tools checked interval continuity, lengths, counts and stream sequences. Neither exercise had a missing or duplicate report or a reissued batch. Two additional assignments remained paused. These are local engineering measurements. The sustained trial began before the final round of recovery fixes. Repeat on the qualified presentation machine with its power and process readings before device acceptance.

[Feed tests](../../backend/tests/test_wave3.py) also inject failures at each publication write, race reset against confirmation and exercise missing parts and lost replies. The [execution races](../../backend/tests/test_execution_races.py) cover post-approval lease handover, simultaneous confirmations and pause. The [worker tests](../../backend/tests/test_worker.py) and [simulation tests](../../backend/tests/test_simulation.py) reject stale completions.

## R3 · Decision evidence

The [decision tests](../../backend/tests/test_decision_path.py) check the independent approver, wrong option, competing revisions, sealed inputs, rollback on audit failure and an explicit second attempt. Revising Fast to Lean during execution leaves the active attempt on Fast. A later attempt can contain the same activity codes without consuming its predecessor's observations. A valid correction becomes visible at its receipt time. A fork, earlier receipt, invalid effort, wrong run or foreign attempt leaves the previous evidence intact. The [browser scenarios](../../frontend/e2e/planning.spec.ts) exercise the role boundaries and review screens. Legacy outcomes with no unique execution remain quarantined.

## R4 · Offline recovery

[Recovery regressions](../../backend/tests/test_wave45_recovery.py) use fresh and migrated stores, real child-process exits on both sides of activation, missing original artwork, disconnected restoration, retention and rollback protection. The [archive suite](../../backend/tests/test_archives.py) covers integrity failures, interrupted operations and simulated storage exhaustion. The [scoped and global reset tests](../../backend/tests/test_wave3.py) cover permission and generation invalidation. Network isolation and storage exhaustion use test controls. Physical power loss and presentation-machine sign-off remain separate checks.

Three recovery findings were repaired. A restored running manual clock now resumes from the captured instant, a cancelled pending reservation leaves the feed and clock consistent, and interrupted activation cleans up excess archives while protecting verified rollback copies.

## Lantern Basin and release gates

Use the [story guide](../storyboard.md) and [DR-14 evidence](../storyboard-verification.md) for the four viewing checks, package pins, changed arrival test, scorecard and invalid-pair behavior. The score counts each distinct team once at or before minute 40. Missing evidence cannot become a completed arrival through elapsed playback time. No playback request can write to a planning or execution record.

The human DR-05.T2 walkthrough, first-time viewer test, named independent retests, rights and provenance review, and the ground-scene and browser checks on the specified laptop remain open. The [prior ground-scene review](../yard-review.md) documents the device boundary. Keep [master tracker #107](https://github.com/pavanraghavakumar/Digital-Twin/issues/107) open until its acceptance requirements have separate evidence.

The [local Glass Yard rerun](waves-4-5/ground-scene.json) rendered 30 families over seven cycles. Low peaked at 11,728 triangles and Medium at 16,704. Both peaked at eight draw calls. The repeated poses and captions, GY-GEN-01 minimap selection, resource counts and cleanup checks passed. Chrome used Intel UHD Graphics through D3D11. This engineering run used a two-core, 8 GB host.

## Reproduction

After the [standard checks](wave-4.md#reproduction), run each command from the repository root. Allow the sustained test to run without interruption. Reports are written to the ignored artifacts directory. Use the [test-round procedure](../test-rounds/README.md) for a reviewed candidate.

~~~powershell
.\backend\.venv\Scripts\python.exe tools/interrupt_rehearsal.py
.\backend\.venv\Scripts\python.exe tools/wave3_rehearsal.py
.\backend\.venv\Scripts\python.exe tools/wave3_rehearsal.py --soak
.\backend\.venv\Scripts\python.exe tools/essential_rehearsal.py
.\backend\.venv\Scripts\python.exe tools/yard_trial.py --out artifacts/wave5-yard
.\backend\.venv\Scripts\python.exe tools/verify_wave45.py
~~~

The last command reconciles the saved review packet, including its checklist, sequence numbers, branch totals and screenshot digest. It reads the dated files in this review directory. Compare fresh runs separately because the harness assigns new synthetic IDs and times on every run.
