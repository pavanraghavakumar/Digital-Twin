# Synthetic scheduling, queue replay and session checks

28 December 2026 · Internal engineering evidence for #107, #109, #113, #117 and #118. Both models remain **Unvalidated**. No private data, external AI provider or connected device was used.

## Changes to new recommendations

The local logistic model now considers how much delay a schedule can absorb. When nominal activities compete for staff, the feature calculation uses the scheduler's start and finish times under the declared headcount. It checks the time left per consecutive work slot and the staff-minute budget left per assigned worker. The smaller allowance, centred on 1.5 minutes and clipped to the interval from −2 to 2, is the new delay buffer. An unavailable resource or unfinished schedule sets it to the lower bound. Its weight is fitted from data.

The model receives the proposed plan, the baseline and the specified changes. It has no access to the extra random delays used to score that proposal. The separate feasibility checks, training-range warnings, independent decision path and original case weights are unchanged. A regression test saves a version 2 recommendation, creates a version 3 recommendation with the same inputs and reads both back. The exercise sequence advances once. All saved scores, original model details, winners and evidence digests remain unchanged. No decision is created.

## Paired study

The [complete measurements](../measurements/schedule-v3-mvp.json) include both model hashes, training groups, all twelve evaluation seeds, domain results, calibration bins, errors and intervals. Training used the existing 576-row split and withheld 144 development examples. The comparison below used 4,320 additional scenario groups, two alternatives each, from seeds 11830001 through 11830012. Both alternatives in a group had identical hidden disruptions. We kept every case. Earlier comparisons and development used different seeds.

| Task | Schedules | Correct in v2 | Correct in v3 | Brier loss in v2 | Brier loss in v3 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Readiness | 2,880 | 2,567 | 2,798 | 0.07187 | 0.01934 |
| Resource allocation | 2,880 | 2,525 | 2,809 | 0.08222 | 0.01779 |
| Service scheduling | 2,880 | 2,694 | 2,808 | 0.04889 | 0.01706 |
| Overall | 8,640 | 7,786 | 8,415 | 0.06766 | 0.01806 |

At the descriptive cutoff of 0.5, accuracy increased from 90.12% to 97.40%. Version 3 still misclassified 225 cases. Its mean squared probability error (Brier loss) decreased by 0.04960, with an approximate paired 95% interval of 0.04572 to 0.05348 for the reduction, calculated over group means. The weighted absolute calibration gap across ten equally spaced bins fell from 0.08088 to 0.00948. Absolute errors of at least 0.75 fell from 237 to 96.

In 3,979 of the 4,320 groups both alternatives had the same outcome. Among the remaining 341, the higher raw score went to the successful schedule 291 times in version 2 and 340 times in version 3. These figures describe the model before eligibility checks. Each pair shares a simulated outcome mechanism with training. The raw score is useful for comparing the supplied fictional plans. It cannot establish a success probability for real work.

## Fictional service queue

The [queue report](../measurements/queue-synthetic-mvp.json) covers 1,200 paired workloads, two package versions, 2,400 worker evaluations and 58,236 individual steps. Every replay matched. A separate calculation checked demand, available slots, evidence expiry, actions, backlog, timestamps and result digests. Cases include gaps, conflicting claims, observations delayed in transit and expiry exactly at the capture time. The versions chose different action sequences for 345 inputs, consistent with their different two-request thresholds. The test has no observed action labels and makes no claim about real behaviour.

## Access control and recovery

An account temporarily locked during an existing session could return a session-expired response and later accept that same cookie after unlock. The server now records revocation of the rejected token and the denial audit together. The [API regressions](../../backend/tests/access/test_auth.py) cover identity lookup and logout, a fresh sign-in, an unrelated session and rollback when the audit write fails. Recovered sessions and backup separation remain covered by the [offline controls](../security-internal-review.md).

## Reproduction

Run in a clean working copy with the locked Python environment. The first two commands produce new reports under the ignored artifacts directory. The regression checks regenerate the two published schedule comparisons and the queue report. They compare all model fields and aggregates while excluding only the time at which the report was generated.

```powershell
$py = ".\backend\.venv\Scripts\python.exe"
& $py tools/compare_schedule_models.py --version 2
& $py tools/compare_schedule_models.py --version 3
& $py tools/check_queue_scenarios.py
& $py -m pytest -q backend/tests/test_synthetic_model_studies.py backend/tests/test_recommendations.py backend/tests/test_offline_model_evaluation.py backend/tests/adversary backend/tests/access
```

For independent review, follow the [offline evaluation protocol](../offline-model-evaluation.md) with authorised, previously unseen observations. Keep both model decisions, the security assessment, presentation acceptance and the performance gates open.
