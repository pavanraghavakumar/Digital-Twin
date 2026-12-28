# Independent offline model evaluation

**Status remains Unvalidated for both models.** No authorised observations, independent approval or historical performance results accompany this tool. It produces a private statistical report. It cannot release a model or write to an acceptance register.

Issues #109, #113 and #118 cover two separate questions. The queue model predicts the first action for a fictional service backlog. The scheduling model estimates whether a specified schedule will meet its objective under the modelled delays. Evaluate each model with its own protocol, reference file and independent review. Neither question concerns people, operational behaviour or live systems.

## Prepare a blinded review

1. A custodian and independent reviewer agree on use rights, collection dates, provenance, eligibility, exclusions, redaction, disposal, label definitions, model scope, thresholds and analysis before inspecting test performance. The reviewer must have no implementation or training responsibilities. Record names, institutional authorisation, attestations, source version and digests in the private evidence register. Check the actual revision against the release candidate and independently confirm the local server runs those files.
2. Keep protected source records and identity mappings in the approved offline environment. Use only de-identified, non-operational service workloads to reconstruct isolated synthetic exercise inputs. The service continues to mark those inputs **synthetic**. There is no interface for importing private labels into the application. Keep target labels and outcomes away from the planner, simulator, package structure and model features. Do not relabel demo exercises as historical evidence.
3. Derive a keyed, non-reversible fingerprint for each episode, site and service period, and near-duplicate cluster using a consistent private method across both splits and the prior-use inventory. Check overlaps against all development, training and previous evaluation data, including the schedule model's synthetic development groups. Keep only one independent episode per group and cluster. Record all removals in the exclusion ledger before scoring. Do not cherry-pick successful predictions, use aliases to evade duplicate detection or count alternative schedules from one episode as independent observations.
4. Place the entire analysis portion before the earliest held-out decision. Analysis outcomes must already be known before that boundary. Define a single observed target per held-out episode. For scheduling, preselect the version matching the evaluated schedule independently of the scores. Retain failed, late and difficult cases. An unavailable model, incomplete evidence or an out-of-support schedule blocks this evaluation. Record such failures separately and review coverage before starting another prespecified evaluation.
5. With labels still sealed, a planner saves the queue runs or recommendations through the usual scoped workflows. Record the baseline and immutable input, result and model digests. For the queue, record the installed package archive SHA-256 as well. Freeze the result bindings and both file digests in the custodian's register. Do not change the model, evaluation code or thresholds after consulting reference labels.
6. Use a separate local reviewer account with only `DT_VIEWER` and `dt.exercise.read` in each included exercise and no global grant. The evaluator checks the authenticated username, identity and current scope grants before and after reading predictions and again after scoring. The application separately checks access on every request. Only sign-in and sign-out use POST. Exercise requests use GET with the frozen generation. No decisions, reports, recommendations or model runs are created by the evaluator.

## Private file contract

Use two UTF-8 JSON files outside the checkout on approved local storage. Each has a 16 MiB limit. Duplicate object keys, undeclared fields, missing outcomes and invalid types fail closed. Use lowercase hexadecimal SHA-256 values and ISO timestamps with an explicit UTC offset and millisecond precision or coarser. Use opaque IDs of up to 128 letters, digits, periods, underscores, hyphens or @ signs, starting with a letter or digit.

The protocol is one object defined in [Protocol](../tools/evaluate_offline_models.py). The fields below are required except where indicated.

| Field | Meaning |
| --- | --- |
| `schema_version`, `origin` | Use `offline-model-evaluation-2`. Choose `authorised_deidentified` only for authorised external references. `synthetic_qa` exercises the software and cannot establish independent validity. Version 1 remains available for synthetic regression tests without an inventory. It cannot evaluate authorised references. |
| `reviewer`, `model_author`, `custodian` | Distinct account identifiers bound to the named participants in the private register. The reviewer value must match the authenticated username. |
| `authority` | Omit for QA. For authorised references include `authorised` set to true, an unexpired `expires_utc` and the four private document digests `rights_sha256`, `provenance_sha256`, `separation_review_sha256` and `deidentification_sha256`. |
| `revision`, `source_sha256` | Reviewed 40-character Git revision and the local source digest printed by the command below. The digest covers this evaluator, local model code and tree packages, simulation, case handling, baseline wire types and shared timestamp and checksum helpers. It is checked again before returning a report. |
| `inventory`, `population_sha256`, `exclusions_sha256`, `prior_use_sha256`, `excluded_count` | Frozen, blinded inventory, three canonical array digests and the number excluded before evaluation. See the inventory contract below. |
| `reference_sha256` | SHA-256 of the exact bytes of the private reference JSON. |
| `model`, `model_version`, `model_sha256`, `engine`, `seed`, `training_sha256` | For `queue`, pin the saved package version and digest, `contention-tree-1`, null seed and null training digest. For a new `schedule` study, pin `schedule-logit-2`, the recommendation's model digest, `readiness-1`, and the saved model's `seed` and `data_sha256`. The schedule engine is checked against the local source revision. |
| `metric`, `comparator`, `minimum_per_outcome`, `minimum_improvement` | Predeclare the model-specific measures and thresholds below. Only queue protocols also set `minimum_macro_f1` and `minimum_recall`. |
| `episodes` | Two to 5,000 episode objects, including both analysis and held-out portions. |

