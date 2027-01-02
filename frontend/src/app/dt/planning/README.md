# Planning and reviewing North Hall

Use the exercise views inside an open, assigned exercise. Exercise times use UTC and a 24-hour clock. Wall times show when someone performed an action. Stay on the same generation throughout a rehearsal. Resetting the exercise replaces that generation and invalidates its old deep links.

## Planner

1. Open Site picture. At 09:00 the availability totals are 7 available, 0 limited, 2 unavailable and 1 unknown. Start the feed with pause points on. At the 09:24 pause, TF-02 has conflicting reports. Check both the observation and receipt times. Select TF-02 and record the availability assumption Known Available with the reason “Limitation affects the car park only”. The recorded condition stays limited. Resume to 09:30.
2. Under Baselines choose Capture baseline. Enter **Restricted 09:30**, leave the TF-02 assumption unchecked, review the exclusions, then save. Capture **Readiness 09:30** with that assumption checked. Inspect each snapshot to compare recorded and effective values. Open a field for its report and the included or excluded assumption IDs. Capture again with a different name if fresh evidence is needed. A saved snapshot never updates.
3. Under Plan options select Readiness, the readiness objective, 10:00 deadline, 60-minute horizon, nine staff and 2.5 staff-hours. Generate options. A one-hour budget instead gives a shortfall. Revise the limit and try again. An inconclusive search has not proved whether the limits are achievable.
   - In **Saved options**, plans with a projection show the finish and total effort. Differences use the saved reference version. Other plans show the range of durations and staffing for individual activities. A mode-dependent duration remains labelled as such.
   - Open **Details** on one or more rows to review activities, prerequisites, changes, assumptions and generation evidence. Use **Frozen baseline** to see the source snapshot when present. **Inspect** opens version history. **Evaluate** opens simulation setup for that version if you have permission to run it.
4. To revise an option, inspect it. Choose the permitted staffing mode for each activity, enter predecessor codes separated by commas and optionally set an earliest exercise time. Explain the change, then save a new version. Correct missing prerequisites and cycles at the indicated rows. If another planner edited first, inspect the latest version before keeping your edits or reloading. Version links let you evaluate an earlier plan without overwriting it.
5. Under Runs choose the exact option version, baseline and objective. Recheck the selected baseline and limits before Run projection. Keep the horizon at 60 minutes. The Run history and result page show actual worker status. A failed or incomplete run is not a successful finish. Repeat frozen inputs reuses the saved inputs and creates a separate job. If a pinned engine is missing, ask the operator to restore that installed version.
6. Submit Current plan on Restricted, then Current plan, Fast and Lean on Readiness. Only the last three share the same evidence. In Comparisons, select these three, choose Current plan as reference, name the comparison and save. Rows with different inputs remain unranked. Inspect the condition differences before interpreting a comparison.

| Readiness plan | Projected finish | Deadline margin | Staff-minutes |
| --- | --- | --- | --- |
| Current plan | 10:15 | 15 minutes late | 75 |
| Fast | 09:50 | 10 minutes early | 120 |
| Lean | 09:55 | 5 minutes early | 75 |

Restricted blocks inspection. The difference between Fast and Lean is five minutes for 45 additional staff-minutes.

### Recovering from a planning error

- A duplicate baseline name returns focus to the name field. The selected assumptions remain checked. Choose a unique name and review the snapshot again before saving.
- A missing predecessor or cycle returns focus to an affected row. Check the activity code and prerequisites in all highlighted rows. Saving after a competing edit requires reviewing the current version. **Keep edits on latest version** retains your draft and focuses the reason for the change. **Discard edits and reload** replaces the draft with the latest saved plan.
- Dismissing the reference requires confirmation. The warning explains that new alternatives will have no reference for calculating differences. Set another saved option as the reference to resume comparisons. Existing approvals, plan versions and run results remain available.
- **Rehearse this version** opens analysis from the selected plan version or a saved projection. Check the baseline, objective and horizon before choosing a prepared event. An earlier version remains distinct from the latest edit. A rehearsal leaves recorded outcomes unchanged.
- **Never started** means no work began. **Incomplete** means the activity began and did not finish before the horizon. Neither supplies a completion time. A worker failure shows the retry action only when the installed engine supports it. After a lost connection, use **Refresh result** to check the saved state before requesting another run.

