# Offline model checks · 31 December 2026

**Release remains on hold for #109 and #118.** No authorised historical labels, independent reviewer or signed approval were available. This round used the local schedule and service queue models, generated workloads and disposable API test stores. It did not read live accounts or change saved decisions. The [aggregate results](../measurements/ai-retest-31/model-controls.json) identify both package digests and the evaluator source digest.

## What changed

- A saved recommendation failed evaluation when the planner captured a reviewed business availability change. The evaluator rejected the extra receipt field. Synthetic QA now checks the frozen receipt, quality, confidence, timestamps and selected value. Later journal updates leave the recommendation unchanged. The report counts affected schedules in `provenance.held_out_with_business_inputs` without exporting record identifiers or receipt digests.
- Journal observations and receipts must precede or equal baseline creation on the server clock. They cannot establish what was known at an earlier exercise time. The [historical protocol](../adversary-validation.md) excludes live inputs. An authorised historical run stops with `HISTORICAL_BUSINESS_INPUT` before opening private labels if it encounters one of these receipts.
- Queue observations must agree with the baseline's original recorded references, availability, observation and receipt times, and conflict flags. A selection for planning cannot substitute for a recorded observation. The evaluator also rechecks the source digest after forecast collection and immediately before unsealing the reference file, then again after scoring and the last identity check.

## Scheduling checks

`schedule-logit-3` used one predetermined allocation per group across three existing synthetic cohorts. The descriptive classification cutoff was 0.5. The constant comparator used the training success rate of 0.20833. A smaller Brier loss means the scores were closer to the simulated labels.

| Domain | Classified correctly | Model Brier | Constant Brier | Absolute error ≥ 0.75 |
| --- | ---: | ---: | ---: | ---: |
| Readiness | 341 / 360 | 0.03441 | 0.20544 | 10 |
| Allocation | 354 / 360 | 0.01121 | 0.22650 | 2 |
| Service | 356 / 360 | 0.01015 | 0.16169 | 2 |
| All | 1,051 / 1,080 | 0.01859 | 0.19788 | 14 |

The mean reduction in Brier loss was 0.17929. The paired 95% bootstrap interval was 0.16401 to 0.19525 across 1,000 resamples. Two rows repeated features within the test set and two matched development features. All stayed in the denominator. In the 0.2 to below 0.4 score bin the mean was 0.288, while 6 of 14 met the objective. Sparse bins and reuse of the same simulator limit calibration conclusions.

Recommendation quality is a separate question. The [paired comparison](../measurements/schedule-v3-mvp.json) and [decision support controls](../measurements/recommendation-choices.json) reproduced the published results for 4,320 pairs. In 2,769 pairs neither schedule qualified. Of 1,551 issued choices, 1,257 met the simulated objective and 294 missed. With two eligible schedules and different outcomes, the recommended schedule met the objective in 145 of 146 pairs. A human decision remains necessary.

## Queue checks

Versions 1.0.0 and 1.1.0 each reproduced 48 three-step traces covering all four actions, including expiry and changed arrivals. The [larger queue checks](../measurements/queue-synthetic-mvp.json) reproduced 1,200 worker results per version and 29,118 steps per version. Actions differed between versions in 345 pairs. These are deterministic software checks. Observed first-action accuracy, macro F1 and historical improvement remain unmeasured.

## Reproduction and next review

Run at the repository root with a private temporary directory outside the checkout. An initial in-repository temporary directory caused the disclosure boundary to reject three file operations as designed. With external temporary storage the evaluator suite passed 77 tests and the second command passed 21 tests. Each pytest run emitted a Starlette test-client deprecation warning.

```powershell
$python = ".\backend\.venv\Scripts\python.exe"
& $python -m pytest -q backend/tests/test_offline_model_evaluation.py
& $python -m pytest -q backend/tests/test_synthetic_model_studies.py backend/tests/test_recommendation_choices.py backend/tests/test_queue_disclosure.py backend/tests/adversary/test_queue_scenarios.py
& $python tools/review_model_controls.py
```

The evaluator change requires fresh protocol digests. Follow the [offline evaluation procedure](../offline-model-evaluation.md) on the frozen candidate. A custodian and a separate reviewer must confirm rights, exclusions, unrelated held-out episodes, thresholds and a decision for each model. The queue needs at least 30 independent historical outcomes per action. The schedule needs both outcomes, prespecified counts, Brier improvement and calibration review. No synthetic metric here satisfies either independent gate.
