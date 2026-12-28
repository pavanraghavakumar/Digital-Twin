# Information intake, synchronization and recovery

**28 December 2026, India time.** Engineering evidence for #101, #109, #114–118 and master tracker #107. All runs use synthetic information, temporary accounts and disposable databases. The measurements apply to the indicated workload. The release remains on hold.

## Changes under test

- The journal computes the request digest once for both audit and retry. It handles transfers, expiry-only changes and ordinary updates separately so one changed label does not force a rewrite of every other record's indexes. A batch can reuse field projections only for distinct subjects with identical observations and no contributing history or resolution. Each receipt retains its own ID and complete history. Corrections, prior claims and ambiguous matches still use the ordinary evidence path.
- SQLite keeps synchronous FULL commits, foreign keys, transactional audit, idempotency and the bounded four-writer admission queue. Server notifications follow a durable commit. Up to four live subscriptions share a worker thread, each with its own read-only SQLite connections and separate authorization before reading and after serialization. Sends and heartbeat waits happen outside the worker. All 16 slots can operate with four threads. Shutdown leaves a reader's own thread available for connection cleanup.
- The source of exercise status and exercise clock is now one query per authorization check. A closed exercise denies reads, replay and publication. The complete small live view rejects duplicate query arguments without constructing an unused cursor. Paged and filtered requests still use scope-bound cursor checks.
- The [model review](../ai-internal-review.md) describes the expanded validation exclusions and synthetic checks. The [security review](../security-internal-review.md) records three recovery fixes, retests and remaining sign-off. The [operator instructions](../offline-operation.md) cover fresh login and separate recovery destinations.

## How to reproduce

Use a clean checkout with the locked Python environment and a freshly built production frontend. Run the scripts from the repository root. Keep the benchmark away from the live service. The manual [Windows workflow](../../.github/workflows/information-trials.yml) runs on main with read-only repository access and no supplied account secrets. It keeps the browser and rate thresholds strict, runs the recovery rehearsal even when a performance check fails, and uploads measurement files only. A failed performance step leaves its evidence available.

```powershell
$py = (Resolve-Path backend/.venv/Scripts/python.exe).Path
$env:PYTHONPATH = "$PWD\backend;$PWD\tools"
& $py tools/profile_information.py
& $py tools/scale_information.py --entities 100100 --restart-midway --burst --seconds 60
$env:AIMI_PROFILE_SYNC = '1'
$env:AIMI_PROFILE_SAMPLES = '250'
$env:AIMI_ENFORCE_SYNC = '1'
$env:AIMI_BROWSER = 'chrome'
Push-Location frontend
node tools/e2e.mjs e2e/performance/information.spec.ts
Pop-Location
```

Save `artifacts/information-latency.json` before repeating with `AIMI_BROWSER=msedge`. Run `tools/rehearse_disconnected.py` with a private empty scratch directory after preparing the locked build cache. The trial generates disposable signing and encryption keys. Never pass the live home, operator credentials or production keys.

### Reading the results

The process profile counts client and server CPU for 12 authenticated, in-process requests of 1,000 reports each. It checks 4,000 inserts, 4,000 refreshes and 4,000 mixed updates, including 800 transfers, then reconciles every receipt. It excludes startup and remote transport. Only the separate HTTP test measures the offered rate.

The HTTP generator schedules one batch of 1,000 reports every 10 ms and keeps at most four pending batches. It counts unsent reports separately from rejected ones. The durable rate includes drain time. The target requires every scheduled report to be acknowledged inside the window. A restart checks receipt identities, order, record totals and database integrity. The extended check also compares audit entries, retained change IDs and predecessors and counts the history rows. Resource samples cover child processes and the journal, with no claim of continuous peak monitoring.

Five signed-in browser contexts share a 1440 × 900 viewport size. The operator submits 250 sequential status changes over loopback with the first write included. Each measurement starts before fetch and ends two animation frames after both visible rows and map markers agree. The application measurement ends at the matching DOM mutation. The frame measurement is the remaining time to two animation callbacks. Their paired sum is the visible stage. Timing is based on server monotonic intervals anchored to request UTC and the browsers' performance origins on the same host. Clock conversion and scheduling introduce uncertainty. This measures rendering opportunities. Physical display timing is outside the test. Any missing, duplicate, hidden, negative or at least 100 ms end-to-end observation fails the strict check.

