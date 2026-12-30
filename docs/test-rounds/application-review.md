# Digital Twin v2.4 application review

The [27 December handoff](engineering-handoff.md) records subsequent tests, ticket decisions, updated measurements and [scene screenshots](scene-focus.md). The service observations below describe the earlier installation.

26 December 2026 · Windows engineering trials on main · **HOLD**

Use the [capability matrix](../../documentation/PRODUCT_TRACEABILITY.md), [issue-by-issue verification register](ticket-review.md), [seven-wave order](../../documentation/IMPLEMENTATION_WAVES.md) and [handoff procedure](wave-handoff.md) together. These runs used successive local builds. They cannot supply an independent release decision.

## Integrated library and service recovery

The [scene guide](../scene-guide.md) now covers the land, sea and air library, the separate six-turn game and the exercise tours. The login artwork, navigation, all 24 previews, models and fallback belong in the same build. Run `tools/verify_runtime.py` against a fresh production build to check the local catalogue and source assets, served bytes, entry points, schema, worker and API contract. Use a clean checkout for this check. A different untracked file under public also counts as a source change.

- **#103 and #104**. Chrome visited all 24 cards with WebGL disabled, verified their objectives, timelines and local results, and returned focus to each card. One card in each environment also exercised guide pause, canvas repaint, chapter selection, graphics retry and enlargement. Sign-in passed the narrow, slow-route, validation and same-browser pixel checks. Full device and independent presentation reviews remain open.
- **#111, #112, #115 and #116**. Journal writes now batch validated rows and preload current winners within a bounded query. The authenticated stream wakes on commit, rechecks permissions and still supports replay. Angular resynchronises if event streaming fails and protects in-flight edits. The focused information suite passed 26 tests with all 106 branches in fusion covered. Use the five-session browser profile and the sustained load trial for acceptance. SQL call counts alone cannot establish either target.
- **#79, #114 and #117**. Recovery rechecks privileged authority, file identity, staging integrity and retention ordering. A local test cannot approve the installation, key custody, disconnected recovery or independent security review.
- **#109, #113 and #118**. Continue to require an authorised held-out dataset and independent evaluation. Fictional scores, synthetic training and self-tests cannot clear these gates.

### Verified build 0c4a6e6

The [clean Windows run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/51947721912) passed 723 backend, 241 Angular and 72 standard browser tests. The five-session concurrency checks passed. The six opt-in cases skipped by that job passed separately on 6c89720, before the sign-in change. The production service matched 120 API paths and 102 served assets. The schema check returned `v24_analysis`, SQLite reported no foreign key violations and the worker was running.

| Check | Observed | Limit |
| --- | --- | --- |
| North Hall | Chrome compared two baselines, verified the blocked inspection and three projections, replayed Fast, approved it as a separate owner and recorded completion at 09:54 with 136 staff-minutes. The review was inaccessible after logout. The same rationale, actuals and notes reappeared after signing in again. | An initial attempt timed out restarting the feed after saving an assumption. The unchanged repeat passed. The keyboard test now checks that Start retains focus during a refresh and sends Enter only once. |
| Layout and controls | Edge passed 12 selected checks on repeat. Firefox ESR passed native 125%, 150% and 200% zoom checks and the selected keyboard workflows at 200%. | The first Edge run timed out clicking Submit information. Keep that observation in longer testing. Presentation hardware, assistive technology and human sign-off remain open. |
| Visible change across five Chrome sessions | Twenty writes produced 100 list and map observations with no loss or duplication. Median 71.45 ms, p95 85.80 ms, p99 216.70 ms and maximum 242.90 ms. | All five first-write observations missed 100 ms. A separate 6c89720 trial missed 33 of 100. Both runs include cold samples. |
| Load and restart | Against the same backend at 1db7cff, 100,100 entities survived reopening at sequence 133,102. In 60 seconds the client scheduled six million events, held 5,967,000 upstream and submitted 33,000. All submitted events were durable after two batch retries. | The rate including drain was 506.68 events/s. This misses 100,000/s. The host has two physical cores and about 8 GB of RAM. The independent sustained run is outstanding. |
| Simulation | The synthetic 24-hour schedule took 2.602 s cold and 0.091 and 0.106 s warm with identical results. Paired workloads completed 200, 2,000 and 4,000 jobs. A cancelled batch rejected late publication. | The 48-handover schedule includes queueing and persistence. Its timings do not establish the advertised range on representative workloads. |
| Recovery | The local installer rejected media missing a preview. It verified 1,669 signed files on intact media. Encrypted recovery into a second home restored 80 files and matched the digest and sequence of 12 records. A separate lost-response test retained exactly 204 unique feed records. | Temporary keys and loopback checks leave physical isolation, key custody and independent approval open. |

