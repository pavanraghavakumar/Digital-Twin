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

## Verification boundaries

The catalogue, AI drafting, saved runs and historical update mechanism have separate checks. A passing technical test does not certify a model, establish equipment performance or confer human acceptance. The [Wave 7 release gates](../../documentation/IMPLEMENTATION_WAVES.md) remain in force.
