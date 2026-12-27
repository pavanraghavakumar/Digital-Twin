# Exercise collection verification

27 December 2026. Engineering verification on a local Windows host using synthetic packages and isolated test accounts. [Exercise guide and scenario data](../exercise-collection.md) | [Release limitations](software-mvp.md)

## Functional coverage

Each row passed the same acceptance path. The first column covers package installation, scope isolation, both feed pauses and live records. The study column covers the two plans, fixed and sampled cases, local model evidence and service schedules. The last two columns cover saved projection playback and the separate owner, planner and reviewer handover.

| Exercise | Data and feed | Study and advice | 3D and replay | Decision through review |
|---|---|---|---|---|
| EX-TRAIL-01 Ridge Pass convoy | Pass | Pass | Pass | Pass |
| EX-BRIDGE-01 River crossing | Pass | Pass | Pass | Pass |
| EX-LIFT-01 Alpine airlift | Pass | Pass | Pass | Pass |
| EX-RUNWAY-01 Runway recovery | Pass | Pass | Pass | Pass |
| EX-REEF-01 Reef passage | Pass | Pass | Pass | Pass |
| EX-DOCK-01 Tidal dock | Pass | Pass | Pass | Pass |
| EX-DEPOT-01 Cold-chain relay | Pass | Pass | Pass | Pass |
| EX-FLOOD-01 Flood evacuation | Pass | Pass | Pass | Pass |
| EX-FIRE-01 Wildfire relief | Pass | Pass | Pass | Pass |
| EX-ISLAND-01 Island lifeline | Pass | Pass | Pass | Pass |

## Evidence

- **25 backend tests passed.** The [package tests](../../backend/tests/test_collection_plans.py) compare repeatable fixture bytes, check every observation against the activity order, and evaluate both plans at three snapshots per exercise. They run five fixed cases per plan and snapshot plus 100 sampled cases per plan at the first pause. This gives 300 fixed and 2,000 sampled plan-case evaluations. Both objective hits and misses are required. The model must return feasible candidates, score ranges, explanations and an explicit independent approval requirement.
- The [workflow tests](../../backend/tests/test_collection_workflow.py) use actual role-checked HTTP endpoints and the task claim, evaluation and completion code. A further ten paired worker jobs per exercise check persistence and statistics. The tests reject viewer writes, planner approval and playback in a different scope. They verify 50 imported reports including 40 activity outcomes across the ten execution reviews. Setup tests check idempotence, revocation, restricted initial scopes, a missing provisioning receipt, session invalidation and rollback on the final package.
- **363 Angular tests passed**, along with lint, template checking and a production build. Tests cover filters, the 15 local reference photos, image failure and unknown package fallback, scoped links, matching baseline metadata, stale records, location collisions, activity states, replacement packages and ordering across time zones.
- **10 of 10 Chrome workflows passed** in the [production-bundle Playwright suite](../../frontend/e2e/collection.spec.ts) with separate planner, owner and reviewer contexts. Search, filtering, six placed records, selection, camera controls, replay, paired Monte Carlo, recommendations, approval, applying the prepared update and debrief all use the local application. Setup of the baseline, runs, comparison and feed controls uses authenticated browser requests to the same API. A real local worker and feed process the inputs. The suite runs in its own database and never uses an externally supplied server. A further Ridge Pass rerun checked WebGL context loss, retry, selection retention and the live change after the first feed pause.
- **25 additional Chrome tests passed** for access control, authenticated live information across sessions, reset, settings, administrator and auditor workflows, responsive layout and accessibility. The mobile reader check runs with the Asia/Kolkata time zone and validates UTC timestamps. Independent accessibility acceptance remains separate.
- The [disconnected rehearsal](../measurements/disconnected-collection.json) verified a signed install, both stores, encrypted backup and restore, login and a restored projection, permission denial, 12 duplicate submissions and restart. It compared 135 assets and 120 API routes. The 16 guarded Python processes had zero unexpected socket denials. This is one-host evidence with temporary keys.
- The rendered Chrome captures below come from disposable data. The 3D overview sheets show all ten live views and all ten saved projections. The live vehicle changes with reports. Replay follows the saved activity times and frozen locations. The local schedule model is still independently unvalidated. No automated decision, device integration, real-world forecasting claim or new release acceptance is implied.

## Additional checks on the collection

