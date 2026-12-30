# Winter Stores · Chrome walkthrough and verification

29 December 2026 · Waves 6 and 7 · #107, #119, #120, #121, #122, #123 and #124

This page records the first rehearsal. The [defence catalogue recording](defence-catalogue.md) repeats the workflow with a new exercise, Case 20, updated 3D scenes and a corrected evidence slider.

## What this demonstrates

Can a team hand over winter equipment before 09:00 if heavy rain delays an inspection? Winter Stores uses three fictional depots, two service teams, four trucks and limited supplies. The staff ceiling is ten. Each task uses a smaller crew. No live equipment, sensor or military data feed is connected.

The narrated film runs for 4 minutes 11.68 seconds. The application was operated in Google Chrome using the normal screens and separate accounts. The recording uses an isolated exercise database, the local model, real background workers and synthetic reports. Waiting periods and account switches are shortened. The objective editor was recorded again after a wrapping correction, using the same description and a fresh local draft. A model can propose different wording on a second pass. All results from the saved baseline through the final report refer to one exercise and one pair of plans. No approval was entered into the user's working database.

## Follow the exercise

| Film time | Role and action | What to check |
|---|---|---|
| 00:00 | Administrator · Sign in, open Scenario management and select **Create Exercise with AI**. Choose the offline Qwen model. | Enter the brief below. Review each field. A generated draft is editable and has no participants until it is confirmed and saved. |
| 00:28 | Administrator · Name the exercise **Winter Stores · Three Depot Handover** and review the three activities, guidance and events. | Use a 60-minute deadline, a 10-minute inspection delay and a limit of 10 concurrent staff. Review the proposed 180 staff-minutes and the assignments. Confirm and save once. Assigned users sign in again. |
| 00:54 | Planner · Open Exercises from the dashboard. Search for Winter Stores, filter by Logistics, read **How to run** and open the digital twin. | The directory, instructions and workspace agree on the approved brief. Inspect a depot on the 3D map and open the site picture. |
| 01:21 | Planner · Start the feed with story pauses enabled. At 08:05 capture the baseline, generate alternatives and choose two staffing plans. | Five reports arrived. The baseline held 11 records with no evidence gaps. Five new alternatives appeared alongside Current plan and Additional staff. Keep the same inputs for both runs. |
| 01:42 | Planner · Run Current plan, then Additional staff. Wait for automatic analysis. | The first two comparable completed projections start the study. Inspect the local explanation, trial counts, effort and delay assumptions below. |
| 02:12 | Planner · Select the delayed sample, play in 3D, pause and switch plans. | Case 8 added eight minutes to activity 2. The case and 08:24:27 clock stayed fixed across the switch. Playback reached three completed activities. Reset returned to 08:05 at 1×. |
| 02:43 | Planner and decision owner · Save a comparison with Current plan as the reference. The owner opens that comparison separately. | The planner has no decision form. The demo owner records Additional staff, the supporting run, rationale, assumption and when to reconsider. The exercise stays paused. |
| 03:14 | Planner · Resume the feed, review the prepared update at 08:10 and apply it once. | Four synthetic field reports advanced the evidence cutoff to 08:45. The queue showed zero remaining. The approved projection stayed unchanged. |
| 03:27 | Reviewer · Open Decision review, inspect the completed attempt and switch between evidence at approval and latest evidence. | Compare the 08:05 and 08:45 views. Generate the report, close it, save a lesson, reload and generate it again. The lesson, decision, comparison, primary run and three activity source references persisted. |

### Example brief

> Create a fictional Army logistics readiness exercise at three supply depots with two service teams, four trucks and limited supplies. Prepare a handover of winter equipment within 60 minutes. Heavy rain delays a vehicle inspection by 10 minutes. Compare supply readiness and staffing.

## Results observed

| Measure | Current plan | Additional staff |
|---|---:|---:|
| Base projected finish | 08:45 | 08:39 |
| Base projected effort | 80 staff-minutes | 102 staff-minutes |
| Cases meeting the objective | 2,000 of 2,000 | 2,000 of 2,000 |
| Median effort across sampled delays | 90 staff-minutes | 117 staff-minutes |
| Fully replayed and scored cases | 24 | 24 |

The two schedules used the same 2,000 draws from a uniform integer delay of zero to ten minutes on the inspection. The first 24 per plan also generated full timelines and local model scores. The AI favoured the six-minute buffer. The frequency table broke the tie on lower median effort. The two rankings answer different questions. Neither ranking guarantees real performance or grants approval.

The approved plan projected 08:39 and 102 staff-minutes. Synthetic observations showed 08:44 and 82 staff-minutes. The team finished five minutes later than projected and 16 minutes before the deadline. The reviewer recorded the six-minute delay to activity 2 and recommended an earlier stock check. The run, a sampled delay and recorded exercise outcomes remain distinct.

## Changes and checks

- **Authoring and discovery** · The directory and journey use the saved generation's digest-checked brief. An unavailable or mismatched brief is reported explicitly. The management list omits participant brief data. Long objectives wrap in the editor. The language adapter distinguishes deadlines from delay phrases and screens generated fragments before publication.
- **Resource limits** · Newly compiled creator packages at 1.2.0 use the largest crew on a sequential task multiplied by the exercise duration. Three people for 60 minutes gives 180 staff-minutes. The 10-person concurrency ceiling is separate. The validation preview returns the budget before publication. Existing package limits and saved results are preserved.
- **Automatic study** · The saved delay and the new policy identifier participate in the study key. A damaged brief blocks automatic sampling. Standard exercises retain their existing policy and older studies remain separately identifiable.
- **History** · The business-record regression reopens both stores after a linked record changes and a conflicting report arrives. It checks duplicates, the dispute, prior approval and audit rows, saved baseline and result digests, comparisons and foreign keys. This is separate from the prepared reports in the film.
- **Verification boundary** · The recorded four-role Chrome run reported no page exceptions or failed HTTP responses. Earlier development checks passed 105 focused backend cases, 553 Angular cases and two offline equipment and air journeys. Those totals predate the final editor and language adjustments. The final production build was checked in Chrome with a newly generated draft, an edited objective through confirmation, and the existing saved comparison. The additional preview was discarded.
- **Working installation** · After the authorised backend restart, both SQLite stores passed integrity and foreign-key checks. The counts of users, scopes, exercise generations, baselines, runs and decisions were unchanged. The service reported 129 routes, schema `v24_analysis`, a running worker and an active feed. The existing Winter Stores comparison reopened with a planner account on port 8765.
- **Remaining checks** · These results cover synthetic training on one host. Independent historical AI evaluation, security approval, release hardware, target workload verification and the full compatibility and human acceptance gates remain separate. The optional external provider was not called in this walkthrough.

The narrated and captioned MP4 files are delivered locally. Credentials, working database contents, raw recordings and audio source files are excluded from version control.
