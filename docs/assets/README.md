# Offline asset handover · version 1.0.0

**Development trial only. Release is on hold.** The [family and placement register](inventory-v1.json) covers 136 required placements and grouped environments. Six instances have been exported and tested. The remaining 130 are listed by family and owner. No production approvals or human signatures have been recorded.

[Inspect the rendered models at four levels](trial.png) · [Browser and geometry results](trial.json) · [Minimum cast by exercise](../../fixtures/assets/requirements-v1.json)

## What is in the three sample packages

| Exercise | Checked placements | Basis and visible work |
| --- | --- | --- |
| Glass Yard, EX-YARD-01 | GY-GEN-01, GY-GEN-02, GY-MEC-01 | Two amber generators share meshes, texture and fan rig. The second has a scripted fan and a seated mechanic who turns to inspect the panel. The first uses separate recorded and projected bindings. |
| Cloud Field, EX-AIR-01 | CF-QUAD-01 | One fictional quadcopter rises four metres in eight seconds. Four named rotors turn in opposite pairs. The camera pod stays fixed. |
| Blue Quay, EX-PORT-01 | BQ-TUG-01, BQ-DECK-01 | The tug moves ten metres north with its hull at the waterline. Its screw turns. The seated deck crew member follows the parent, including on backward seek. |

The trial uses five original procedural families, each with a rigid node animation, three independently simplified exports and one plain 12-triangle proxy. All 20 GLB files contain their own glTF 2.0 buffers, material assignments and a 4 × 4 PNG. The two uniform palettes distinguish a teal mechanic from an orange deck crew member. These are articulated training figures with fixed seated legs and hands. Full walking, boarding, facial detail and damage choreography remain for later art reviews. The five sampled families have no authored damage states. No external artwork, service or decoder is required.

The browser check loaded all exports with the pinned Three.js GLTFLoader, matched actual geometry bounds, decoded texture dimensions, material names, triangle and draw-call counts and sampled each animated joint at every authored key twice. It also checked each loop seam. With rotated and translated parents it checked seat contact, each boot sole and the midpoint of the hand grips against the rail at near, medium and far levels. The screenshot shows the same five models at inspection, medium, distance and proxy scale. These checks do not certify natural movement, absence of clipping in every pose or suitability for the presentation laptop.

## Counting rules

| Scope | Minimum | Checked in this trial |
| --- | --- | --- |
| Yard | 14 people, 12 vehicles including the forklift, 10 buildings, 15 portable items, a bridge and the terrain set | 1 mechanic and 2 generators |
| Airbase | 8 people, 8 aircraft including 3 drones, 12 reporting or display assets, 11 infrastructure placements or groups, one satellite inset | 1 quadcopter |
| Harbour | 8 people, 8 vessels, a separate parked deck aircraft, 13 facilities and one coastal environment set | 1 deck crew member and 1 tug |
| Lantern | 8 figures and 4 vehicles shared across both branches | None |
| North Hall | 10 readiness records across 3 areas | Visual placements contribute zero records |

The 30 training people and eight Lantern figures count once each. Ground carts are separate from vehicles. The yard terrain set includes paths, roads, barriers, fences, vegetation, low hills and ridge. Taxiways form one network. The coastal set covers the coast, breakwater, water, shore road, surf and distant islands. These groups give a stable count where the plan specifies no individual quantity. Headquarters includes its briefing room, display, desk and workstations. One of two operator consoles carries the **Equipment status only** display. Count the satellite inset separately from the ground dish. The chapter still needs both saved-run bindings, damage variants and its timed story checks. The yard, airfield and harbour still need their full DR-15, DR-16 and DR-17 integrated exercises.

A required instance counts as present once its placement resolves. A proxy-only placement can count as present for development but cannot qualify for close inspection or a tested detailed placement. Mark it with `proxy_only: true` and include its source and checked proxy export. Switching into this variant selects the proxy and stops its detailed clip. The remaining levels are mandatory for every detailed family. A normal model with a fallback proxy still counts as one instance. Tested here means automatic package, rig and render checks against matching file digests. Production rights, quality and asset-lead review are separate. Missing counts never include the unplaced overview or the readiness records.

## Reproduce and inspect

Run from the repository root in the locked backend environment. The browser step also uses the pinned frontend installation and local Chrome. Use `--channel chromium` when that browser is installed instead.

```powershell
backend\.venv\Scripts\python.exe tools/assets.py check
backend\.venv\Scripts\python.exe -m pytest -q backend/tests/test_assets.py
backend\.venv\Scripts\python.exe tools/assets_trial.py
```

The browser trial intercepts all requests in memory, allows only the local file list, binds the screenshot to the checked exports by SHA-256 and writes fresh evidence to `artifacts/assets`. It sends no requests to the exercise service. For a reviewed change to the sample sources, regenerate the exports with `tools/assets_build.py`, run `tools/assets_trial.py --output docs/assets`, inspect the sheet and run `tools/assets.py report` followed by `tools/assets.py check`. Use the locked Python interpreter for each command. Regeneration replaces the fixture outputs. Preserve every historical package still referenced by a run, activation or archive under its original version.

**Inventory review** is pending. An asset lead can review the exact diff, use [the blank receipt](receipt-template.json) to record a name, timezone-aware date, the SHA-256 printed by `check` and a decision of `reviewed-with-gaps` or `correction-required`. Supply that separate file to `tools/assets.py check --receipt PATH`. A changed inventory invalidates the receipt. The check verifies the fields and digest only. The responsible team must verify the signer's identity through its review process. The receipt cannot grant production rights. No digital signing service is involved.

## Worked example and failure handling