The revised keyboard check passed all three Chrome rehearsals against the same production bundle. Both Fast runs finished at 09:54 with 136 staff-minutes. Lean finished at 09:59 with 83 staff-minutes. The check retries focus acquisition only. It still requires the real feed request, a 200 response, the 09:30 checkpoint, the correct decision and outcome, and a clean reset in a disposable store.

The following sections describe earlier builds. Keep their measurements separate when comparing runs.

## Follow-up on the scenes

The [clean Windows run on 178c0f4](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/51931162581) passed 698 backend tests with one warning, 202 frontend tests, 60 standard browser cases and the five-session concurrency checks. Local Chrome and Edge each passed the 60 standard cases. This supersedes the outstanding regression note below for that revision. Six opt-in cases were excluded from the standard command.

The subsequent [scene update](../scene-guide.md) integrates the local sidebar, role-filtered scene links, Valley crossing and software projection. It restores the fictional disclosures, adds instructions and corrects playback speed display, seek effects, altitude selection and narrow-screen captions. The first expanded run counted an empty damage message as a damage entry. The message now has its own element. The test requires an empty item list and the visible explanation. Use the current main Actions result for the full run. All earlier fingerprints, screenshot counts and entry hashes below apply only to the builds on which they were captured. No human sign-off was supplied.

### Guided playback on 1415f70

The local Angular run passed 226 tests in 23 files. Chrome passed all 17 standard cases in the combined combat, training, Yard and Lantern player rerun. Four opt-in unattended presentations were outside that command. The earlier Yard attempt timed out while opening the directory. It now waits for the specific Glass Yard row before following its Training areas link. The speed checks require the selector to agree with the 1× playback clock, including on reset. A 360-pixel fallback check verifies that all six vehicle labels clear the turn caption.

The native Firefox ESR 153.9.0 check originally tried to focus an identically named shortcut inside the closed navigation drawer. After targeting the visible exercise tab and checking focus, the run passed the 125%, 150% and 200% native zoom samples, administrative roles, planning, review, Yard and the first Valley crossing turn by keyboard at 200%. The trial emitted WebGL viewport and depth-filter warnings and a Firefox-internal shutdown error. Reference-device approval remains open.

The local production check fetched all 68 bundled assets, both entry pages and protected deep links, compared 120 API paths, confirmed the running worker and verified SQLite quick-check and foreign-key integrity in both installations. The guided entry digest is `5404f2d89e3cba78fad60da649223d4c5ee42f55977706c1431535d616899dde`. The asset catalogue digest is `0606fe4ae87fe86ccc6eea2cbf21b90c23dd7e2efa4cb7fad8fc5c0c9c986a32`. The five-exercise review installation is separate from the operator's data. The local scene gallery contains 18 updated screenshots and four earlier practice screenshots. See the [guide](../scene-guide.md) for a selection.

## Coverage and acceptance

The GitHub read-back covers 117 issues with 744 checklist lines. There are 116 delivery tasks and master tracker #107. PR #110 was reviewed separately. Engineering notes were added to all 65 outstanding delivery issues and the master. The 489 open checklist lines, task order and dependencies were retained. No issue was closed in this pass.

- Ticket closure is 51 of 116 delivery tasks, or 43.97%. It is a tracker statistic. Code exists on both sides of that boundary. The issues mix implementation, multiple tests, measurements and external approval, and the open checklists do not give an audited implementation-only denominator. An overall implementation percentage would be misleading.
- Independent wave acceptance is 0 of 7, or 0% by signed wave gates. Earlier technical completions still have recorded holds. Review evidence must identify the same candidate, data, reviewers and unresolved findings.
- Preserve the blocks on #65, #76, #80, #101, #102 and #106. Maintain separate evidence for model review, product performance, accessibility, artwork, recovery and human acceptance. The automated review runner cannot sign for a reviewer.

## What changed and how to check it

