# Software MVP verification

**27 December 2026 · Engineering build, release on hold.** The MVP runs locally without connecting devices. Direct sensors and military protocols remain excluded. Verification used temporary stores, synthetic activity and local browsers on one Windows 11 host with two physical cores and 7.80 GiB of RAM. No external data, certification, release signature or operator acceptance was supplied.

## What changed

| Area | Issues and wave | Implementation and verification | Acceptance |
| --- | --- | --- | --- |
| Authorised reports | #111–112, Wave 6 | The API reads the caller’s exercise and role scope, pages the source directory in SQL and derives writable permissions for each subscriber. Sequence numbers order evidence across new time-ordered UUIDs and existing IDs. Replayed windows are checked for gaps and reauthorised after serialization. | Local functional tests pass. Retain separate evidence and business owner checks. |
| Live list and map | #77, #101, #112, #116–117, Waves 5–7 | The client rejects stale HTTP results and inconsistent totals, aligns the list and map on the same receipt, retains drafts and scales sub-metre positions correctly. One wake-up per event loop fans out to individually authorised subscribers. Closing a client releases its subscription slot even during a send. | No missing or duplicate observations in these trials. Strict 100 ms target missed. |
| Storage and scale | #101, #115–117, Waves 6–7 | Retain Angular, the Python API and the local SQLite journal. A single maintenance worker copies eligible WAL pages after 16 changes or a large batch. It coalesces requests, uses PASSIVE, retains a 4,000-page foreground fallback and drains on shutdown. FULL synchronous commits, bounded admission, scope checks and audit stay active. | Local 100,100-record recovery passed. Sustained 100,000 events/s remains open. |
| Models | #109, #113, #118, Waves 6–7 | Refit schedule scoring, preserve old decisions and check both model families against their own pins. The evaluator reports denominators, missing outcomes, calibration and intervals. Human approval remains separate. | Synthetic estimates only. Both models require authorised reference sets and independent validation. |
| Recovery | #79, #114, #117, Waves 5–7 | Verify signed installation, encrypted restore, permissions, replays and original-store integrity from an empty client environment. | Rehearsal passed. Independent isolation and security assessment remains open. |
| Operator review | #65, #76, #80, #102–107, Waves 4–7 | Browser workflows cover access, information, planning, model evidence and approval. A portable review worksheet groups each remaining check with its dependencies and entry gates. | No human task was approved by a test or worksheet. |

## Timing of live updates

Five separately authenticated browser contexts, one operator write per trial, a 1440 × 900 viewport and real HTTP and SSE on loopback. Each total starts before fetch and ends two animation frames after the list and map match. It measures browser rendering opportunities, with no claim about physical display latency. The first update counts. The strict test fails on any missing, repeated, negative or at least 100 ms observation. [Test source](../../frontend/e2e/performance/information.spec.ts) and the raw rows below preserve every breach.

| Trial | Observations | Median ms | p95 | p99 | Max | ≥100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Chrome mixed](../measurements/information-latency-mvp-mixed.json) | 500 | 52.10 | 71.10 | 87.10 | 103.80 | 3 |
| [Chrome scoped](../measurements/information-latency-mvp-scoped.json) | 500 | 42.60 | 53.20 | 66.90 | 77.00 | 0 |
| [Chrome repeat](../measurements/information-latency-mvp-repeat.json) | 1250 | 46.80 | 60.10 | 69.30 | 165.20 | 4 |
| [Chrome directory](../measurements/information-latency-mvp-directory.json) | 1250 | 43.50 | 56.30 | 63.30 | 108.40 | 1 |
| [Chrome grouped](../measurements/information-latency-mvp-grouped.json) | 1250 | 45.45 | 60.90 | 74.60 | 124.30 | 1 |
| [Chrome before checkpoint change](../measurements/information-latency-mvp-pre.json) | 1250 | 46.80 | 65.60 | 77.60 | 141.80 | 5 |
| [Edge before checkpoint change](../measurements/information-latency-mvp-pre-edge.json) | 500 | 48.70 | 68.70 | 91.50 | 110.30 | 2 |
| [Chrome passive copies](../measurements/information-latency-mvp-wal.json) | 1250 | 46.15 | 59.60 | 72.30 | 102.30 | 1 |
| [Edge passive copies](../measurements/information-latency-mvp-wal-edge.json) | 1250 | 44.10 | 60.10 | 126.30 | 1695.10 | 20 |
| [Chrome repeat with passive copies](../measurements/information-latency-mvp-retest.json) | 1250 | 46.80 | 61.40 | 78.70 | 308.50 | 3 |
| [Edge repeat with passive copies](../measurements/information-latency-mvp-retest-edge.json) | 1250 | 44.70 | 57.30 | 79.40 | 224.00 | 7 |

