# Glass Yard verification record

**SYNTHETIC DATA · DEMONSTRATION** / **FICTIONAL SCENARIO**

## Scope and provenance

The tested package is `EX-YARD-01` version `1.0.0`, scene `yard-scene`, revision `1.0.0` on the local Wave 3 worktree. The [inventory](yard-inventory.md) records all 30 family hashes and 53 placements. The scene is 177,717 bytes, the complete local input is 758,038 bytes and the deterministic compressed package measured 59,460 bytes. The package builder writes the versioned manifest and checksums before promotion. The clock opens at 09:00 UTC on 1 January 2026. The last authored receipt is 09:45 UTC.

Each package contains the model recipes, local material colours, rig joints, attachments, layer declarations, three filtered geometry levels, fallback names, timed cues, captions and reduced-motion descriptions. The checked scene alone supplies the yard geometry. No model URL, texture download or external decoder is needed. This trial does not replace the separate domain sample register. Each placement has its own visible key. The bridge and terrain are decorative. The 14 people, 12 vehicles, 15 supply and equipment items and 10 buildings have separate source-backed records outside readiness. There are two independent sources, 102 initial receipts and 18 groups of 102 later receipts.

The renderer maps east, north and up metres to `(east, up, −north)` once and rotates headings clockwise from north. The bridge spans east 58 to 76 at north 44. Its deck and both road ends share height zero. The lowering and release of the pallet preserve world coordinates at each change of parent. The seat approach is calculated from the parent vehicle before boarding and after disembarking. Rig validation checks the required family anchors, time coverage, handoff continuity, bounds, bindings, source references and all 1,938 report values.

## Executed checks

Automated review by Codex on 25 December 2026 used temporary, isolated SQLite generations. The tests discover their generated IDs at runtime and assert that a restored generation changes without transferring another exercise's data. The browser tests use the temporary yard viewer and planner profiles. Credentials, session tokens and browser traces are excluded from evidence.

| Check | Observed result |
| --- | --- |
| Inventory and malformed imports | The 53 keys reconcile. Missing anchors, incorrect counts, family approval changes, remote content, invalid parents, readiness leakage, incompatible times and altered report values were rejected. |
| DR-11.T1 archive and recovery | A changed model with a rebuilt outer manifest was rejected. The prior scene still opened. After verified archive restoration the scene bytes and ETag matched, all 51 report-linked placements resolved and projection checks were clean. |
| DR-12.T1 measured movement | Compared the tank and carrier source, coordinates, orientation, observation, receipt and motion with the picture after each of 30 committed windows. The initial historical window returned only 51 points. North Hall retained its original ten counted records. |
| Player and attachment cases | Tested forward and backward seeks, rate changes, pause, missing positions, late and duplicate receipts, jumps, cross-area gaps, attached crate, pallet delivery and parked driver transitions. Separate projected and Lantern scale tests exercise only the shared clock. |
| Integrated authorisation and playback | The production Angular route opened real report history and the scoped briefing. The local tour issued zero exercise mutations. In a separate planner run, the real feed advanced at 4× and replay at 20 seconds showed the tank at east 38.75 and the carrier at east 34.33333. Returning to zero hid the later receipt. |
| Recovery and keyboard | A browser without WebGL retained reduced-motion descriptions, keyboard selection and the same cursor at 360 CSS pixels. Context loss recreated a fresh Low surface paused at 56 s with the same generator. |
| DR-15.T1 render trial | Rendered each of 30 model families with a focused camera and a distant overview. The offline harness failed on any request outside its two in-memory resources. The minimap selected the expected generator. Reviewed representative close-ups of the tank, crew, forklift and room. |

The first visual trial showed water drawing over the bridge and a crew path crossing the stretcher. The revised surface separates the banks, lowers the channel beneath the deck and reroutes the team. The revised seat path also removes the jump on parent changes. These are local rendering defects with no server correlation ID. The trial retains the corrected screenshots under `artifacts/yard/`.

## Measured renderer budget

Chrome 159.0.8154.113, Intel UHD via ANGLE Direct3D 11, 1152 × 600 canvas, headless, empty context and local-only resources. The trial sampled nine scripted views per cycle, including a rewind to 25 seconds. The figures are maxima from those views. The byte estimate covers geometry and instance buffers plus a conservative multisampled framebuffer estimate. No texture maps were allocated.

| Preset | Triangles | Draw calls | Estimated bytes | Detailed people / vehicles | Selectable proxies |
| --- | ---: | ---: | ---: | ---: | ---: |
| Low | 11,728 | 8 | 14,601,280 | 8 / 6 | 12 |
| Medium | 16,704 | 8 | 22,573,120 | 14 / 12 | 0 |

All seven creation and disposal cycles retained 9 listener registrations and 17 DOM nodes. The cold Low sample used 3,413,816 JS heap bytes. After exercising both paths, the settled Medium baseline used 3,953,808 bytes. Three further same-preset rebuilds reached 4,104,260 bytes, an increase of 3.81% after garbage collection. Cold and settled samples are retained separately in `trial.json`. This measures the isolated renderer lifecycle, separate from browser process or physical GPU memory.

## Reproduce

From the repository root with the locked runtimes installed, run the following commands on Windows. Browser tests require the production frontend build and a free local Playwright port.

```powershell
backend\.venv\Scripts\python.exe tools/yard_build.py
backend\.venv\Scripts\python.exe tools/yard_inventory.py
backend\.venv\Scripts\python.exe -m pytest backend/tests/test_yard.py -q
backend\.venv\Scripts\python.exe tools/yard_trial.py
Set-Location frontend
node node_modules/vitest/vitest.mjs run src/app/dt/geography/playback.spec.ts
npm run build
npm run e2e -- yard.spec.ts
```

The offline trial writes the per-frame measurements, inventory camera captures and representative stills beneath ignored `artifacts/yard/`. The separate picture test `test_dt_f03_a1` covers the two-site and one-event source case.

## Open review gates

The commissioned visual review, independent human inspection of all near/far pairs, movement/contact sign-off and production rights approval remain open. Each family is explicitly marked `original-local-trial` and `pending`. The reviewed material uses authored procedural geometry. The High preset, complete browser and hardware acceptance matrix, staffed manual 200% zoom review and human DT-F03.A1 walkthrough remain unapproved here. Future air and maritime packages, saved projected runs, the Lantern chapter and post-decision Phase 4 timing are outside this land trial. No result here authorises those release gates.
