# Snowy Valley · exercise creation and replay

29 December 2026 · #107, #119, #121, #122, #124, #125 · Waves 6–7

## Check a patrol in the battle library

From **3D Combat**, open **Land → Orchard line**. Choose **Cinema**, set playback to **0.5×** and select **Watch patrol**. The camera moves alongside the group. Pause and scrub back to check that the same moment gives the same shot. Drag to set your own angle or use **Exit cinema** to return to the standard view.

One blueprint marker represents a group of seven or eight figures in WebGL. The software renderer uses four or five to limit the work per frame.

1. In WebGL, watch a second figure step forward, fire mid-stride and step back while the others take cover. Longer exchanges can involve a third figure. Check that each flash starts at the moving prop and that the group stays behind the sandbags.
2. Scrub backwards and confirm that the same steps and gestures repeat. The caption shows **Firing** during the exchange. The blueprint, impact and score still follow one simulation event.
3. In **White valley**, use **Use single run** and return to the start. Select **R3** in **Follow unit**, then **Watch patrol**. Check the two gestures around 1.3 and 1.7 seconds at both 1× and 4×. With reduced motion enabled, the view pauses on the exchange without flashes.
4. In a guided battle, check that the approach plays within the chosen phase and the player still pauses for the next order. In a scene without a firing foot patrol, **Watch patrol** stays hidden.

Practice scenes and saved readiness projections have different timelines. A saved plan does not acquire fictional combat events when its 3D scenery changes.

## Check aircraft playback and library cards

Open **3D Combat → Air**. The eight scenes use different flight paths. Switch between **Standard** and **Extended** to check the durations, then return to **Standard**. The preview shows a frame from that setting. Team counts describe the starting formation.

1. Open **Glacier run** and select **Use single run** in the sampling panel. Choose **Cinema**, then **Watch descent**. Follow the smoke trail to the snow. After the impact, automatic playback returns to **Director** unless you take control of the camera.
2. Repeat with **Crimson horizon** for a water impact. Pause and drag the timeline back before the loss. The original aircraft should fly again with no leftover smoke. Move forward to check that the impact occurs in the same place.
3. Only an aircraft lost in the current practice trial has a descent. The score changes at the original loss, once. With reduced motion enabled, **Watch descent** pauses at contact without flashing effects. Saved plan projections stay separate.

In **Exercises**, check that assignments with and without a battle have aligned actions. Switch between **Cards** and **List**, filter by name and check that each link opens the selected exercise. Use **3D Combat** in the sidebar to open the practice library.

## Present the saved exercise

The recorded walkthrough shows the earlier navigation. In the current build, use the numbered button in the top header to see all eight steps and the saved selection. On the combat page it shows **5/8 Simulation**. Close the menu with **Escape** before starting playback.

Open the local sign-in page on port 8765. Use an assigned planner account. Select **Exercises**, search for **Snowy Valley**, open **How to run** and choose **Open digital twin**. On the presentation computer the existing exercise is **Snowy Valley · Army Winter Handover**. Its saved game is **Snowy Valley Dusk**. The same game may be labelled with a different exercise code on a different installation.

1. Open **3D Combat** in the sidebar with Snowy Valley selected. In **Practice scenarios**, select **Play exercise battle** next to the exercise title. Use **Play** if playback starts paused. Pause to review the teams and scoring. Use **Sound** to enable the local effects. Check that the venue's speakers are connected before the presentation.
2. Expand **Monte Carlo**. Use variation 1, the original choices, 1,000 trials and trial 25. Choose **Replay trial**. Use **Follow** to inspect one vehicle, **Cinema** for a larger view and **Director** for the exchanges. **Overhead** shows the relative positions. Use **Reset view** after zooming or dragging. The replay keeps its clock when the view changes.
3. A hit scores one point and disabling a piece scores three. This game adds three points for every Blue tank still active at the end. The final panel shows the trial and objective points. **Replay this run** repeats it. Changing the setup or choices can change the distribution. A newly generated game with different text may have a different seed.
4. Close the battle. Use the link carrying the exercise name to return to the workspace. Its readiness records are independent of the game. Practice effects are illustrative. Gameplay outcomes have no validity as real conflict predictions.
5. For a presentation using existing history, inspect the exercise feed before starting it. Use a new exercise or a disposable demonstration copy to rehearse an approval. Never reset a used exercise to reproduce this example.

## Create a new exercise

A permitted administrator opens **Scenario management → Create Exercise with AI → Use Army example**. The description alone requests a game. The same creator is available from the exercise directory where authorised.

> Create a fictional Army readiness drill at two training depots with two teams, four trucks and limited supplies. Hand over winter kits within 60 minutes. Snow delays inspection by 10 minutes. Add a 72-second 3D combat game in a snowy valley at dusk. Blue has two tanks and a rover. Red has a tank and two rovers. Award 3 points for each active Blue tank.

Keep the provider on the installed offline model. The model helps draft the scenario. The operator must check the language, geography, counts, time limits, resources, phase names and instructions. Correct text directly or regenerate a section. Suggested prose can still be imprecise. A description such as “Army maintenance handover without combat” follows the normal readiness-only flow.

