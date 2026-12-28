# Synthetic defence training · package revision 1.1.0

[Issue #124](https://github.com/pavanraghavakumar/Digital-Twin/issues/124) covers the bundled catalogue and the training restrictions on new AI exercises. All places, units, locations, events and task durations are fictional. Numerical results describe simulated support work only. Sensor feeds, equipment connections, military protocols and operational targeting remain outside the application.

## Exercise index

Codes remain stable for earlier evidence. Each exercise card has **How to run** with its inspection, capture and comparison steps.

| Area | Exercise | Training objective and starting action |
|---|---|---|
| Land | EX-NORTH-01 · North Hall garrison readiness | Resolve the TF-02 reporting conflict. Capture the reviewed state and generate alternatives to the current plan for the 10:00 readiness check. |
| Land | EX-TRAIL-01 · Granite motor pool | Check the vehicle register and workshop reports. Compare inspection staffing before handover. |
| Land | EX-BRIDGE-01 · Willow engineer school | Review the training bridge safety record. Check the inspection and sign-off windows against access changes. |
| Air | EX-AIR-01 · Cloud Field airbase readiness | Follow the reporting station and late evidence. Compare the two-minute and one-minute checks before 14:10. |
| Air | EX-LIFT-01 · Summit aviation support | Follow the training pad and equipment register. Hand over inspected aircrew safety kits. |
| Air | EX-RUNWAY-01 · Kestrel airbase readiness | Check the runway maintenance register and compare readiness after changes to support availability. |
| Maritime | EX-PORT-01 · Blue Quay naval support | Capture the initial service register. Compare crews of three and four against 11:25 and 90 staff-minutes. |
| Maritime | EX-REEF-01 · Shoal naval school | Check the school pier, crew and launch reports. Compare inspection schedules before releasing the training register. |
| Maritime | EX-DOCK-01 · Tern naval dockyard | Compare inspection and receipt schedules for maintenance stores at the dockyard. |
| Logistics | EX-DEPOT-01 · Cedar defence stores | Check storage conditions and the handover record for temperature-controlled spares. |
| Logistics | EX-YARD-01 · Glass Yard depot inspection | Capture the 09:00 planning register. Compare serial and parallel inspections for the 09:40 handover. The 90-second depot tour remains separate. |
| Equipment | EX-FLOOD-01 · Alder pump readiness | Inspect pump sets after the base flood drill and compare the staffing required for the readiness check. |
| Equipment | EX-FIRE-01 · Juniper fire readiness | Review the airfield fire equipment report and compare checks before the crew handover. |
| Joint | EX-ISLAND-01 · Coral joint handover | Reconcile air, land and naval training equipment records, then compare the schedules for a joint handover. |
| Joint | EX-LANTERN-01 · Lantern Basin joint muster | Compare two support sections against 09:40. Use the separate scripted stories to discuss differing observations, then inspect calculated runs independently. |

## Run a training exercise

1. Sign in as an assigned planner, open the dashboard and select **Exercises**. Filter by area, select **How to run** and follow the exercise-specific timing. For a generated exercise, expand the saved brief in the workspace.
2. Use the site picture, map and 3D view to identify stations and resources. Check source freshness and resolve conflicts. Where the guide calls for an initial register, capture it before advancing the clock. Otherwise advance to the indicated checkpoint.
3. Capture the verified baseline. Choose two options or generate an alternative to the reference. Use the same objective, resource constraints, horizon and baseline for both projections.
4. Open **Simulation runs**. After the second compatible run finishes, inspect the automatic analysis. The Monte Carlo estimate uses shared synthetic delays. Inspect the denominator and uncertainty. If the scheduling model has insufficient support, do not infer a preferred option from its score.
5. Choose a saved run or an explicit paired case and select **Play in 3D**. Pause at a milestone and switch plans. The same exercise time is retained. A route, model or drill animation is illustrative. Only a saved task interval supplies a calculated completion. Missing geometry leaves a textual timeline and task list.
6. Compare alternatives. A separately authorised decision owner records the decision. Track execution, then have the assigned reviewer compare observations against the saved projection. The printable report identifies missing evidence.

**When advice is unavailable.** For example, the single service activity at Blue Quay and the long joint briefing at Lantern Basin fall outside the tested scheduling model's training range. In these cases the model withholds its preferred plan. Compare the measured simulated finish times, resource requirements and paired uncertainty results, then record the decision and its rationale yourself. A saved projection remains usable if the model fails.

## Record a training handover

Choose the evidence path for the active exercise. The saved projection always remains available for comparison.

| Training exercise | How to finish an approved attempt |
|---|---|
| North Hall | Resolve the availability assumption, reach 09:30 and approve a supported plan. Resume the training feed and inspect the linked execution reports. |
| Blue Quay | Approve the four-person, twenty-minute service projection if it is justified. Only that option has a corresponding service receipt. A different approval cannot use its receipt. |
| Ten guided exercises | At +5 capture the baseline, compare and approve. Resume the exercise feed. At +10 check the recovery report, open **Prepared updates** and apply the reviewed observations for the active attempt. See the [ten handover times](../exercise-collection.md#scenario-selection). |
| Cloud Field, Glass Yard and Lantern Basin | The exercise controller records observations manually using the steps below. Recorded movement and scripted scenes cannot confirm these activities. |

For the three manually observed exercises, use this sequence with version 1.1.0.

1. An independent decision owner approves the comparison. As an assigned planner, start the feed for that decision. Collect actual observations from the fictional drill. Once all activities finish, pause the feed and clock.
2. Open **Decision review** and verify the exercise, approved plan, attempt and exercise time. Select **Record training observations**. The form starts empty. If work is unfinished or unobserved, leave the attempt open.
3. Enter the completion time in exercise UTC, total staff-minutes and an observation note for each approved activity. For example, two people working five minutes consume ten staff-minutes. The time must fall between the start of the attempt and the paused clock.
4. Select **Review observations**, verify the entries, confirm their provenance, then select **Save observations**. All activities must be recorded in the same submission. After an interrupted response, refresh the review and check for existing receipts before trying again.
5. The reviewer checks the individual EX-CONTROL reports, completion and effort differences, the original approved plan and earlier timeline instants. The report becomes visible at receipt time. An observation cannot rewrite a past review instant.

This action requires the existing `dt.update.apply` permission. The API accepts `POST /api/v1/dt/exercises/{xid}/executions/{execution_id}/observations` with the current generation, CSRF token and idempotency key. Supply the exact `decision_id`, `run_id` and one `observations` entry per activity with `activity_code`, `completed_xt`, `staff_min` and `summary`. The server verifies the current approval and every observation before binding new exercise-control reports and completing the attempt in one transaction. Reports stay outside the readiness register. Resubmitting a new request cannot replace a closed attempt.

## New exercises and historical data

Follow the [generator setup](connected-mvp.md#choose-a-generator). Name a fictional military service and readiness task in the prompt. For example, ask the Army to check pump readiness at three training workshops with two teams and five vehicles. Check the resulting plan, regenerate or edit weak entries, inspect the effective roster and approve the draft only once it is suitable.

The local model runs without a network. The optional DeepSeek path needs a configured key and fresh consent. New descriptions and editable fields are checked on the client and server. Typed fields and lexical checks reject missing service context and common out-of-scope subjects. These checks cannot establish the meaning of arbitrary prose. The administrator must review the final content. Historical briefs retain their prior format, including the retired emergency category. New authoring uses equipment readiness instead. Generic ZIP upload cannot introduce a new AI package outside the review workflow.

## Upgrade an existing installation

New demo stores install the fifteen current packages. For existing stores use the backend environment from the repository root. Preview is read-only.

```powershell
$database = Join-Path $HOME '.aimi\aimi.sqlite'
$env:PYTHONPATH = Join-Path $PWD 'backend'
& .\backend\.venv\Scripts\python.exe -m aimi.cli.defence --database $database --include-missing
```

Review every reported state. Finish or safely pause active exercises, resolve pending feed work, sign out and stop the server and workers during a maintenance window. Check backup space. To publish reviewed replacements, provide an existing platform administrator's user ID and use the private password prompt.

```powershell
$adminId = Read-Host 'Existing administrator user ID'
& .\backend\.venv\Scripts\python.exe -m aimi.cli.defence --database $database --include-missing --apply --actor $adminId
& .\backend\.venv\Scripts\python.exe -m aimi.cli.defence --database $database --include-missing
```

Omit `--include-missing` in both preview and apply to limit changes to recognised installed packages. The flag allows new Air, Port and Lantern scopes on eligible legacy demo stores. Inspect the proposed roles and grant counts before applying. Only eligible original demo accounts receive new assignments. A repeatable `--code` restricts scope further.

The tool checks known bundle hashes and refuses to substitute an unrelated package, reset business records or overwrite active work. It takes a verified pre-change archive, retains old generations and their approvals, preserves scope assignments and starts a separate generation for each replacement. Restoring the archive recovers earlier generations. New scopes and grants remain and require a separate authorised access review. A second preview should show the installed versions. Inspect prior evidence through the archive and historical review procedures.

Before restarting, build the matching frontend from the verified revision using the [Windows startup instructions](../../README.md#run-on-windows). Start the server and workers together. Reload the sign-in page and confirm that the main JavaScript filename served on port 8765 matches the one in the new build. Sign in as an assigned operator and check the package revision and **How to run** before starting the feed. An existing installation can show fewer exercises if the operator has only a subset of the grants.

## Verification boundaries

The catalogue, AI drafting, saved runs and historical update mechanism have separate checks. A passing technical test does not certify a model, establish equipment performance or confer human acceptance. The [Wave 7 release gates](../../documentation/IMPLEMENTATION_WAVES.md) remain in force.

### Engineering checks on 28 December 2026

All write tests used disposable installations. The test suites overlap and their counts must not be added together.

| Check | Observed result |
|---|---|
| Combined backend regression | 118 tests passed in 308.79 seconds, with a Starlette test client deprecation warning. This included the creator, defence decisions, version upgrade, guided collection plans and workflows, automatic studies and the full route permission matrix. Python lint passed. The focused results below overlap this run. |
| Windows CI on [a525991](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52331161986) | 1,012 Python tests passed. CI stopped at a stale scene inventory. Regenerated the three changed package names, versions and hashes and ran the package stage locally. Scene inventory, Wave 4–5 and product verification, validation and a two-scope restore passed. The asset approval gate remains open. |
| Authoring | 50 Python authoring tests passed. The offline CPU model generated equipment, air and naval trials. Chrome exercised editing, confirmation, saving, planner sign-in, two simulations, analysis and 3D replay for equipment and air. The equipment trial regenerated the events only. Both exercises also passed same-case switching, independent owner approval, feed resumption, prepared updates and a separate reviewer session. The saved projections retained their original hashes after review. Generated text still needs human review. |
| Migration | 17 upgrade tests passed. A disposable rehearsal recognised original North and Yard packages, preserved old content, added three missing scopes and returned current on a second preview. No production upgrade was applied. |
| Receipt and access integrity | 17 checks passed across the defence decision suite, the existing prepared-correction test and the role matrix. Tests included revocation boundaries, invalid timing, wrong scope, duplicate input, stable result hashes, historical review and a restored Lantern review. |
| Chrome collection | 14 checks passed after fixing the handover order, domain filter test and current vehicle label. All ten exercises covered real worker jobs, advice, playback, independent approval, prepared observations and review. Keyboard, reflow and dashboard checks ran in the same suite. |
| Chrome original exercises | Three manual handovers passed from real role sign-ins through saved evidence after refresh. Yard finished two exercise minutes later than projected with five extra staff-minutes. Lantern missed the deadline. Air finished on the deadline. These are deliberately supplied test observations. Port was checked against the recorded service receipt in the backend suite. |
| Chrome connected workflow | All eight cases passed across the initial run and targeted reruns. Fast and Lean plans reached independent approval and review. The cases covered integrated studies, authorised record changes, matched-case replay and saved land, sea and air playback. The Fast submission and mobile replay-focus tests required fixes and separate reruns. Nine additional dashboard and administration cases passed. |
| Chrome gallery and playback | Three checks passed after incorporating the gallery changes in 035ac81. These covered all 24 scene guides, playback of a selected matched case and stored projection playback across land, maritime and air scenes. |
| Edge review | The three handovers and both camera tests passed. The first Glass Yard run exposed an expired timeline cursor while another session submitted observations. The review now reads up to 200 entries per page and restarts the full read once on a cursor-specific error within the same session. The repeat run passed, including the reviewer opening each source report and checking that approval and projection identities were unchanged. |
| Edge training scenes | All four checks passed on a fresh installation. They include graphics loss, submerged views, deterministic seeking, reporting history and twelve light and weather combinations in each tour. Tour controls use the area name shown above the scene. Keep these initial-state tests separate from the review tests. Running them after Cloud Field handover correctly displayed a stale post instead of the current starting report. |
| Firefox ESR 153.9 | The first browser content process crashed before the checks finished. The isolated repeat passed the English layout, loopback application resources, keyboard sign-in, role visibility, administration, planning, approval history, review, fictional practice and Yard playback at normal width or 200% zoom. Firefox emitted its own service and teardown warnings. This was a smoke test with disposable identities. |
| Angular and API | 526 tests in 75 files passed with the gallery changes from 035ac81. The geometry tests check all 24 environments individually, preserving the three seeds, 181 samples and both casualty states per scene. Four tests cover timeline refresh, error handling and session isolation. An additional test covers the operational stream receiving session revocation first. Lint, Angular compilation and generated OpenAPI consistency passed. |
| Windows CI on [441d39f](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52345062028) | 1,017 Python tests passed. The first browser stage reported 116 passes and four failures. The failures involved the Lantern caption, viewer sign-out after reconnect, creator button colour and Glass Yard briefing heading. The failed job did not reach its later dedicated browser suites. |
| Chrome regression after fixes | All six checks passed in a fresh production build, covering those four failures and the planner and auditor layouts. Both event streams clear a revoked session. The creator uses the shared primary button style. The briefing identifies the area and shows the full exercise title. The Lantern test verifies the exact vehicle fault and safety drill caption at 22.2 seconds in both branches. |
| Chrome with local inference after fixes | Both journeys passed in 5.3 minutes combined. Each used the browser's WebGL context loss extension on a saved projection, verified the local fallback grid and map, advanced the clock and recovered 3D at the new time. The selected sample and case were checked before and after switching plans. This duration includes language generation, login, simulation and browser interaction. It is not a simulation speed benchmark. |

The Chrome cases use a real application, authenticated requests and workers. Some cases submit test inputs and check stored results through the API alongside visible browser interactions. A socket reset was logged during a Windows browser teardown. The browser checks passed and no saved evidence was lost. The whole deployment and independent release-assurance matrix has not been signed off.

### Selected production views

These captures show fictional data in isolated browser sessions. Open the [exercise guide](defence-views/guide.png), [editable airbase brief](defence-views/air-brief.png), [equipment projection and saved map](defence-views/equipment.png) or [matched sample at the same exercise time](defence-views/same-case.png). Compare the [planner's observation form](defence-views/yard-observations.png) with the [reviewer's projected and recorded outcomes](defence-views/yard-review.png).

The [generated exercise guide](defence-views/generated-instructions.png) and [comparison after handover](defence-views/generated-review.png) come from the same offline airbase exercise. Its numeric comparison uses saved runs and separate synthetic field reports. Review the wording and quantities before confirming any generated brief. During a separate equipment trial the model repeated itself in a weather event.