Each episode contains `key`, `site_period_sha256`, `episode_sha256`, `related_cluster_sha256`, `split` (`analysis` or `held_out`), `decision_xt`, and `domain` (`queue` for queue runs, otherwise `readiness`, `allocation` or `service`). All four identity fields must be unique across episodes. The decision instant must equal the sealed baseline instant. Predeclare an integer `stratum` from 1 through 20 on every authorised held-out episode. Keep the mapping and justification for these subgroup codes in the private register. Never derive groups from labels or model errors. Synthetic controls may omit strata entirely.

Only held-out episodes contain a `binding` object. Include `exercise` (logical scope ID), `generation`, `result_id`, `baseline_sha256`, `input_sha256` and `result_sha256`. Add `package_sha256` for a queue run or `option_version_id` for a schedule. Repeated baseline digests, input digests and results in the same scope and generation are rejected.

The second file maps every episode key to an object containing `observed_xt` and `outcome`. The outcome must be observed after the decision. Use `idle`, `wait`, `submit_one` or `submit_pair` for the queue and `met` or `missed` for schedules. A missed deadline cannot be observed before that deadline. No individual references are returned.

### Inventory contract for version 2

The custodian supplies the following three arrays inside `inventory` in the private protocol. Each is limited to 20,000 rows, within the overall file limit. Exclude labels, source records, personal identifiers and free text.

| Array | Required contents and checks |
| --- | --- |
| `population` | One row per eligible or excluded record with just `key`, `episode_sha256`, `site_period_sha256` and `related_cluster_sha256`. Every unique roster key must occur exactly once across the analysis split, held-out split and exclusions. Included fingerprints must match the roster. |
| `exclusions` | One row per removed key with `key` and `reason`. Allowed reasons are `out_of_scope`, `insufficient_evidence`, `unresolved_label`, `duplicate` and `prior_use`. The row count must equal `excluded_count`. Keep the detailed rationale separately. |
| `prior_use` | For each prior record include the three fingerprints and a `source` of `training`, `development` or `previous_evaluation`. A match on **any** fingerprint in its corresponding column blocks either split, even if keys differ. An empty array is appropriate only when the independent custodian has established that no records apply. Document that finding in the separation review. |

For each array the custodian computes the corresponding top-level digest over the array alone, preserving row order and sorting object keys recursively. The following expression matches the evaluator for each `rows` array, using Python's standard `json` and `hashlib` modules.

```python
hashlib.sha256(json.dumps(rows, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")).hexdigest()
```

The independent register separately pins the exact protocol bytes, including group assignments and thresholds. Keep the private fingerprint method, completeness checks and near-duplicate analysis with the custodian. A correctly hashed but incomplete prior-use index cannot prove separation. Never regenerate a compromised holdout by changing fingerprints or recalculating a digest after unblinding.

## Run in the approved local environment

From the checkout root, use the backend virtual environment. Record the source digest while freezing the protocol. Obtain the exact protocol file digest from the independent register before the evaluation. Set the three PowerShell variables to the protected file paths and registered digest locally.

```powershell
$python = ".\backend\.venv\Scripts\python.exe"
& $python tools/evaluate_offline_models.py --source-sha256
& $python tools/evaluate_offline_models.py --protocol $protocolPath --protocol-sha256 $registeredDigest --references $referencePath --port 8765
```

The tool prompts for the reviewer's password in the terminal. HTTP is restricted to IPv4 loopback with environmental proxies and redirects disabled. It checks the sealed baseline, observation and receipt bounds on records, positions, fields and supporting reports, winner and conflict evidence, adopted assumptions, result bindings and repeated reads. Only the transport sequence may advance between reads. A lower sequence requires a new review of the evidence. For the queue it matches the embedded package version, digest and engine to the saved run and protocol, compares the replay route and reruns the pinned tree over the frozen observations. For schedules the server checks its saved input digest. The evaluator reconstructs the saved result digest, checks the winner against the eligibility rule, verifies feasibility reasons and feature contributions and recomputes the pinned training recipe. The reference file is opened only after these checks and the second permission check.

Exit 2 means evaluation stopped without a statistical report. Resolve the reported hold in the evaluator's secure environment. Exit 0 means scoring completed. Preserve adverse results and the full private output, including any underpowered slices. Never publish raw examples, identities, unique tiny cells, source files or unreviewed output.

## Statistical interpretation