For the filmed example the administrator reviewed and edited the generated draft before validation. Use Frost Army Depot and Pine Army Depot, eight concurrent staff, a 60-minute deadline and a 10-minute inspection delay. The activities cover preparing kits, inspecting kits and truck service tags, and recording the handover. The game uses White valley, Dusk, 72 seconds, and the chapters Valley entry, First exchange, Winter crossing and Final light. Blue has two tanks and one armoured car. Red has one tank and two armoured cars. The creator calls the armoured car a rover in the input vocabulary. Keep the listed team order. Review assignments from the training exercise, validate, confirm once, and ask each assigned person to sign in again.

## What was checked in Chrome

Chrome 159.0.8154.113 on Windows, 1440 × 810, regular user-interface interactions, production Angular assets, offline Qwen2.5 0.5B Instruct, local Python worker and a disposable SQLite exercise store. The rehearsal approval was made with a separate demonstration account. It does not constitute independent human acceptance. The presentation database was kept separate.

| Film | Role and action | Evidence |
|---|---|---|
| 00:00 | Administrator generates, edits, validates and saves | Both sections came from the request. Assignment confirmation preceded publication. |
| 00:49 | Planner signs in, searches and opens the workspace | The guide and direct game link matched the selected exercise. |
| 01:30 | Planner replays trial 25 | Blue won 814 of 1,000 trials, Red won 165, and 21 were draws. Trial 25 finished 22–12, including three objective points. The 4× replay gave the same score. The film shows the complete 1× run. |
| 02:53 | Planner returns to the depot map and starts the feed | The baseline at 08:05 contained 11 records and zero gaps. Five generated alternatives joined the two existing plans. |
| 03:16 | Planner runs both plans | Current plan finished at 08:41 using 72 staff-minutes. Additional staff finished at 08:37 using 96. The local model suggested Current plan. |
| 03:41 | Planner inspects automatic analysis | Each plan met the objective in 2,000 paired draws spanning 11 distinct delays. Median effort was 82 and 111 staff-minutes. 24 saved cases per plan had full replay and model scores. Case 8 added nine minutes to the inspection. Switching plans preserved the simulation clock. |
| 04:16 | Decision owner reviews and planner resumes | The demo owner preferred a four-minute margin at 24 extra staff-minutes. The planner applied four synthetic reports once. The queue was empty. |
| 04:41 | Reviewer inspects variance, saves a lesson and generates the report | Recorded finish 08:52, 15 minutes later and four staff-minutes over the projection. Final receipt at 08:53. The approval, both projections, source references and lesson persisted through reload. |

The 5 minute 16 second film shortens waiting times and holds selected screens for explanation. The separate 83-second clip contains the full game and its result. Sound effects come from the running player. English narration and selectable subtitles were added to the recordings. Raw footage, audio masters, account data and database files remain outside version control.

## Implementation and safeguards

- The creator generation route recognises explicit game requests and exclusions. A bounded local repair preserves valid draft fields and retries only incomplete sections. If the inference process returns an empty answer, a single retry changes batch boundaries within the same time budget. Diagnostics are discarded separately. A failed or incomplete draft cannot be published.
- The creator package stores only validated settings, two to five compatible pieces per side, a Blue bonus rule, four chapter titles and a 60–96 second duration. The model cannot provide asset paths, movement scripts, scores or executable rules. The exercise generation and server-side assignment checks still apply. Existing readiness-only packages keep their original representation.
- The local game worker derives a stable replay identity from the complete reviewed setup and variation. The 3D camera, terrain tracks, map, scoreboard and audio follow game time. Sound is off until enabled. Pause, seek, mute and closing the scene stop outstanding effects. Volume and sound choices are local to the open player.
- The planning worker evaluates readiness separately. Reported success frequencies describe only the assumptions sampled. No hardware, live sensors or military protocols were used. Independent AI and security validation, wider browser and hardware coverage and the performance release targets remain separate gates.

## Verification notes

The first authoring rehearsal exposed incomplete readiness text and repeated chapter names. The offline runner also returned an empty response for one repair prompt at the 128-token batch boundary. A controlled retry of the same prompt and seed with 120-token batches returned structured data. The installed build now preserves the model's answer while discarding its diagnostics separately. The local grammar separates site names and uses different phase vocabularies. The reviewer can still change every caption. Spot-check generated language even when validation succeeds.

- 583 Angular tests in 82 files passed. The production build, frontend lint, API contract checks and backend formatting checks passed. A DOM test environment emitted a canvas warning. The browser rehearsal used the actual 3D renderer.
- 277 backend tests passed across the authoring, projection, recommendation, analysis, execution, decision and playback suites. The final creator-focused rerun passed 182 tests, including checks for repeated or clipped text and incompatible quantities. These runs overlap.
- Additional installed-model checks covered a daylight reef game and an air exercise above a canyon. In Chrome, regenerating only the Navy game preserved every readiness field. A first air draft had words fused together by the small model. The local decoder now keeps the selected phase noun when a modifier is unrecognised. Repeating the air prompt produced four readable captions and passed validation. No extra drafts were published. User-written labels and previously saved games are unchanged.
- The successful rehearsal produced no page exceptions or HTTP errors in the monitored Chrome tabs. The production entry was `main-APJELDD5.js`. Runtime verification checked 129 routes, 916 served assets, schema `v24_analysis` and a running worker. A fresh planner sign-in, page reload and 4× replay on the presentation installation reproduced trial 25.
- Separate release inventory check · 6 of 136 registered items present, zero approved. The release inventory is distinct from the files served by this build. This host is below the recommended four physical cores and 16 GB of RAM. Hardware-accelerated WebGL 2 still needs verification on the presentation hardware. No release certification or external provider check is claimed.
