# Connected exercises and role checks

29 December 2026 · Windows · Chrome 159.0.8154.113 · Angular production client · Python workers and SQLite

## Operator evidence

The screenshots here use disposable exercise stores. Both walkthroughs started with a new brief on the local Qwen model, administrator edits, validation and publication. Separate planner, decision-owner and reviewer sign-ins went through the normal screens. The decision-owner account was used by the tester for a rehearsal. A customer did not approve these decisions. The browser captured no page exceptions or HTTP responses with status 400 or higher during either recording.

| Check | Snowy Valley · Army Winter Handover | Harbour Watch · Naval pier handover |
|---|---|---|
| Exercise and objective | EX-AI-ADD99FE0, two depots, 60 minutes | EX-AI-534FB3F3, two piers, 75 minutes |
| Independent game | 1,000 fictional trials, trial 25, Blue 22 to Red 12 | 1,000 fictional trials, trial 42, Red 14 to Blue 9 |
| Starting point | 08:05, 11 recorded inputs, 5 generated alternatives | 08:05, 13 recorded inputs, 4 generated alternatives |
| Two nominal projections | Current 08:41 and 72 staff-minutes, additional staff 08:37 and 96 | Current 08:27 and 66 staff-minutes, additional staff 08:24 and 95 |
| Automatic analysis | 2,000 paired draws per option, all met deadline under the simulated delays. Local model favoured current staffing. | 2,000 paired draws per option, all met deadline under the simulated delays. The model abstained because the effort budget exceeded training support. |
| Explicit saved sample | Case 8, six extra minutes. Both plans at 08:16:46. | Case 15, ten extra minutes. Both plans at 08:14:01. |
| Owner choice | Additional staff for more time margin | Current plan for lower projected effort |
| Recorded synthetic outcome | 08:55 and 121 staff-minutes. 18 minutes later than projected. | 08:38 and 109 staff-minutes. 11 minutes later than projected. |
| Review | Four reports applied once. Reviewer checked receipts, saved a lesson, reloaded and generated the report. | Four reports applied once. Reviewer checked receipts, saved a lesson, reloaded and generated the report. |

The trials concern the assumed inputs. Each readiness study retained 24 timelines per plan. The game has separate scoring rules. No game score feeds a readiness estimate. These new exercise IDs, samples and finish times differ from earlier rehearsals.

See [the workspace](connected-checks/workspace.png), [the local explanation](connected-checks/advice.png), [the projected activity clock](connected-checks/first.png), [the alternative at the same instant](connected-checks/second.png), [the maritime recording](connected-checks/harbour.png), [the unsupported budget](connected-checks/limits.png) and [the final maritime report](connected-checks/report.png).

## Ticket evidence

- **#120**. The [two-session browser check](../../frontend/e2e/business-bridge.spec.ts) went offline before a mapped availability update and again before a second source disputed it. The viewer reconnected to the same record. Both browsers saw the revised run and blocked status. The planner could not freeze the disputed input. The [restart test](../../backend/tests/test_business_restart.py) compares a control with omitted and included input, checks both authorised cursors, reopens both stores and verifies prior baselines, runs, owner decision, comparison and audit. The targeted backend group passed 46 tests. The [9714ede job](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52515936201) passed the bridge and both information scenarios. Four distinct layout checks reported the workflow name mismatch described below.
- **#121**. On dfe11f2 the reviewer could open a specific saved case and switch plans without changing time. The [player regressions](../../frontend/src/app/dt/run-playback/sample-player.spec.ts) distinguish missing selected and paired results, access loss, generation changes and interrupted loads. They verify retry at the same time and speed and cleanup across three playback cycles. The focused Angular run passed 30 tests. Real Chrome also switched Winter Stores at 08:15:00. Hardware qualification stays in #104.
- **#122**. On 9714ede and dfe11f2 the compact workflow control moved to the top header. The menu retains all eight links and the saved context. The user directory groups grants by role, including 17 exercise assignments in a 64-pixel row in the desktop sample. The Chrome review covered six roles and 33 distinct sidebar entries including administration and audit. Scope removal was inspected up to confirmation and cancelled. The viewer had no run or feed-start action. The workflow button now starts its accessible name with its visible number and step. Close this ticket only with the production catalogue and role regression evidence.
- **#124**. The [catalogue and upgrade record](defence-training.md) covers all 15 original exercises. The local creator, defence-only checks, history and upgrades passed 207 targeted backend tests. A separate Chrome check on dfe11f2 used the configured optional DeepSeek provider with one synthetic workshop description. Generation was disabled without consent. Generation and subsequent local validation both returned HTTP 200 for two sites, two teams, three vehicles and 55 minutes. Consent reset after one request. The draft was left unpublished and reopening defaulted to local generation. No user exercises or grants were replaced.
- **#115 and #116**. On 1df3080 an isolated 768-report partial-update probe reduced SQLite row mutations from 13,836 to 3,852 and WAL frames from 2,201 to 2,096. The full status and area update retained 5,388 changes and 811 frames. In a separate deterministic 60-write checkpoint test, 1,902 frames were copied after the burst instead of during it. Fully synchronous durability and the automatic checkpoint fallback remain enabled. These are mechanism tests. Use the [separate information trials](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52521599848) for actual rates and latency.

## Follow-up on the exercise header, menus and reset

In the [f2f4f8d regression](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52523663788), 1,160 backend tests, 603 Angular tests and 123 primary browser cases passed. All three workspace accessibility cases passed. The North Hall Lean rehearsal timed out after the operator confirmed a reset. The run stopped before the dedicated catalogue stage. The timeout did not establish a server error.

The [confirmation tests](../../frontend/src/app/shared/feed-reset.spec.ts) reproduce an online status refresh during dialog dismissal. An already confirmed action can now continue to the directory recheck while the same online snapshot refreshes. Starting a command still needs a ready snapshot. A changed title, version, generation, status or permission blocks the reset. A rejected confirmation now explains how to recover. A [headed Chrome rerun](../../frontend/e2e/planning.spec.ts) on the b293cf7 sources plus these changes completed the Lean walkthrough and confirmed exactly one reset request for the displayed generation. All eleven scoped confirmation tests passed.

The page heading precedes the brief in both expanded and collapsed states. Chrome showed the order at 1440 and 390 pixels. The [scene test](../../frontend/e2e/scene-results.spec.ts) passed with the native picker at 320 pixels and across land, sea and air playback. The closed field shortens long values, the menu wraps full names, and Escape dismisses the selector before closing the replay. System pickers remain available in forced colours and on browsers without native picker styling.

See the [measured stage timings, retained samples and recovery evidence](../measurements/december-29.md) for the separate load and installation checks.

## Reproduction and boundaries

Run the locked backend Python with `tools/check.py` from the repository root for the full sequence including the isolated catalogue stage. The two disposable scenarios used the test server and a fresh browser context per role at 1440 × 810. Exercise selection is generation-specific. Review and save the draft before switching roles. Check the video against the receipt times in this table. External generation needs a configured provider and fresh consent and is excluded from disconnected operation. Keep independent historical evaluation, rights, security, hardware, physical isolation and human approval gates separate under #107.