## Verification record for 28 December

The engineering checks cover code on `main`. Each trial starts from an empty disposable home. The [earlier MVP measurements](software-mvp.md) cover a different build. Retain their original results and their separate release gates. No active exercise, account, operator data or deployed installation participated.

| Capability | Tracking | Work checked | Acceptance |
| --- | --- | --- | --- |
| Multi-source intake, history and restart | Wave 6 #111, #112 and Wave 7 #101, #115, #117 | Actual HTTP writes, identity and source checks, simultaneous reads, conflicts, full receipt and audit reconciliation, retry and continuation | Reconciled in the workloads below. Capacity and responsiveness remain open. |
| Live dashboard and map | Wave 6 #112 and Wave 7 #101, #116 | Five browser sessions, one operator at a time, paired timestamps, exact receipt and status checks | Strict target missed. This workload does not cover the full simulation-day gate. |
| Offline scheduling and queue behaviour | Wave 6 #109, #113 and Wave 7 #118 | Model provenance, 15 exercise exclusions, ranking against a constant baseline, behavioural replay across versions | Internal checks only. Both model decisions remain Unvalidated. |
| Offline installation, access and recovery | Wave 6 #114 and Wave 7 #117 | Signed package, client with empty caches, credential permissions, backups, quarantine and original vs recovered store contents | Functional rehearsal passed. Independent isolation, security and key-custody decisions remain open. |
| Candidate and user approval | Wave 7 #105, #106 and tracker #107 | Exact build revisions, test runs and limitations | Hold. Independent security, model and user sign-offs remain open. |

### What changed between trials

