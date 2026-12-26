# Lantern Basin verification record

**Release state — Core preview.** The first-time observer review, independent provenance and rights approval, and final device and browser checks remain open. This report records reproducible engineering observations. A synthetic flag, an automated browser pass or a matching digest does not constitute human approval.

## Test boundary

The review covered #72 through #76 and #108 on 25–26 December 2026, using local, disposable SQLite databases and synthetic accounts. The engineering reviewer was the Codex implementation agent. The separate viewer and content approver have not signed. The test server binds only to loopback. The client tests reject off-host HTTP requests and record attempted mutations below `/api/v1/dt/`. They do not capture sign-in screenshots, cookies or request headers. The UI tests use the actual Angular production bundle, local API and prepared F04 runs. A simulated service interruption is separate from normal offline playback, which requires the local service.

| Evidence | Observed result |
| --- | --- |
| DR-14.T1, visual identification | Local WebGL screenshots cover both branches at 0, 15, 18, 22.2, 23.5, 24.2, 25.7, 28.2, 40 and 45 seconds. The Director cut displays the violet Dusk pair, the shelter and response and each vehicle impact. A camera and cast check by a first-time observer is still required. |
| DR-14.T2, replay and comparison | Both story orders, both origins, fixed view, direct seeking, keyboard stepping, reset and replay, late timeline, full screen, 360 CSS pixel width, no WebGL, reduced motion, context recovery, outage and return passed the focused Chromium run. Reload, sign-out in another tab, generation mismatch and revoked permission removed prior access. |
| DR-14.T3, package and reads | Local import, named negative fixtures, current role, stale generation, duplicate or reversed branches, missing run, changed bytes, mixed generation after archive restore and unchanged stored readiness evidence were tested. Original and changed A have identical script bytes. B is unchanged in both pairs. |
| DR-14.T4, changed arrival | A completed at 37 and 39. B completed at 37 with Vale incomplete at 45. Changed A completed at 37 and 41. The held deadline score changed from 2/2 to 1/2, matching B. The second completion appeared later on the timeline. Reopening A returned 2/2. A ten-minute Vale interval in an isolated engine test completed at 40 and qualified. |
| #108, scorecard | The original pair explains the one-point difference. Changed A versus B yields Tie. Duplicate teams, missing branches, altered pins, false counts, mismatched maps or an incomplete viewing suppress the score. Cosmetic captions and damage do not change it. |

### Recorded trial

The initial 23:59:20 IST production build had index SHA-256 `4b0165d23166a2e1a2f6a9531ce55cb742c898794203142dc5d1f449189f1592`. The player, score and renderer were `chunk-BDUGggHi.js`, `chunk-BzP4a9_A.js` and `chunk-CPQaRaV8.js`. The disposable viewer was `story-viewer` with DT_VIEWER in the origin and presentation exercises. The captured original pair used A `0508af0d-dbde-45a0-8f07-de1f1572b62b` and B `861c5d36-34b8-43c1-897d-f8802156384d`. The initial run recorded 19 passing backend tests, 32 passing TypeScript tests and nine passing browser cases. The browser run took 3.9 minutes including server setup and cleanup. Subsequent refinements and timed trials are recorded separately below.

Screenshots are local, disposable evidence in `artifacts/lantern-frames` when the evidence option is set. Per-branch names include `A-00.png`, `B-15.png`, `A-18.png`, `B-22.png`, `A-25.png`, `B-28.png`, `A-40.png` and `B-45.png`. The other frames include `comparison.png`, `mid-effect.png` and `narrow-view.png`. The evidence option also records synthetic generation, package revision, run IDs and digests in per-origin JSON on fresh runs. Every trial allocates new run IDs. Only the recorded generation is valid for its reads.

### Defects found during verification