There were zero missing and zero duplicate observations in each run. Chrome 159.0.8154.113 and Edge 159.0.4402.78 ran separately. The last four trials used the same checkpoint implementation. The earlier runs show intermediate builds and include concurrent work on this machine. Compare trials individually. Distributions and elapsed times vary with disk and host contention.

| Repeat stages in ms | Median | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: |
| Chrome ingestion | 4.35 | 8.03 | 12.14 | 21.78 |
| Chrome processing | 1.76 | 4.81 | 8.52 | 14.27 |
| Chrome persistence | 1.43 | 4.94 | 8.68 | 13.99 |
| Chrome delivery | 12.37 | 23.65 | 39.28 | 260.90 |
| Chrome visible | 23.95 | 30.80 | 32.60 | 43.00 |
| Chrome total | 46.80 | 61.40 | 78.70 | 308.50 |
| Edge ingestion | 3.90 | 6.74 | 8.84 | 13.19 |
| Edge processing | 1.39 | 4.01 | 5.47 | 7.14 |
| Edge persistence | 1.12 | 3.68 | 8.78 | 155.19 |
| Edge delivery | 11.10 | 20.08 | 37.71 | 98.29 |
| Edge visible | 23.55 | 31.30 | 33.40 | 37.20 |
| Edge total | 44.70 | 57.30 | 79.40 | 224.00 |

Each repeat has 250 server measurements and 1,250 delivery and rendering observations. The total uses paired timestamps. Adding unrelated percentiles is invalid. The three late Chrome observations in its last run were at trial zero. Edge included a 155.19 ms persistence measurement. Its previous run had a 1,695.10 ms maximum including 969.87 ms of intake and 681.42 ms of persistence. A passing short run or a good median cannot establish the target.

## Throughput, resources and restart

The local generator schedules 1,000 reports every 10 ms for 10 s with at most four pending batches. Each trial offers 1,000,000 events. Backpressure counts unsent events. The durable rate includes draining acknowledged work. All submitted batches in the completed trials succeeded. The 100,100 entities are concurrently stored business records. They do not represent 100,100 writers.

| Trial | Population load s | Unsent | Submitted and committed | In 10 s | After deadline | Drain s | Durable/s | Filtered read p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Before checkpoint change](../measurements/information-scale-mvp.json) | 48.41 | 970,000 | 30,000 | 26,000 | 4,000 | 1.224 | 2,672.79 | 158.31 |
| [With passive copies](../measurements/information-scale-mvp-wal.json) | 35.23 | 974,000 | 26,000 | 22,000 | 4,000 | 2.434 | 2,091.00 | 360.29 |
| [Midpoint and final restart](../measurements/information-scale-mvp-restart.json) | 34.16 | 971,000 | 29,000 | 25,000 | 4,000 | 0.966 | 2,644.58 | 134.74 |

The final population time includes 7.96 s to stop, check and reopen at 50,050 records. The harness verified 50,051 receipts at that boundary. It then compared every batch’s source, sequence and digest of native, report and record IDs against SQLite, checked foreign keys and integrity, and reopened at sequence 129,102. All 129,101 receipts in 132 accepted batches reconciled. The extra sequence belongs to source registration. The single move yielded 399/351/250 and its duplicate changed nothing. Peak sampled process RSS was 225.81 MiB. At 100,100 records the journal files occupied 522,469,024 bytes. Checkpoint samples are not continuous memory peaks.

An [earlier interrupted trial](../measurements/information-scale-mvp-interrupted.json) acknowledged 15,000 events at 1,032.31/s but lacked 293,282,816 bytes of required free space to restart. It cannot count as a recovery pass. The browser test launcher now owns a disposable per-run directory and verifies its identity before cleanup. The capacity tool checks disk and RAM headroom during load and each second of the burst. The built-in restart check remains active.

The [30-minute trial](../measurements/information-soak-mvp.json) used an earlier development build. Two planner sessions submitted competing batches of 25 each second and a reviewer fetched a page. The test reconciled 90,000 receipts, 3,600 audited batches, 10,000 keys and 5,200 conflicts in 1,805.53 s. There were 45 late cycles and no write retries. It replayed 25 original receipts after a restart and resumed at 90,003. Peak sampled process RSS was 206.31 MiB. The [120-second checkpoint retest](../measurements/information-soak-mvp-wal.json) reconciled 6,000 receipts and 240 audited batches with zero late cycles, replayed 25 and resumed at 6,003. Neither test measures saturation.

Keep the bounded journal for the software MVP. Under load, projection work, durable I/O and waiting for the single writer still cost much more than the product budget. The measured improvement in population time and lower commit p95 did not establish a consistent burst-rate gain. A higher-volume design must benchmark partitioned writers or a separate durable intake service with equivalent per-scope ordering, acknowledgement, replay, authorisation, audit and restore. Do not count a queued item as committed.

