# Ten guided defence exercises

Sign in to the [local demo](http://127.0.0.1:8765/login) as a planner, decision owner, reviewer or viewer. You start on **Dashboard**. Choose **View exercises** or [Exercises](http://127.0.0.1:8765/dt/exercises) in the sidebar. Search by code, name, objective, domain or role. Domain and status combine with the search. **Clear filters** restores all authorised rows.

Choose **Cards** for training previews or **List** to compare more exercises at once. Switching layouts keeps your filters, the selected exercise and the same authorised links. A check mark identifies the selected exercise. All 15 built-in exercises use local renders of fictional defence training environments. North Hall and Lantern Basin use representative garrison and joint training illustrations. AI-created exercises use a scene from their training domain. These previews illustrate the setting. Only records, saved baselines and simulation timelines provide evidence. A local service park and then an inline illustration provide fallbacks if a preview cannot load.

The **Status** filter includes **Running feeds** and **Needs review**. These use the same criteria as the Dashboard totals. An exercise can appear in both groups. **Open** means you can enter an exercise, even when its feed is paused. **Refresh** checks the assignments and their latest status.

- Choose **How to run** to read the instructions for your role in a side panel. On a phone, the guide fills the screen. Scroll through the steps and select a link to start that step for this exercise. Use **Back to exercises**, the close button or Escape to return to the same card. The other cards stay in place.
- **Open digital twin** opens the workspace. **Picture** opens the site picture and **3D** opens the map when available. Wider cards show the full labels **Open picture** and **Explore in 3D**. Training packages offer **Training areas**.
- If you manage the exercise, the three-dot **Manage** button on the preview opens **Replace package** and **Close**. Escape dismisses the menu. Closed exercises have **Package details** and, for managers, **Reopen**.

The ten revision 1.1.0 scenarios are fictional military support and readiness exercises. See the [full catalogue and upgrade guide](test-rounds/defence-training.md) for the other five and for existing installations. Data, decision history, trial inputs and runs stay scoped to the selected exercise and its current generation. The photos show similar real settings. They provide visual context only. The exercise data, 3D terrain and local models describe fictional scenarios. The **Photo credits** icon beside **Refresh** in the Exercises header opens the [authors, sources and licences](../frontend/public/exercise-photos/credits.txt). The exercises use no sensor, network map, hardware device or military protocol.

## Create an exercise as a decision owner

1. Sign in as a decision owner and choose **Exercises → Create Exercise with AI**. Platform administrators can still use the creator under **Scenario management**.
2. Describe the fictional readiness exercise, choose **Generate exercise** and review the draft. For example, enter “Create an Army equipment readiness exercise at three workshops with two maintenance teams, five vehicles and changing weather.”
3. In **Copy assignments from**, choose an exercise where you are a decision owner. The team must include separate active planner, decision owner and reviewer accounts plus the exercise feed service.
4. Select **Validate exercise**. Check the team list and the brief, tick the confirmation and choose **Save exercise**. The new exercise gets its own code. Its source exercise and saved results stay intact.
5. Note the new code and choose **Sign in again**. Each person on the copied team must sign in again to activate their assignment. Find the code under **Exercises** and select **Open digital twin**. The planner prepares the runs and comparison for the decision owner to review.

Creating an exercise gives the owner no additional user management, provider configuration or package import rights.

## Search and notifications

Press **Ctrl+K** or **⌘+K**, or select the magnifying glass on a phone. Enter a page name, exercise name or exercise code. Use the arrow keys and Enter to open a result. Escape closes the suggestions. Search covers permitted pages, the selected exercise’s tools and open assignments. The separate toolbar under **Exercises** filters the cards or list without changing pages.

The bell checks for changes every 15 seconds while the page is visible, when you return to the tab and when the exercise menu reports a change in issues. These checks do not extend your session. Open the bell to see the last check time or refresh immediately. Select an exercise alert to review its site picture. A feed problem, stale reports or missing reports can trigger an alert. The bell also warns when a session is about to expire. Accounts with system management or audit access can see service problems or failed sign-ins from the last 24 hours.

Open an alert or use its check button to mark it as read. **Mark all as read** applies to the alerts currently shown. Your read status follows your account across reloads and sign-ins. Active issues stay visible until resolved. A change in the affected records can create a new unread alert even when the count stays the same. Marking alerts as read leaves exercise records unchanged.

Use the sidebar to move between exercise pages. On a small screen, use **Open navigation**. Moving between **Site picture**, **Area map** and **Report conflicts** keeps the selected record. Opening a planning page clears that selection.

## Explore saved examples

Open **Willow engineer school**, then **Baselines**. The snapshot named **Training · Willow engineer school snapshot** contains the reports available at capture time. **Plan options** shows the reference and alternative. **Simulation runs** shows whether each job succeeded and whether it met its objective. Those are separate measurements. The summary cards show totals and do not filter the list.

Open **Compare results** to inspect the two projections on the same snapshot. Under **Scenario analysis**, open a saved batch, recommendation or rehearsal. Each example batch uses the same 12 seeded delay draws for both options. This small sample illustrates the workflow and cannot establish model accuracy. The **Adversary model** shows a separate local queue simulation with its own validation status.

**Decisions** links to the available comparisons before an owner records the first decision. **Decision review** lets you inspect the timeline and counts at the selected exercise time. Approvals, execution and observed outcomes require actual actions. **Live records** keeps the authorised business journal separate from the labelled training snapshot. **Report conflicts** distinguishes conflicting evidence attached to a record from reports that could not be linked.

### Prepare examples locally

With the API and worker running locally at port 8765, use the backend virtual environment from the repository root. The tool prompts privately for the planner password. The default command inspects eligibility without creating examples. New series use the **Training** prefix. Existing series keep the names of their saved snapshots so a retry can reuse the original receipts without creating duplicate plans.

```powershell
.\backend\.venv\Scripts\python.exe tools\prepare_examples.py --username planner
.\backend\.venv\Scripts\python.exe tools\prepare_examples.py --username planner --code EX-BRIDGE-01 --apply
.\backend\.venv\Scripts\python.exe tools\prepare_examples.py --username planner --code EX-BRIDGE-01 --extended --apply
.\backend\.venv\Scripts\python.exe tools\prepare_examples.py --username planner --code EX-BRIDGE-01 --recovery --apply
```

Omit `--code` to prepare all eligible assigned examples. Replace the username with the authorised planner's local login if needed. The tool uses the same scoped API and audited jobs as the UI. It supports the ten guided scenarios and North Hall, skips running feeds and existing planning work, and leaves Glass Yard as a recorded tour. It never advances the exercise clock, edits an existing plan, creates an availability assumption, submits an operational report or records an approval. North Hall receives a separate parallel staffing option if it only has a reference plan. A recorded constraint can leave both projections short of their objective.

The optional `--extended` study reuses the recorded baseline and tests a smaller staff limit. It runs the option generator, compares the original plans with any feasible alternatives, then varies staffing and the second activity's delay across 12 shared cases. The guided exercises also rehearse a temporary staff reduction. The model page opens the latest completed replay without submitting a new job. The second queue example uses a higher arrival rate and a longer time window.

The optional `--recovery` study uses a 90-minute horizon and a deadline 15 minutes later. It samples final handover delays of 0, 5, 15 and 25 minutes with respective probabilities of 25%, 35%, 25% and 15%. The additional queue example simulates clearing existing requests without new arrivals. Rehearsals are available only in packages containing the relevant event template. North Hall 1.0.0 lacks those templates.

The tool saves a named comparison after successful processing. A repeat run skips completed examples. If interrupted, check worker health and rerun promptly with the same account to reuse the original requests. A partial example more than 23 hours old is left for review before the server's retry period expires. Prepare the three studies in the same session if possible. Do not reset the exercise to resume setup.

## Check assigned exercises

Open [Dashboard](http://127.0.0.1:8765/dt/dashboard) from the sidebar. The time beside **Last verified** is the last successful directory check in UTC. Use **Refresh** to check again. The exercise times in the list belong to the individual scenarios and can differ from that time.

**Planning activity** counts saved plans, successful simulation runs (including individual Monte Carlo cases and rehearsals), batches, recommendations, comparisons and rehearsals in the current generations of your open assignments. A completed run can miss its objective. Each count measures a different kind of record, so do not add the counts together. Exercise filters leave these totals unchanged. In the activity list, exercises with completed runs show their own plan and run counts. Only the activity list links and filters navigate or change the display.

- **Find an exercise.** Search for a name, code, domain or objective. Try `lift aircrew`. The search uses the same catalogue as **Exercises**. Custom or replaced exercises keep their own details.
- **Inspect a domain.** Point to a segment of the ring to read its count and share. Select a segment or its legend entry to filter. Drag the ring or use the rotation and tilt buttons to adjust the view. **Reset chart view** restores the angle and keeps your filters.
- **Narrow the list.** Under **Exercise activity**, use **All statuses** to choose **Open exercises**, **Running feeds** or **Needs review**. Combine that choice with your search and a domain from the chart legend or dropdown. Choose **All statuses** to remove just the status filter, or **Clear filter** to reset all three. The four summary cards only display totals. The cards and the domain chart always cover all assignments.
- **Decide what to check first.** **Priority** lists flagged exercises first, then other open exercises and finally closed ones. You can also sort by name or latest exercise time. New selections start at the first page.
- **Read the report counts.** An open exercise needs review if it has a feed alert or a stale, missing or unverified record. The report card counts each affected exercise once and lists record and feed totals separately. A paused feed alone is normal. **No gaps** describes the reports, so a feed can still need attention. Unavailable totals appear as **Unknown**. Closed exercises are excluded from these checks.

Five exercises fit on each page. **Next** and **Previous** move through the results. Select an open exercise by name for its digital twin, or follow its reports link for the site picture. Choose **View exercises** to search all assigned cards and open the instructions. Exercise access comes from the current account's assignments. Administration access alone does not grant access to this dashboard.

## Scenario selection

Times are 25 December 2026 UTC on the exercise clock. The staffing column gives concurrent people and total staff-minutes. Every plan must finish all four activities within the specified limits. The last column identifies the second option to compare against **Current plan**.

| Code and name | Domain and area | Objective | Start / deadline | Staffing limits | Alternative |
|---|---|---|---|---|---|
| EX-TRAIL-01 **Granite motor pool** | Land, Granite Army training park | Verify Army training vehicles for the workshop handover | 06:00 / 06:46 | 7 / 106 | Parallel Army workshop inspections |
| EX-BRIDGE-01 **Willow engineer school** | Land, Willow engineer training ground | Complete the Army engineer school bridge safety review | 07:00 / 07:48 | 8 / 121 | Concurrent engineer safety checks |
| EX-LIFT-01 **Summit aviation support** | Air, Summit aviation training valley | Hand over inspected aircrew safety kits at the training pad | 08:00 / 08:49 | 6 / 115 | Split aircrew kit inspection |
| EX-RUNWAY-01 **Kestrel airbase readiness** | Air, Kestrel military airfield | Verify the airbase training runway maintenance record | 09:00 / 09:47 | 9 / 130 | Separate airbase inspection shifts |
| EX-REEF-01 **Shoal naval school** | Maritime, Shoal naval training basin | Confirm naval training launch readiness at the school pier | 10:00 / 10:50 | 7 / 125 | Parallel naval school inspections |
| EX-DOCK-01 **Tern naval dockyard** | Maritime, Tern navy maintenance yard | Accept inspected maintenance stores at the naval dockyard | 11:00 / 11:51 | 8 / 154 | Separate dockyard inspection teams |
| EX-DEPOT-01 **Cedar defence stores** | Logistics, Cedar defence supply park | Verify temperature-controlled defence spares at depot handover | 12:00 / 12:45 | 6 / 100 | Independent spares and seal checks |
| EX-FLOOD-01 **Alder pump readiness** | Equipment readiness, Alder Army training grounds | Verify the Army training base pump sets after a flood drill | 13:00 / 13:52 | 9 / 162 | Parallel pump and drying checks |
| EX-FIRE-01 **Juniper fire readiness** | Equipment readiness, Juniper military fire school | Check military airfield fire equipment before crew handover | 14:00 / 14:53 | 8 / 144 | Parallel equipment inspection crews |
| EX-ISLAND-01 **Coral joint handover** | Multi-domain, Coral joint training station | Reconcile the joint air, land and naval training equipment registers | 15:00 / 15:55 | 10 / 163 | Joint inventory review team |

The following table identifies the moving record, feed change and an additional fixed stress case for each exercise. The last time is when the prepared observations are received. A prepared case describes a hypothetical input and stays separate from staff reports.

| Code | Moving asset | Change at +3 minutes | Fixed stress case | Observations available at |
|---|---|---|---|---|
| TRAIL | Army workshop truck | A missing service tag closes the spare inspection bay. | A replacement service tag delays inspection (+15 min) | 06:43 |
| BRIDGE | Engineer school shuttle | Standing water closes the practice ramp. | A damp inspection sheet needs a second review (+17 min) | 07:45 |
| LIFT | Aircrew training helicopter | Cloud covers the reserve training pad. | A kit serial mismatch extends the manifest review (+16 min) | 08:49 |
| RUNWAY | Airbase training aircraft | A loose light cover closes the service lane. | A second surface inspection is requested (+18 min) | 09:47 |
| REEF | Naval school launch | Spray closes the cadet berth. | An unsigned service log needs an instructor review (+19 min) | 10:49 |
| DOCK | Navy yard ferry | A damaged fender closes the secondary berth. | A second fender certificate needs review (+21 min) | 11:53 |
| DEPOT | Defence stores van | The reserve cooling cabinet loses power. | A repeated cooling check extends the inspection (+14 min) | 12:48 |
| FLOOD | Army maintenance utility vehicle | Water reaches the reserve pump bench. | A pump identifier needs a second register check (+20 min) | 13:54 |
| FIRE | Airfield training water carrier | A failed hose check closes the reserve equipment bay. | A cylinder date discrepancy extends the inspection (+23 min) | 14:54 |
| ISLAND | Joint training launch | A squall pauses the reserve landing inspection. | The aircrew register requires a second signature (+22 min) | 15:55 |

## Run an exercise

1. **Start with the planner.** Use the existing `demo-planner` account. Select a card, expand **How to run** and follow **Site picture**. For a new exercise set speed to 4x, keep pause points enabled, then select **Start**. If a team already has an active session, check its clock and decisions before advancing it. Reloading the page does not restart an exercise.
2. **Inspect the first pause.** The service imports positions at +1, +3 and +5 minutes. At +5, site 6 should be unavailable. On the area map choose pin 5 or the matching linked item. Check its position and report history. Use arrow keys to rotate, + and - to zoom, F to focus, T for overhead and Home to fit the scene. If graphics fail, inspect the grid and linked evidence and use **Retry 3D**. The information layer can separately display authorised imported reports. It can be empty while the built-in exercise feed is populated.
3. **Freeze the evidence.** At +5 open **Baselines** and capture the current situation under a recognisable name. In **Plan options**, inspect the two supplied versions and their staffing trade-off. Additional options can be generated from the selected objective, baseline and horizon. Simulate both supplied options against the same baseline, objective, deadline, staffing limits and 60-minute horizon. Wait for both worker jobs to succeed.
4. **Check projections.** Open a completed result and choose **Play in 3D**. Use **Focus** to see the work at a station and **Fit area** to return to the map. The saved intervals control task timing, progress and completion. The animation illustrates the activity, such as packing, inspection or handover. Only explicit transport tasks show travel. Unrecognised tasks show progress at a fixed location. The map retains saved baseline locations and never fills a missing position from a later live report. Use Play, Pause, Next event, Previous event, the time slider, speed and reset. The station diagram and projected activity list remain available.
5. **Explore uncertainty.** The second compatible saved run starts an automatic study. Check **Automatic analysis** for progress, paired draws, resources and uncertainties. Choose a saved sample explicitly to replay it. For a separate study in **Scenario analysis**, choose the same baseline and both plans with the reference first. Use the five supplied cases for a fixed comparison. For Monte Carlo expand the case-set editor, choose the sampling method, enter a name, select an activity and a duration change, then enter a whole seed and 1 to 2,000 cases. For a short run try 100 cases with a uniform 0 to 8 minute delay. Save, verify the selected set and choose **Run paired cases**. Inspect the attainment counts, intervals, differences and individual cases. The alternatives share the same realised inputs. To study a single disruption choose one option and a prepared event, then rehearse the original and its revision. The [tested handover offsets](test-rounds/exercise-collection.md#additional-checks-on-the-collection) show when a disruption affects each original schedule.
6. **Check the recommendation.** Inspect the local advice on the automatic study. Unsupported inputs can prevent ranking. For a separate recommendation, choose **New study** and reuse the same baseline, versions and saved case set. Select **Get local AI recommendation**. Check the service schedules, constraints, evidence, feature contributions, model version and validation state. The local model estimates readiness across the selected cases. Its synthetic evaluation does not establish field accuracy. It has no approval authority.
7. **Hand off a decision.** Under **Compare results**, save the two matching completed projections with the reference identified. In another browser profile sign in as `demo-owner`, open the same comparison, choose a plan, enter a rationale, list outstanding assumptions and give a condition for reconsideration. Use **Review decision** and **Record decision**. Verify the chosen version and evidence under **Decisions**. A planner cannot approve the choice.
8. **Execute and debrief.** The planner resumes the feed after approval. This starts execution against the selected projection. At +10 the vehicle has moved again and site 6 has reopened. Open the prepared update in **Site picture**, check the exercise code, reports and active execution, then apply it once. It imports five reports including four completion receipts and advances the clock to the final receipt. These observations are authored independently of the plans. A deadline or staffing miss is a valid result. Sign in as `reviewer` for **Decision review** and compare actual completion, effort, objective, timeline and source receipts. Reopen the saved projection to check that it remains unchanged.

Use `viewer` for read-only inspection. Administrators and auditors retain their platform roles. They receive no implicit exercise access. The unattended ingest identity is exclusively for the feed. Use existing passwords and separate authenticated sessions. If a run or approval is already present, inspect its history before changing anything. A reset creates a new generation and must be an intentional authorised action.

## Installation and preservation

Fresh **demo start** installs all five earlier examples and the ten new packages before initial account setup. When the disabled package installer has recorded both North Hall and Glass Yard before demo account provisioning, startup publishes only absent collection codes. A custom or verification store without that history is left alone. It preserves existing examples, package versions, grants, credentials, history, running state and closed exercises. It never fills an already present code by replacement. Package publication, grants, audit and session invalidation commit together. A failed transaction can be retried on startup.

Automatic grants apply only to active, originally provisioned demo identities with their original names and role on every initial exercise. A revoked grant, restricted initial assignment, global role or later-created identity does not qualify. The first extension signs affected identities out and increments their account versions. Subsequent restarts leave existing assignments alone. On a restricted installation an administrator can review and assign the intended scopes through **Users**. Keep personal and service credentials private. See the [administration guide](administration.md).

## Verification and maintenance

- The checked-in JSON under `fixtures/EX-*` is the package input. Run `backend/.venv/Scripts/python.exe tools/exercise_collection.py` to compare the ten definitions and files. Use `--write` only to deliberately regenerate these built-ins. Version new package content before deployment.
- From `backend`, run `.venv/Scripts/python.exe -m pytest -q tests/test_collection_plans.py tests/test_collection_workflow.py`. The checks cover deterministic generation, changed positions and availability, simulated alternatives, paired Monte Carlo, model evidence, worker results, role separation, cross-exercise denial, activation, observations, review, immutable replay, rollback and restricted setup.
- Build the production Angular app first. From `frontend`, run `$env:AIMI_E2E_COLLECTION='1'`, then `npm.cmd run e2e -- e2e/collection-accessibility.spec.ts e2e/collection.spec.ts e2e/training-review.spec.ts` and clear the variable with `Remove-Item Env:AIMI_E2E_COLLECTION`. The normal smoke driver also runs this suite on a separate disposable server. It refuses an externally supplied runtime. The tests use independent browser contexts, real authenticated requests, application controls and the local feed and worker.
- See the [collection verification record](test-rounds/exercise-collection.md) for evidence and limitations. The larger performance and independent release gates remain in the [product matrix](../documentation/PRODUCT_TRACEABILITY.md).