| Screen and reproduction | Cause and recovery | Recheck |
| --- | --- | --- |
| Geography and Review, open with two exercise grants | The HTTP subscription tracked a session idle signal and repeatedly invalidated discovery. Limit the reactive dependency to the origin grant. | Both entry paths and return focus passed. |
| Display a frame and compare the inset to the legend | A general icon style shrank the SVG height to 20 px. Set the intended aspect ratio, height and stroke locally. | The 1440 × 900 browser case asserts a map height over 120 px. |
| Start either story and inspect Speed | The select initially displayed its first option before dynamic options rendered. Bind selected options to the actual rate. | The browser checked the initial 1× value. |
| Small viewport and scenes with close labels | Inline flex fragmented run identifiers and nearby badges obscured one another. Use wrapping block choices, collision checks and compact map symbols. | Narrow screenshot, no horizontal overflow and both opening samples inspected. |
| Rapid keyboard switching between completed stories | An old disabled button could be read by the browser test before the new cursor committed. Wait for the zero cursor, enabled button and actual step change. | The repeated keyboard path passed. |

These were local UI or automation defects without server correlation IDs. Map sizing, access and the initial speed were material presentation issues. An independent visual reviewer must confirm readability, including the two crew, the persistent damaged panels and all named symbols.

## Inventory and provenance

`EX-LANTERN-01` and `lantern-basin` are version 1.0.0. Every file is generated locally from [the authoring source](../backend/aimi/dt/storyboard/authored.py). There are six model families and thirteen placements including the set. The local inventory contains no imported textures, external URLs, real place references or logged observations. The owner label is Lantern Basin production. The declared usage is `original-local-trial`, with `internal-provenance-only` review status. The local code review established the source. Production rights still require approval.

| Family | Instance keys | Near / medium / far triangle budgets | Family digest prefix |
| --- | --- | ---: | --- |
| Set | basin | 1852 / 1532 / 716 | b86be2982450dfc3 |
| Sunbird | sunbird-1, sunbird-2 | 672 / 552 / 312 | 2a6cdbb7dcac1ff3 |
| Dusk | dusk-1, dusk-2 | 660 / 588 / 348 | a7e4354ae58b67c6 |
| Luma | luma-1, luma-2, luma-3 | 312 / 300 / 192 | eb1d9e184d7b1913 |
| Vale | vale-1, vale-2, vale-3 | 312 / 300 / 192 | 165ba71e0f9e780e |
| Crew | crew-1, crew-2 | 300 / 288 / 180 | fdc3318610f9b8a7 |

The canonical [scene](../fixtures/EX-LANTERN-01/scene.json) includes each full family and detail digest, meter bounds, pivot, anchors, fallback name, clip set and part transforms. These are authoring budgets. The renderer also enforces runtime ceilings of 250,000 triangles and 180 calls. Near shots include the highest detail, wide shots omit near-only parts and compact overviews exclude medium-only parts. The graphics-free view uses the SVG and text representation. No missing geometry was substituted in the recorded WebGL trial.

| Pin | SHA-256 |
| --- | --- |
| Built package in the test environment | `7f0e99fcf58446954d3bbcb3cf56eaf5c32a91b9fc6669e4194a2adf3d22aa19` |
| Canonical manifest | `bc7d5ad4555819c69bcd8f4c7f773f90e01038afd164fb9c86d80321abd65aff` |
| Scene file | `ae8c0adec61f152a055fe86a1d51579d4fc0d95c7006937ed8d7f8f260fd1254` |
| Story A and changed A scripts | `07195122e3aef4ddd2d79a062cf901327bf4f995d761227739c5f884314c724e` |
| Story B script | `f5b02a6973bc5438809e236e4ceb73973b34649b9c2a900a3c46fdd263efc073` |

## Reproduction

Use the locked local environments from the repository root. Select a free local port. An unset AIMI_BASE_URL keeps test accounts inside the disposable environment. Do not supply existing login credentials.

