# Defence training catalogue and Chrome rehearsal

29 December 2026 · Waves 6 and 7 · #107, #121, #122, #124

## What changed on the demonstration machine

The working installation on port 8765 has **16 active synthetic defence exercises**. The [15 supplied packages](defence-training.md) cover land, air, maritime, logistics, equipment readiness and joint coordination. Winter Stores is the existing AI-authored exercise. The sixteenth exercise and its saved comparison stayed in place.

With the feed paused and the stack stopped, the administrator upgrade retained a recovery archive, replaced 12 older packages and installed Cloud Field, Blue Quay and Lantern Basin. A second dry run found the supplied catalogue current. Existing grants were preserved. The planner and owner received scoped assignments for the three additions. The viewer could see all 16 titles. The auditor opened Audit history. Earlier generations remain available for evidence and recovery under their original identities.

The main store retained 30 generations, 13 baselines and 1,675 run rows, including the three added examples. Both SQLite stores returned `ok` on quick check and no foreign key violations. No rehearsal approval was entered in the working store.

## Visual review

The exercise cards use local training renders. North Hall and Lantern Basin use representative illustrations as specified in the [asset credits](../../frontend/public/exercise-photos/credits.txt). The records and clock supply the evidence. Illustrations supply the scenery.

- Inspected the 16 installed scenes or maps in Chrome. Checked the garrison, fenced service areas, hangars, naval facilities, workshops, personnel and transports. The North Hall map identifies records sharing one position. It does not invent extra locations to separate those records.
- Checked selected vehicle labels, camera angles, zoom, marker visibility and the six-turn valley view. Sampled Iron bridge, Station square, Last outpost, Runway echo and Carrier strait. Fictional practice and the Lantern Basin story remain separate from saved schedule playback.
- Replaced four practice covers and the exercise and fallback previews. The service park, checkpoint and berth scenery leave room for the selectable models. The automated geometry checks cover shared shapes and three reserved footprints.

## Repeat the narrated walkthrough

The second recording is **Digital-Twin-Defence-Narrated.mp4**, 4 minutes 11.68 seconds, with English speech, captions and eight chapters. It uses the production interface on an isolated local store with real workers, a local language model and fictional reports. Waiting and account changes are shortened. The video and account material stay local.

1. **Administrator.** Open Scenario management and Create Exercise with AI. Use the [Winter Stores description](winter-stores.md#example-brief) with offline Qwen. Read and edit the draft. Confirm three training depots, two service teams, four trucks, limited supplies, a 60-minute goal, ten staff and a ten-minute inspection delay. Check assignments before saving.
2. **Planner.** Open the exercise from the dashboard. Inspect the 3D sites, launch the feed with story pauses and capture the 08:05 baseline after five reports. This run had 11 records and no evidence gaps. Generate alternatives, then run Current plan and Additional staff against that same baseline.
3. **Analysis.** Both plans met the objective in 2,000 of 2,000 paired trials with a uniform inspection delay between zero and ten minutes. Median effort was 90 and 117 staff-minutes respectively. Only 24 cases per plan carried full replay timelines. The scheduling model favoured the earlier finish. The frequency comparison favoured lower effort. Neither action approved a plan.
4. **Playback.** Open a replayable delay and switch plans while paused. In this recording Case 20 added eight minutes. The clock stayed at 08:33:41 across the switch. The projected view reached three completed tasks. Reset restored 08:05 at normal speed. Movement illustrates the calculated work intervals. These calculations do not predict combat outcomes.
5. **Decision owner.** Open the saved comparison in a separate account. Current plan projected 08:45 at 80 staff-minutes. Additional staff projected 08:39 at 102. The rehearsal owner chose the earlier finish and recorded a reason and reconsideration condition.
6. **Planner and reviewer.** Resume to the 08:10 pause, apply the next four reports once and compare approval evidence at 08:05 with latest evidence at 08:45. The reported finish was 08:44 at 82 staff-minutes, five minutes later than the approved projection and 16 minutes before the deadline. Save a lesson, reload and regenerate the after-action report. All three activity references persisted.

The review slider previously advanced to the latest evidence while the heading still showed approval. It now includes the approval time when the earliest observation is later. Both positions were checked after reload. The decision and report also avoid duplicating the reconsideration prompt.

## Creator and release checks

A separate Navy maintenance prompt requested two training piers, three inspection teams, five service boats, limited spare parts, a 90-minute deadline and a 12-minute rain delay. The first draft incorrectly proposed ample supplies. Binding the explicit spare-parts level fixed that error. A resource count copied into a place name now triggers validation. The final draft listed two numbered training piers and retained all five numeric constraints and the supply level.

Regenerating activities changed only that section. The small model still produced an incomplete preparation label. The reviewer edited the preparation and inspection wording and clarified the weather before confirming the preview. The exercise was left unsaved on port 8765. Mixed civilian requests and a shopping mall added to an event were blocked. Restoring the training event allowed validation. Generated names, wording and feasibility still need human review.

The frontend unit suite passed 567 tests in 80 files. Its simulated DOM emitted a canvas warning, so the visual checks used real Chrome. The creator language, package and route suites passed 85 tests. Frontend lint, production build, TypeScript specification checks and changed Python lint passed. After restart the runtime verifier reported schema `v24_analysis`, 129 routes, a running worker and a paused feed. Two earlier Windows CI jobs reached their 40-minute limit. The workflow now allows 65 minutes with the same checks.

This rehearsal covers one host and a sampled set of practice scenes. It does not certify hardware acceleration, release load, browser compatibility, independent AI or security review, or human acceptance. The optional external provider was not used. The host preflight flagged the core count, memory and WebGL 2 verification for presentation review.
