# December 29, 2026 · Information, simulation and recovery

The [Windows run on 1df3080](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52521599848) missed both mandatory speed limits. The [job definitions](../../.github/workflows/information-trials.yml) keep the failure exit codes. Timing, endurance and recovery used separate processes and synthetic inputs. The Windows Server 2025 worker reported two physical cores, four logical processors and 16 GiB of RAM. It is not the designated presentation laptop.

## #115 · Reconciliation, queue and capacity

- The atomic move reproduced 399 / 351 / 250. Its duplicate was recognised. The midpoint restart checked 50,050 entities, 50,051 receipts and 52 batches. At the last tested size 100,100 entities reopened with 148,101 history rows, 151 audited batches and sequence 148,102. The filtered page read across 102 population checks took a median of 567.94 ms and p95 of 634.90 ms.
- In 60 seconds the load client scheduled 6,000,000 reports. Backpressure retained 5,952,000 at the client, or 99,200/s. At most four 1,000-report batches were pending. 48,000 reached the API, 44,000 received acknowledgement in the window and the last 4,000 took 4.047 more seconds. Errors, retries and missing submitted receipts were all zero. This is 733.33/s within the window and **749.45/s** including drain, against **100,000/s**. Peak sampled service memory was 249.2 MiB. The journal grew from 508.3 to 632.4 MiB. [All batch and resource measurements](assurance/1df3080-rate.json).
- The [separate 30-minute trial](assurance/1df3080-endurance.json) used two authenticated planner sessions and a reviewer. The 50/s paced workload reconciled 90,000 receipts, 3,600 batches, 10,000 records and 5,200 conflicts. All 25 replayed receipts matched after restart. Sequence advanced from 90,002 to 90,003. There were zero HTTP retries and 40 late cycles out of 1,800. Of these, 33 started past deadline and 30 took a second or less of active work. These categories overlap. Worst active time was 7.014 s. The read maximum was 6,000.15 ms and the write HTTP maximum was 7,012.47 ms. Recovery succeeded but the stalls remain unresolved.

## #116 · Five visible sessions

250 writes per browser on the same production build, with two planners, a viewer, reviewer and decision owner at 1440 × 900. Server stages count each write once. Each browser contributed 1,250 foreground observations with no missed or duplicate deliveries. **20 Chrome and 18 Edge observations reached or exceeded 100 ms**. Every observation is preserved in [Chrome 159.0.8154.59](assurance/1df3080-chrome.json) and [Edge 159.0.4402.55](assurance/1df3080-msedge.json) under its trial and session number.

Measurements are milliseconds. Admission and guard overlap other server stages. Session commit follows the journal commit. The paired total uses matching list and map entries and two browser frame callbacks. It cannot certify physical display latency. Do not add percentiles.

| Browser | Stage | Samples | Median | p95 | p99 | Maximum |
|---|---|---:|---:|---:|---:|---:|
| Chrome | ingestion | 250 | 2.940 | 4.143 | 30.225 | 85.748 |
| Chrome | processing | 250 | 0.932 | 1.974 | 3.129 | 9.242 |
| Chrome | persistence | 250 | 9.319 | 18.078 | 30.875 | 127.760 |
| Chrome | admission | 250 | 0.007 | 0.010 | 0.012 | 0.046 |
| Chrome | guard | 250 | 0.225 | 0.419 | 2.304 | 8.557 |
| Chrome | sessionCommit | 250 | 5.494 | 10.915 | 17.419 | 20.160 |
| Chrome | delivery | 1,250 | 7.009 | 14.918 | 17.642 | 36.297 |
| Chrome | application | 1,250 | 2.200 | 2.700 | 3.000 | 12.700 |
| Chrome | frames | 1,250 | 22.100 | 28.800 | 30.600 | 31.400 |
| Chrome | visible | 1,250 | 24.300 | 31.100 | 32.900 | 33.900 |
| Chrome | total | 1,250 | 46.100 | 61.900 | 113.000 | 156.700 |
| Edge | ingestion | 250 | 3.066 | 4.491 | 38.101 | 64.860 |
| Edge | processing | 250 | 0.948 | 1.799 | 2.176 | 5.672 |
| Edge | persistence | 250 | 10.479 | 24.608 | 48.146 | 490.632 |
| Edge | admission | 250 | 0.007 | 0.011 | 0.015 | 0.048 |
| Edge | guard | 250 | 0.233 | 0.336 | 0.792 | 1.050 |
| Edge | sessionCommit | 250 | 6.621 | 21.325 | 29.910 | 32.467 |
| Edge | delivery | 1,250 | 6.130 | 15.682 | 19.001 | 36.329 |
| Edge | application | 1,250 | 2.300 | 2.800 | 3.200 | 12.500 |
| Edge | frames | 1,250 | 21.900 | 28.900 | 30.300 | 31.800 |
| Edge | visible | 1,250 | 24.200 | 31.300 | 32.600 | 37.000 |
| Edge | total | 1,250 | 51.800 | 69.800 | 123.900 | 519.800 |