| Area | Behaviour and evidence |
| --- | --- |
| Access and navigation | Sign-in, password visibility, retry, password rotation, focus, responsive menus, authenticated landing pages and role-specific administration. The browser suite uses separate administrator, auditor, planner, reviewer, decision owner and viewer grants. Server-side scope, version and action checks still apply. |
| Exercises and evidence | Package management, recorded picture, changes, conflict resolution, baselines, plan versions and queued simulations. Search and selection in comparisons are independent. A bounded results list keeps controls reachable. Verification stamps identify the data being checked. |
| Decision trail | Compare saved results, review and approve independently, inspect execution, historical review and corrections. Projected outcomes remain distinct from recorded work. An optional chapter appears only with a usable entry or an error. |
| Information | Authorised operator and business records, history, evidence and conflicts, durable changes and recovery, live list and map, freshness and replay. The [workflow guide](../expanded-workflows.md) covers source and version rules. No live sensor or military protocol bridge is included. |
| Studies | Batches, rehearsals, Monte Carlo results, recommendations and model review. Study history follows a new detail route, clears stale paging and preserves deliberate tab choices on refresh. [Offline evaluation](../offline-model-evaluation.md) keeps synthetic checks separate from independent validation. |
| Scenes | Local Glass Yard, Cloud Field and Blue Quay, scripted tours, projected playback, optional Lantern Basin and graphics fallback. A fictional scorecard is never evidence of a learned model. |
| Operations | Archive preview, verification, recovery, local health, upgrade and rollback checks. [Disconnected operation](../offline-operation.md) describes the administrative procedures. Operator-only maintenance stays outside the browser where the runbook requires it. |

## Regression evidence

The [run register](application-runs.json) includes local log digests, finish times and observed summaries. The intermediate Chrome repeat records two failures. The Lantern capture is covered by the successful Lantern retest. The concurrent source list error is covered by the journal tests, six-reader experiment and final five-case Chrome run. Six opt-in Chrome cases are counted separately from the 60-case standard run. These figures describe separate trials on this machine. A full rerun after the last journal fix is outstanding.

The full Python coverage run passed 666 tests in 1,522.41 s with one upstream test client deprecation warning. A separate 37-test focused run passed in 70.50 s. These runs overlap. Branch counts were fusion 72/72, picture 287/304, simulation 171/174, options 124/128 and batches 77/80. Ruff, import boundaries, OpenAPI matching, package checks, two-scope replay and the Wave 4–5 register check passed.

The first integrated run passed 194 Angular tests and all 60 standard Chrome cases. Separate opt-in Chrome runs passed four uninterrupted 1× playbacks, covering geography and review in both orders. The five-session latency test completed with a failed product threshold. The initial Edge pass found a difference after mobile reflow in the sign-in background. Two captures differed by small colour values under a translucent backdrop. The sign-in surface now uses an opaque gradient and the comparison fixes the focus and pointer state before checking the complete form image.

Firefox ESR 153.9.0 passed shell, dialog and table checks at native 125%, 150% and 200%, plus keyboard and role checks covering administration, audit, planning, decisions, review, exercise selection, evidence and Yard playback at 200%. Firefox emitted a WebGL viewport warning and a browser-internal shutdown error. This is a subset of the Chrome workflows. The automated accessibility checks do not constitute a manual screen-reader or hardware sign-off.

## Final changes and retests

The [first clean Windows build](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/51927904734) passed 698 Python tests with one warning, 202 Angular tests and 57 standard browser cases. Its overall status was failed. The other three cases exposed the separate fullscreen expectation, selection during a story-pair replacement and a seek before the slider maximum changed. The test now verifies the new saved run identity and the restored original identity. The return-flight test waits for both the pressed state and the new 130-second bound before seeking, then checks that both return to the original state. A local Edge repeat additionally detected a keyboard activation during baseline navigation. The test now verifies the destination, button readiness, keyboard focus and dialog opening. All three changed workflows passed together on Edge. Use the latest Actions result for the complete post-change run.

The coordinated production build passed generated client matching, lint, Angular compilation and **202 tests in 20 files**. The full browser pass on the preceding integrated build covered 60 standard Chrome cases and 27 Edge cases. Subsequent visual inspection exposed stale Pending entries in completed study histories, singular attempt wording, raw availability labels and a misplaced deadline caption. Changes now tie the caption and bars to the same exercise-time extent, including late outcomes and next-day timestamps. The new history logic reconciles a matching terminal detail without overriding an unrelated selection. The updated planning runs passed twice for Fast and once for Lean. Batch, rehearsal, fitted advice, Monte Carlo and the corrected Lantern comparison capture passed again. No check relies on ignoring a mismatched image. Edge passed five repeated byte comparisons with CPU rasterization isolated to that image test. The regular WebGL and application checks use their normal browser settings.