- All ten Edge cases completed the same planner, decision owner and reviewer handover as Chrome, including the live change at the first pause. The Ridge Pass case exercised graphics loss and retry. Firefox ESR 153.9 opened each of the ten 3D areas with keyboard selection at 200% zoom. Firefox coverage was limited to navigation, layout and scene access for the new exercises. Its own browser component logged a window shutdown warning on exit.
- For every package, a separate disposable run requested the three prepared event templates, checked control, affected and revised jobs, inspected a ten-step local queue model trace and replay, and checked that the operational information register remained empty. At the task start shown below the handover delay and temporary record loss changed each current plan. Earlier events could have no effect. Removing two people at the baseline did not change these reference schedules.
- A supplemental maximum-size run of the calculation checks used 2,000 draws in place of the standard 100. Both plans received identical draws from a uniform delay in whole minutes on the first authored activity and discrete staffing at the full limit (70%) or two fewer people (30%). The following columns report **objective hits out of 2,000**, calculated from 40,000 in-process plan-case evaluations in total. These are synthetic sensitivity results. They do not measure event throughput or model accuracy. The two staffing modes can trade completion time against total effort.

| Exercise | Handover task | Offset in minutes | Seed | Delay range | Current plan hits | Alternative hits |
|---|---|---:|---:|---|---:|---:|
| EX-TRAIL-01 | ESCORT | 14 | 48107 | 0 to 15 | 1,253 | 347 |
| EX-BRIDGE-01 | DECK | 10 | 52619 | 0 to 17 | 1,235 | 311 |
| EX-LIFT-01 | FLY | 14 | 79517 | 0 to 16 | 1,555 | 420 |
| EX-RUNWAY-01 | INSPECT_STRIP | 16 | 19357 | 0 to 18 | 909 | 59 |
| EX-REEF-01 | CHECK_BUOYS | 0 | 83153 | 0 to 19 | 1,141 | 490 |
| EX-DOCK-01 | FENDERS | 0 | 21059 | 0 to 21 | 883 | 224 |
| EX-DEPOT-01 | PRECOOL | 0 | 91571 | 0 to 14 | 1,219 | 648 |
| EX-FLOOD-01 | EVACUATE | 15 | 53629 | 0 to 20 | 760 | 146 |
| EX-FIRE-01 | AIR_CHECK | 0 | 41077 | 0 to 23 | 851 | 197 |
| EX-ISLAND-01 | CLINIC | 36 | 67391 | 0 to 22 | 559 | 365 |

To reproduce a changed event, use the first pause and the supplied **Current plan**. Select **Seven-minute handover** in **Scenario analysis** and enter the corresponding offset in **Minutes from baseline**. Rehearse one option, then compare its revision. Recheck the target start after editing the plan.

## Reproduce the browser checks

Run `tools/check.py` with the project Python environment to build and run all suites. For the guided exercises alone, build the production frontend and run the following in PowerShell from `frontend` with the locked test dependencies installed. Use a fresh shell without an external server URL. The launcher provisions a disposable database with distinct planner, decision owner, reviewer and viewer accounts.

```powershell
$env:AIMI_E2E_COLLECTION = "1"
$env:AIMI_BROWSER = "chrome"
npm.cmd run e2e -- e2e/collection-accessibility.spec.ts e2e/collection.spec.ts
```

## Directory, dashboard and permissions

The [dashboard browser tests](../../frontend/e2e/dashboard.spec.ts) checked assignment counts and generation-specific links against the authenticated API. They also verified denial for a management-only account. Chrome went offline with one exercise selected by search. Refresh kept the last verified assignment and marked it stale. Retry after reconnection returned the original search and link. A separate offline checklist test passed after the test installation included the required issue index.

The [ten-exercise check](../../frontend/e2e/collection-accessibility.spec.ts) compared both links on every row with the exercise directory, checked for duplicates across pages and combined keyboard domain selection, status, search, refresh and sorting. An empty result left the overall totals intact. Chrome checked 13 viewport sizes from 320 to 1920 pixels wide without horizontal page overflow. The selected axe WCAG 2.0 and 2.1 A and AA rules found no violations at 1440 and 390 pixels. Separate Chrome checks used two and fifteen assignments to cover the wide objective column and a real unreported record.

Edge also passed the four dashboard tests. A separate run on Firefox ESR 153.9.0 checked the ring, domain totals and keyboard filtering at normal size and native 125%, 150% and 200% zoom. At 200% it also checked a search combining code and objective and confirmed that page resources stayed on loopback. The headless browser logged internal Windows taskbar and shutdown diagnostics. Full browser qualification remains open.

The access tests check human-readable role names and the corresponding role codes. Revoking access clears both from the active session. The summary, chart, row links and report totals use the existing authorised exercise directory. The display is a snapshot as of **Last verified**. These checks do not establish a real-time latency guarantee. The signed rehearsal and the running service returned matching entry and asset hashes. The service kept its running feed. Chrome 159 on port 8765 redirected an unauthenticated dashboard request to sign-in. All authenticated browser tests used disposable accounts.

