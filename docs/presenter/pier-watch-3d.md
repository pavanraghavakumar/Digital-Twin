# Pier Watch | 3D workflow and manual test

Open [Digital Twin](http://127.0.0.1:8765/login) in Chrome. This walkthrough uses an isolated synthetic exercise, a locally installed Qwen model, the exercise feed and a local simulation worker. The sample clock, names and values below reproduce the recorded setup. Use the date, exercise code and results from your own run.

Only use a training workspace. Record the exercise code when you save. Do not reset an existing exercise or approve a live decision for this test. If Pier Watch is already assigned to you, start at step 2 and check its current state first.

The timestamps below refer to the earlier recording. In the current build, the interactive game opens at the final review. During planning and comparison use the saved timeline.

| Earlier video | Action | Sign in as |
|---|---|---|
| 00:00 | Create, review and save | Administrator |
| 00:53 | Verify the feed and freeze the baseline | Planner |
| 01:32 | Generate and run the two plans | Stay signed in as planner |
| 02:13 | Read the Monte Carlo and AI results | Planner |
| 02:39 | Earlier location of Harbour Watch. In the current build play it in step 7. | Planner |
| 04:09 | Save the comparison, then switch accounts to approve | Planner, then decision owner |
| 05:03 | Start execution and import the prepared reports | Planner |
| 05:35 | Review the variance, save a lesson and generate the report | Reviewer |

Use your authorised accounts and their existing passwords. The Chrome recording used temporary test identities. No test users or passwords are installed by the walkthrough. Use **Sign out** in the sidebar before each role change. Opening a second tab in the same Chrome profile shares the login.

| Role | Example username if provisioned | Responsibility |
|---|---|---|
| Administrator | `admin` | Create a synthetic exercise and check the participant list |
| Planner | `demo-planner` | Run the feed, plan, compare and start the approved attempt |
| Decision owner | `demo-owner` | Independently choose and approve |
| Reviewer | `reviewer` | Record lessons |
| Viewer | `viewer` | Read-only check at the end |
| Auditor | `auditor` | Verify who recorded the decision |

The last two accounts are for access checks. Neither is needed to complete the decision. Select only people already authorised for this exercise. Do not give the planner approval privileges or add extra roles to get past an unavailable action.

## 1. Create the exercise

1. Sign in as administrator. Open **Scenario management → Create Exercise with AI**.
2. Select **Qwen2.5 0.5B Instruct · offline CPU**. Leave external transfer off. No API key is required.
3. Paste this into **Describe your exercise**.

```text
Create a fictional Navy readiness exercise at two naval training piers with three inspection teams, five service boats and limited spare parts. Check safety kits and hand over the equipment within 90 minutes. Rain delays the second inspection by 12 minutes. Include a 60 second 3D naval battle in a harbour at dawn. Blue has two patrol boats and a frigate. Red has a frigate and two patrol boats.
```

4. Check for **3D combat included**, click **Generate exercise** once and wait for the draft. If generation fails, review the provider message before trying again.
5. Check both tabs. The generated draft in this run needed edits to the title, the second pier, activity labels and event text. Match the values below before validating.

### 3D combat tab

| Field | Enter or select |
|---|---|
| Battle name | Harbour Watch |
| Training environment | Sea · Harbour lights |
| Lighting | Day |
| Duration (seconds) | 60 |
| Blue team, in order | Patrol boat, Patrol boat, Frigate |
| Red team, in order | Frigate, Patrol boat, Patrol boat |
| Blue bonus model | Patrol boat |
| Bonus points | 1 |
| Phase 1 | Harbour entry |
| Phase 2 | First contact |
| Phase 3 | Crossing wakes |
| Phase 4 | Final passage |

### Readiness tab

Match these values before saving. Use separate entries for each place, activity and event. Remove extra list entries if your draft has more.

| Field | Enter or select |
|---|---|
| Exercise title | Pier Watch · Navy readiness |
| Objective | Complete the safety inspection and naval equipment handover within 90 minutes. |
| Scenario description | Three Navy inspection teams prepare five service boats at Fern Pier and Laurel Pier. Rain slows the second inspection and spare parts are limited. |
| Environment | Maritime |
| Weather | Rain |
| Place 1 | Fern Pier |
| Place 2 | Laurel Pier |
| Teams | 3 |
| Vehicles | 5 |
| Supplies | Limited |
| Staff limit | 12 |
| Activity 1 | Inspect service boat safety kits |
| Activity 2 | Verify spare parts at Laurel Pier |
| Activity 3 | Complete the Navy equipment handover |
| Deadline (min) | 90 |
| Delay (min) | 12 |
| Event 1 | Rain delays the second inspection by 12 minutes. |
| Event 2 | Fern Pier requests an updated spare parts count. |
| Event 3 | Laurel Pier requests confirmation of the handover. |
| Participant instructions | Start the exercise feed and capture the verified baseline. Compare staffing, completion times and delays. Ask a separate decision owner to approve the plan. Resume the exercise and review the recorded handover. |
| Copy assignments from | North Hall garrison readiness · EX-NORTH-01, if this is your authorised training team |

6. Use **Choose team** and check the proposed assignments, including a separate owner, reviewer and feed service. If **Validate exercise** is disabled, check the team and any highlighted fields on both tabs. Select **Validate exercise**, check the summary and confirm the fictional exercise. Click **Save exercise** once. Copy the new code, select **Done**, then **Sign out**.

## 2. Check records and freeze the baseline

1. Sign in as planner. From the dashboard open **Exercises**, search for `Pier Watch`, check the code and choose **Open digital twin**. The harbour preview identifies the exercise's fictional practice. A signed-in reader can inspect the exercise without being able to run plans.
2. Inspect **Area map** and **Site picture**. This run began with 13 training records, 12 available and one limited. The number of linked business records counts a separate source. Zero links can be correct even while the exercise feed is running.
3. At the top of **Site picture** select **4×**, leave **Pause at story steps** on and select **Start**. At **08:05**, check for a paused feed with 5 reports in Batch 1. If it is already paused at 08:05, leave it there. Do not apply update 2 yet.
4. Open **Baselines → Capture baseline**. Name it `Pier Watch verified reports`. Leave assumptions empty for this example. Check that the preview shows no unexplained gaps. Select **Review baseline → Save baseline** once and verify **Frozen at 08:05 EX**.

## 3. Generate and simulate

Stay signed in as planner. Open **Plan options → Generate alternatives**. Use the same baseline and the 90-minute safety inspection objective throughout. Keep the exercise date when entering a deadline.

**Read the clock.** If the exercise starts at 08:05 and a plan finishes at 08:30, it takes 25 simulated minutes. You can run it immediately. In the example below, Alternative 1 finishes at 08:31, so its duration is 26 minutes. The 08:45 deadline is the checkpoint used to judge success.

**Read the bars.** Each row represents an activity. Bars starting together show parallel work. The number next to the people icon is the staff count for that activity. The scale is shared across cards. Blue bars show activity order before waits. A completed, matching run shows teal bars and the saved exercise clock, including waits. Select **Details** to read full activity names, dependencies and assumptions.

| Input | Generate options | Evaluate Current plan v1 |
|---|---|---|
| Deadline | 09:30 | 08:45 |
| Horizon in minutes from 08:05 | 115 | 60 |
| Concurrent staff | 12 | 12 |
| Effort | 7.5 staff-hours | 3.5 staff-hours |
| Cross-check | 10:00 and 450 staff-minutes | 09:05 and 210 staff-minutes |

1. Select **Generate options → View saved options**. The example tested eight combinations and saved four alternatives alongside Current plan and Additional staff.
2. On **Current plan v1**, click **Evaluate**. Enter the second column of run settings above and choose **Run projection**. Wait for **Succeeded**.
3. In **Run a second plan** select **Alternative 1 v1**, then **Run matching plan**. This reuses the first run's exact deadline, baseline, objective, horizon and resource limits. Do not retype the inputs. If this pair already exists, open its results.
4. When returning to the list, **View progress** means a job is active. **View results** reopens a saved run. Only use **Run again** to intentionally repeat the same inputs. **Change run settings** starts a different study. Leave older results intact.

## 4. Check the analysis

Wait for **Monte Carlo & local AI → Complete**. The browser test used 2,000 paired draws per plan. The first 24 cases per plan were retained for full timelines and scoring. The reported on-time percentages use all draws.

| Saved plan | Finish | Staff-minutes | At or before 08:45 |
|---|---|---|---|
| Current plan | 08:37 | 96 | 1,424 / 2,000 |
| Alternative 1 | 08:31 | 130 | 2,000 / 2,000 |

The local model suggested Alternative 1 in this run. It saved six minutes for 34 additional staff-minutes. Model score ranges overlapped. Inspect **Method, assumptions and AI scores** before deciding. A model may abstain on other inputs. Never treat the estimated success rate as an approval.

## 5. Inspect the calculated plan

1. Stay signed in as planner. Open a successful run and select **Plan timeline**. Pause at a handover and inspect the activity, timing and projected status. If a matching run is available, switch plans and verify that the exercise clock stays at the same instant.
2. Under **Choose a sample for 3D replay**, select an available delayed case. Confirm the sample and plan match the selected timeline. Return to the saved results. No interactive battle should interrupt this step.

## 6. Compare and approve

1. As planner choose **Compare matching plans**. Check both saved runs and set the reference to **Current plan v1**. Name the comparison `Pier Watch 08:45 handover`. Select **Save comparison** and verify the two finish bars. **Sign out**.
2. Sign in as the decision owner. Open the same exercise code, then **Compare results → Pier Watch 08:45 handover → Choose plan**. Check the evidence and select **Alternative 1 v1** if the results support it. Use these example entries only if they match your training run.

| Field | Recorded example |
|---|---|
| Rationale | Alternative 1 saves six minutes and allows the delayed inspection to finish before 08:45 within the staff budget. |
| Outstanding assumptions | Five staff remain available for each activity. |
| Reconsideration condition | Review if staffing drops below five or the rain delay exceeds 12 minutes. |

3. Click **Review decision**. Verify the selected plan, deadline, effort and reason in the confirmation dialog. Only the authorised owner should select **Record decision**. Verify the approval in **Decision review**, then **Sign out**. Approval alone does not start execution.

## 7. Execute and review

1. Sign in again as planner, open the same exercise and go to **Site picture**. With **4×** and story pauses enabled, click **Resume** once. At **08:10** check **Decision review** for the active attempt. When Batch 2 is confirmed, leave the feed paused and check **Prepared updates**. You do not need to press Resume a second time.
   - If you reached **08:10 before approval**, keep the feed paused. In **Prepared updates**, follow **Compare results**. Sign out as planner, sign in as decision owner and complete the approval above. Sign out and return as planner. When the update says **Ready for execution**, select **Resume** once, then **Pause** when it appears. Wait for confirmation. Check the active execution before applying reports. Never reset to recover from an early resume.
2. Return to **Site picture → Prepared updates → Apply update 2**. Check the exercise code and four synthetic reports. Confirm **Apply update 2** once. Open **Decision review**. The original baseline should still show 08:05.
   - With the **current approved decision** selected, choose **Play 3D battle**. Only the assigned planner with permission to run simulations sees this action. Turn on **Enable battle sound** if wanted. Use **Watch patrol** for a close-up when a land scene has a patrol exchange.
   - Watch phase 1. In phases 2, 3 and 4 try **Escort**, **Refit** and **Surge** respectively when available. Each card explains its effect. Check the move shown on resuming, the score, and the summary at the end. A disabled move has no effect in the current situation.
   - Select **Finish battle**. Check the same decision and the recorded finish. The game cannot update either. The older video's 17–13 result belongs to a different set of moves. **Sign out**.
3. Sign in as reviewer. Open the same exercise and **Decision review**. In this run the approved finish was 08:31. The recorded finish was 08:49, 18 minutes later and four minutes past the checkpoint. Recorded effort was 105 staff-minutes. Open **Report · 08:50**, close it and use **Latest evidence**, **Previous event** and **Next event** to inspect when the result became known.
4. Click **Add review note**. For the example use `The handover finished at 08:49, four minutes after the checkpoint. Verify staff availability at both piers before the next handover.` Save, reload and verify the note remains. Choose **Generate report** and check the approval, three activity records and lesson. Close the report and **Sign out**.
5. For the read-only check, sign in as viewer. Verify the note is readable and that approval, feed start and review editing are unavailable. **Sign out**. As auditor, search audit history for action `dt.decision.recorded`, inspect the owner and exercise scope, then **Sign out**.

This is a synthetic software exercise. The recording used Chrome in a disposable database. Local exercise IDs and outcomes may differ. A successful run provides no independent model or production release approval.
