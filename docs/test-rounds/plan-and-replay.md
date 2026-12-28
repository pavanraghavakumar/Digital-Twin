# Review a recommended schedule and replay a saved result

28 December 2026 · Engineering evidence for #103, #104, #107, #113 and #118. The exercise, identities and observations in the browser checks are synthetic.

## Compare plans

1. As a planner, open North Hall readiness, freeze the 09:30 baseline and generate Fast and Lean options. In Scenario analysis choose the same baseline and both options. Run the shared cases and request a local recommendation.
2. Read the suggested option, projected finish, time remaining before the deadline and staff effort. The summary uses the saved option version. It compares the next eligible option by mean score and then effort. A missing, ambiguous or ineligible choice cannot create a new suggestion. Check each card for feasibility, start and finish times, dependencies, effort, limitations and the score range across cases.
3. In the five shared cases used for the [desktop](screens/plan-comparison.png) and [mobile](screens/plan-comparison-mobile.png) checks, Fast finishes at 09:50 versus 09:55 for Lean. It uses 120 versus 75 staff-minutes. Fast therefore saves five minutes at the cost of 45 additional staff-minutes. Their model score ranges overlap. The endpoints show the lowest and highest case scores. A separate Monte Carlo study reports statistical intervals.
4. Expand the model and feature details to examine the evidence and [synthetic evaluation](synthetic-models-v3.md). Timing comes from the rule-based schedule. Scores come from the saved model. Neither action approves a plan. Submit a saved comparison to a separate decision owner for approval.

## Check the same instant across scenes

1. From Simulation runs, open a completed result and choose a 3D scene. Move Fast to 09:50. All three projected activities should be complete. Use **Show all tasks** for an overhead view of the current group. Use the camera menu or a task button to follow a specific activity.
2. Switch to Lean at that instant. REPORT has just started with five minutes remaining. Change among [land](screens/projected-land.png), [sea](screens/projected-sea.png) and [air](screens/projected-air.png). Time and progress are independent of the environment. A label may move below a model or yield to the activity list where there is insufficient space. Saved activity times drive progress. The illustration cannot add engagements, hits, outcomes or recorded positions to the result.
3. Use the station diagram to inspect projected staffing. On graphics loss playback pauses. The minimap and task list remain available. **Retry 3D in Low** creates a fresh canvas while retaining the time and speed. The landscape also supports reduced graphics and retry. Closing returns focus to the originating scene.

## Checks on the Windows development machine

The production build, lint and all 429 Angular tests in 60 files passed. Installed Chrome ran both targeted journeys on a disposable database with a local worker. The planning check covered shared cases, local advice, saved history, sampled Monte Carlo and a matched rehearsal. The saved-result check covered all three environments, 24 choices, a second plan, graphics loss and retry, a task that never started, missing results, focus return, no write requests and unchanged result digests. Reviewed 1440 px desktop and 390 px recommendation captures. The replay check also tested a 360 px viewport.

To repeat after building, set `AIMI_PYTHON` to the absolute path of the backend virtual environment's Python, leave `AIMI_BASE_URL` unset, and run in `frontend` with the locked dependencies.

```powershell
$env:AIMI_BROWSER = 'chrome'
$env:AIMI_E2E_RETRY = '0'
node tools/e2e.mjs e2e/scene-results.spec.ts e2e/planning.spec.ts --grep 'saved simulation drives|Analysis .*shared cases' --workers=1
```

These checks do not establish field accuracy, independent approval, hardware budgets or release acceptance.
