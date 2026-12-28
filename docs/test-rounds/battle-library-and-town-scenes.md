# Battle library and town scenes

Developer checks on Windows using local Google Chrome and synthetic exercises.
See the [scene guide](../scene-guide.md) for the controls.

## Reproduce the visual checks

1. Open **3D Combat** as a planner. In **Practice scenarios**, switch between Land, Sea and Air. Each group has eight cards. Check the preview, duration, objective, lighting and team sizes. Open and close **Quick guide**.
2. Open **Iron bridge** and pause at 00:13. In **Director**, check that the buildings frame the outer edges of the crossing. Select **Next exchange** and watch the effect cross the open lanes. **Follow** should look along a road. **Overhead** should show both sides of the river.
3. Check **Station square** in the same views. A paved crossing joins the streets. Check **Last outpost** and **Runway echo** for buildings near the flight paths. On a phone, open the blueprint to check unit identities and return to the scene.
4. In **Dust ridge**, compare the overhead view at 00:14 and 00:17. A2 and A4 hold their positions while the helicopters A5 and R5 move independently. Seek back to 00:14 to confirm the positions repeat.
5. Choose **Six-turn practice**. Inspect all six labelled vehicles in Valley and Overhead. Use the suggestion, pause and replay a turn, then review a previous turn and return to the current score. Restart clears the local game.
6. Choose a saved projection. Its activity times appear above the cards, which now show **Replay** instead of a practice duration. Return to practice with **Back to battles**. No practice choice should write to the exercise.
7. Click **Simulations** from practice and again from a saved replay. Verify that both links open **Simulation runs** for the selected exercise and generation. Use browser Back to restore the previous source. **Open simulation result** must open only the selected run.
8. Open **Digital twin**. In **03 Simulate and compare**, select another result. Check the plan, baseline and four metrics, open the full result and go back. The selected run and metrics should agree with the full result. Choose **Follow latest run** and verify the selection changes back. In **04 Decide, execute and review**, check the decision status separately from the AI and comparison actions.
9. In **01 Exercise data**, compare the times, settings and update count with the exercise status response. Compare the area, record types and freshness with the area summary. Open **View feed controls** and return without starting the feed. Switch to a read-only exercise and check that the package changes and **View feed details** replaces the controls link.
10. Open **Compare results**. From **All runs**, use Tab and Enter to open a saved comparison. Return to the list and check **Include runs**. Search by run ID, select multiple runs and toggle **Selected only**. Close with **Done** or Escape, select a reference and remove it from the list. The reference should clear, while other checked runs remain. Resize the window with the dropdown open. Use only a disposable exercise for the save step.

## Evidence and scope

The Chrome checks used widths of 320, 390, 768, 1024, 1280, 1366, 1536 and 1920 CSS pixels. The gallery, source controls and command panel fit without horizontal overflow. The checks included the WebGL and simplified rendering paths. The previews are captured frames from the local 3D renderer.

The River crossing planner session showed 139 simulation runs at the time of testing. The desktop and mobile links kept the exercise and generation. Browser Back restored practice or the selected saved replay. The simulation and decision cards fit at the same eight widths. One immediate Back check timed out waiting for the selected run. Repeating that navigation with request timing enabled restored the selection. A separate check on the served build waited for the full result, returned to the selected run, followed the latest run and opened the correct exercise history via the 3D scene picker.

The River crossing data check showed six current records for Willow River banks. The paused feed had sent zero updates. Exercise time was 07:00:00, the last report was at 06:59:00, speed was 2× and pause points were on. Both the feed and separate business records links opened in that exercise. These observations describe the local dataset. Other exercises and feed states should display their own values.

The saved comparison titles measured 16 CSS pixels in Chrome. Keyboard focus retained a visible outline. Checks on comparison list and detail, Digital twin, simulation runs, exercises and dashboard found no visible link underlines. With 139 runs in the planner session, four selections survived filtering by ID. The picker supported keyboard navigation, outside click, Escape, clearing and reference removal. Selecting 100 disabled further choices until one was removed. The open panel fit the eight widths above and a 640 × 360 viewport. After a fix for the panel width, shrinking an open dropdown from desktop to 390 pixels also passed.

The automated accessibility check identified a label mismatch on the empty picker. The total is now next to the field label and is announced as descriptive text. The planner, manager and auditor tests in `workspace-layout.spec.ts` then passed, including link styles, layout checks and the automated axe checks. The Lean workflow in `planning.spec.ts` also checks the open dropdown at phone width. These checks cover the tested pages and states in Chrome. They do not replace manual assistive technology testing.

In the isolated North Hall planning workflow, the planner selected another run, opened its full result, returned and checked the four metrics. The owner approved Lean. After execution the reviewer could see the decision, and the twin displayed a projected 09:55 finish and 75 staff-minutes beside the recorded 09:59 finish and 83 staff-minutes. No live decisions or exercises were modified for this test.

An additional geometry check ran variations 1 through 1,000 for each of Iron bridge, Station square, Last outpost and Runway echo. It sampled active models every quarter second, using 8.5 scene units of clearance for aircraft and 6.6 for ground models. It checked eleven points per exchange and sampled the director view in the two towns at aspect ratios 2.33, 1.78 and 0.78.

| Check | Samples | Violations |
| --- | ---: | ---: |
| Active model positions against building bounds | 10,470,967 | 0 |
| Exchanges intersecting building bounds | 107,786 | 0 |
| Town director sightlines blocked by buildings | 481,167 | 0 |

The repeatable regression cases are in `street-layout.spec.ts`, `movement.spec.ts`, `meadow.spec.ts` and the Chrome suites for combat, gallery sources, library guidance and scene sampling. The geometry counts above come from the larger local sweep. They cover sampled instants and camera positions. They do not certify arbitrary manual camera positions or real-world behaviour.
