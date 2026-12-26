# Training scenes · model visibility and depth control

27 December 2026 IST · Local engineering review of [c9b78cf](https://github.com/pavanraghavakumar/Digital-Twin/commit/c9b78cf5993e6ef2bcff68dcf4ba882af8e007c9) and [be3ee17](https://github.com/pavanraghavakumar/Digital-Twin/commit/be3ee17bc1517b91179704c15bfbe2d8ed0e97e1). All scenes use packaged synthetic exercises. The [operator guide](../scene-guide.md) explains how to inspect a selection and return to the overview.

## What changed

Focus previously used a fixed distance from an actor's origin. The camera could cut off the transport's wing, the top of the crane and the carrier deck. It now frames all eight corners of the rotated model bounds in perspective, takes the actor's height into account and leaves space for the minimap. Follow uses the same centre. The narrower selection ring and translucent canopy make the seated pilot easier to see.

| Selected model | Before | After |
| --- | --- | --- |
| Carrier at 52 s | ![Carrier close-up before camera correction](screens/focus/before-CARRIER-52.png) | ![Full deck and aircraft clear of the minimap](screens/focus/after-CARRIER-52.png) |
| Crane at 52 s | ![Crane with the top cropped](screens/focus/before-CRANE-52.png) | ![Boom, sling and load visible together](screens/focus/after-CRANE-52.png) |
| Pilot at 52 s | ![Cockpit with the opaque covering](screens/focus/before-PILOT-2-52.png) | ![Pilot visible through the canopy](screens/focus/after-PILOT-2-52.png) |

In Blue Quay, focusing above a submerged hull exposed a second problem. Opaque water could hide the selected model even with **Depth cutaway** enabled. The surface now becomes translucent only when the selected submarine is visible and below water and the control is on. The control works while paused. The source position, time and published evidence remain unchanged.

| At 44 s · depth 9 m | At 56 s · surfaced |
| --- | --- |
| ![Hull through the local cutaway at nine metres](screens/focus/after-SUB-44.png) | ![Surfaced hull with opaque water](screens/focus/after-SUB-56.png) |

## Reproduce the 16 paired views

Use a disposable test store, the production bundle and the assigned training viewer. In a 1,440 × 900 Chrome viewport, open **Exercises**, follow **Training areas**, open the scene guide, then select the scripted tour and leave it paused at 1×. Seek to the listed second. Select the actor in the list and press **Focus**. For each overview press **Fit area**. For the final view of each scene choose **Low** and **Fit area** with the last actor still selected. The two capture runs waited eight animation frames before saving each 774 × 485 canvas image. There were no uncaught page errors or requests to external HTTP origins in the final two capture runs.

| Scene | Selection or command | Time | Inspect | Full-size captures |
| --- | --- | ---: | --- | --- |
| Cloud Field | Fit area | 52 s | Runway, apron and minimap | [Before](screens/focus/before-air-overview.png) · [After](screens/focus/after-air-overview.png) |
| Cloud Field | JET-01 | 27 s | Take-off roll, canopy and wings | [Before](screens/focus/before-JET-01-27.png) · [After](screens/focus/after-JET-01-27.png) |
| Cloud Field | PILOT-2 | 52 s | Occupied cockpit | [Before](screens/focus/before-PILOT-2-52.png) · [After](screens/focus/after-PILOT-2-52.png) |
| Cloud Field | LIFT | 65 s | Transport taxiing on the apron | [Before](screens/focus/before-LIFT-65.png) · [After](screens/focus/after-LIFT-65.png) |
| Cloud Field | UTILITY | 27 s | Helicopter in hover | [Before](screens/focus/before-UTILITY-27.png) · [After](screens/focus/after-UTILITY-27.png) |
| Cloud Field | IMAGERY | 43 s | Fictional survey marker | [Before](screens/focus/before-IMAGERY-43.png) · [After](screens/focus/after-IMAGERY-43.png) |
| Cloud Field | POST-01 | 52 s | Station and beacon | [Before](screens/focus/before-POST-01-52.png) · [After](screens/focus/after-POST-01-52.png) |
| Cloud Field | Low, Fit area | 52 s | Simplified geometry | [Before](screens/focus/before-air-low.png) · [After](screens/focus/after-air-low.png) |
| Blue Quay | Fit area | 52 s | Harbour and minimap | [Before](screens/focus/before-harbour-overview.png) · [After](screens/focus/after-harbour-overview.png) |
| Blue Quay | TUG | 38 s | Holding alongside | [Before](screens/focus/before-TUG-38.png) · [After](screens/focus/after-TUG-38.png) |
| Blue Quay | SUB | 44 s | Nine metres below the surface with cutaway | [Before](screens/focus/before-SUB-44.png) · [After](screens/focus/after-SUB-44.png) |
| Blue Quay | SUB | 56 s | Surfaced hull and wake | [Before](screens/focus/before-SUB-56.png) · [After](screens/focus/after-SUB-56.png) |
| Blue Quay | CRANE | 52 s | Boom and suspended load | [Before](screens/focus/before-CRANE-52.png) · [After](screens/focus/after-CRANE-52.png) |
| Blue Quay | LOAD | 52 s | Sling and load | [Before](screens/focus/before-LOAD-52.png) · [After](screens/focus/after-LOAD-52.png) |
| Blue Quay | CARRIER | 52 s | Deck and static aircraft | [Before](screens/focus/before-CARRIER-52.png) · [After](screens/focus/after-CARRIER-52.png) |
| Blue Quay | Low, Fit area | 52 s | Simplified geometry | [Before](screens/focus/before-harbour-low.png) · [After](screens/focus/after-harbour-low.png) |

## Regression results

- The production build, frontend lint and 264 Angular tests passed. The [projection tests](../../frontend/src/app/dt/geography/viewport.spec.ts) check four shapes at four headings in 320 × 570, 774 × 484 and 1,366 × 400 CSS pixels. They independently project the corners with a Three.js camera and check depth, safe margins and minimap clearance.
- A navigation failed to load during a concurrent bundle replacement. The production build finished before the serial rerun. Cloud Field passed four consecutive repetitions. The subsequent 13 checks passed, comprising two local capture runs, two [graphics recovery and depth checks](../../frontend/e2e/camera-recovery.spec.ts), two [training checks](../../frontend/e2e/training.spec.ts), five [Yard checks](../../frontend/e2e/yard.spec.ts) and two [track checks](../../frontend/e2e/scene-tracks.spec.ts).
- The depth test compared the central 120 × 90 pixels without the map, labels or depth inset. At 44 s turning the cutaway off changed the image and turning it on restored the exact pixels. The depth remained 9 m. At 56 s both settings produced the same surfaced image. No exercise write was sent. The separate context-loss check restored the optional return, cursor, actor, rate and environment.

## Repeated scene visits

The [Playwright profile](../../frontend/e2e/performance/navigation.spec.ts) ran in Chrome 159.0.8154.113 against a disposable production installation with AIMI_PROFILE_SCENES=1. Leave AIMI_BASE_URL unset. The [raw observations](../measurements/scene-cycles-be3ee17.json) cover 12 visits in one document, returning to Exercises between scenes. Each visit started and paused playback, sampled 60 animation intervals and checked that the scene and canvas were removed on return. The browser reported no uncaught page errors.

| Cycle | Yard / Air / Harbour intervals ≤33.3 ms | Slowest interaction | Slowest Play feedback | Retained JS heap after collection | Nodes / listeners |
| --- | --- | ---: | ---: | ---: | ---: |
| Warm-up | 60 / 60 / 60 | 995.72 ms | 153.14 ms | 10,072,324 B | 486 / 47 |
| 1 | 60 / 60 / 60 | 553.22 ms | 155.49 ms | 10,594,684 B | 479 / 47 |
| 2 | 60 / 60 / 60 | 474.62 ms | 167.09 ms | 11,173,600 B | 479 / 47 |
| 3 | 60 / 60 / 60 | 412.22 ms | 152.62 ms | 11,370,812 B | 479 / 47 |

All 540 measured intervals were in budget, or 720 of 720 including warm-up. Retained JS heap grew 7.33% from cycle 1 to cycle 3. Using the warm-up value as the baseline gives 12.89%. The heap increased on every cycle. A longer run and GPU memory measurement are needed before ruling out retained resources. Browser animation callbacks do not measure GPU presentation or multi-session synchronisation.

## Sign-off still required

The [inventory](../measurements/scene-inventory.json) checks 212 geometry digests for 53 families and 89 placements. The six Lantern families have internal provenance only. Rights approval remains pending for 47 air and harbour families. Low uses simplified geometry. These screenshots and automated seeks cover selected instants. They cannot establish crew contact throughout motion, every approach and berth, independent rights review, or performance on the disconnected presentation laptop. Keep [the remaining asset and device reviews](ticket-review.md) open, including #74, #94–96, #98–99, #104 and #108.
