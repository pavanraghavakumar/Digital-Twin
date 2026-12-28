# 29 December 2026 · Historical review and connected workflow

**Software verification on one Windows host.** Historical validation remains open. No independent data, authorised performance result, third-party approval or private key accompanies this exercise. All saved runs and browser accounts in these tests are disposable.

## What changed

| Area | Behaviour verified |
|---|---|
| [Adversary model page](queue-review.png) | The large warning and status badge have been removed. The page uses plain language to distinguish a synthetic replay from a historical study. Open **How to check historical outcomes** for the package status or **Saved model details** for the status and hashes at run time. |
| Independent review | The offline evaluator can produce an unsigned aggregate for a separately authorised study. The application verifies a detached signature against an administrator-provisioned key. Only the installed model and evaluator revision may display its results. Invalid or expired evidence hides scores. Both favourable and unfavourable results were tested with synthetic controls. The [review procedure](../offline-model-evaluation.md#sharing-a-reviewed-queue-summary) keeps individual outcomes outside the application. |
| Review during handover | The client requests `consistency=snapshot` on timeline reads. The signed cursor binds the session, user, scope generation, filters, original clock, receipt boundary, entity boundary and ordered result. New writes become visible on refresh. Access is checked on every page. Legacy readers keep their original cursor semantics. |
| Comparison and replay | Invalid submissions guide the operator to the missing field or run picker even during a live refresh. A write still requires current data and permission. Closing a saved scene disconnects input and drawing immediately and schedules graphics release outside the keyboard event. Queued projections remain disabled and a failed projection cannot be used as the reference. |

## Checks and corrections

- The first browser pass caught an omitted shared timestamp change in the isolated build. The rebuilt page shows **Last refreshed** and keeps model approval separate. The read-only viewer cannot submit jobs.
- Two playback checks timed out while returning to results. A third check missed the comparison search field. The comparison fault-injection check also needed to open the new selector as an operator would. The updated tests preserved the existing timeouts and failure conditions.
- The 17-check Chrome integration pass initially had 14 passes. The seven-check repeat passed all seven, including the three previous failures, run-history paging, both queue tests and failure recovery. The broader pass covered automatic paired studies, revised baselines, decision-owner and reviewer sessions, authenticated management and audit pages, and saved land, sea and air scenes. Yard, Lantern and Air approval and observation handovers also passed on the snapshot fix.
- The backend ran two overlapping selections with 95 and 115 passes. They covered queue simulations, replay tamper detection, permission denial, disclosures, temporal separation, timeline overlap, decision history, offline verification and protected recovery. Starlette reported a TestClient deprecation warning. The final Angular build, lint, API consistency and 546 unit tests in 78 files passed. DOM-only tests log a missing canvas implementation. Actual graphics checks used Chrome.
- On port 8765 the running API lacked six routes, including the exercise creator and execution observations. After a controlled restart the contract matched all 129 routes. The database integrity check passed before and after with unchanged account, exercise, baseline, decision and saved queue-run counts. The worker and feed reported running. The browser entry was published after its chunks, retaining prior hashed assets for open sessions. The runtime check verified 230 files including retained assets. Chrome loaded the login form at 1366 and 390 pixels and reloaded it with no page errors, failing HTTP responses or external requests.
- A separate signed offline installation verified 1,846 files, the evaluator pin, 129 routes, 152 web assets, both stores and an encrypted backup and restore. All 12 repeated records kept their original receipt identities and ordering. Seventeen Python processes used the loopback guard with zero unexpected socket denials. The exercise used temporary keys and an isolated home.

## How to reproduce

Use the pinned environment and a fresh production build. Run the browser checks with the repository's disposable server, without setting `AIMI_BASE_URL`. Use an empty private scratch directory for recovery. Never run workflow fixtures against an operator's home.

```powershell
$python = (Resolve-Path .\backend\.venv\Scripts\python.exe).Path
& $python -m pytest -q backend/tests/test_queue_disclosure.py backend/tests/adversary/test_contention.py backend/tests/test_offline_model_evaluation.py backend/tests/test_timeline_snapshot.py backend/tests/test_decision_path.py
& $python -m pytest -q backend/tests/test_queue_disclosure.py backend/tests/test_offline_model_evaluation.py backend/tests/test_disconnected_rehearsal.py backend/tests/test_offline_recovery.py
& $python tools/check.py frontend
Push-Location frontend
$env:AIMI_BROWSER = 'chrome'
node tools/e2e.mjs e2e/adversary.spec.ts e2e/analysis-study.spec.ts e2e/auto-study.spec.ts e2e/business-bridge.spec.ts e2e/planning-resilience.spec.ts e2e/planning.spec.ts e2e/role-pages.spec.ts e2e/scene-results.spec.ts e2e/run-history.spec.ts --workers=1
Pop-Location
& $python tools/rehearse_disconnected.py $scratch
& $python tools/verify_runtime.py --port 8765
```

The scope is functional verification. The review gate still requires rights, an independent evaluator, held-out observations and release authority. The checks do not certify the host, operating-system isolation, security, throughput, latency, or suitability for operational prediction. A service restart leaves existing catalogue versions intact. Applying replacement exercises remains a [separate controlled upgrade](defence-training.md#upgrade-an-existing-installation).