## Replay

From a completed result or comparison choose **Play in 3D**. Press Play or move the replay slider. At 1×, one wall second advances one exercise minute. Previous event and Next event move to saved boundaries. On a comparison, set the time to 09:50 and switch from Fast to Lean. Fast has finished and Lean has five minutes of reporting left. Switching keeps the clock fixed.

Focus the replay slider and use the arrow keys to move one exercise second at a time. Home and End reach the exact start and horizon. A replay heading identifies a prepared event time or a sampled duration when stored. Expand **Projection evidence** for the original case or injection ID.

Timing comes only from the saved projection. Station models and paths are illustrative. A missing binding remains listed. If graphics fail, use the list, minimap and summary or retry in Low. Return to results or press Escape to return focus to the original action. Replay never advances the feed or records an outcome.

## Decision owner and planner

A separate decision owner opens the saved comparison. Select the exact completed Fast run as primary. Retain the other two valid runs as supporting evidence. Explain why the additional margin is worth the effort, list the TF-02 assumption, and enter “TF-02 becomes unavailable” as the reconsideration condition. Review the exercise, versions and evidence, then confirm. A stale draft requires reviewing the newer decision first. Revisions require a reason and preserve the prior approval.

If an approval is revised in another window, read the current approval, check the evidence, and choose **Use reviewed revision**. Focus moves to the revision reason and your proposed rationale stays in place. To verify the earlier record, open **Previous decision**, its primary projection, then the named baseline. Expand the availability field under TF-02 and open the source report to check the original observation and receipt times.

At 09:30 the planner starts the feed to pin the approved version. A change of decision cannot redirect an active attempt. After completion, open the current decision and enter a reason to request another attempt. Choose the specific attempt in Review. Do not combine observations from different executions.

## Reviewer

Open Review, select a decision revision and execution attempt, and compare the original projected result with the recorded result. Fast completes at 09:54 with 136 staff-minutes and six minutes remaining. In a separate fresh rehearsal, Lean completes at 09:59 with 83 staff-minutes and one minute remaining. Missing observations show no calculated variance. Use the activity’s source report to inspect the recorded evidence.

Show evidence at approval, step through receipts, or use the evidence slider. The known picture at 09:30 excludes the 09:26 observation until receipt at 09:40. Check again at 09:45 for conflict closure. Event type and time filters restrict the timeline and stepping. New observations do not move a manually selected instant. The original rationale and latest outcome summary remain available above the cursor.

Add a lesson to the decision or to a timeline event. A follow-up also needs an assigned owner and due date. Correct note creates a linked correction and keeps the earlier text. Return to picture restores the active exercise.

**View 3D simulation** replays the selected decision's saved plan. Before a decision exists, this opens the latest matching projection or a walkthrough of the exercise objective. Only **EX-LANTERN-01** offers the separate **Lantern Basin** stories and scorecard.

When a field is missing, the note dialog focuses it and keeps the other entries. If a previous owner is no longer assigned, select an available owner. Escape dismisses an unfinished note and keeps its draft in memory for that decision or event. **Cancel** discards it. Select a particular execution attempt before reloading if you need to remain on the same attempt while a new one starts.

## Offline operation and recovery

Open **Prepared updates** in the exercise status bar. Check the exercise, generation, package version, effective time, sequence, report count and validation before applying the next update. Pause the feed and let pending work finish first. Confirm the named target. If the response is interrupted, check the queue before retrying. Updates retain observation times, prior baselines and runs. Results and approval history remain available from the local installation after restarting and signing in.

Keyboard users can Tab between controls, use arrows on the sliders and selects, use Space to toggle evidence and press Enter to activate a focused action. A stale or inaccessible target must be reopened through the currently authorised exercise list. Drafts are held in memory and scoped to the authenticated identity and generation. They do not survive a full page reload or sign-out.
