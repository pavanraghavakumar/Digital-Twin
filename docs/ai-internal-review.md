# Internal model review · 28 December 2026

**Current synthetic release candidate.** New recommendations use [schedule-logit-3](test-rounds/synthetic-models-v3.md). The earlier schedule-logit-2 review below remains the record for that specific model. Both scheduling and queue behaviour still require independent validation.

**Both models remain Unvalidated.** This engineering review covers #109, #113 and #118 on base `b139d0b` with the evaluator fix below. It uses synthetic exercises and generated workloads. No authorised historical labels, data rights clearance or independent reviewer decisions were supplied. The review neither grants approval nor changes a saved decision.

## Evidence separation

The private evaluator had excluded only the five original demonstrations. In a regression test, all ten newer exercises advanced past the source check when a protocol claimed external authorisation. The corrected evaluator reads the exercise code from the authenticated, generation-bound status API, normalises its case and rejects all 15 bundled codes for protected studies before requesting any result or opening labels. Lantern Basin also stays excluded from synthetic scoring. The evaluator source digest now covers the collection code list. Freeze new protocol digests before rerunning a study.

The 15 exercise cases and a lowercase alias passed after the fix. The focused suite passed **96 of 96 tests**, with one Starlette test-client deprecation warning. Coverage included scoped HTTP requests against file-backed SQLite, future evidence, read-only reviewer grants, expiry of authority, changed model packages, deterministic replay, archive rebinding, cancellation, revoked access, feasibility and separation from approvals. The source checks cannot identify a copy re-authored under a different code. Custodians must still establish provenance, check near duplicates and audit exclusion and prior-use records.

## Local scheduling model

The frozen `schedule-logit-2` recipe uses seed 693310 and a 576-row training split. Its training success rate of 0.208333 provided the constant comparator. The internal control used seeds 11810901, 11810902 and 11810903, with one allocation selected by group parity before scoring. Each seed generated 360 groups. All 1,080 selected rows stayed in the report. Two repeated a previous control feature vector and two matched a development feature vector. The same simulation engine produced the labels. These results measure software behaviour on its own synthetic distribution.

| Slice | Objective met | Correct at 0.5 | Brier loss | Constant loss | Absolute error ≥ 0.75 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Readiness | 100/360 | 315/360 | 0.09349 | 0.20544 | 25 |
| Allocation | 113/360 | 323/360 | 0.07557 | 0.22650 | 14 |
| Service | 73/360 | 320/360 | 0.06551 | 0.16169 | 10 |
| All | 286/1,080 | 958/1,080 | 0.07819 | 0.19788 | 49 |

Lower Brier loss is better. The mean reduction was 0.11969 with a paired 95% bootstrap interval of 0.10446 to 0.13540 over 1,000 resamples of the selected groups using seed 118109. The constant comparator correctly classified 794 of 1,080 at the same descriptive cutoff. **Calibration is uneven.** For instance, the middle bin averaged 48.6% while 51 of its 60 schedules met the objective. Use the scores for synthetic ranking only. They do not establish a calibrated operational probability. Avoid tuning against these now-inspected seeds.

| Score interval | Mean score | Observed successes |
| --- | ---: | ---: |
| 0 to below 0.2 | 0.0507 | 10/716 |
| 0.2 to below 0.4 | 0.2874 | 51/101 |
| 0.4 to below 0.6 | 0.4857 | 51/60 |
| 0.6 to below 0.8 | 0.7045 | 52/60 |
| 0.8 to 1 inclusive | 0.9420 | 122/143 |

## Service queue behaviour

The `contention-tree-1` engine reproduced 48 of 48 three-step traces for each of versions 1.0.0 and 1.1.0. The 288 steps covered all four actions, zero and maximum initial backlog, changing arrivals, contested slots and expiry. Each step agreed with the expected queue state and branch. At backlog two and two available slots, version 1.0.0 submits a pair while 1.1.0 submits one. This is an authored behaviour tree for a fictional queue. Observed first-action accuracy, macro F1 and comparison against historical baselines remain unmeasured.

## Reproduction and remaining approval

Run from the repository root with the backend Python 3.14 environment. The control script works offline and prints aggregate JSON only. It uses the model functions directly. The test suite separately exercises saved results through scoped APIs.

```powershell
$python = ".\backend\.venv\Scripts\python.exe"
& $python -m pytest -q backend/tests/test_offline_model_evaluation.py backend/tests/test_recommendations.py backend/tests/adversary/test_contention.py
& $python tools/review_model_controls.py
```

| Input | SHA-256 |
| --- | --- |
| Evaluator and pinned sources | `4e229ce783098ede6872887e2aac4a6690b2f81de4408a121e9238b451a881d0` |
| Schedule model | `07a003c4af41a7678a8fc3d164ad08660a9fcee1c6c25b1c0ed46f1e251c9887` |
| Schedule development rows | `9793f9fd0635952db2d50560c101f3dd34ec9f944c6fec71eaf5ac72c5e4d858` |
| Queue 1.0.0 | `92c255c428db17be8bfd98595be7b58d64f246736a7c3949ee2e2b643fbad1f0` |
| Queue 1.1.0 | `582e43b4baca73988d03813d3731950b8f45a6b350bee1e4efa31b2562f5ef19` |

For release, repeat the [offline protocol](offline-model-evaluation.md) on each frozen model with separate authorised held-out references. The [queue protocol](adversary-validation.md) requires at least 30 independent held-out observations per action. The schedule review also needs prespecified outcome counts, calibration and an improvement threshold. Obtain an independent decision on each package. This review leaves AI-01.T5 and #118 open.