The longest persistence time in either browser exceeded the entire 100 ms budget. Moving work out of the UI alone cannot remove this tail. Keep full synchronous commits, authenticated delivery, bounded admission and the complete receipt log in future storage trials.

## Bounded simulation day and paired studies

The [local f2f4f8d test](assurance/f2f4f8d-simulation.json) used Windows 11, Python 3.14.7, SQLite 3.53.1 and two worker processes. Run `tools/measure_simulation.py --output artifacts/day-check --trials 3 --sizes 100 1000 2000` with the locked backend environment. Each day represented 86,400 seconds as 48 scheduled activities. Timings include submission, queuing, the engine, persistence and retrieval. The first day is cold. A 900 s day is 96× and a 100× day allows 864 s. All three bounded trials met both. This test advances scheduled events. It does not compute a continuous 3D world, combat outcomes or arbitrary 100,000-entity workloads.

| Workload | Jobs | Wall seconds | Failures | Represented time / wall time |
|---|---:|---:|---:|---:|
| day-1 | 1 | 2.984238 | 0 | 28,952.1× |
| day-2 | 1 | 0.143548 | 0 | 601,889.3× |
| day-3 | 1 | 0.113793 | 0 | 759,273.4× |
| fast-1 | 1 | 0.125566 | 0 | 14,335.0× |
| fast-2 | 1 | 0.122493 | 0 | 14,694.8× |
| fast-3 | 1 | 0.109746 | 0 | 16,401.6× |
| paired-100 | 200 | 1.696613 | 0 | Separate jobs |
| paired-1000 | 2,000 | 45.342936 | 0 | Separate jobs |
| paired-2000 | 4,000 | 172.677737 | 0 | Separate jobs |

Day result SHA-256 `1df30e813dd89a19079725945e5f07eff68c0b7c9cc7d2529a220be6c4dd435b` repeated three times. All groups had zero lost and duplicate publications. Cancelling 4,000 queued jobs took 1.348 s and late publication was rejected.

## #114 · Installation and recovery

Both the [hosted run](assurance/1df3080-restore.json) and [local f2f4f8d build](assurance/f2f4f8d-restore.json) installed 1,858 signed files on a disposable home. Each exercised 129 routes by contract comparison, verified both logical stores, revoked the previous session on restore, confirmed the permission denial, recognised 12 duplicate receipts and recorded zero unexpected socket denials across 17 guarded Python processes. Locally the first launch refused inadequate rollback space. The retry removed redundant build and movie intermediates and retained the original storage threshold. The temporary signing key was discarded before installation. The software checks do not establish independent key custody, physical isolation or security approval.

## Recompute

Run `python docs/measurements/assurance/verify.py` to check the recorded counts, stage statistics, paired totals, stored results and recovery. Add `--enforce` to fail on any missed target. Reproduce the hosted workloads with the linked workflow. [Role and playback evidence](../test-rounds/connected-checks.md) is tracked separately. #101, #104–#107, #109, #114–#118 and the preceding review gates remain open.
