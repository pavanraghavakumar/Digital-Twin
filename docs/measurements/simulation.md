# Offline schedule and paired-case measurements

**27 December 2026 ? Software MVP.** The schedule model below is the historical v1 baseline. See [v2 measurements](schedule-v2-mvp.json) and the [paired comparison](../test-rounds/software-mvp.md#models) for current synthetic evidence.

These synthetic engineering runs were measured on 26 December 2026 IST. Use [raw stage timings](simulation.csv), [workload summaries and hashes](simulation.json) and [held-out predictions](schedule-model.json) to inspect the observations. The files contain no credentials, operator identities or private observations.

## Measured boundaries

The harness creates a disposable, migrated SQLite WAL store, opens an authenticated planner session, imports synthetic records and saves baselines. It uses FastAPI in-process HTTP requests, the application lease queue, a bounded pool of two worker processes and the application result publisher. The first day trial includes the cold start of a process. Two exact replays use the warm pool. The Fast plan follows the day trials. Each batch size has one timed run. The session and lease clock uses a fixed fixture epoch. All elapsed durations use the machine-wide monotonic performance counter on the same Windows host, including worker processes.

The measured interval starts immediately before the POST and ends after parsing the final GET response. Setup, option generation and sample construction precede that interval. The 24-hour exercise has 48 consecutive half-hour handovers, with one, two and three people alternating. All 48 activities complete, the final one at the horizon, accounting for 2,880 staff-minutes. The engine jumps between schedule events. It does not render 86,400 frames or evaluate a large interconnected population.

| Workload | Elapsed seconds | Observed result |
| --- | ---: | --- |
| 86,400 exercise seconds, cold | 1.145326 | 75,437× |
| Same day, repeat 1 | 0.042299 | 2,042,582× |
| Same day, repeat 2 | 0.052415 | 1,648,380× |
| North Hall Fast, 1,800 exercise seconds | 0.068266, 0.049535, 0.050739 | All three within 60 seconds |
| 100 paired samples, 200 jobs | 0.874150 | All evaluated |
| 1,000 paired samples, 2,000 jobs | 24.335742 | All evaluated |
| 2,000 paired samples, 4,000 jobs | 194.476212 | All evaluated |
| Separate cancellation, 4,000 jobs | 2.825948 | All cancelled, late result rejected |

The 900-second day gate equals 96×. The independent 100× threshold is 864 seconds. The observed day runs met both in this bounded workload. The three day digests agree, and the three Fast digests agree. Across 6,206 completed jobs the recorded failure, missing-job and duplicate-job counts were all zero. Cancelled jobs are a separate workload. The 4,000-job trial shows a substantial increase in wall time per job. These timings include local machine contention and give no throughput guarantee for larger studies.

The CSV records integer microseconds for each logical job in submitted case and alternative order. The queue column starts after request acceptance and includes waiting for a free process and dispatch. Engine time measures the worker evaluator. Return time includes interprocess return and waiting to publish. Publish time includes lease checks and the durable transaction. Submission, final retrieval and end-to-end time apply to the whole request and repeat on each row of that batch. Other processing overlaps between workers. Do not add per-job durations or unrelated percentiles to estimate batch wall time. The JSON reports medians, nearest-rank p95 and p99 and maxima for each workload. A single observation cannot establish tail reliability.

This evidence covers only the computational portions of #101 and #116. The browser frame, source cadence, synchronisation latency, scene quality, deployment hardware, independent model validation and sign-off require their own measurements. No 100 ms browser or 100,000-entity claim follows from this report.

## Local schedule model

Version `schedule-logit-1` is fitted locally using deterministic synthetic schedules and independent disturbances. There are 360 scenario groups, each with two related allocation choices. The split reserves every fifth group before fitting. No alternative shares a scenario group across the split. The 576 training rows set the coefficients and the constant training-rate baseline. The 144 held-out rows are never used for fitting.

The declared criterion is lower held-out Brier loss than the constant training success fraction. The measured loss was **0.08979**, compared with **0.19329**. The approximate 95% interval for mean loss was 0.05558–0.12399, calculated from the standard error of 72 independent group means. Eight predictions had absolute error of at least 0.75. There were zero exclusions. Each held-out domain contains 48 rows.

| Synthetic domain | Held-out loss | Baseline loss |
| --- | ---: | ---: |
| Readiness | 0.14857 | 0.26215 |
| Allocation | 0.07850 | 0.21354 |
| Service | 0.04228 | 0.10417 |

The model ranks saved candidates by mean conditional score across identical paired inputs. Its input features use planned timing, budget, capacity, availability and precedence. The separate deterministic engine checks nominal feasibility. Each response preserves the model, source digests, feature contributions and resource timeline. A candidate outside the support checks or failing a hard constraint cannot win. No model output counts as a recorded outcome or grants approval. Synthetic held-out performance cannot establish real-world validity. Independent authorized review under #118 remains required.

## Reproduction

Run from the repository root in a configured developer checkout. Choose a fresh output directory for new measurements.

```powershell
backend/.venv/Scripts/python tools/measure_simulation.py --output "$env:TEMP/dt-schedule-rerun"
Set-Location backend
./.venv/Scripts/python -m pytest -q tests/test_batches.py tests/test_analysis_rehearsal.py tests/test_recommendations.py
./.venv/Scripts/python -c "from aimi.dt.options.advice import model; from aimi.dt.picture.common import checksum; m=model(); print(checksum(m), m['validation'])"
```

The raw JSON records the measured source and North Hall fixture fingerprints, platform, runtime, seed-derived scenario digests, timestamps and worker count. The original run used Windows 11 AMD64, four logical CPUs, Python 3.14.7 and SQLite 3.53.1. Source changes including instrumentation or formatting can change a source digest. Compare the recorded workload and result digests before comparing speed.