A browser rerun found a 500 while fetching information sources. Six simultaneous readers across 24 new SQLite journals reproduced 25 locked opens in 144 attempts. SQLite could return BUSY immediately during initial WAL negotiation. The fix retries setup only, closes each failed connection and stops on persistent contention with a 503. It never repeats the request transaction. The identical six-reader experiment completed 144/144 opens after the fix. All 18 information tests passed, including concurrent first reads, persistent contention, unrelated errors and caller exceptions. These focused tests followed the full Python run. They must not be added to its count.

The disposable browser server previously looked for a different heartbeat file than its worker wrote. It now passes the same path to both processes and checks worker status before recording the overview. The review scripts wait for settled source, decision, archive and study data, avoid credentials and retain separate comparison and scorecard images. One earlier attempt tried to locate a playback cue after switching to the scorecard. The corrected test reads the comparison panel directly.

## Repeatable engineering checks

After publication of the application code in `744a49b`, fresh five-session runs in both Chrome and Edge passed racing writes, idempotent replay, CSRF, revocation and audit checks. Firefox ESR repeated its keyboard and zoom subset successfully. The expanded Edge run caught a fullscreen test expecting text from a separate local revision. The corrected test checks all three required synthetic and fictional notices in fullscreen. Its Chrome and Edge reruns passed, including seek, context loss and reset. That test-only change affects the handoff fingerprint. The records below remain tied to the original inputs.

The automated capture used the same source fingerprint `bdaee720e5e8c7fbb480b8b804b5a396ee4f48e8a60e56a6a75818331070eaec` and the same EX-VERIFY package for the three runs. The fingerprint covers the inputs listed in `tools/wave_handoff.py`. It differs from a Git commit ID. Read the adjacent `.observation` records and criterion JSON files for each result. Logs containing local user paths remain with the operator, with digests in the capture summaries.

| Capture | Passed | Observations and remaining gates |
| --- | ---: | --- |
| [Wave 4](engineering/wave-4/engineering.json) | 6 | F04–06. Two submissions returned matching output hashes in 1,213 and 101 ms including the queue. A changed current state did not change the frozen input. Two feasible options, a half-hour shortfall, baseline mismatch and decision history were checked. #65 remains open. |
| [Wave 5](engineering/wave-5/engineering.json) | 4 | F07–08. Four-minute execution delay linked to supporting evidence, visibility at decision time, preserved notes, a full offline run and post-restart records. The first invocation preceded bundle completion and failed preflight. These files are from the successful rerun. Eleven additional review conditions remain. |
| [Wave 6](engineering/wave-6/engineering.json) | 4 | F09–11. Three of five met the objective. With one failure, the denominator fell to four and retry remained available. The handover delay was traced, and a change in counts from 400/350/250 to 399/351/250 opened its source. Twenty-three additional review conditions remain. |

That gives **14 of 20 (70%)** of the original locked product tests with new machine captures, covering eight feature groups. F01–03 were outside these three capture suites. The denominator excludes the expanded and independent gates. Separate browser evidence cannot silently fill a missing review observation.

## Measurements and open findings

The [latest five-session trial](../measurements/information-latency-integrated.json) yielded 100 paired observations, none lost or duplicated, with 45 at or above 100 ms. Median was 95.85 ms, p95 147.10 ms, p99 219.70 ms and maximum 227.10 ms. See the capability matrix for intake, processing, persistence, delivery and browser timings.

The [batched trial](../measurements/information-load-batched.json) scheduled 6,000,000 records on 10,000 entities over 60 seconds. Client admission held 5,953,000 upstream. All 47,000 submitted records persisted, with zero submission errors. Including drain this measured 716.75 events/s. The [100,100-entity trial](../measurements/information-scale.json) is separate. Neither result supports a claim of 100,000 events/s. Repeat with a generator that can actually deliver the target on representative hardware. The [synthetic simulation trial](../measurements/simulation.md) covers a 24-hour, 48-handover case only.

The [navigation profile](../measurements/scene-cycles.json) switched among three scenes four times without a page reload. Median time to interactive tour controls was 430.32 ms. Play-to-pause feedback took a median 107.64 ms. All 720 animation callback intervals were within 33.3 ms. After collection, each cycle retained 541 DOM nodes and 32 listeners. JavaScript heap rose from 9,648,392 to 10,897,288 bytes. This short trial neither measures GPU allocations nor rules out a longer-term leak.

The engineering host has two physical cores and approximately 8 GB RAM. Test the designated presentation host separately. Authorised held-out model observations, independent adversary and scheduling reviews, isolation and security assessment, complete browser/device coverage and named human acceptance remain outstanding.

## Screen review

