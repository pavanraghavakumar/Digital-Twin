# Lantern Basin scorecard review · 29 December 2026

Issue [#108](https://github.com/pavanraghavakumar/Digital-Twin/issues/108) covers a read-only comparison of two fictional arrival schedules. [#76](https://github.com/pavanraghavakumar/Digital-Twin/issues/76) owns the separate viewer review. These tests used disposable accounts and SQLite stores. No presentation account, approval or exercise was changed.

## Findings and fixes

| Reproduction | On 970cea5 | After the change |
| --- | --- | --- |
| Return Story B’s scripted verdict or list of damaged vehicles on Story A, leaving the IDs, milestones and points unchanged. | Both substitutions appeared in a scorecard with a plausible 2–1 result. | The player compares both fields with the already verified local branch. Either mismatch removes the comparison and offers retry or return. Points still depend only on saved arrivals. |
| After viewing the score, make a pinned file unavailable during the periodic catalogue read. | The browser treated the server’s integrity failure as a temporary outage and retained the previous score. | An `ASSET_UNAVAILABLE` response clears both stored viewing intervals, maps and score. A successful retry starts at zero. A temporary connection loss still pauses at the verified cursor and allows reconnection. |
| Submit malformed digest and timestamp fields including single-item arrays, objects and a non-ISO date. | Five new negative tests failed. Implicit conversions could accept a malformed value or throw during verification. | The formatter checks primitive digest values and exact UTC timestamps in the server’s millisecond format. It withholds both sides when evidence is malformed. |

## Scope and provenance

The [authoring source](../../backend/aimi/dt/storyboard/authored.py) produced all eleven JSON files in [EX-LANTERN-01](../../fixtures/EX-LANTERN-01/). The local manifest matched their lengths and hashes. The exercise defines one stage, a fictional 90 × 64 metre area, two teams, three plans and a 40-minute deadline. Reports, sources, cases and events are empty. Set, Sunbird, Dusk, Luma, Vale and Crew account for all 13 placements. All six model families use local scene primitives, have no imported texture bytes and declare `original-local-trial` rights with `internal-provenance-only` approval.

| Current package and scene 1.1.0 | SHA-256 |
| --- | --- |
| Built package in the disposable store | `0be432e297f6eb149429736ac1762f7c5515de0af5287977dd6574cbe58db4cc` |
| Manifest | `d12d1ae0de3d1a4808c23fbcb22fe9754fdaa0eeee03e417fa3ab31c14acdb7f` |
| Scene | `e0b87ac2928fe2d0dc6a425ff2fe03bda58808d4440ff2211658e9374f5e1993` |
| Original and changed A script | `6dd5a086b0f09d47c8f688a72ce420b64d9c327ea9d3e2319ba80a0fd52bcf43` |
| B script | `13681475cb8f121776677988e17d27842ef8873346c459e9a25f24bdff8e1341` |

The current captions describe a scripted vehicle fault and joint support muster. The older [1.0.0 rehearsal](../storyboard-verification.md) describes an encounter. Tests of the current schedule cannot establish a first-time viewer’s interpretation of the earlier encounter. The content owner must confirm which presentation meets the original visual requirements and approve its provenance.

## Engineering evidence

The test build used base `970cea5` plus the scorecard changes, with player Git blob `2dc77b56` and formatter blob `a758374b`. The isolated production client served on loopback port 18948 matched entry SHA-256 `8fd97019ca76e36bd89b899465cea65f2339877a845250117920b718c92bc181` after removing the per-request CSP nonce. The browser used the disposable viewer role for both origins.

- The [Python suite](../../backend/tests/test_storyboard.py) passed 22 cases with one Starlette deprecation warning. It compared the two package versions, checked the local manifests, exercised tampered files and cross-scope access, restored an archive and compared ten data tables around the reads. Both catalogue and endings returned 503 with the correct structured error when the scene or option file was modified. Restoring the bytes restored the same catalogue.
- The [formatter](../../frontend/src/app/shared/playback/story-scorecard/score.spec.ts) and [player logic](../../frontend/src/app/shared/playback/fictional/story.spec.ts) passed 41 tests. A at minutes 37 and 39 met the deadline. B had one arrival at 37 with the other still incomplete at 45. Changed A at 37 and 41 tied B at one point each. An arrival exactly at 40 counted. Cosmetic changes did not award points.
- In the first Chrome run 11 of 12 focused cases passed, including all three new browser regressions. The [scorecard cases](../../frontend/e2e/story-scorecard/lantern.spec.ts) exercised keyboard-only reduced motion without WebGL, changed A and B, retry, focus restoration and revocation. The [player cases](../../frontend/e2e/lantern/verify.spec.ts) covered camera changes, fullscreen, graphics recovery, the 360-pixel layout, scope changes, reload, sign-out and connection interruption.
- In Geography, switching to Story A after an uncovered seek to second 45 on B did not show the expected zero cursor within 15 seconds. Two reads returned 45 before the comparison request. There was no recorded state of the story button, so the cause remains unproven. The [test helper](../../frontend/e2e/lantern/actions.ts) now checks the button is enabled before Enter and active afterwards. It still requires zero, every event step, full coverage, the original comparison, replay and return with unchanged timeouts. Verify this path again on the integrated build.
- The [previous four normal-speed runs](https://github.com/pavanraghavakumar/Digital-Twin/issues/108#issuecomment-8189070582) on 970cea5 exercised A then B and B then A from Geography and Review. The current focused run used a loopback-only page route and browser restrictions on external name resolution and proxy access. This test left the host network connected.

## Repeat on a disposable build

Use the locked local tools and a production build of the revision under test. Leave `AIMI_BASE_URL` unset. From `backend`, run `.venv\Scripts\python.exe -m pytest tests/test_storyboard.py -q`. From `frontend`, run the following checks with a free local test port.

```powershell
node node_modules/vitest/vitest.mjs run src/app/shared/playback/story-scorecard src/app/shared/playback/fictional
$env:AIMI_E2E_PORT = '18948'
node tools/e2e.mjs story-scorecard/lantern.spec.ts lantern/verify.spec.ts --grep-invert unattended
$env:AIMI_LANTERN_REALTIME = '1'
node tools/e2e.mjs lantern/verify.spec.ts --grep unattended
```

Record the actual build and package digests again on an externally disconnected host. Retain the reviewed manifest, observer’s answers, both viewing orders, accessible fallback, focus return and any failed checks. Keep the rights, visual review and disconnected acceptance checks open until the required evidence is attached.
