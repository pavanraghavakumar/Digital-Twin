# AI-01 · Independent validation protocol

**Status — Unvalidated.** No authorized historical dataset, independent evaluator, rights sign-off or observed accuracy measurement is available. The following is a proposed protocol to be approved before any evaluation. No release decision may treat a proposed threshold as a measured result.

## Intended scope and restrictions

Evaluate only fictional service-queue examples against suitably licensed, de-identified historical service workload episodes. Exclude identifiable personnel, operational histories, live feeds, proprietary content without consent and cases whose clock or decision basis cannot be reconstructed. Keep all historical material in the evaluator's approved environment. No raw episodes, identifiers, privileged comments or record-level evaluation output belong in this repository or the demonstration appliance.

An independent custodian must record authorization, origin, collection period, inclusion and exclusion criteria, redaction method, retention date, deletion owner, rights, dataset revision and digest. The developer and model author cannot act as sole evaluator or dispose of the hold. Instrumentation must remain offline and limited to aggregate reporting.

## Proposed locked protocol

1. Freeze the exact model SHA-256, engine version, code revision, units and action definitions before test access. Define four mutually exclusive targets using observed queue conditions and subsequent actions — idle, wait, one request and two requests. Exclude unresolved labels and publish exclusion counts.
2. Group complete episodes by site and service period. Reserve chronologically later episodes, keeping related cases on one side only. Require at least 30 independent held-out episodes per action before drawing conclusions. Check duplicate and near-duplicate episodes across groups. Never use future receipts to reconstruct the earlier state.
3. On the analysis portion alone establish a constant majority-action comparator and freeze its tie rule. Record a second simple comparator that idles for zero backlog, waits at zero visible slots and otherwise requests one. Freeze thresholds, subgroup definitions and exclusions. An evaluator who has no training or revision responsibilities owns the held-out split and labels.
4. In the approved environment score the pinned model once per independent held-out episode against observed first actions. Use macro-averaged F1 as the primary metric. Report the confusion matrix, per-class precision, recall and F1, coverage, exclusions, errors, aggregate episode count and 95% intervals from an episode-level paired bootstrap. Score the two comparators on identical held-out rows.
5. Proposed minimums are macro F1 of 0.75 and improvement of at least 0.10 over the better comparator. Require positive lower confidence bound for the paired improvement and per-class recall at least 0.60. Missing class support, uncertain provenance, leakage, out-of-scope features or evaluator conflict block evaluation. Preserve negative results. Revising the tree after looking at held-out labels requires a new revision and new untouched holdout.
6. Require written independent review of representativeness, observed harms and failure modes, scope, legal and usage rights, model drift and residual limitations. Record signed dates, immutable evidence reference, reviewer disposition and release authority in the release register before any label change. Leave the runtime Unvalidated until explicit approval and a reviewed revision.

| Evidence | Current result |
| --- | --- |
| Authorization, revision and held-out count | Unavailable |
| Independent assessor and reviewer | Unassigned |
| Macro F1, confidence interval and class recall | Not measured |
| Baseline scores and paired improvement | Not measured |
| Observed generalization or operational fitness | No claim |
| Release decision | Hold |

The [offline evaluator](offline-model-evaluation.md#sharing-a-reviewed-queue-summary) can prepare a minimal score summary for separate review. A trusted signature permits showing that summary to exercise readers. It cannot establish rights to the underlying records, independence of the signatory or fitness outside the evaluated service queue. Retain those checks in the independent release register. No reviewer key, historical scores or approvals ship with this application.