The [prior 24-hour simulation](../measurements/simulation-flow.json) completed three times in 1.174785, 0.0509491 and 0.0560603 s with identical result digests. This is a small discrete schedule. Its speed cannot establish a general simulation rate, browser synchronisation or event capacity.

## Models

The offline schedule model now includes the tightest margin across critical paths, available staff-minutes, required work by deadline, total work by horizon and effort budget. Shared ancestors count once. Its pinned version is `schedule-logit-2`. The previous [v1 evidence](../measurements/schedule-model.json) remains available. With 576 training and 144 held-out synthetic cases, the v2 Brier loss was 0.05717 versus 0.19329 for a constant comparator. Lower is better.

The [paired comparison](../measurements/schedule-v2-mvp.json) used a further 2,160 synthetic cases in 1,080 groups across three seeds, without refitting. At the descriptive 0.5 cutoff, correct predictions rose from 1,836 (85.00%) to 1,921 (88.94%). Brier loss fell from 0.10395 to 0.07386. The approximate paired 95% interval for improvement was 0.02447–0.03570. Absolute errors of at least 0.75 fell from 138 to 78. This is a development comparison within one generator family.

The #109 behaviour model evaluates a fictional competing service queue. Its accuracy cannot be inferred from schedule accuracy, animation or a scripted story. [Blinded evaluation](../offline-model-evaluation.md) requires separate frozen protocols, legitimate independent observations, class coverage and reviewer sign-off. Both models remain **Unvalidated**. Zero support yields unavailable rates. The application still requires a human decision.

## Offline and browser checks

[Before](../measurements/disconnected-mvp-pre.json) and [after](../measurements/disconnected-mvp.json) the journal change, the signed rehearsal verified 1,681 files, 120 API paths, 113 served assets and two database contents. Four client package caches stayed empty. Sixteen Python processes reported guard evidence with zero unexpected socket denials. The original stores remained unchanged. Recovered login worked, planner administration was denied before and after recovery, and resubmitting the same operation returned all 12 original receipts at sequence 13. The guard covers the Python paths under test. Native networking, OS policy, key custody, installation on a separate disconnected host and independent assessment remain outside that evidence.

- 207 focused backend tests passed. Subsequent overlapping groups passed 63 information and accounting tests and 48 recovery, accounting, lease and recommendation tests. Do not add overlapping suites. Angular passed 331 tests across 42 files. Production entry `main-M4DVP6IF.js` passed the signed asset check.
- Chrome and Edge each passed 28 targeted workflows on the pre-checkpoint candidate. These covered sign-in, roles, revocation, information reconciliation, history, service queue, alternatives, planning, approval, execution, Monte Carlo and analysis. Chrome also passed the new worksheet test and both information workflows on the checkpoint build. The Windows server logged client socket resets during browser teardown.
- Firefox ESR 153.9.0 passed the shell and layout checks, native 125%, 150% and 200% zoom, keyboard sign-in, role navigation, administration, audit detail, planning, decision history, 3D guide and move, exercise evidence and Yard playback. Firefox logged an internal PrivateBrowsingUtils message at teardown and graphics warnings. This is targeted ESR coverage. Full browser, screen-reader and presentation-host acceptance remains open.

## Repeat the checks

Use the locked backend Python environment, the project Node toolchain and a fresh production build. Run the following from the repository root. Provide a private empty scratch directory for the [signed recovery procedure](../offline-operation.md). Run performance trials separately and retain failed runs.

```powershell
$py = (Resolve-Path backend/.venv/Scripts/python.exe).Path
$env:PYTHONPATH = (Resolve-Path backend).Path
& $py tools/check.py
& $py tools/scale_information.py --entities 100100 --burst --seconds 10 --restart-midway
& $py tools/soak_information.py --seconds 1800
& $py tools/compare_schedule_models.py
& $py tools/acceptance_checklist.py
& $py tools/verify_product.py
Set-Location frontend
$env:AIMI_PROFILE_SYNC = '1'
$env:AIMI_ENFORCE_SYNC = '1'
$env:AIMI_PROFILE_SAMPLES = '250'
$env:AIMI_BROWSER = 'chrome'
npm.cmd run e2e -- e2e/performance/information.spec.ts
```

Retain `artifacts/information-latency.json` before repeating with `AIMI_BROWSER=msedge`. The command exits nonzero on any deadline miss. The [offline worksheet generator](../../tools/acceptance_checklist.py) writes `artifacts/mvp-acceptance.html` from the [issue snapshot](../measurements/issues.json). Open it locally, filter by issue and enter redacted evidence references. Save each draft separately. Import refuses mismatched issue revisions and invalid drafts. There are 129 checks on 25 open delivery tickets. [Master tracker #107](https://github.com/pavanraghavakumar/Digital-Twin/issues/107) remains separate. The [ticket review](ticket-review.md) records original external dependencies, rights and witness requirements. No issue state or approval changes when saving a draft.