The first hosted run read the original five timestamps immediately after **Next** and **Latest time**. The test now waits for the second page before sorting, verifies the reset to the first page and compares both pages with the ten original timestamps sorted together. It also checks the page reset when returning to name order.

### Additional local checks on the dashboard build

On `2b1e9ee`, Chrome 159 passed 104 standard tests, two register tests, one selective retry, 13 collection checks, four normal-speed Lantern playbacks and two profiling tests. The profiles check delivery and navigation. The 100 ms release criterion is evaluated separately.

- **Five sessions.** Each of 250 changes reached the list and map in all five sessions. No updates were missed or duplicated. Across 1,250 observations the median was 53.4 ms, p95 was 71.8 ms, p99 was 89.1 ms and the maximum was 147.9 ms. Eight observations exceeded 100 ms. Issue #116 stays open.
- **Scene navigation.** The test opened Glass Yard, Cloud Field and Blue Quay four times each without a reload. After the warm-up cycle, the median time to interactive was 528 ms and the median time to playback feedback was 142 ms. All 540 sampled browser animation intervals were at most 33.3 ms. The retained JavaScript heap after collection rose from 10.49 MB after warm-up to 11.73 MB after the last cycle. A short headless run cannot establish long-term memory stability or graphics hardware performance.

A separate fresh installation used four exercise accounts and ten assignments per account. For each exercise, Chrome opened 13 module views, checked the exercise title and scoped navigation, and verified the targets of the available instruction links. Across 520 page visits and 330 links it observed no mismatched exercise or generation. This measures navigation and access. The workflow tests above exercise the writes.

## Browser captures

[Dashboard](screens/collection/ten-exercise-dashboard-1440.png) | [Phone dashboard](screens/collection/ten-exercise-dashboard-390.png) | [Exercises directory](screens/collection/exercise-directory-1440.png) | [Role-specific instructions](screens/collection/exercise-directions-1440.png) | [Monte Carlo](screens/collection/collection-monte-carlo-1440.png) | [Advice](screens/collection/collection-advice-1440.png) | [Approval](screens/collection/collection-approval-1440.png) | [Review](screens/collection/collection-review-1440.png)

[All ten recorded scenes](screens/collection/collection-terrain.png) | [All ten saved replays](screens/collection/collection-projection.png)

## Fixes confirmed by reruns

A session refresh was repeatedly restarting a saved-baseline request. The replay now tracks the selected run and explicit retries only. The browser test verifies one initial fetch even while playing and stepping. The collection tests check the chosen set and its identifier before a study runs. The setup path preserves existing generations, never restores revoked grants and invalidates pre-upgrade sessions when new access is assigned. The original five packages retain their existing workflows.

The repository-wide run found that a separate, single-package execution verification store also used a disabled installer and demo identities. Startup now requires pre-provisioning installation receipts for both original bundled examples. The unchanged execution capture and all 25 collection tests passed together after this fix.

The first [accessibility pass](../../frontend/e2e/collection-accessibility.spec.ts) reported a mismatch between the printed pin numbers and their accessible names on all ten maps. Each button now announces the visible number first, followed by the record code, name and status. Hovering keeps the selected pin highlighted. A read-only user selected the hill supply truck by keyboard and saw its matching record. The directory, expanded instructions and ten maps passed reflow checks at 11 viewport sizes, from 320 to 1920 CSS pixels (132 observations). At 1366 by 768, axe reported zero violations for the selected WCAG 2.0 and 2.1 A and AA rules on these 12 views. These checks cannot establish full accessibility conformance.

Chrome also scrolled through the directory at 1440 and 375 pixels, decoded every new photo and checked the local [credits](../../frontend/public/exercise-photos/credits.txt). A generic image and then a local drawing provide fallback previews. The library header stays independent of the selected exercise until the user opens an exercise page.

The repository test for a 12-case Monte Carlo study caught a race between saving the inputs and reloading the case list. Holding only the real list request in Chrome reproduced it. Before the fix, pressing **Run paired cases** after the success message produced no batch request. The page now uses the committed cases returned by the scoped save, keeps other selections during refresh, and disables study actions if the set becomes unavailable. With the refresh still held, the repeated test submitted the new set identifier and completed the study. The original [planning test](../../frontend/e2e/planning.spec.ts) passed unchanged. Two [Angular tests](../../frontend/src/app/dt/analysis/study-workflows.spec.ts) cover the pending refresh, a later selection change and permission denial.
