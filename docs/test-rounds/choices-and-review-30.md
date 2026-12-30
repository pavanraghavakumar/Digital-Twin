# 30 December 2026 · Feed, prepared reports and decision review

## What changed

| Area | Behaviour to verify | Related work |
|---|---|---|
| Site picture and scenario management | Start a fresh feed once. A running feed offers Pause. A paused feed with prior contact or a batch offers Resume. Confirm the batch, report count and exercise clock after a reload. A fresh generation starts cleanly. | #77, #103, #122 |
| Prepared updates | Check eligibility before confirmation and again inside the authorised write transaction. Keep out-of-order reports, pending work and changed executions out of history. | #78, #120, #122 |
| Plan options | Compare activity bars on the same time scale. The preview uses dependency order. A matching saved projection supplies actual simulated intervals, waits, elapsed time and staff. Missing or cyclic inputs leave the details available. | #65, #119, #121 |
| Review | Only the assigned planner with the required permissions can launch interactive practice from a current approved decision. Prior approvals and readers retain their calculated timeline. Standalone practice stays separate. | #103, #121, #122 |
| Model evidence | Identify the model and evaluation data, keep synthetic QA separate, count abstentions and reject unsupported evidence at release review. | #109, #118 |

## Reproduce the report import problem

1. Use a disposable generated exercise with story pauses on and speed at 4×. Start once. Capture the verified baseline at the first stop. Simulate two plans with matching conditions and save a comparison.
2. As the planner, resume **before** the owner approves. Wait for Batch 2. The original screen offered **Apply update** and returned a generic 404 because no execution existed. The corrected queue says **Awaiting approval** and links to the same exercise's comparisons.
3. In a second session, have the authorised independent owner approve a plan. The planner sees **Ready for execution**. Approval by itself must leave the feed paused and the reports pending.
4. Resume once and pause when the control becomes available. Check the active execution against **Decision review**. Apply the update once. Check the receipt and compare the report-backed outcomes with the unchanged projection. Refresh and confirm there is no second import action.
5. For the usual path, approve at the first pause, resume to the second pause and apply once. No additional feed command is necessary when the attempt is already active.

The server evaluates only package outcomes explicitly bound to an active execution. The scoped updates list returns a nullable `apply_blocker` and an eligible `execution_id`. The UI sends that execution ID on confirmation, preserves the request key on uncertain delivery and invalidates a confirmation if the attempt changes. Older callers can omit the optional body. The write still checks permission, generation, version, order, pending work, file bindings, report times and the active execution. A missing update or inaccessible scope stays undisclosed. Missing approval or execution returns a specific conflict before any report is imported. Historical corrections and report-only updates use their existing paths. No schema migration or editing of historical reports is required.

During a rolling upgrade, an older server omits both fields. For generated exercises the planner's screen then checks the authorised decision and execution history before offering the second update. No additional history is fetched for a read-only account. Explicit nulls from the new server take precedence. Until the new server is running, the original write checks still apply and the server cannot compare a new execution ID with the one in the confirmation. Recheck the attempt after any change of decision.

## Reading the plan and battle displays

North Hall starts this example at 09:30. The saved Fast plan projects 09:50 and 120 staff-minutes. Lean projects 09:55 and 75 staff-minutes. Both meet the example deadline. Lean saves 45 staff-minutes and finishes five minutes later. The owner chooses the trade-off. A different baseline or limit can produce a different result.

The 70-second narrated Chrome supplement begins on the North Hall plan cards. It covers comparison, recorded approval, planner review, Dust ridge and a White valley close-up. It predates the revised feed labels. See the [manual walkthrough](../presenter/pier-watch-3d.md) for login, role changes and the full exercise workflow.

Guided practice retains Pressure, Guard and Rally. The additional choice changes with the phase and current unit state. Check Escort, Refit and Surge, disabled moves, replay, skipped turns and the return to the saved decision. The patrol animation uses the same fictional exchange for both gestures, including rewind and reduced motion. Practice scores never change a saved projection, evidence or approval.

## Model checks