- For `macro_f1` use `better_of_majority_and_single`. The analysis-only majority breaks ties in the order idle, wait, submit one, submit pair. The second comparator idles at zero backlog, waits at zero slots and otherwise submits one. Evaluate both on the same episodes. The [queue protocol](adversary-validation.md) requires at least 30 held-out episodes per action, macro F1 of at least 0.75, recall of at least 0.60 for each class and improvement of at least 0.10 over the better comparator. The confusion matrix uses true classes as rows.
- For `brier` use `constant_training_rate`. Lower mean squared probability error is better. The comparator is the success frequency of the original fitted model's training groups, excluding its synthetic development holdout and all private references. Specify a justified minimum count for **each** outcome and a nonnegative minimum Brier improvement before evaluation. Examine the five equal-width calibration bins, domain slices and absolute errors of at least 0.75. Empty bins are omitted.
- Both models require the lower paired improvement bound to exceed zero. For at least two observations the evaluator resamples complete independent episodes 1,000 times with seed 118109. It uses the 25th and 975th sorted values for the 95% interval. Each draw recomputes the model and comparator scores on the same episodes. For the queue it uses the better of the two comparators **within each draw**. The improvement interval comes from these paired differences. Subtracting the endpoints of separate score intervals would discard the pairing.
- For a single observation the bootstrap intervals are `null` and `bootstrap_replicates` is zero. The thresholds cannot pass. Identical losses in a larger sample can still produce a zero-width bootstrap interval. This reflects the observed sample only. Sparse or imbalanced groups can give misleading intervals.
- The private report records the thresholds, population, split, prior-use and reference digests, roster and scored counts, exclusion reasons and prior-use counts. Reconcile the counts before reviewing `overall`, per-domain `slices` and prespecified `strata`. Each slice includes its own support and uncertainty. An overall result cannot compensate for a missing or underpowered subgroup. Never publish small groups or private fingerprints without independent disclosure review.
- The report always keeps `validation_status` at `Unvalidated` and `release` at `hold`. File pins and bindings establish consistency only. They cannot establish the truth of attestations, independence, the quality of redaction, near-duplicate discovery or whether omitted observations caused bias. Review those separately. Test restore and historic replay, permission loss, failed runs, the text timeline and keyboard flow, and separation from approvals and Lantern Basin on the actual reviewed candidate. A changed model, source, preprocessing or newly inspected reference population requires fresh review and an untouched evaluation set.

### Reading accuracy and support

The `accuracy` object reports `correct`, `n`, the fraction correct and its pointwise 95% Wilson interval. It includes the same fields for each comparator on the same episodes. Queue accuracy counts exact first-action matches. The descriptive schedule calculation counts a score of 0.5 or higher as a prediction of `met`, including ties. It uses the same rule for the training-rate comparator. This convention has no effect on the probability scores, ordering of schedules, primary Brier and macro-F1 criteria or approval decisions.

Queue class rows give actual support in `n`, predicted count in `predicted` and the count correctly classified in `true_positives`. Precision uses predicted count as its denominator. Recall uses actual support. A zero denominator produces `null` for the rate and its interval. For the fixed four-class macro-F1 calculation, a class with neither observations nor predictions contributes zero. Each nonempty schedule calibration bin gives the observed successes, episode count and interval around its observed success rate. These Wilson intervals assume independent episodes and describe each proportion separately. They provide no simultaneous guarantee across groups.

Check `outcomes_below_minimum` for each slice. Missing observations for any required outcome prevent its statistical thresholds from passing even at perfect descriptive accuracy. `all_reported_slices_supported` covers only the slices present in the registered set. Read `missing_domains` alongside it to identify unmeasured model domains. Neither field establishes representativeness or independent approval. The evaluator adds these diagnostics only to the private report and leaves saved public model evidence unchanged.

### Software checks

```powershell
Push-Location backend
.\.venv\Scripts\python.exe -m pytest -q tests/test_offline_model_evaluation.py
Pop-Location
```

The [QA checks](../backend/tests/test_offline_model_evaluation.py) use disposable exercises and intentionally synthetic unit controls. They provide no historical performance or approval evidence.

## Reproduce the synthetic schedule comparison

Use `python tools/compare_schedule_models.py --version 3` to reproduce [the current paired study](measurements/schedule-v3-mvp.json). Both historical model packages stay pinned. New protected studies must use the new model, training and evaluator digests. Never reuse a frozen protocol with a different model. See the [interpretation and limitations](test-rounds/synthetic-models-v3.md).

Run `python tools/compare_schedule_models.py` with the locked backend interpreter and the original [version 1 evidence](measurements/schedule-model.json). The tool verifies both model digests and the original feature columns before scoring additional deterministic synthetic cases. The [paired report](measurements/schedule-v2-mvp.json) separates each seed and domain. Keep version 1 records unchanged. Use the matching archived engine for a version 1 evaluation. A new study needs a new protocol, a frozen candidate and independently authorised cases.
