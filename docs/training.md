# Cloud Field and Blue Quay · local rehearsal guide

These are fictional training environments with synthetic evidence. All geometry, clips, tracks, atmosphere and UI diagrams are local. The airfield and harbour use the same metre-grid player as Glass Yard. They have separate exercise IDs, generation histories, clocks, approvals and reports. Illustrations, gestures and movements do not change availability, generate observations, control equipment or approve a decision.

## Setup and controls

Install the training examples during isolated demo provisioning. The programmatic setup entry is `aimi.dt.packages.seed_examples(path, include_training=True)` before the initial user assignments. A deployment can also import the two version 1.0.0 packages from `fixtures/EX-AIR-01` and `fixtures/EX-PORT-01` with the usual authenticated package flow. Open Training areas from the assigned exercise. Review asset rights and release limitations below before using any content outside the local trial.

Use **Live** for the confirmed snapshot and report drawer. **Track replay** reconstructs known positions from receipt time, so an earlier seek cannot reveal an unreceived fix. **Scripted** is an independent, read-only 90-second tour. At 1× the visual cursor corresponds to 30 exercise seconds per second. The feed is separate. A scripted cue is an illustration even when a similar recorded event exists. Return to Live or Review to check a source. Closing the player does not rewind the exercise. Changing area preserves the generation-specific bookmark and checks access again.

Select a record in the list, focus or follow it, or use the linked marker. Fit area returns to overview. The overhead and orbit, pan and zoom buttons have standard keyboard operation. The canvas also accepts arrows, Home, F, plus/equal and minus. Playback includes play, pause, scrub, previous/next cue, reset and independent speed. Reduced motion uses captioned cue poses and a static atmosphere. A missing WebGL context preserves the linked marker/list view. Losing scope clears protected data.

Lighting supports Daylight, Dusk and Night. Each combines with Clear, Overcast, Light rain or Mist. Fog, sky, lighting, material roughness, wind, contact shadows, surface highlights and local rain samples derive from the same presentation state. A seek regenerates the samples. No textures or network weather are required. The Low preset limits detailed characters and vehicles with named proxies. Reduced graphics settings simplify water and effects before removing individual detail.

## Cloud Field · EX-AIR-01 · seed 16

If graphics stop during the optional return, choose **Retry in Low detail**. The player checks the active exercise and scene version again. On the same version it rebuilds the extension, restores the selected actor, speed, lighting, weather and cursor, and stays paused. Press **Play** to continue. Removing the optional return restores the 90-second limit. A different generation must be selected again.

The fictional site opens at 14:00 UTC on 25 December 2026. It contains two training jets, one transport, two helicopters, a fixed-wing survey model and two quadcopters. Three pilots board, two marshals signal, two technicians inspect or load, and one operator works at a console. The second jet and second quadcopter remain available for inspection. The apron, runway, two taxiways, two hangars, two helipads, weather station, control tower, cart and drone pad use named local start points.

| Tour cursor | Inspect |
| --- | --- |
| 0–15 s | Pilots approach, board and attach at cockpit anchors. The transport ramp lowers. |
| 15–35 s | Jet 1 taxis and climbs. The two helicopters start separately. Survey aircraft leave the drone pad. |
| 35–60 s | Survey annotation cue at 43 s. Inspect the first helicopter returning, technicians finishing and the ramp closing. |
| 60–90 s | Jet 1 lands and parks. The transport leaves on its own segment. Review the post separately in Live. |
| Optional 90–130 s | Toggle Include transport return in Scripted mode. The transport and its pilot return to the stand. The normal 90-second tour and recorded history are unchanged. |

The two observation posts, three ground sensors, rotating and fixed panels, two communications towers, ground dish and two existing operator consoles are synthetic display items. Select **Equipment status only** to inspect the cabinet. The interrupted indication starts at exercise 14:06 and returns at 14:08 through the status feed. A separate survey annotation and satellite illustration are linked to the 14:21:30 receipt. Select Survey annotation after that receipt in Live and open the original imagery reports. Cosmetic antenna motion and the illustration supply no observation or coverage.

### Decision rehearsal for the reporting gap