```powershell
Push-Location backend
.venv\Scripts\python.exe -m pytest tests/test_storyboard.py -q
Pop-Location
Push-Location frontend
node node_modules/vitest/vitest.mjs run src/app/shared/playback/fictional src/app/shared/playback/story-scorecard
npm run build
$env:AIMI_E2E_PORT = '18874'
$env:AIMI_LANTERN_EVIDENCE = Join-Path (Resolve-Path ..) 'artifacts\lantern-frames'
node node_modules/@playwright/test/cli.js test lantern.spec.ts verify.spec.ts --grep-invert unattended
$env:AIMI_LANTERN_REALTIME = '1'
node node_modules/@playwright/test/cli.js test verify.spec.ts --grep unattended
Pop-Location
```

For the independent observer check, use a clean browser profile, disconnect external networking and leave the loopback service available. Have a person who has not read the story play each branch at normal speed. Stop just before the deadline and collect their answers without showing the score or this report. Ask which participant acted first, where each team took shelter, which team responded and which vehicles were struck. Repeat with a fixed view, keyboard navigation, reduced motion and the graphics-free alternative. Record the observer, date, generation, run and build pins, actual answers and visual defects separately. Check on the required Chrome, Edge and Firefox ESR versions, at 200% zoom and on the release hardware. Retain #76, #80, #103, #104 and #106 as independent gates.

## Follow-up verification on 26 December

The follow-up added explicit checks that every browser digest matches the local authoring source, that a modified manifest is rejected and that reads preserve baseline, execution and outcome rows. All 20 focused Python cases passed in 17.89 seconds. Ruff passed. Starlette reported its existing test-client deprecation warning. The fixed-view stage now keeps its opening dimensions when deadline text expands. The narrow treatment preserves the synthetic labels, and compact overviews use the far detail inventory.

The 00:10:31 IST production build was copied intact for the isolated browser rehearsal. This allowed other teams to build without replacing files in the running trial. The fixed-height regression and the full directed cue, graphics loss, narrow-width and backward seek case passed in 17.5 seconds. The second trial used these pins.

| Item | Identifier |
| --- | --- |
| Production index SHA-256 | `f5e625879329c9facc10805de78a01ad2ef2c8ae448616f2cb509d0ac3cf7d02` |
| Player | `chunk-DdR1Q4oy.js` |
| Renderer | `chunk-D8YMxKRc.js` |
| Formatter and entry | `chunk-B5zPZnrK.js` |
| Local exercise generation | `e01fbe6b-577a-4477-84cc-2c610603ec98` |
| Original A | `eb49c4a6-7d2d-468c-a6f3-271647a7f46b` |
| B | `2985cbe5-3f94-4ba6-8830-e9128befcc80` |
| Changed A | `66d89372-4b16-4b8b-a59a-6cd7158bcc2b` |

### Normal-speed presentation matrix

The single-worker Chrome rehearsal passed all five cases in 7.2 minutes including setup and cleanup. The directed cue test above was one case. Each presentation pair below was another case. Each branch had to start at 1×, cover the entire interval, take at least 44.9 wall-clock seconds, finish at 45, unlock the one-point comparison and return to the originating focus. Off-host HTTP requests and exercise writes recorded by the page were both zero. The trial retained loopback access. It did not change the machine’s network settings.

| Origin | Order | Camera | Observed elapsed per pair | Result |
| --- | --- | --- | ---: | --- |
| Geography | A then B | Director | 1.6 minutes | Passed |
| Geography | B then A | Fixed overview | 1.6 minutes | Passed |
| Review | A then B | Director | 1.6 minutes | Passed |
| Review | B then A | Fixed overview | 1.6 minutes | Passed |

The local evidence directory contains 31 PNG captures and two generation records. Filenames such as `Review-BA-A-1x.png` identify the origin, presentation order and final branch. The two records use the generation listed above and the respective origin as their names. The final focused TypeScript run passed all 32 cases. The unattended runs verify timing and state. The observer’s unprompted answers and independent approval remain outstanding.