1. [c5a1601](https://github.com/pavanraghavakumar/Digital-Twin/commit/c5a1601) introduced the connection, projection, timing and review changes above. The [Windows trial](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52172847583) missed both performance targets. The first offline builder lacked cached package metadata and stopped before installation.
2. [6517496](https://github.com/pavanraghavakumar/Digital-Twin/commit/6517496) gave database maintenance a separate connection. Small writes allow 150 ms of quiet time, capped at one second before starting a checkpoint. Bulk submissions and shutdown wake it immediately. The normal SQLite checkpoint fallback remains active. Adjacent bulk submissions retain a 16 MiB working cache, reset to approximately 2 MiB for ordinary use. The builder primes its locked, hash-checked dependencies before offline preparation. The [second trial](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52174818834) completed installation, encrypted recovery and a separate 30-minute run. Both performance targets were still missed.
3. [aa681d9](https://github.com/pavanraghavakumar/Digital-Twin/commit/aa681d9) updates a current field row in place when one new report from a single source strictly supersedes every old field. A partial claim, detached coordinate pair, correction, repeated subject or second source still takes the conservative path. An injected failure while updating an axis rolled back the batch. A retry retained the new position for one subject, cleared an obsolete point for another and added the third subject. The browser recorder now preserves the original failure, distinguishes unobserved samples from missed deliveries and refuses to pass interrupted runs. [Latest trial](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52264315800).

### How to check the evidence

The [saved measurements](../measurements/assurance/) contain synthetic timings and aggregate counts only. The prefixes `c5`, `651` and `aa6` identify the three revisions above. The `repeat` files cover the second aa681d9 trial. The `workspace` files cover the subsequent integrated build on main at [718f29d](https://github.com/pavanraghavakumar/Digital-Twin/commit/718f29d). Browser files retain individual timing samples. JSON whitespace was compacted. The signed rehearsal summaries retain counts, package and asset digests, restrictions and the number of checks. The prose describing each check is in [the rehearsal](../../tools/rehearse_disconnected.py). No original identity, key, session, private label or database is required to read this record.

From the repository root run `python docs/measurements/assurance/verify.py`. The [standard-library checker](../measurements/assurance/verify.py) reconstructs every hosted browser pair, distribution and threshold count, checks submitted and unsent reports against the schedule and checks consistency across the recorded audit, restart and recovery totals. Append `--enforce` to return a failure if any of these trials missed a performance threshold. This checks the arithmetic of the recorded evidence. To independently verify the data, rerun the workflow with the endurance option on a frozen candidate and check the underlying stores. The browser/load runner and the paced runner are separate machines even when the revision matches.

### Five-session synchronization on Windows

Each row covers 250 writes and 1,250 observations. Times are milliseconds. The strict gate applies to every paired duration, including the first one. The runs used Chrome 159.0.8154.59 and Edge 159.0.4402.55 on Windows build 26100. No complete hosted run reported hidden pages, lost deliveries or duplicates. A write can affect five measurements.

| Run and raw data | Median | p95 | p99 | Maximum | Late observations | Affected writes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [c5a1601 Chrome](../measurements/assurance/c5-chrome.json) | 38.10 | 63.90 | 159.10 | 753.00 | 16 | 4 |
| [c5a1601 Edge](../measurements/assurance/c5-msedge.json) | 38.00 | 54.30 | 84.80 | 102.80 | 10 | 2 |
| [6517496 Chrome](../measurements/assurance/651-chrome.json) | 44.50 | 122.40 | 211.60 | 246.30 | 102 | 23 |
| [6517496 Edge](../measurements/assurance/651-msedge.json) | 44.40 | 104.10 | 208.10 | 266.70 | 69 | 15 |
| [aa681d9 A Chrome](../measurements/assurance/aa6-chrome.json) | 45.80 | 60.90 | 127.80 | 130.10 | 25 | 5 |
| [aa681d9 A Edge](../measurements/assurance/aa6-msedge.json) | 43.50 | 60.00 | 122.20 | 170.90 | 15 | 3 |
| [aa681d9 B Chrome](../measurements/assurance/repeat-chrome.json) | 45.60 | 62.30 | 113.40 | 142.30 | 15 | 3 |
| [aa681d9 B Edge](../measurements/assurance/repeat-msedge.json) | 43.90 | 67.80 | 123.10 | 173.40 | 15 | 3 |
| [718f29d Chrome](../measurements/assurance/workspace-chrome.json) | 45.00 | 57.30 | 113.30 | 144.10 | 25 | 5 |
| [718f29d Edge](../measurements/assurance/workspace-msedge.json) | 44.80 | 61.10 | 116.70 | 160.20 | 18 | 4 |

The [repeat](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52266188110) ran the same aa681d9 code on a fresh runner. [718f29d](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52269348414) includes the concurrent workspace and installer updates. The following table gives the server stages once per write and the browser stages once per write per session. Each cell lists median, p95, p99 and maximum in milliseconds. Visible time includes DOM work and two animation callbacks. End-to-end time comes from a single pair of browser timestamps.

| Stage | A Chrome | A Edge | B Chrome | B Edge | 718f29d Chrome | 718f29d Edge |
| --- | --- | --- | --- | --- | --- | --- |
| Intake and admission | 2.68 / 3.66 / 71.14 / 76.80 | 2.68 / 3.94 / 42.69 / 117.10 | 2.71 / 3.99 / 52.19 / 89.87 | 2.77 / 4.24 / 41.81 / 77.10 | 2.56 / 3.54 / 64.89 / 81.99 | 2.62 / 3.89 / 39.26 / 75.90 |
| Processing | 0.86 / 1.18 / 1.86 / 7.77 | 0.86 / 1.70 / 2.26 / 3.15 | 0.88 / 1.20 / 1.85 / 1.92 | 0.89 / 1.85 / 2.35 / 5.53 | 0.81 / 1.48 / 2.31 / 3.16 | 0.80 / 1.54 / 2.10 / 2.11 |
| Persistence | 7.67 / 18.13 / 20.82 / 102.89 | 8.08 / 18.72 / 34.49 / 118.13 | 7.41 / 17.99 / 22.09 / 87.04 | 8.06 / 21.14 / 40.18 / 129.29 | 7.56 / 12.26 / 20.52 / 104.14 | 7.58 / 12.03 / 21.51 / 125.83 |
| Delivery | 5.84 / 12.35 / 15.42 / 30.58 | 5.36 / 13.80 / 16.30 / 29.08 | 7.41 / 13.41 / 16.46 / 32.49 | 7.49 / 15.08 / 17.49 / 27.28 | 6.11 / 13.06 / 16.04 / 37.47 | 6.51 / 12.84 / 15.75 / 35.66 |
| DOM application | 1.50 / 1.90 / 2.30 / 9.80 | 1.50 / 2.00 / 2.30 / 10.50 | 1.60 / 1.90 / 2.30 / 10.40 | 1.60 / 2.00 / 2.30 / 9.80 | 1.80 / 2.20 / 2.50 / 9.00 | 1.80 / 2.30 / 2.60 / 8.80 |
| Frames | 24.30 / 29.50 / 31.00 / 31.60 | 22.40 / 28.70 / 30.60 / 32.60 | 23.70 / 29.40 / 31.00 / 32.10 | 22.10 / 29.10 / 30.90 / 35.40 | 23.40 / 29.30 / 31.10 / 31.80 | 23.20 / 28.80 / 30.50 / 35.90 |
| Visible after delivery | 25.80 / 31.10 / 32.60 / 33.50 | 23.90 / 30.30 / 32.30 / 38.80 | 25.20 / 31.10 / 32.70 / 35.30 | 23.70 / 30.80 / 32.60 / 44.30 | 25.20 / 31.20 / 32.90 / 34.10 | 25.00 / 30.60 / 32.50 / 44.20 |
| End to end | 45.80 / 60.90 / 127.80 / 130.10 | 43.50 / 60.00 / 122.20 / 170.90 | 45.60 / 62.30 / 113.40 / 142.30 | 43.90 / 67.80 / 123.10 / 173.40 | 45.00 / 57.30 / 113.30 / 144.10 | 44.80 / 61.10 / 116.70 / 160.20 |

### Load, backpressure and recovery

Each Windows run managed 100,100 entities on a two-core runner with approximately 16 GiB RAM. It restarted after 50,050 entities and 50,051 receipts. The 1,000-entity transfer produced 399, 351 and 250 and its duplicate made no second move. Each 60-second burst scheduled 6,000,000 reports. Four batches were pending at peak. Submitted, accepted and durably committed totals matched. The burst had zero rejected reports, retries, replays and missing acknowledgements. Unsent reports are a capacity shortfall and are excluded from the committed total.

| Run and raw data | Committed | Inside 60 s | Unsent | Drain (s) | Durable/s incl. drain | Filter p95 (ms) | Peak sampled RSS (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [c5a1601](../measurements/assurance/c5-rate.json) | 103,000 | 99,000 | 5,897,000 | 1.709 | 1,669.12 | 393.15 | 249.0 |
| [6517496](../measurements/assurance/651-rate.json) | 103,000 | 99,000 | 5,897,000 | 2.157 | 1,657.09 | 1,338.42 | 247.3 |
| [aa681d9 A](../measurements/assurance/aa6-rate.json) | 63,000 | 59,000 | 5,937,000 | 2.413 | 1,009.41 | 657.87 | 245.9 |
| [aa681d9 B](../measurements/assurance/repeat-rate.json) | 66,000 | 62,000 | 5,934,000 | 2.556 | 1,055.06 | 593.72 | 246.6 |
| [718f29d](../measurements/assurance/workspace-rate.json) | 77,000 | 73,000 | 5,923,000 | 2.018 | 1,241.57 | 545.02 | 249.3 |

| Run | Submitted/s | Unsent/s | Ack/s inside 60 s | Receipts and history rows | Batch audits and changes | Reopened sequence |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| c5a1601 | 1,716.67 | 98,283.33 | 1,650.00 | 203,101 | 206 | 203,102 |
| 6517496 | 1,716.67 | 98,283.33 | 1,650.00 | 203,101 | 206 | 203,102 |
| aa681d9 A | 1,050.00 | 98,950.00 | 983.33 | 163,101 | 166 | 163,102 |
| aa681d9 B | 1,100.00 | 98,900.00 | 1,033.33 | 166,101 | 169 | 166,102 |
| 718f29d | 1,283.33 | 98,716.67 | 1,216.67 | 177,101 | 180 | 177,102 |

Each runner confirmed the complete receipt ledger, historical versions, audit entries, retained changes, sequence and database integrity after restart. Filter p95 uses 102 population-stage reads. The one-second budget was missed by 6517496. It is separate from burst write latency. Raw resource samples include queue occupancy, store size, memory and cumulative service CPU seconds. Both aa681d9 trials accepted fewer reports than the two prior trials. They used different virtual machines, with different population and storage times. The controlled page-count observation below does not establish a gain in HTTP throughput.

### Thirty-minute endurance

Each run used one planner in two separate sessions, two sources submitting 25 reports each second and one reviewer reading concurrently. Each checked all 90,000 receipts in 3,600 batches, the 10,000 records and 5,200 conflicts, both source histories and an unchanged 25-report retry. The reopened application accepted a further report and advanced from sequence 90,002 to 90,003. Cycles more than one second behind schedule are reported even when the average catches up.

| Run and raw data | Reports/s | Cycles over 1 s | HTTP retries | Read p95 (ms) | Read max (ms) | Write HTTP p95 (ms) | Write HTTP max (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [6517496](../measurements/assurance/651-endurance.json) | 50.000 | 54 | 0 | 42.66 | 8,799.39 | 115.63 | 11,073.31 |
| [aa681d9 A](../measurements/assurance/aa6-endurance.json) | 50.000 | 40 | 0 | 31.97 | 11,498.64 | 85.98 | 11,479.40 |

These were paced 50/s workloads on separate machines. Their timings are HTTP measurements. Browser paint is measured only in the five-session trials.

### Signed release and regression

The disconnected trial passed on [6517496](../measurements/assurance/651-restore.json), [aa681d9 A](../measurements/assurance/aa6-restore.json), [aa681d9 B](../measurements/assurance/repeat-restore.json) and [718f29d](../measurements/assurance/workspace-restore.json). The earlier three packages each contained 1,815 signed files and 135 served assets. The workspace package contained 1,827 signed files and 147 served assets. Each verified two logical stores, schema `v24_analysis`, 120 routes, a running worker and a paused feed. All 12 retried reports preserved their original receipts and sequence 13. The prior session was rejected, fresh login worked, and planner access to administration was denied on both sides of recovery. The client used empty package caches. Each run instrumented 16 Python processes, with zero unexpected socket denials. Internet access was used to provision the builder. The rehearsal cannot prove physical network isolation.

[Regression on 6517496](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52174802486) passed 890 backend, 363 Angular and 120 browser checks. [Regression on aa681d9](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52264312809) passed 891 backend, 363 Angular and 120 browser checks. The browser groups were 104 general, two registration, one retry and 13 exercise checks. Each Python run reported one existing test-client deprecation warning. The opt-in performance checks have separate outcomes. The final local information suite passed 63 cases. On the integrated 718f29d build, both targeted browser workflows passed in Chrome and again in Edge. They exercised live writes, replay at a receipt, source grants, evidence retention and disconnected reset with exclusion of prior-generation data. See [the integrated regression job](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52269231830) for the result on that revision.

The first desktop rehearsal of aa681d9 stopped when the signed manifest verification failed. That version reported environment and file mismatches together, so the original cause cannot be proved from the error. [718f29d](https://github.com/pavanraghavakumar/Digital-Twin/commit/718f29d) preserves the two Windows architecture environment fields when preparing the isolated client. It distinguishes an unsupported manifest, platform mismatch and changed content. It still rejects a signed package for another platform. All 41 focused recovery tests passed. The [desktop repeat](../measurements/assurance/desktop-restore.json) used those exact installer and test files, the aa681d9 application and the previous local production frontend. Both stores and the restored login passed, with the same receipt, access and session checks as on the hosted runner. Its frontend digest is separate from the hosted builds. The desktop did not meet the presentation profile for core count or RAM and has no verified accelerated WebGL result. These are constraints on presentation evidence. The software requires no device integration.

### Desktop observations

The desktop shared CPU and storage with other test activity. It also experienced long clock gaps. Do not pool these measurements with the isolated Windows runners. Each complete row covers 1,250 observations. The earlier capture predates separate DOM and frame instrumentation.

| Raw capture | Median (ms) | p95 | p99 | Max | Late | Missing | Duplicate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Earlier Chrome baseline](../measurements/assurance/b139-before.json) | 127.35 | 1,055.40 | 2,505.60 | 3,396.70 | 756 | 0 | 0 |
| [Baseline with revised recorder](../measurements/assurance/base-recheck.json) | 60.35 | 129.20 | 570.40 | 2,009.90 | 119 | 0 | 0 |
| [Reader changes](../measurements/assurance/readers-chrome.json) | 58.55 | 205.00 | 586.60 | 1,591.60 | 198 | 0 | 0 |
| [6517496 Chrome](../measurements/assurance/busy-chrome.json) | 76.40 | 643.20 | 3,516.20 | 4,775.90 | 407 | 0 | 0 |
| [6517496 Chrome repeat](../measurements/assurance/busy-repeat-chrome.json) | 74.05 | 270.10 | 745.80 | 5,312.70 | 364 | 0 | 0 |
| [aa681d9 Chrome](../measurements/assurance/postpatch-chrome.json) | 117.50 | 526.90 | 1,001.00 | 1,630.70 | 758 | 0 | 0 |
| [aa681d9 Edge repeat](../measurements/assurance/last-run-msedge.json) | 65.15 | 156.80 | 345.20 | 1,095.20 | 204 | 0 | 0 |
| [aa681d9 Chrome repeat](../measurements/assurance/last-run-chrome.json) | 104.10 | 520.80 | 1,169.80 | 1,619.10 | 649 | 0 | 0 |

Three interrupted Edge attempts are retained as failures. The [original](../measurements/assurance/interrupted-edge.json) recorded 395 observations before a count assertion hid the first error. The [next](../measurements/assurance/interrupted-repeat-edge.json) timed out after 485 observations across a clock gap. The [third](../measurements/assurance/interrupted-postpatch-edge.json) stopped on a failed fetch after 795 observations. No success is inferred about the other 855, 765 or 455 observations. The next full Edge attempt reached all five sessions for every write and still exceeded the time limit in 204 observations.

A separate 10-second, 10,000-entity [baseline](../measurements/assurance/b139-base.json) committed 17,000 reports at 1,236.33/s including drain. The [early candidate](../measurements/assurance/readers-10k.json) committed 9,000 at 516.04/s under desktop contention. Both reconciled receipts. No result is selected or averaged to claim the target.

### Planning, comparison and simulation regression

The [718f29d run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52269231830) and [381c3be run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52270442736) each failed one planner layout assertion. The shared exercise already had eligible completed runs. The original check always expected an empty exercise. [The workspace test](../../frontend/e2e/workspace-layout.spec.ts) now uses the authorised, paged run list for the selected generation to check both available and unavailable choices. The [planning test](../../frontend/e2e/planning.spec.ts) checks a guaranteed empty generation after reset, including the disabled Save button and the link back to simulation runs. With eligible results already present it checks whitespace, missing selections and missing references, focus on the relevant field, zero invalid requests and exactly one valid submission. The existing submission and permission rules remain in force.

The [queue-inclusive simulation run](../measurements/assurance/simulation-381.json) used the application at `381c3be` and two worker processes. Run `python tools/measure_simulation.py --output artifacts/simulation-check` in the locked backend environment. The benchmark uses a disposable SQLite home, an in-process HTTP client and a process pool. It measures submission, queueing, engine, return, publication and retrieval. It does not measure network transit to an external client.

| Workload | Wall seconds in trial order | Verification |
| --- | --- | --- |
| 48 consecutive handovers spanning 24 hours | 6.5674385, 0.1779348, 0.3670135 | Cold run represented 13,155.8 simulated seconds per wall second. All three met the 900-second budget with one result digest. |
| 30-minute readiness case | 0.3015199, 0.3491147, 0.0907455 | All three results matched each other. |
| Two options across 100, 1,000 and 2,000 sampled cases | 2.1987370, 70.5829022, 210.3174087 | 200, 2,000 and 4,000 completed jobs respectively. |
| Separate 4,000-job cancellation | 3.8413173 | The worker could not publish its late result. |

All 6,206 measured jobs had distinct workload and case pairs with zero failures, missing results or duplicates. The cancellation was a separate batch. The day result applies only to the discrete service schedule. It does not predict scene rendering speed or live-report capacity.

### Additional engineering checks

- The [alternating process profile](../measurements/assurance/ab-process.json) used the earlier baseline, the first candidate twice and the baseline again. CPU totals for the two 12,000-report runs per version were 14.25 s and 11.8125 s respectively. Each run reconciled 12,000 receipts. Wall times varied widely under competing workloads. This is an in-process observation, with no inference about production throughput.
- The [field refresh experiment](../measurements/assurance/winner-frames.json) alternated 6517496, aa681d9, aa681d9 and 6517496 on the same computer. Each file-backed trial created 1,000 subjects, then made eight 1,000-report updates. Each update retained the area and status, advanced observed time by one second and started after a truncating checkpoint. A passive checkpoint after commit counted pages. Both earlier trials wrote 7,616 WAL frames across refreshes and both revised trials wrote 7,368, 3.26% fewer. The initial insert is excluded from both frame counts. Each trial verified 9,000 report and history rows, 2,000 current field rows, 90 replayed states, integrity and foreign keys. A frame is a database page written to the log. The difference does not predict a particular reduction in wall time.
- A second [16,000-subject comparison](../measurements/assurance/comparison-16k.json) reused copies of one file-backed seeded database in the same revision order. Each trial refreshed 16 groups of 1,000 subjects in a fixed shuffled order, counted frames using a passive checkpoint after each commit and verified 32,000 receipts, histories and current field rows, 160 replayed states, 32 audit rows and integrity. Earlier trials wrote 15,062 frames each and revised trials wrote 14,424 each. Total CPU across the pair was 11.70 s earlier and 11.86 s revised. Individual wall times ranged from 7.09 to 38.51 s. This trial confirms reduced log writes only.
- For the model checks, [the internal review](../ai-internal-review.md) records 958 correct labels out of 1,080 synthetic scheduling cases at a fixed threshold, against 794 for a constant comparison. Brier scores were 0.07819 and 0.19788. The 0.4–0.6 group had 51 successes in 60 cases despite an average prediction of 48.6%. Two test vectors matched development features. The synthetic labels and the authored queue tree cannot establish real-world accuracy. The two queue versions reproduced 96 of 96 traces. The [protected evaluation](../offline-model-evaluation.md) still needs authorised held-out data, prespecified criteria and an independent decision for each frozen model. The [queue review](../adversary-validation.md) requires at least 30 independent held-out observations per action.
- [Three security findings](../security-internal-review.md) were fixed. Outstanding backed-up sessions are revoked in quarantine before publication, earlier revocations survive unchanged, plaintext staging under the backup tree is denied, and newly created private keys and recovered service credentials use per-user Windows permissions. A prior session returned HTTP 401 after recovery and continued to work in the unchanged original. Reconcile later role, account and password changes before enabling a recovered snapshot. A security assessor still needs to verify operating system and native egress restrictions, key custody, recovery on migrated installations, interrupted activation and rollback. The internal reviews cannot serve as independent approvals.

### Limits and architecture

One SQLite writer serialises validation, conflict resolution, indexes, history, retry state, audit and publication. The Windows trials include storage flushes and system scheduling. They do not establish the cause of every outlier. The measured commit and queue delays alone prevent a hard 100 ms guarantee on these machines. Keep the signed-in browser, real HTTP endpoint, full durability and human decision controls in the acceptance path. Do not count events that never left the generator, enqueue-only responses or a proposed UI state before commit.

The current software supports only the demonstrated workloads. The 100,000/s rate would require a separately tested ingestion and storage architecture. An evaluation should compare a durable partitioned journal and bounded projection workers against this baseline. First define atomic batch ownership, cross-subject aliases, per-exercise ordering, replay and authority revocation, then verify crash recovery and migration before any deployment. No second live store, device integration or protocol adapter was added. A change in storage must preserve the original audit, restoration, role and offline requirements. Recheck the separate 24-hour simulation, presenter workflows, accessibility and independent acceptance gates on the actual release candidate.