An additional [Windows run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/51929086102) identified a one-tenth-second discrepancy when the test read a slider before the last pause frame had rendered. A separate Chrome run did not observe the expected feed start. The tests now wait for the restored Play button and require the start request to return 200 before checking the Pause control. Both tests passed on Chrome and Edge. The North Hall test measured 283 ms to the table and 480 ms to geography in Chrome, and 188 ms and 710 ms respectively in Edge. These are individual exercise observations with a different clock boundary from the five-session operational benchmark.

The [visual evidence index](screens/README.md) links to selected captures. The complete on-device gallery in `artifacts/verified-screens/index.html` contains 60 earlier screenshots across 41 named views and 64 updated screenshots across 45 named views. The earlier set used an archived build and separate disposable data. Four new views have no equivalent baseline. Overlays, individual drill-downs, keyboard focus states and fallback modes count as views, not independent product features.

The layout suite covered 19 named pages at 1920×1080, 1536×864, 1366×768, 1280×720, 1024×768, 768×1024, 1024×576, 853×480, 640×360 and 360×800. The final three landscape sizes approximate zoom at 125%, 150% and 200% on a 1280×720 display. It checked horizontal overflow, tiny controls and duplicate IDs, then ran axe at 1366×800. Additional desktop-only and mobile-only captures extend coverage. Each individual screen was not tested on every browser at every zoom setting. The latest Chrome targeted rerun passed the three responsive workspace roles, multi-session information and sign-in image checks. The four corresponding Edge layout and image checks passed.

## Local operation

The original service exposed 59 paths. After the controlled restart the registered API and worker reported `v24_analysis`, 120 API paths, 63 matching static files and paused feeds. The verification checked the actual served entry pages, including deep links, and compared every asset to the fresh production output. Five live Chrome checks passed for the public shell, protected links, keyboard focus, sign-in layout and automated accessibility. Authenticated workflow runs used isolated databases to avoid changing the operator’s records.

To use the operator’s existing data, open [the registered installation](http://127.0.0.1:8765/login). Use an existing authorised account and its current password. The owner-only initial credential file is in `%USERPROFILE%\.aimi\credentials.json`. Rotated passwords take precedence. Never attach credentials or the runtime store to a ticket. Run `backend\.venv\Scripts\python.exe tools/verify_runtime.py` from the repository root to compare the served routes, entry pages and static assets against local files.

The existing installation had two exercises, North Hall and Glass Yard. The local upgrade kept the original accounts, grants, paused feeds and evidence and retained a protected rollback copy. It did not replace the installation with the disposable browser test data. Verified local exercise packages are in `artifacts/verified-exercises`. An authorised administrator can import additional exercises through Scenario management and assign scoped access. Import only the desired missing packages. Do not reset the store to obtain sample data.

### Reviewed five-exercise installation

The software under review was built from an export of the current main index. A separate in-progress sidebar and 3D change was editing the same checkout and replacing the development web bundle during verification. Its edits were preserved separately from this publication. Changes to the working copy can make its handoff fingerprint differ from the recorded one. The application at port 8765 continues to use the shared development bundle. Use the following isolated instance to see the exact reviewed interface.

Open [the reviewed local build](http://127.0.0.1:8877/login). It has its own SQLite database and standard first-run accounts. The original installation was left separate. Use the initial credentials in `%USERPROFILE%\.aimi-verified-v24\credentials.json` on this Windows computer. Change the initial password when prompted. The six user names are `admin`, `demo-planner`, `demo-owner`, `reviewer`, `viewer` and `auditor`. They have different landing pages and exercise grants. The verified inventory contains North Hall, Glass Yard, Cloud Field, Blue Quay and Lantern Basin. Feeds start paused. Use an authorised exercise control to start a feed.

Local validation checked SQLite integrity and foreign keys, schema `v24_analysis`, the running worker, all 120 API paths and all 64 production assets. Five Chrome checks also passed against this instance. The entry digest is `b46ab64d0b6d6fb3a15df1ee242dd390bdf7f0fb75841751ae32bb748a914d1e` and the asset catalogue digest is `08deba328d970e48d7c10693d55b8e04e63c8e793c71a30db8149b422b84b4d4`.

After a reboot, start the verified local instance from the repository root using the existing bundle on this machine.

~~~powershell
backend\.venv\Scripts\aimi.exe demo start --port 8877 --home "$env:USERPROFILE\.aimi-verified-v24" --web "$PWD\artifacts\verified-v24\browser"
~~~

To stop only that instance use `backend\.venv\Scripts\aimi.exe demo stop --home "$env:USERPROFILE\.aimi-verified-v24"`. None of the development databases, login secrets or generated runtime directories are included in the repository.
