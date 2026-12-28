# Operating picture and North Hall checks

The exercise register and reports in `fixtures/EX-NORTH-01` are synthetic. Version 1.0.0 uses a fictional metre grid and starts on 25 December 2026 at 09:00 UTC. The independently stored [expected snapshots](north-1.0.0.json) give the register, report keys, identifiers for named locations, totals, freshness and baseline decisions. Keep the oracle outside the import package so it cannot supply application results.

## Reproduce the example

1. Open the imported North Hall exercise as an assigned planner. Check 10 eligible records across North Hall, the equipment store and the coordination desk. Select each count to inspect its members. The starting register has seven available, two unavailable and one unknown.
2. Start the feed with scheduled pauses enabled. Routine reports arrive every 90 exercise seconds. At 09:20:00.000 the report for SV-07 is exactly 60 minutes old. At 09:20:00.001 it becomes stale. OP-03 has no report or age.
3. At 09:24 inspect TF-02. Sensor SEN-1 observed Available at 09:20. Aerial source AER-1 observed Limited at 09:22 and its report arrived at 09:24. The displayed value is Limited. Counts are six available, one limited, two unavailable and one unknown. The stale vehicle still contributes to the available count.
4. Record a separate Known Available assumption against the open conflict with the reason “Limitation affects the car park only”. Confirm that the user, wall time and exercise time are present and the reported value remains Limited.
5. Resume the feed to 09:30. Check the approval hold. Save Restricted 09:30 with no assumptions, then Readiness 09:30 with the current TF-02 assumption. Both snapshots retain the conflict, stale vehicle and unreported OP-03. Only Readiness supplies the available hall required by INSPECT.
6. Review the activity bindings and reference order. INSPECT checks the hall, EQUIP checks the store and REPORT uses the desk after both checks. The reference option also orders EQUIP after INSPECT. The templates allow parallel checks. The objective sets a 10:00 deadline, 150 staff-minutes and a nine-person concurrent limit. The planning horizon is 60 minutes.

The package finishes at the planning hold. A separate test fixture exercises the later 09:26 observation received at 09:40 in a batch ending at 09:40:30, followed by aerial agreement at 09:45. This separates receipt-order verification from execution of a future approved plan.

## Interfaces and invariants

Use the exercise's logical ID under `/api/v1/dt/exercises/{xid}`. A signed-in reader needs an exercise grant. Writes use a planner session, CSRF token, current `X-Generation` and a distinct `Idempotency-Key`. Clock and prepared-update writes also require the current quoted `If-Match` version. The API rejects cross-generation children and rechecks authority before commit.

- Submit one to 1,000 reports to `POST /reports`. Each row supplies `data_origin` set to `synthetic`, a registered source code, an external reference, the exact shared reference, an offset-bearing ISO observation and material values, a fix or a linked withdrawal. The exercise clock bounds receipt. The [starter rows](../../fixtures/EX-NORTH-01/reports.json) and [scheduled updates](../../fixtures/EX-NORTH-01/updates/001.json) are usable examples. Missing or unknown shared references remain unresolved. Identical source references replay the existing receipt. Changed content is rejected. Scheduled report identities are reserved by source and external reference. Put receipts at or before the opening exercise instant in the initial reports file. Feed intervals exclude their start and include their end. A malformed ordinary row does not discard valid siblings. A package, prepared update or confirmed feed chunk fails atomically.
- The current field wins by latest observation, then receipt, then stable source event key. History retains losing observations. A conflict compares the latest evidence per source within one reporting interval of the newest observation. Closing evidence leaves prior links intact. Material fields have independent ages. A new location cannot refresh availability.
- Read `/records`, `/summary`, `/conflicts`, `/reports` and `/records/{rid}/evidence` with the same scope. Lists default to 50 entries and accept at most 200. Cursors are bound to the user, generation, path, receipt sequence and filters. Reset pagination after changes, including a silent freshness transition that alters the filtered result.
- The four availability cards only show totals. Use **Narrow results** to apply a returned summary filter to the current selection. This keeps all existing conditions, so narrowing Available to Unavailable produces no matches (`match_none`). To replace a condition, change **Availability** in the record filters and choose **Apply**. Choose **Clear** to see all records again.
- Areas use the same projection. A report without its own fix is filed under Unspecified regardless of its subject's placement. Area context includes a preview of up to 200 originals. Use `/reports?area_id=...` for the complete paginated history. A scene track requires `from_xt` and `to_xt` within a 24-hour span. The optional `at_xt` limits evidence to receipts available at that replay instant. For recorded scrubbing, add `include_history=true` to receive earlier fixes and their `withdrawn_xt`. A withdrawal only appears after its receipt. Withdrawing the winning fix clears placement until a newer fix arrives. Moving out of an area and returning also requires a new position. Seeking does not change the live clock.
- Assumptions are append-only. Submit the current `supersedes_id` for a correction, a valid field value and a trimmed reason from 10 to 1,000 characters. A baseline captures every in-scope record and its fields, original reports, freshness, gaps, conflicts, placement, excluded interpretations and chosen overrides. Supply the preview's `committed_seq` to detect intervening evidence. A baseline receipt seals the children. Reopening verifies a digest over stable register keys and receipt identities, including after archive restoration.

## Automated verification

From the backend directory with the project environment activated, run

```powershell
python -m pytest -q tests/test_picture.py
aimi rebuild-projections --check --home $env:AIMI_HOME --generation $env:AIMI_GENERATION
```

The check command validates the receipt sequence and compares stored state, fields, history and conflicts with an independent replay of the original reports. It prints affected entity IDs and categories and exits with status 1 for drift. It performs no repairs. Omit the generation argument to check every generation in that store.

The six named tests `test_dt_f01_a1` through `test_dt_f03_a2` cover exact matching, competing sources and adoption, late arrivals, freshness, event evidence and geographic consistency. Additional tests exercise malformed and duplicate submissions, prepared update order, stale versions, role and scope checks, losing fixes, delayed receipt, restoration and deliberate corruption. The snapshot test checks the expected JSON at each pause. The fixture rejection test mutates the scripted gaps and activity order and verifies that the scope was never published.

Automated checks are separate from manual walkthrough and stakeholder sign-off. Record a human review in the test-round log when performed.