The [reproducible synthetic check](../measurements/recommendation-choices.json) used 4,320 pairs with shared hidden delays. The local recommender issued 1,551 choices (35.90%). The other 2,769 had no eligible plan. Of the issued choices, 1,257 met the simulated objective (81.04%, Wilson 95% interval 79.02–82.92%) and 294 missed. The other eligible plan would have met the objective on one of those missed draws. Among 306 choices with a model score below 0.5, 70 met the objective. This split is descriptive.

For the 1,134 pairs with two eligible plans, the recommendation met the objective 1,062 times and the lowest-effort comparator met it 1,023 times. There were 40 successes unique to the recommendation and one unique to the comparator. Reusing synthetic cohorts and a simulator limits the interpretation. These results measure simulated attainment. They do not establish historical prediction accuracy, human decision quality or independent validation.

The offline evaluator rejects development exercise identifiers as historical evidence and checks observed outcomes, model identity and report provenance. No authorised historical dataset or independent reviewer was supplied. Keep the historical model gates open.

## Verification record

The tests used disposable exercises and separate accounts. The affected local exercise was inspected read-only. No approval, report import, reset or clock change was performed on behalf of its users.

| Check | Evidence |
|---|---|
| Backend | 145 tests passed in the feed, API, permission and workflow run. The separate evaluation and assurance run passed 298 tests. Each run reported one deprecation warning. Counts are per suite. |
| Build | Production Angular bundle, checked-in OpenAPI contract, generated types and TypeScript checks passed. |
| UI unit tests | 858 of 858 passed before the compatibility addition. The final full run passed 857 of 859. A map label check and a patrol check exceeded five seconds. Both passed at that limit in the rerun covering the feed, update queue, map and patrol. A different patrol case then timed out under load. The final isolated patrol run passed all 16. All 859 checks passed across runs. There was no clean single pass of the final suite. |
| Browser scope | 16 distinct targeted Chrome scenarios passed across runs, plus the compatibility check below. The shared cases, Monte Carlo, fitted advice and matched rehearsal test timed out during earlier attempts. It passed in 1.8 minutes with Playwright trace capture off, with the same assertions and time limits. The run times and timeouts do not establish a performance guarantee. |
| Early second pause | A Chrome run on Cedar defence stores used separate planner and owner sessions. Approval updated the queue. Resuming and pausing created the attempt. A single application imported the reports. A reviewer could inspect the outcome. |
| Rolling upgrade | A separate disposable Chrome test ran the new UI with the earlier updates API from `bd2a580`. The previous local generation attempt timed out under load. To isolate compatibility, this test submitted the project's synthetic Quarry readiness draft through validation and publication. Both prerequisite fields were absent. At 08:10 the planner reloaded, saw Awaiting approval and had no apply action. The owner approved in a separate session. Resume followed by Pause kept the clock at 08:10. Four reports imported once. The reviewer saw 08:37 projected and 08:50 recorded, including after a reload. The projection checksum and decision history were unchanged. |
| Generated exercises | Real local generation for equipment and air produced distinct exercises. Each ran through matching plans, automatic analysis with 2,000 paired draws per plan, sample playback, graphics loss and recovery, owner approval, planner practice, receipt import and review. The equipment run needed a separate rerun after timing out on return from 3D. |
| Other regressions | Chrome covered North Hall, Yard, a superseded decision, saved studies, recovery, a changed phase, patrol exchanges, narrow screens and reduced motion. North Hall and White valley passed on isolated reruns after timeouts. The North Hall rerun measured 214 ms to visibility and 195 ms to the geography view. |
| Local delivery | Chrome 159 loaded `main-LE7RY4IR.js` through port 8765. Health, entry page, JS and stylesheet checks passed. The login form reported missing credentials as expected. Existing tabs retained their original assets. The local server remained on the previous API because the launcher requires at least 10 GB free for staging and rollback. The backend changes require a later restart. |

## Release limits

These checks cover specific regressions on the available machine. One North Hall run measured 284 ms from confirmation to a visible change and 1,620 ms to the geography view. Those observations fail to establish a sub-100 ms guarantee. No new sustained throughput measurement, independent security assessment or human acceptance was obtained. The release gates remain open.
