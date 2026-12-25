# Graphics trial and placement register

**Local trial only · 25 December 2026 · harbour-works-v1.** [Issue 13](https://github.com/pavanraghavakumar/Digital-Twin/issues/13) remains open for the presentation laptop, asset lead and rights review. This is a separate synthetic density test with original procedural shapes. It supplies no operational observations or readiness counts.

![At seven seconds the camera looks across the fictional waterfront, with a hangar, moving vessel, vehicles, walkers and inset map.](trial.png)

## Repeat the measurement

Use `.\backend\.venv\Scripts\python.exe tools\graphics.py --frames 120` after the [locked install](../../README.md). The trial binds an ephemeral loopback port, permits only the HTML, JavaScript and CSS in its local manifest, blocks outgoing page requests and fails on page errors. See [the code](../../fixtures/prototypes/scene.mjs), [package register](../../fixtures/prototypes/register.json) and [measured hashes and metrics](results.json). The trial uses a 1280 × 850 headless Chrome 159.0.8154.113 window and hardware WebGL 2 on Intel UHD Graphics through ANGLE Direct3D 11. The [host constraints](../phase-reviews/wave-1.md#runtime-and-host) prevent presentation approval.

The camera travels a 24-second scripted path at 120 evenly spaced exercise instants per preset. Sampled frame intervals are wall time between animation callbacks. These are neither GPU timer queries nor a sustained laptop run. A single cold navigation took 1,547.35 ms to expose the test entry point. First scene paint took 357 ms and the browser recorded DOM interactivity at 666.9 ms relative to navigation. Subsequent presets share the same page. They measure reconfiguration, not three cold starts.

| Preset and samples | Prepare ms | Frame p50 / p95 / max ms | Triangles | Draw calls | Detailed people / other | Markers | Buffers + targets in bytes |
| --- | ---: | --- | ---: | ---: | --- | ---: | ---: |
| [Low](Low.json) | 16.4 | 16.7 / 16.8 / 17.3 | 19,368 | 6 | 8 / 6 | 42 | 709,112 + 2,429,520 |
| [Medium](Medium.json) | 7.3 | 16.7 / 16.9 / 18.2 | 36,048 | 6 | 16 / 12 | 28 | 709,112 + 4,680,960 |
| [High](High.json) | 10.1 | 16.7 / 17.3 / 68.3 | 67,824 | 6 | 32 / 24 | 0 | 709,112 + 7,319,520 |

The camera and minimap draw the same transforms. Batches use frustum testing, instancing and one material. The geometry and per-instance arrays are deduplicated by backing buffer, so two people occupy two placement rows but share their geometry. Each preset used 709,112 buffer bytes. The canvas estimate counts eight bytes per pixel for colour and depth once, including the inset. There are no authored textures (maximum edge 0 px). Three.js reported one internal texture. Actual driver storage, shader caches, compositor copies and browser overhead are unmeasured. The High sample reached 68.3 ms on one frame. Retest spikes and thermal behaviour before offering High.

The first view served 2,188,968 raw bytes with a calculated gzip size of 437,257 bytes, within the 40 MiB first-view target. These five trial files are only a subset of a final area. The compressed 200 MiB area limit still needs a complete package. The budget values below remain proposed pending the asset review.

## Cost of a reusable family and its placements

| Family | Owner | Instances | Medium triangles per detailed model | Motion | Fallback | Release rights | Remaining effort and rework |
| --- | --- | ---: | ---: | --- | --- | --- | --- |
| Person | Animation lead | 32 | 312 | two-link walk | named marker | Pending | Unpriced. Time the full rig, footwear contact and joint corrections. |
| Tracked | 3D artist | 22 | 984 | tread and wheel travel | named marker | Pending | Unpriced. Check track contact, turns and all detail levels. |
| Building | 3D artist | 1 | 180 | hangar shutter | coordinate list | Pending | Unpriced. Check scale, interior, pivots and moving door clearance. |
| Aircraft | Animation lead | 1 | 420 | bank, propellers and climb | coordinate list | Pending | Unpriced. Review flight cues, stands and propeller motion. |
| Radar | 3D artist | 1 | 216 | antenna rotation | coordinate list | Pending | Unpriced. Review pivots and prepared state binding. |
| Ship | Animation lead | 1 | 240 | hull roll and wake | coordinate list | Pending | Unpriced. Check waterline, wake and deck attachments. |
| Water | 3D artist | 1 | 792 | wave bands | caption | Pending | Unpriced. Profile surfaces, foam, reflection and low-detail substitutions. |

The 32 people and 22 tracked vehicles deliberately stress shared rendering. The five other families have one placement each. These 59 test placements do not replace or add to the exercise inventories below. All Medium samples are below the proposed 18,000 triangles per close person and 45,000 per close vehicle or building. The procedural trial contains no imported imagery or external model rights. Only local trial use is registered. Each family still needs an independent release decision.

To price each family, the named owner must log observed minutes for acquisition, rights review, modelling, conversion, rigging, export, packaging, correction and re-review. Record each repeated placement's positioning, cue binding, clearance and review time separately. Sum reusable effort once and add the placement costs plus measured rework. Missing times are unknown. Page load and rendering times above cannot estimate person-days. Re-estimate on any new art, licence failure or role overrun beyond 20% under the [cost register](../phase-reviews/register.md).

## Playback and failure results

- One metre east, north and up maps to viewer x, negative z and y respectively. Each instance has a stable family and index key. The same clock drives motion, the map and the coordinate list. Reduced motion opens paused. The test sought to seven seconds, verified 59 rows, reset and repeated the seek. Every row matched. Use the caption and list when movement is unsuitable.
- The licence test removed a local-use entry from a disposable copy. Validation rejected it and requested replacement costing. Release mode also refused all pending rights. The approved source was unchanged.
- The automated budget test crossed each resource limit separately and confirmed that restoring the boundary values passed. All measured presets fit the trial limits. If the actual camera path exceeds them, retain the report, trim optional effects and distant detail first, rerun the identical path and compare both results. Keep visible evidence and mandatory motion cues. Obtain review before revising limits. No forced numerical test substitutes for a second real measurement.

## Production handover

The following planning tables come from the reviewed issue. Owners must approve each local asset and fallback, calculate actual effort and verify each placement in its final exercise. The workload above does not demonstrate these future domain scenes.


## Placement counts and domain handover

| Exercise and owner | Count to reconcile | Sources and acceptance |
| --- | --- | --- |
| `EX-YARD-01` · 3D artist | 14 people, 12 vehicles including the forklift, 10 buildings, 15 portable equipment and supply items, plus the bridge and terrain | Register the tank, carrier, generator and service actions against the yard clock. Check DR-15.T1 in Phase 2. |
| `EX-AIR-01` · animation lead | 8 people, 8 aircraft including 3 drones, 2 radar models, 2 communications towers, 1 dish, 2 observation posts, 3 sensors and 2 consoles, plus airfield infrastructure | Use prepared positions, aerial annotations and equipment status. Check DR-16.T1 in Phase 5. |
| `EX-PORT-01` · animation lead | 8 people and 8 vessels, plus one static deck aircraft and the harbour facilities | Bind berth, cargo and observation reports. Verify deck attachment, depth and receipt history in DR-17.T1. |
| `EX-LANTERN-01` · 3D artist | 8 people and 4 vehicles shared across both stories | Keep one cast. Bind the presentation to a pair of saved runs. Verify both orders in DR-14.T1–T4. |
| `EX-NORTH-01` · application lead | 10 readiness records across 3 areas | Never add decorative objects or the other exercises’ crews to the 10 records. Resolve hall, store and reporting desk by package key. |


## Additional presentation details and checks

| Item | Display and interaction | Acceptance |
| --- | --- | --- |
| Headquarters interior, inside the existing building | One accessible room with a briefing display, workstations and a desk. Selecting the display opens the exercise summary. | Check text, keyboard access, offline opening and role filtering. Count the room inside the existing headquarters. |
| Satellite illustration, one inset | Select a synthetic imagery annotation to display an illustrative satellite model, its timestamp and link to the original annotation. Keep this separate from the ground dish. | Changing the illustration must leave report time, position and coverage unchanged. |
| Electronic warfare context, one fictional training console | Use one of the two existing airbase consoles. Show only an illustrative equipment cabinet and prepared availability states, with a source and age. No emitter functions, signal processing or operational behaviour. | Verify a prepared status change, loss of updates and historical replay. Label the view “Equipment status only”. |


## Per-view budget including effects and minimap

| Preset | Visible triangles / draw calls | Maximum texture edge | Estimated resident graphics resources | Simultaneously detailed movers |
| --- | --- | --- | --- | --- |
| Low | 250,000 / 180 | 1,024 px | 256 MiB | 8 people and 6 vehicles, aircraft or vessels |
| Medium, default | 600,000 / 350 | 2,048 px | 512 MiB | 16 people and 12 vehicles, aircraft or vessels |
| High, after profiling | 1,200,000 / 600 | 4,096 px | 1,024 MiB | 32 people and 24 vehicles, aircraft or vessels |


## Model, motion and handover requirements

**Scene and model contract.** Keep every detailed model and clip local in the exercise package. Record asset ID, model family, owner, source and rights, variant, dimensions in metres, axis conversion, pivot, anchors, world placement, collision bounds, rig, clips, poster, three detail levels, texture sizes, checksums, memory estimate and review status. Include a low-detail proxy and damaged variants where called for. Use one east/north/up grid per area and one documented conversion to the viewer. Keep feet, tyres, hulls and aircraft aligned with their surface or altitude. Check transitions for floating objects, clipping, sliding feet, snapping, duplicate shadows and broken attachment points.

**Animation contract.** Bind each moving instance to a track and time-stamped states with clip, duration, pose, visibility, parent object, attachment, caption and start/end transforms. Movement comes from accepted observations in Live, saved run timings in Projected, or fixed authored poses in Scripted. Drive cosmetic motion from the same player clock. Seeking reconstructs the current pose, doors, held props, damage, environment and captions without replaying one-shot effects. Pause freezes all animation, including water and particles. A reset clears transient effects and returns to the authored start. Use the same final transforms for the 3D view, minimap and list.

Target at most 40 MiB for the first interactive view and 200 MiB compressed per detailed area, streamed from local storage. Budget the largest close-up at 45,000 triangles for a vehicle or building and 18,000 for a person at medium. Use simplified geometry for distant models. Count shared resources once and include buffers and render targets. Estimate usage on integrated graphics and validate with frame times. Load only overview markers for other areas. Prefer the selected object for high detail. Keep excess actors visible as proxies with names, status and selection. Reduce reflections, shadows, particles, texture detail and internal resolution progressively. Log quality changes and allow manual selection. Retest after any budget change.


## Glass Yard training site · required placements and visible work

| Location | Minimum cast | Required animation and visible change |
| --- | --- | --- |
| Glass Yard training site | 6 uniformed team members in two groups, 2 inspectors, 2 mechanics, 2 medics and 2 drivers | Idle, walk, jog, stop, turn, board and disembark. Inspectors check the building and record completion. Mechanics open a panel and service a generator. Medics carry a training stretcher to the ambulance. Drivers enter and exit while parked. |

| Minimum inventory | What to show |
| --- | --- |
| 2 tracked tanks, 2 wheeled armoured personnel carriers, 2 utility jeeps | Follow prepared parade-ground tracks. Animate moving treads, turning wheels, steering, suspension, braking and a final parked pose. One tank stops at a service bay for inspection. |
| 2 cargo trucks, 1 fuel tanker, 1 ambulance, 1 maintenance van and 1 forklift | Show a delivery, reversing into a marked bay, cargo doors opening, crate handling, a parked service visit and an ambulance pickup of the training stretcher. Use separate moving, waiting, parked and service states. |
| 1 headquarters, 1 training hall, 2 barracks, 1 equipment store, 1 workshop, 1 clinic, 1 garage, 1 gatehouse and 1 observation tower | Model windows, entrances, roof details, shutters, signs and interiors visible through open doors. Animate the gate, workshop shutters, lighting, occupied areas and inspection progress. |
| 2 portable generators, 3 control cabinets, 1 mobile light tower, 6 crates, 2 supply pallets and 1 service cart | Start and stop cooling fans and status lamps, operate panels, lift and transfer crates and roll the cart into the bay. Show a recorded equipment state beside each selectable item. |
| Connecting roads, service paths, 1 bridge, yard barriers, fencing, trees, grass, low hills and a distant mountain ridge | Keep wheels and feet on the surface. Show road transitions, bridge crossings, moving foliage, changing shadows and short dust trails. Decorative features remain outside record totals. |


## Cloud Field airbase · required placements and visible work

| Location | Minimum cast | Required animation and visible change |
| --- | --- | --- |
| Cloud Field airbase | 3 pilots, 2 ground marshals, 2 technicians and 1 drone operator | Walk to the aircraft, board, signal movement, inspect a parked model, operate a console and return to idle. Match the occupied cockpit to the boarding event. |

| Minimum inventory | What to show |
| --- | --- |
| 2 fictional fighter-style training jets and 1 transport aircraft | One jet taxis, takes off, climbs, follows a prepared circuit, descends, lands and parks. The second stays available for close inspection. Show the transport opening its ramp, loading, closing, taxiing and completing a separate flight segment. Animate wheels, gear, control surfaces and lights in phase. |
| 1 utility helicopter and 1 rescue helicopter | Stagger rotor start, lift, hover, travel, descent, touchdown and shutdown. Synchronise rotor direction, shadow and fading dust. Show the rescue crew boarding on the ground. |
| 1 fixed-wing drone and 2 quadcopters | Show launch, a short survey flight, return and landing. Animate propellers and a stable camera pod. Link a prepared aerial annotation to its time and source. Keep a parked drone visible near the operator. |
| 1 runway, taxiways, apron, 2 hangars, 2 helipads, 1 control tower, 1 weather station, 1 drone pad and 1 ground cart | Working doors, lights, windsock, loading ramp and cart. Hold aircraft at named stand positions until their movement cue. |
| 1 rotating radar, 1 fixed radar panel, 2 communications towers, 1 satellite dish, 2 observation posts, 3 ground sensors and 2 operator consoles | Animate antenna rotation, dish movement, beacons and console activity. Use synthetic reporting, interrupted and restored states. Link status to the evidence drawer. A rotation is cosmetic and supplies no observation. |


## Blue Quay harbour · required placements and visible work

| Location | Minimum cast | Required animation and visible change |
| --- | --- | --- |
| Blue Quay harbour | 4 deck crew, 2 dock workers, 1 vessel officer and 1 harbour dispatcher | Walk along the quay, move crates, handle lines, signal arrival, board a moored vessel and update the harbour board. Crew on a moving deck follow that deck’s pose. |

| Minimum inventory | What to show |
| --- | --- |
| 1 large naval training ship, 1 support ship, 2 patrol boats, 1 tug and 1 cargo vessel | Cast off, depart, follow the supplied harbour track, turn, slow and berth. Show bow motion, propeller wash, wakes and mooring lines. The tug accompanies the support ship. Tie the cargo visit to the service schedule. |
| 1 fictional aircraft carrier and 1 submarine | Show the carrier moving offshore with deck markings and a parked aircraft. Show a surfaced submarine, a scripted descent and resurfacing. Preserve depth labels and use an optional cutaway or inset when the model is below water. |
| 1 naval base, 1 harbour office, 1 warehouse, 2 piers, 1 dry dock, 1 crane, 1 lighthouse, 1 coastal observation station and 4 buoys | Animate the crane and cargo sling, moving containers, flashing navigation lights at a gentle rate, buoy motion and a dry-dock service indicator. Show berth availability and supporting reports. |
| Coastline, breakwater, open water, shore road, surf and distant islands | Use local water materials, waves, reflections, foam and fading wakes. Place hulls at their waterline. Reduce reflection quality before removing motion cues. |
