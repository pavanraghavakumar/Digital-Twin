# Local verification order for Waves 4–7

The local runner uses this checkout on `main`. It checks review evidence, runs existing test commands sequentially and stops at the first unverified gate. It never issues a sign-off, closes an issue, changes branches, commits, merges a PR, uploads evidence or starts a cloud job. Inspection of individual changes during development remains separate from formal acceptance.

## Operate the runner

From the repository root use the locked Python environment and Node/npm versions in the [setup guide](../../README.md). Use a private working directory for local test logs. Run just one watcher per checkout.

~~~powershell
$py = ".\backend\.venv\Scripts\python.exe"
& $py tools\wave_handoff.py
& $py tools\wave_handoff.py --once
& $py tools\wave_handoff.py --watch
~~~

- The first command prints the current candidate SHA-256, next wave, state and blockers. The candidate digest covers working-tree code, tests, migrations, assets, fixtures, contracts and tools, including uncommitted files visible to Git. Generated ignored assets still need their separate release and fixture checksums. A different branch stops progression.
- `--once` runs a single eligible suite. `--watch` checks every five minutes on this computer while the process is running. It does not register a startup service or operate when the machine is off. Place an empty file at `artifacts/wave-handoff/stop` to stop polling after the current suite. Archive that stop file before starting another watcher.
- Provide the existing [review round](README.md) in `artifacts/wave-handoff/wave-N/round.json` with the actual candidate digest in `build`. Keep captures beside that report with matching SHA-256 values. A verified engineering result does not provide a reviewer signature. Use the actual evidence from each named reviewer. A gate observation such as `#65` must include an affirmative `observed.approved` from its designated authority. A GitHub checkbox alone is insufficient.
- All earlier packets are checked again before each handoff. An absent report, stale candidate, failed observation, missing artifact or open blocking finding holds progression. An exclusive per-wave marker prevents two launches of the same suite. A failure or interruption leaves a failed or incomplete marker and log. Inspect and retain both. Fix the cause and rerun. On a same-build infrastructure retry, move the old marker and log together into the review record first. Never alter a failure to success.
- This runner automates local checks. It cannot provide missing datasets, conduct human walkthroughs or certify a build. Only trusted operators may write the review folder. Verify reviewer identities and authority outside the software.

| Awaiting acceptance | Required evidence in addition to the original round | Next automatic work |
| --- | --- | --- |
| Wave 4, phase 3 | #65 including earlier unresolved approvals, all six F04–F06 captures and manual review | Wave 5 reconciles the recorded evidence, then runs the Essential rehearsal and browser suite |
| Wave 5, phase 4 | #76 and #80, R2–R4, both DR-05 trials, all four DR-14 checks, F07–08 | Wave 6 runs backend, frontend, packages, smoke, a 60-second bounded rate evaluation and the simulation measurements |
| Wave 6, phase 5 | #101, #102, F09–11, DR-16–21, AI-01.T1–T5, independent behaviour validation and the expanded measurements | Wave 7 repeats the integrated software checks |
| Wave 7, phase 6 | #103–106, #117–118, full registry, clean repeat, independent models, security, capacity and recovery | Stop after consistent records. Release decisions stay with the designated reviewers. |

The watch includes timed Lantern playback. In Waves 6 and 7 it also enables the five-session browser latency profile. Retain the raw run outputs in a private review folder before the next run. A completed benchmark can still miss a target. The corresponding review must record these failures.

## Additional evidence fields

Read the exact identifier sets in [product.py](../../backend/aimi/core/verification/product.py). Supply the original capture metadata and a real `captured_at` timestamp in the round. For every review observation include the evidence reference and explicit reviewer result. The `observed` object also carries the following measured fields.

| Criterion | Fields |
| --- | --- |
| `entities` | Integer `entities` at least 100,000 and `reconciled_after_restart` |
| `throughput` | `seconds` including drain, `sustained`, `durable`, `offered`, `rejected` and `missing`. Account for all events including upstream backpressure. A target miss must stay open. |
| `sync-latency` | `sessions`, `missing`, `duplicates`, `breaches` and `summary` as in the [raw profile](../measurements/information-latency.json). Supply count, median, p95, p99 and maximum for ingestion, processing, persistence, delivery, visible and total. Counts must reconcile and every paired total must be below 100 ms. |
| `day-speed` | `simulated_seconds`, `queue_to_read_seconds` and `identical_replays`. Include timed reads and result digests. |
| `monte-carlo` | `cases` and `reproducible`. Attach parameters, seed, sample digest, uncertainty and queue outcomes. |
| `business-fusion`, `business-sync`, `learned-advice` and `offline-install` | Link the corresponding detailed authorised trial, including negative cases, limitations and identified build. |
| Independent checks | For `AI-01.independent`, `advice.independent`, `security.independent`, `capacity.independent` and `recovery.independent` use `data_origin` of `redacted-review`, a reviewer different from `implemented_by` and explicit `approved`. Model checks require the additional evidence below. |

These checks verify packet consistency. Inspect the actual measurements and source evidence independently. No live sensor or military protocol integration is included.

## Independent model evidence

Run the [offline evaluation](../offline-model-evaluation.md) separately for each frozen model. Keep the private report, references, attestations and signed decision in the authorised register. A reviewer must independently confirm rights, separation, complete coverage and the candidate pins. Leave the gate open if the decision or permission to share the aggregate is missing.

For a passing review use exactly the following fields in `observed`. Preserve full numeric precision. Omit individual records, identity mappings, small subgroup results and the rest of the report.

| Source | Fields |
| --- | --- |
| Independent decision | Set `result` to `passed` and include a nonempty `evidence` reference, `implemented_by`, `approved` and `authorised_holdout` both true, and `validation` set to `validated`. Use the lowercase SHA-256 of the exact private report bytes for `evaluation_sha256`. The evaluator cannot issue this decision. |
| Evaluator report | Copy `model`, `model_version`, `model_sha256`, `metric`, `comparator`, `all_reported_slices_supported` (true) and `missing_domains` (empty). Use `provenance.held_out_count` for `held_out`. The candidate must match [MODEL_PINS](../../backend/aimi/core/verification/product.py). |
| `thresholds` | Copy `minimum_per_outcome`, `minimum_improvement`, `minimum_macro_f1`, `minimum_recall` and `positive_lower_improvement_bound_required` (true). For scheduling, the F1 and recall thresholds are null. |
| `overall` | Copy `n`, `counts`, `score`, `improvement`, `improvement_95`, `sufficient_support` and `statistical_thresholds_met`. Both flags must be true. Include the model-specific fields below in this object. |

- **AI-01.independent** uses `queue`, `macro_f1` and `better_of_majority_and_single`. Add `majority`, `single` and `min_recall`, the smallest of the four class recalls. Each of `idle`, `wait`, `submit_one` and `submit_pair` needs at least 30 observations. The thresholds require F1 of at least 0.75, minimum recall of 0.60 and improvement of at least 0.10 over the stronger comparator.
- **advice.independent** uses `schedule`, `brier` and `constant_training_rate`. Add `constant`, the Brier loss of the training-rate comparator. Improvement equals `constant` minus `score`. Each of readiness, allocation and service needs the prespecified positive minimum for both `met` and `missed`.

The outcome counts must sum to both `overall.n` and `held_out`. Improvement must meet the prespecified minimum and the paired 95% interval must have a positive lower bound. Preserve adverse and inconclusive results in the register. A consistent capture cannot change a model's runtime status or release it.
