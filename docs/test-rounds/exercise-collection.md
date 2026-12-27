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
- **354 Angular tests passed**, along with lint, template checking and a production build. Tests cover filters, the five existing previews, unknown package fallback, scoped links, matching baseline metadata, stale records, location collisions and activity states.
- **10 of 10 Chrome workflows passed** in the [production-bundle Playwright suite](../../frontend/e2e/collection.spec.ts) with separate planner, owner and reviewer contexts. Search, filtering, six placed records, selection, camera controls, replay, paired Monte Carlo, recommendations, approval, applying the prepared update and debrief all use the local application. Setup of the baseline, runs, comparison and feed controls uses authenticated browser requests to the same API. A real local worker and feed process the inputs. The suite runs in its own database and never uses an externally supplied server. A further Ridge Pass rerun checked WebGL context loss, retry, selection retention and the live change after the first feed pause.
- **25 additional Chrome tests passed** for access control, authenticated live information across sessions, reset, settings, administrator and auditor workflows, responsive layout and accessibility. The mobile reader check runs with the Asia/Kolkata time zone and validates UTC timestamps. Independent accessibility acceptance remains separate.
- The [disconnected rehearsal](../measurements/disconnected-collection.json) verified a signed install, both stores, encrypted backup and restore, login and a restored projection, permission denial, 12 duplicate submissions and restart. It compared 116 assets and 120 API routes. The 16 guarded Python processes had zero unexpected socket denials. This is one-host evidence with temporary keys.
- The rendered Chrome captures below come from disposable data. The 3D overview sheets show all ten live views and all ten saved projections. The live vehicle changes with reports. Replay follows the saved activity times and frozen locations. The local schedule model is still independently unvalidated. No automated decision, device integration, real-world forecasting claim or new release acceptance is implied.

## Browser captures

[Exercises directory](screens/collection/exercise-directory-1440.png) | [Role-specific instructions](screens/collection/exercise-directions-1440.png) | [Monte Carlo](screens/collection/collection-monte-carlo-1440.png) | [Advice](screens/collection/collection-advice-1440.png) | [Approval](screens/collection/collection-approval-1440.png) | [Review](screens/collection/collection-review-1440.png)

[All ten recorded scenes](screens/collection/collection-terrain.png) | [All ten saved replays](screens/collection/collection-projection.png)

## Fixes confirmed by reruns

A session refresh was repeatedly restarting a saved-baseline request. The replay now tracks the selected run and explicit retries only. The browser test verifies one initial fetch even while playing and stepping. The Monte Carlo test waits for the chosen case set to appear after the directory refresh. The setup path preserves existing generations, never restores revoked grants and invalidates pre-upgrade sessions when new access is assigned. The original five packages retain their existing workflows.
