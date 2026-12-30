# Pier Watch · 30 December 2026

## Scope

This was a Windows engineering check of the planning interface, role boundaries and 3D practice on main. It used Chrome 159.0.8154.113, the local Qwen2.5 0.5B Instruct model, temporary accounts, an isolated database and the real simulation worker. The [manual guide](../presenter/pier-watch-3d.md) includes the exercise description and inputs. The walkthrough used browser controls driven step by step through Playwright. The edited video shortens waits and adds narration to the recorded application sound.

On the normal installation, the test checked the served bundles, health response, sign-in screen and blank username validation at [the local login](http://127.0.0.1:8765/login). The authenticated test exercises and synthetic approvals stayed in the isolated store. Deployment retained older hashed assets for open tabs and updated the entry page without a service restart.

## What each role could do

| Existing account role | Verified action | Boundary |
|---|---|---|
| Administrator | Generate, review, validate and save the exercise | Platform management alone does not expose the exercise decision form |
| Planner | Freeze the baseline, generate plans, run and match projections, play the guided battle, save a comparison and resume the feed | No decision submission |
| Decision owner | Inspect the saved timeline and record an approval from a comparison | No interactive trial or matching job on the result |
| Reviewer | Inspect source reports and save a review note | No decision submission or new simulation |
| Viewer | Read the outcome, review note and plan timeline | No feed start, new trial or note entry |
| Auditor | Find the decision event, actor and exercise scope | No extra exercise assignment |

No account or role grant was added on the normal installation. The new guided game requires both exercise read and run execution grants in the current exercise. The existing standalone fictional library remains separate. Losing read access hides the preview. Losing execution access prevents a new interactive variation.

## What was measured

| Item | Observed result |
|---|---|
| Generation | Local provider, external consent off, draft edited before confirmation |
| Baseline | 08:05 exercise time, no gaps in the test snapshot |
| Planning | Eight combinations produced four alternatives |
| Projections | Current plan finished at 08:37 with 96 staff-minutes. Alternative 1 finished at 08:31 with 130 staff-minutes |
| Automatic analysis | 1,424 and 2,000 on-time completions respectively in 2,000 paired draws per option. The automatic study kept 24 timelines per plan for replay and local scoring |
| Choice | The local model suggested Alternative 1. The test decision owner selected it in a different session |
| Harbour Watch | Three prompted choices in four phases. The fictional result was 17–13. Returning to the saved projection preserved its result |
| Execution and review | Four synthetic reports yielded a recorded finish of 08:49 and 105 staff-minutes. The 08:45 checkpoint was missed by four minutes |
| Evidence | The reviewer note survived a refresh. The report contained all three activities. The auditor found the owner event |

## Regression checks

- All 826 Angular unit tests passed in 102 files, including permission loss, saved versions, matched conditions, duplicate suppression, stale job recovery and the no-canvas preview.
- The 167 targeted Python tests passed across the permission matrix, authentication, decision path and integrity, exercise directory, authoring, defence exercises and collection plans. These were focused backend suites.
- Chrome covered the plan list, pinned comparisons, three interactive choices, a stable result digest on return, clock preservation when switching plans, delayed samples, keyboard focus and the read-only result path. The browser exercised the local image fallback with the canvas interface disabled.
- The live-record test included an explicit change, a revised baseline, a separate rerun and recovery of the live status stream. The original projection remained available.
- The ten collection walkthroughs covered land, air, maritime, stores, equipment and multi-domain exercises. Separate sessions provided the owner approval. The depot case passed when rerun without a concurrent build. The automatic study also passed in isolation after a timeout during overlapping graphics work. No timeout was extended.
- Two additional offline creator cases passed for equipment and air. They checked that the header, domain-specific 3D preview and brief appeared in that order without overlap. Each case used a real local draft, a saved exercise, matched projections, sampled playback, an owner decision and a reviewer session.
- The Chrome count is 28 distinct tests. It includes one option layout, five planning recovery, four planning and analysis, one automatic study, one business record revision, one sample replay, one scene results, two guided battle and role, ten collection and two creator cases. Repeated runs of a test count once. The filmed walkthrough is separate.
- The test environment logged a DOM-emulator canvas warning, a Starlette test-client deprecation and intermittent Windows transport resets during browser connection shutdown. Keep these separate from application assertions. The filmed exercise recorded no page exception, external network destination or failed application API response.

The final entry bundle was `main-KACUUDLG.js`. These results cover the listed Windows and Chrome paths across successive builds. They do not establish independent customer acceptance, AI validation, security assessment, a sustained event rate, a latency guarantee or compatibility on every release machine.