1. Load `fixtures/assets/land` with `validate_package(root, expected=identity("land"))`. Both generators resolve to `yard-generator` revision 1.0.0. Their starting eastings are 3 and 6 metres. A confirmed GY-OBS-01 fix observed at 2 s and received at 3 s places the first at easting 1. A fix at 6 s received at 7 s moves its reported easting to 5. At 8 s, the row shows 5 and the illustrative interpolated easting is 3. At 10 s both are 5. A discontinuity jumps immediately. A stale position holds with its age, and an unknown location stays in the list.
2. At 2 s the first report has yet to arrive. The recorded status reads **Unknown**, with no pose or clip. The second generator continues from GY-CUE-02. In projected mode the first uses SERVICE-GEN-01 from the selected saved run. A 20–33 s interval gives Waiting before 20, In progress from 20 and Complete at 33. All projected states scale together across the interval. A final state with pose `held` starts at completion. A missing or different run leaves the actor Unknown. No scripted cue supplies that missing evidence.
3. A late state attaching the second generator to its own mechanic forms a cycle. The validator identifies the affected actor, model and parent field before staging. A valid handoff can detach one actor while attaching another at the same scripted instant. Each mode has its own hierarchy. Recorded and projected actors can have independent clocks, so every available combination of parent links in that mode must remain acyclic. Fix the hierarchy or anchor and rebuild the checked files. A missing clip, invalid dimensions, wrong area, missing usage rights or a changed export also blocks staging. Recomputing the outer digest cannot admit a modified GLB or an external texture. The validator recreates every byte from the retained source and compares the result.

## Import and playback contract

Each domain is the extracted asset fragment of a future exercise package. It is not a full `.aimiex` archive. The later importer owns ZIP validation, publication, activation and authorization. The v1 profile accepts local declarative solids and named rigid joints. Other exporters, skeletal skins, external attachments, linked files, unlisted payloads and arbitrary glTF extensions require a separately reviewed profile. Older exercises without a scene retain their markers and list. Do not manufacture recorded history for missing assets or reports.

- `manifest.json` pins every payload path, byte count and SHA-256, plus package, exercise, revision, area, scene and domain. Each `catalogue/*.json` contains one family's source reference, owner, trial rights, review, variants, metre dimensions, collision box, origin pivot, anchors, animation lengths, rig, captioned poster camera, fallback label and four export descriptors. `source/*.json` holds editable shape, material, pivot and animation data. The original authoring functions live in `tools/assets_build.py`.
- `scene.json` declares both synthetic labels, overview, environment, actor placements and one track per actor and basis. Each state includes start, duration, pose, clip, visibility, parent and attachment, variant, caption, still description and endpoint transforms. Timings are seconds. Use one local east, north, up grid in metres. Send `(east, up, -north)` to the viewer. Heading increases clockwise from north. Apply the parent's heading to the anchor plus local offset, then add the parent's translation.
- Supply scoped, confirmed `Observation` records or successful `Activity` intervals to `frame`. It returns one resolved pose for scene, map and list, the reported pose separately, source, caption, clip cursor, visibility and both banners. Pass the same player time to pause and zero to reset. Seek by replacing the time. Reduced motion selects a stable still. A decorative object has no exercise reference, report, staffing or readiness state. This sampler has no writes, render loop, particles or one-shot side effects.
- First call `prepared = prepare_fragment(root, expected)` on the importer's private staging area. This verifies source files and builds immutable rows outside the write lock. Keep those bytes unchanged until publication. Then call `stage_fragment(connection, prepared)` inside the importer transaction against an exact pre-pinned `dt_package`. It populates the shared `dt_scene`, `dt_asset`, `dt_placement` and `dt_track` tables. Each track revision includes its basis. Roll back the importer transaction on any exception. Use the package ID as the local content directory. The existing archive inventory resolves every descriptor, including the retained source and all model levels. The automated land exercise captures the actual files, verifies every archive digest, activates a new generation and rechecks the mechanic?s seat attachment. Keep these files while any active or archived generation refers to them. Release-mode validation fails closed on trial rights.

## Graphics envelope

| Medium, all trial actors visible | Triangles | Calls | Estimated resident bytes | First-view asset bytes |
| --- | ---: | ---: | ---: | ---: |
| Yard | 3,548 | 21 | 264,032 | 316,206 |
| Airbase | 1,312 | 13 | 126,556 | 156,395 |
| Harbour | 3,102 | 15 | 298,400 | 350,034 |

The register includes Low, Medium and High estimates. Count repeated draws for each placement and resident buffers and mipmapped texture memory once per shared export. For a variant switch, reserve the largest visible draw and all resources that may overlap during the transition. The first view includes the manifest, all JSON and selected GLBs. The 40 MiB first-view and 200 MiB compressed-area checks apply to these fragments. Final packaging must recheck actual compressed sizes. The full viewer must pass shell bytes, effects, minimap and render targets to `measure` and profile frame times on the presentation laptop. The medium per-model caps are 18,000 triangles per person and 45,000 for vehicles and buildings.

| Preset | Triangles | Calls | Texture edge | Memory | Detailed people / other movers |
| --- | ---: | ---: | ---: | ---: | ---: |
| Low | 250,000 | 180 | 1,024 | 256 MiB | 8 / 6 |
| Medium, default | 600,000 | 350 | 2,048 | 512 MiB | 16 / 12 |
| High, after profiling | 1,200,000 | 600 | 4,096 | 1,024 MiB | 32 / 24 |

These trial figures leave full-area movement, camera controls, environment effects, weather changes, overview-only loading, selectable proxy labels, quality changes and integrated performance unverified. Recheck any budget change against the graphics trial and the target hardware.