1. Use a planner in a fresh generation. Keep the feed pause points enabled. The named station is POST-01. At 14:00 it has a known-available observation with a five-minute interval. At 14:05 its age equals the interval and it is Current. At 14:06 it becomes Stale.
2. Continue to 14:07. Capture a sealed baseline without an assumption. Run Reporting check with the packaged objective and a 14:30 horizon. No current availability can support the two-minute step. Completion stays empty.
3. Resume to 14:08. The delayed observation was made at 14:06 and is now two minutes old. Capture a new baseline and rerun the same plan and horizon. It completes at 14:10. Reopen the earlier run and review 14:07. The late observation cannot repair the old result.
4. Confirm that the Blue Quay clock is still 11:00. The scripted tour is unnecessary for this workflow.

## Blue Quay · EX-PORT-01 · seed 17

The harbour starts at 11:00 UTC on 25 December 2026. It contains six harbour vessels, an offshore carrier with its own parked aircraft, and a submarine. The cast comprises four deck crew, two dock workers, one officer and one dispatcher. The local coast, breakwater, road, islands, two piers, dry dock, crane, warehouse, office, base, lighthouse, coastal observation station and four buoys remain selectable or visible as scene context.

| Tour cursor | Inspect |
| --- | --- |
| 0–15 s | Support ship approaches, offshore carrier passes, deck crew follow their parent frames. |
| 15–35 s | Patrol boats depart. Tug meets the support ship. Submarine descends. |
| 35–60 s | Support ship moors at 38 s. Boarding takes place while stationary. Select Locate submarine and seek to 44 s for 9 m depth or 56 s for the surface. The sling takes the box at 50 s. |
| 60–90 s | Crane lowers the box onto the pier at 71 s and releases. Inspect the dispatcher and open Live to check confirmed service. |

### Human approval and recorded service

1. Start in a fresh generation at 11:00 with BERTH-01 available. Capture one sealed baseline. Run both packaged options against that same baseline, the single SERVICE objective and 11:45 horizon. The deadline is 11:25, capacity four staff and the effort cap 90 staff-minutes.
2. Compare the three-person and four-person projections. Three staff for 28 minutes finish at 11:28 with 84 staff-minutes, three minutes late. Four for 20 finish at 11:20 with 80, five minutes early.
3. A separate decision owner reviews both and explicitly approves the four-person projection as primary. Supply a rationale and reconsideration condition. Starting the prepared execution against the other service shape is rejected. No automatic approval is created by installation or playback.
4. Resume the feed from 11:00. The scenario binds this attempt to the saved primary run. The staff-register completion report arrives at 11:22. Its matching immutable outcome records 88 staff-minutes, three minutes remaining, an additional two minutes and eight staff-minutes over the approved projection. The three-person row remains projected.
5. Open Review and inspect the activity, approved version, original report and receipt. In Live, the board requires both a receipt for the berth and an outcome for that same activity, entity, report and instant. Absence or conflict cannot produce a confirmed message. The scripted tour never certifies service.

## Content evidence and limits

Run `backend/.venv/Scripts/python.exe tools/training_build.py` from the repository root to reproduce the original JSON geometry and tracks. The builder prints canonical revision hashes for independent comparison with `backend/aimi/dt/training/__init__.py`. The importer verifies the manifest file set, the complete canonical content, the synthetic origin and all references. A newly generated manifest alone cannot introduce a modified exercise under the reviewed identity. A new revision requires deliberate review and an explicit registry update.

| Static check | Cloud Field | Blue Quay |
| --- | ---: | ---: |
| Model families | 25 | 22 |
| Placements including terrain | 42 | 34 |
| Registered subjects | 41 | 33 |
| Base authored states | 116 | 87 |
| Follow-up reports | 327 | 366 |
| Authored mesh triangles, near | 9,264 | 6,824 |
| Authored mesh triangles, medium | 9,156 | 6,728 |
| Authored mesh triangles, far | 9,036 | 6,152 |

These are static primitive estimates. Rendered counts vary with articulated limbs, markers, water, camera and effects. They do not establish reference-device FPS, residency, visual fidelity or thermal performance. Use the in-app graphics statistics for actual frames. The local geometry and stylized effects are trial content with approval pending. No external artist, legal, hardware or first-observer sign-off is claimed.

Run `python -m pytest tests/test_training.py` in the configured backend for end-to-end decision rehearsals, geometry receipts, continuity and negative package tests. They use temporary databases and independent authenticated role sessions. The browser cases are `npx playwright test training.spec.ts` on the built local frontend. Hold release for independent visual/contact review, asset rights, real presentation observations and target hardware acceptance.
