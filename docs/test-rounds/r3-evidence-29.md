# R3 · Outcome evidence by time and execution

29 December 2026 · [Issue #78](https://github.com/pavanraghavakumar/Digital-Twin/issues/78) · Engineering verification on Windows. The revision is the commit containing this report and the regression tests, based on `970cea5`. The build and checks use synthetic North Hall `EX-NORTH-01` 1.1.0, seed 2401. The [execution fixture](../../fixtures/EX-NORTH-01/executions/north.json) has SHA-256 `cc3e98b9def09b5845461837bd9f5ee11cb8d8cec2a58aab1df0a423522631db`.

## Findings

| Reproduction | Before | After |
|---|---|---|
| Apply a correction at 09:54 whose report says 09:53 and whose outcome incorrectly says 09:54 | HTTP 200. Moving the report time concealed the mismatch. | HTTP 422. The matching 09:53 pair applies at 09:54, leaving the observation and completion untouched. |
| Read Fast at 09:38:59.999 with delayed and missing legacy evidence | The warning counted three rows. | Zero. At 09:40 only the row with a matching generation, report and receipt sequence counts. No quarantined effort enters variance. |
| Rewind after switching between two executions with identical activity codes | The top panel retained the latest outcome and the history list lacked execution labels and a time-specific comparison. | The approval stays pinned. A separate comparison identifies the selected attempt, calculates only what had arrived, marks corrections and links each source. |
| Return to an idle exercise with its latest event over 24 hours old and confirm a prepared update | A fresh snapshot reconnected to the expired head, received another resync and repeated. A confirmed update could disappear during a refresh. | An exact current cursor with no missing events waits for changes. An expired cursor behind the head still requires resync. A confirmation survives an online read only for the same verified first item. If the target becomes invalid the user sees a warning. |

The two API findings affect evidence integrity. Keep independent retest open. Both assertions failed on the original implementation, then passed with the changes. No test alters a live account or installed exercise.

## Test sequence and observations

The [HTTP case](../../backend/tests/test_r3_evidence.py) starts with an empty temporary SQLite store and a fresh generation per test. The planner resolves the availability conflict by assumption, captures a 09:30 baseline and runs Current, Fast and Lean. A separate owner approves Fast and later revises the decision to Lean. A reviewer reads the same exercise with its assigned generation. Reads reconstruct the event ledger independently using report time and receipt order.

| Cursor | Relevant evidence |
|---|---|
| 09:39, 09:40 | Fast equipment arrives. The unmatched inspection record is counted only when its source arrives at 09:40. A wrong sequence, an absent source and another generation are excluded. |
| 09:49, 09:54 | Fast inspection charges 76 staff-minutes. The report finishes at 09:54 against 09:50 projected. Effort is 136 against 120. |
| 10:14, 10:18, 10:23 | The explicitly started Lean attempt began at 09:54. Its three receipts total 83 staff-minutes against 75. The 10:23 finish is 28 minutes after the saved 09:55 projection, including the later start. |
| 10:24 | The correction replaces only Fast inspection effort, changing 76 to 77 and total effort to 137. Fast finish and all Lean receipts remain unchanged. |

The reviewer probes each of the eight boundaries one millisecond before, at and after receipt for each revision. Of the 48 queries, ten precede Lean approval and must return 404. The remaining 38 compare sources, effective outcomes, activity differences and totals, with null differences for missing records. Both runs retain input and result digests. The database passes foreign-key and projection checks.

Each rejected update or approval checks the clock, receipt watermark, publication counts, decision membership, applied updates, success audit entries and the authenticated event stream. These cases include a stale revision, the wrong primary, a correction targeting another execution’s identical activity, a stale update version and a second correction against a retired observation. An idempotent retry of the good update yields the same receipt and only one stream event.

## Reproduction

From the repository root with the locked Python environment and frontend dependencies installed, run these checks on disposable data.

```powershell
$py = Resolve-Path backend/.venv/Scripts/python.exe
& $py -m pytest backend/tests/test_r3_evidence.py backend/tests/test_decision_path.py::test_prepared_correction_is_scoped_atomic_and_receipt_ordered backend/tests/test_execution_races.py backend/tests/test_wave3.py::test_reconnect_expired_history_and_service_revocation -q
Push-Location frontend
npm test -- --include='src/app/dt/review/*.spec.ts' --include='src/app/dt/update-queue/*.spec.ts'
npm run build
Pop-Location
& $py frontend/e2e/r3_review.py --screens artifacts/r3-screens
```

The focused checks passed 13 backend tests followed by two stream and revocation tests, each run with one Starlette TestClient deprecation warning. All 37 review and update-queue Angular tests passed. These cover changed versions, failed reads, pending transfers, role loss, scope changes and one submission during an online refresh. The [existing decision cases](../../backend/tests/test_decision_path.py) cover revision races, active attempt pinning, sealed evidence and independent approval. The [previous production run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52538752394) predates these new regressions.

## Browser rehearsal

Chrome 159.0.8154.113 used a fresh local store, separate planner and reviewer sessions and the production build with entry SHA-256 `75434a8ec1ff824f057e70442f521099c2c9505b740780208cd42f1be5d10ebb`. The [runner](../../frontend/e2e/r3_review.py) supplies a temporary loopback address and test credentials to [Playwright](../../frontend/e2e/r3-review.mjs) over a private pipe. No existing account, installation or customer data is used.

Using the keyboard, the reviewer checked one second before, at and after nine plan-specific events. All 27 comparisons passed. The reviewer opened the corrected source, switched to Lean, rewound before its approval and reloaded with the correct attempt selected. A 360 × 800 viewport had no horizontal overflow. The captured panels show the 10:24:01 state at 1,400 and 360 pixels wide. The first accessibility pass found a receipt button name mismatch. With the visible text first in each accessible name, the expanded panel had zero axe violations on the repeat.

The original prepared-update check repeatedly timed out before publication. One concurrent run timed out loading the login page. After the current-cursor and confirmation fixes, the planner confirmed the staged obsolete correction in the UI. The server returned HTTP 422 `INVALID_OUTCOME`. The queue explained the correction order and retained the update. The signed-in reviewer received no new stream event and retained the original 83 staff-minutes. The complete browser script finished successfully.

Independent reviewer, retest date and signed acceptance remain outstanding. Keep #78 and the phase review #65 open until the named review is recorded.
