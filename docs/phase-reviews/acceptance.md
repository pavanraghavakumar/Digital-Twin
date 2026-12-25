# Wave 1 acceptance review

**60 criteria reviewed · 48 verified locally · 12 partial.** Counts apply to individual criteria, not completed GitHub issues. The [phase decision](wave-1.md) remains on hold. The candidate, test counts and issue digests are in the [evidence manifest](evidence.json).

On 25 December 2026 the live GitHub wave label returned exactly issues 1–14. All 14 bodies matched the reviewed copies and there were no issue comments. The [regression report](qa-results.md) describes the additional failure cases and fixes. Criterion text below is preserved in source order. Each section links the test files or report needed to repeat the observation. “Verified locally” is restricted to this candidate and its synthetic fixtures. “Partial” means at least one prerequisite, environment, future integration or independent review remains open. No status here closes an issue or supplies a human signature.

The dependency graph has no cycle. Work can begin independently on #1, #2, #3, #8 and #13. Use the ordered integration points in the [phase report](wave-1.md#integration-order) before merging or accepting downstream work.

## [#1](https://github.com/pavanraghavakumar/Digital-Twin/issues/1) · Set up the offline workspace, build checks and module boundaries

No prerequisite issue. See [test_boundaries.py](../../backend/tests/test_boundaries.py), [test_http.py](../../backend/tests/test_http.py), [check.py](../../tools/check.py), [rebuild.py](../../tools/rebuild.py).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 1.1 | A clean checkout builds both applications and runs a smoke test with local dependencies. | Verified locally | Two isolated installations built the backend environment and production web bundles from local caches. Both ran API and launcher smoke tests against disposable stores. The real compiled SPA also reached its loopback API. |
| 1.2 | A forbidden dependency from core to dt or from feed to persistence fails the boundary check. Product modules may depend on core. | Verified locally | The import test injects core → bridge → product and feed → SQLite, reports both offending paths and allows product → core. The real module tree passes. |
| 1.3 | A deliberate incompatible API edit breaks the contract job. Generated files reproduce cleanly. | Verified locally | Changing staff_minutes to hours raised the contract drift error. The unchanged schema exported identically and TypeScript regeneration matched the checked-in candidate. |
| 1.4 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | The two cache-only trees needed no runtime store or model library. Rejected imports and the in-memory incompatible export left application sources and exported files unchanged. |

## [#2](https://github.com/pavanraghavakumar/Digital-Twin/issues/2) · Verify and lock the presentation laptop toolchain

No prerequisite issue. See [test_launcher.py](../../backend/tests/test_launcher.py), [session_smoke.py](../../tools/session_smoke.py), [README.md](../../frontend/README.md), [evidence.json](../../docs/phase-reviews/evidence.json).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 2.1 | Two clean builds resolve the same versions and serve the compiled frontend and runtime entirely locally. | Verified locally | The two rebuild manifests have identical resolved Python packages, lock digests, exported schema, TypeScript and every browser file. The production server returned the local shell and all page resources came from loopback. |
| 2.2 | Record four cores, 16 GB RAM, accelerated WebGL 2 and 10 GB free as the initial floor. Measure actual space for packages, staging, archives and rollback. Give an actionable failure for each unmet prerequisite. | Partial | Preflight checks all four limits and estimates local staging plus rollback. A simulated 11 GB free with 14 GB required failed early. Actual hardware has two physical cores and 8,379,490,304 RAM bytes. Full content and archive disk sizing awaits the presentation package. |
| 2.3 | Run the English shell on current Chrome, Edge and Firefox ESR. Record actual versions and the five-session test configuration. | Verified locally | Chrome 159.0.8154.113 and Edge 159.0.4402.78 each passed nine browser checks. Firefox ESR 153.9.0 passed the English shell and native 200% zoom smoke. Five separate Chrome contexts also used five valid disposable server sessions, with one committed edit, four conflicts and independent revocation. Browser sign-in is a later identity feature. |
| 2.4 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | The process checked the library loaded by Python itself. Version 3.52.0 was rejected, 3.51.3 accepted and a too-small staging volume rejected before startup. The installed 3.53.1 passed. Physical network disconnection is a separate rehearsal. |

## [#3](https://github.com/pavanraghavakumar/Digital-Twin/issues/3) · Create the v2.4 SQLite schema and verify on-disk integrity

No prerequisite issue. See [test_db.py](../../backend/tests/test_db.py), [data-dictionary.md](../../docs/data-dictionary.md), [evidence.sql](../../fixtures/db/evidence.sql).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 3.1 | Confirm 71 strict tables, 32 explicit indexes and 65 triggers for the supplied baseline. Record any separately reviewed follow-up migrations. | Verified locally | Fresh v24_initial produced exactly 71 STRICT tables, 32 explicit indexes and 65 triggers. Alembic metadata is separate. No follow-up application migration was needed. |
| 3.2 | Insert a valid decision with supporting links first, two executions, a corrected outcome and an activation preserving the old generation. Test all 21 invalid-operation cases including extra feeds, competing reservations, wrong-scope activation, evidence edits, final activity changes, concurrent executions and frozen-case edits. | Verified locally | The valid fixture inserted supporting evidence, two executions and the corrected outcome. Activation preserved the first generation. Each of 21 rejection cases failed for its intended guard and rolled back. |
| 3.3 | On the verified runtime check foreign keys, integrity, concurrent WAL reads and restart on a real file. An existing store never receives the fresh creation script. | Verified locally | Real local files passed integrity and foreign-key checks after reopen. A WAL reader kept its original snapshot during activation. The fresh migration rejected an existing unversioned store unchanged. |
| 3.4 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | Bad connection settings, unsupported storage and schema changes stopped admission. Each negative fixture starts from validated parents and checks rollback, so an unrelated missing parent cannot count as a pass. |

## [#4](https://github.com/pavanraghavakumar/Digital-Twin/issues/4) · Make writes atomic across scope, generation, audit and event publication

Integrate after #3. See [test_transaction.py](../../backend/tests/test_transaction.py), [test_http.py](../../backend/tests/test_http.py).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 4.1 | A racing reset, stale lease, stale head or failed audit produces no business write or stream notification. Historical keys remain readable under the original scope. | Verified locally | Activation between validation and write, stale heads and leases raised a conflict. Injected audit, enqueue and trigger failures rolled back the unit. Old evidence remained available by original generation. |
| 4.2 | Identical exercise times replay by committed sequence across reports, assumptions, decisions and corrections. UUID order cannot change results. | Verified locally | Replay sorted equal-time events by committed receipt sequence. Out-of-order IDs did not determine the material event order. |
| 4.3 | Test two concurrent writers and demonstrate a bounded busy error with a correlation ID. | Verified locally | Competing writers at version 3 produced one revision at version 4. The loser received 409 VERSION_CONFLICT and version 4. An occupied write lock produced bounded DATABASE_BUSY with the same correlation ID. |
| 4.4 | Exercise the allowed and denied paths, including an out-of-scope or stale request. Verify synthetic origin and audit behaviour, then update the applicable API contract and tests. | Verified locally | Allowed writes published the revision, audit and stream event together. Unauthorised and stale paths committed no business mutation. HTTP tests also checked origin, schema and permission rechecks. |
| 4.5 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | The two-writer, scope-switch and injected-failure cases verified the winning version, original history and unchanged event count on rejection. |

## [#5](https://github.com/pavanraghavakumar/Digital-Twin/issues/5) · Capture, verify and retain complete offline archives

Integrate after #3, #4. See [test_archives.py](../../backend/tests/test_archives.py), [test_cli.py](../../backend/tests/test_cli.py), [recovery.md](../../docs/recovery.md).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 5.1 | Preflight staging and rollback space. Missing dependencies identify their keys, preserve the active generation and leave the last verified copy intact. | Verified locally | Space and dependency checks rejected the candidate and identified the missing original key. The active generation and prior verified catalogue remained available. |
| 5.2 | Mark verified only after integrity, foreign keys, file sizes and hashes, dependency checks, decision links and representative offline replays pass. | Verified locally | Verification checked the database, membership, links, dependency hashes, sizes and representative replay. Corrupting a stored copy invalidated it and left its predecessor selectable. |
| 5.3 | Keep five verified snapshots per scope and active rollback protection. Reclaim only content unused by current, archived and historical replays. Other scopes keep publishing. | Verified locally | Six captures retained five verified versions. Shared model content and the protected rollback survived rotation. A separate exercise could publish during capture. |
| 5.4 | Exercise the allowed and denied paths, including an out-of-scope or stale request. Verify synthetic origin and audit behaviour, then update the applicable API contract and tests. | Verified locally | Global archive permission, confirmation, revoked access and the CLI password check were exercised. The API returned permitted metadata with synthetic origin and audit records. The backup CLI refused unknown databases before asking for credentials and preserved their file bytes. |
| 5.5 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | Missing and changed model bytes prevented verification. Interruption at capture left no selectable partial copy. Recovery reopened the prior pointer and retained the verified set. |

## [#6](https://github.com/pavanraghavakumar/Digital-Twin/issues/6) · Recover and activate a verified archive without losing history

Integrate after #5, #4. See [test_archives.py](../../backend/tests/test_archives.py), [activation.py](../../backend/aimi/core/recovery/activation.py).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 6.1 | Restoring a non-initial snapshot recovers the original decisions, reports, clocks, artwork hashes and replay. Current permissions still apply. | Verified locally | An evidence-bearing snapshot restored into a new generation. The exercise clock, supporting evidence, references, original artwork and retry state matched. Current grants governed access and expired leases stayed unusable. |
| 6.2 | Wrong schema, missing original art, storage exhaustion or verification failure leaves prior state active. No newer asset is substituted. | Verified locally | Injected disk shortage, incompatible schema, wrong digest and missing original rejected restore. The previous generation stayed active. No alternative artwork was substituted. |
| 6.3 | Interrupt before and after the switch. Restart discards the uncommitted candidate or finishes the committed activation exactly once with an audit entry. | Verified locally | Crashes at capture, before activation and after activation recovered deterministically. Reusing a completed operation returned the saved mapping and one activation record. |
| 6.4 | Exercise the allowed and denied paths, including an out-of-scope or stale request. Verify synthetic origin and audit behaviour, then update the applicable API contract and tests. | Verified locally | The API required a valid session, CSRF, global permission, confirmed preview and expected generation. Stale or unauthorised requests could not switch scope. The audit and contract were checked. |
| 6.5 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | The non-initial snapshot trial preserved historical evidence and invalidated pending work safely. Both interruption sides reopened without duplicate switches or loss of the outgoing copy. |

## [#7](https://github.com/pavanraghavakumar/Digital-Twin/issues/7) · Migrate v2.3 stores and quarantine ambiguous history

Integrate after #3, #5, #6. See [test_legacy.py](../../backend/tests/test_legacy.py), [test_cli.py](../../backend/tests/test_cli.py), [v23.sql](../../fixtures/legacy/v23.sql), [recovery.md](../../docs/recovery.md).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 7.1 | A legacy fixture migrates with matching counts, roster, decisions, references, hashes, event order and reconstructed projections. Validate foreign keys and integrity after restart. | Partial | The admitted two-exercise synthetic user_version 20300 profile reconciled counts, roster, hashes, decisions, event order and rebuilt projections on restart. An authoritative v2.3 database and DDL were unavailable, so no other source shape is certified. |
| 7.2 | Original replay uses pinned assets or states what is missing. Ambiguous rows never become recorded evidence. | Verified locally | The fixture retained the original model key on physical file loss and blocked full replay. Ambiguous attempt and decision links were quarantined without fabricated evidence or variance. |
| 7.3 | Stop mid-migration and demonstrate safe resumption or rollback to a verified snapshot. Restore a migrated copy and compare the same checks. | Verified locally | Interruption preserved the source and verified rollback. Retrying to a separate candidate succeeded. A reopened and restored copy matched the reconciliation results. |
| 7.4 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | The original active feed remained attached to its named exercise. The other started paused. Unsupported schema or an ambiguous feed stopped the switch. Missing artwork kept the evidence key and a migration issue. |

## [#8](https://github.com/pavanraghavakumar/Digital-Twin/issues/8) · Standardise API validation, errors, origin and safe retries

No prerequisite issue. See [test_http.py](../../backend/tests/test_http.py), [session_smoke.py](../../tools/session_smoke.py), [openapi.json](../../contracts/openapi.json).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 8.1 | JSON including lists, health and errors carries data_origin=synthetic. Binary or empty responses have X-Data-Origin. Distinguish recorded, projected, assumed and scripted values with basis. | Verified locally | JSON resources, lists, health and problem bodies carried synthetic origin. Binary assets returned X-Data-Origin. The middleware sets the header for every response. Typed basis values and the client distinguish recorded, projected, assumed and scripted evidence. |
| 8.2 | Same-body retries return the original response. Changed body yields 409 IDEMPOTENCY_MISMATCH. Stale updates return 409 VERSION_CONFLICT with the current version. Revoked access cannot replay a response. | Verified locally | Same-body retries returned the saved reply. A new payload on the same key failed with IDEMPOTENCY_MISMATCH. A stale edit returned VERSION_CONFLICT. Revocation blocked cached reads and racing clients emitted one change. |
| 8.3 | Test the §9.1 status catalogue using application/problem+json with type, title, status, code, correlation_id and field errors. Avoid local paths and identify failed parts. | Verified locally | HTTP responses exercised the status and code catalogue with application/problem+json, correlation and safe fields. Invalid media, oversized input, extra fields and private exception text were tested. |
| 8.4 | Exercise the allowed and denied paths, including an out-of-scope or stale request. Verify synthetic origin and audit behaviour, then update the applicable API contract and tests. | Verified locally | Only server-checked authority, session and CSRF allowed writes. Cross-origin and external Host requests were refused. A failed audit left version 1 and no replay row. The runtime contract matched the export. |
| 8.5 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | Pagination returned 50 and 1 of 51 with the final cursor empty. Altered scope or generation failed cursor checks. Missing If-Match produced a field error. Binary content had an origin header. |

## [#9](https://github.com/pavanraghavakumar/Digital-Twin/issues/9) · Run leased jobs in a bounded worker and recover interrupted tasks

Integrate after #4. See [test_worker.py](../../backend/tests/test_worker.py), [queue.py](../../backend/aimi/worker/queue.py).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 9.1 | Duplicate submissions create one queued or running task. An expired worker cannot publish after reassignment or reset. | Verified locally | Duplicate active keys identified the same work. Lease expiry permitted reassignment. The original worker could not publish after reassignment, capture or generation replacement. |
| 9.2 | Crashes before and after commit produce one result. One failed computation leaves sibling batch jobs runnable and appears in health. | Verified locally | Injected loss around commit recovered a single result. Three failed attempts were traceable without blocking a sibling. The real process pool produced a usable heartbeat and safe failure log. |
| 9.3 | Verify pool limits and retention without deleting durable evidence or generation-long feed receipts. | Verified locally | Pool sizes for 1, 2, 3, 4 and 12 CPUs were 1, 1, 1, 2 and 2. At 24 hours, ordinary replies and live events expired while evidence and generation receipts remained. |
| 9.4 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Verified locally | The stale worker changed neither output nor event count. Pre-commit loss remained recoverable. Third failure or final lease expiry became terminal with no secret in logs. |

## [#10](https://github.com/pavanraghavakumar/Digital-Twin/issues/10) · Start and stop the complete local stack with health checks and safe logs

Integrate after #1, #2, #9, #8. See [test_launcher.py](../../backend/tests/test_launcher.py), [test_http.py](../../backend/tests/test_http.py), [test_worker.py](../../backend/tests/test_worker.py).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 10.1 | A fresh offline start comes up paused with zero third-party requests. Restart retains intentional pauses and resumes only previously running work. Stop terminates all three processes cleanly. | Partial | The real API, worker and authenticated feed launched paused. Browser resource checks found only loopback traffic. Restart restored saved running or paused intent and left the pending interval and prior receipt intact. Publishing missing scenario parts belongs to #35–37. Physical disconnection remains unverified. |
| 10.2 | Failed health checks explain the failing component. A stopped feed leaves the rest usable. Secret and report-text fixtures never appear in logs. | Verified locally | Missing web assets, an occupied port and simulated worker launch failure identified the component and cleaned only owned children. Losing the feed degraded health while API reads continued. Logs excluded supplied credentials and payload text. |
| 10.3 | Exercise security-event forwarding to history and return synthetic origin on health and failures. | Verified locally | Denied operations generated security history independently of business writes. Health and problems included synthetic origin and correlation. A mismatched feed credential received 403. |
| 10.4 | Add reproducible tests for the worked example and both edge cases above. Record the observed result, including state that must remain unchanged on failure. | Partial | The launcher test exercised a pending interval, deliberate pause, stopped feed, occupied port and failed worker start. The queued probe ran once and produced 195. The saved feed clock stayed at 5000 and one receipt remained. Actual resend and confirmation need the scenario producer and staging APIs. |

## [#11](https://github.com/pavanraghavakumar/Digital-Twin/issues/11) · Build the Angular shell, typed API client and accessible design system

Integrate after #1, #8. See [shell.spec.ts](../../frontend/e2e/shell.spec.ts), [firefox-esr.mjs](../../frontend/e2e/firefox-esr.mjs), [session.spec.ts](../../frontend/src/app/core/session.spec.ts), [primitives.spec.ts](../../frontend/src/app/shared/primitives.spec.ts), [api.spec.ts](../../frontend/src/app/core/api.spec.ts).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 11.1 | Always show SYNTHETIC DATA · DEMONSTRATION, including login. Add SYNTHETIC DATA · FICTIONAL SCENARIO throughout 3D flows, selectors, alternatives and fullscreen. Show basis in words, 24-hour exercise time and distinct feed, playback and simulation speeds. | Partial | Login and the shell are marked synthetic. The prototype carries the fictional scenario marking. Basis, exercise time and three speed labels are separate primitives. Final 3D selections, alternative views and fullscreen need checks when those routes exist. |
| 11.2 | Loading, empty, partial, denied, error and stale-refresh states work with no invented values. Display 75 and 120 staff-minutes as 1.25 and 2.00 hours in detail. | Verified locally | Browser and store tests covered cold errors, recovery, empty data, partial values, failed refresh and loss of access. Details showed 1.25 and 2.00 hours. Null values remained unknown. |
| 11.3 | Verify keyboard, focus return, reduced motion, discrete announcements, 360 px, 200% zoom and WCAG 2.2 AA design target. Links require available evidence, matching exercise, generation and access. | Partial | The nine widths included 360 and the CSS widths for 200% zoom. Keyboard, focus, reduced motion, accessibility scans and permission-aware links passed. Firefox ESR at native 200% zoom changed 1366 to 683 CSS pixels and preserved the dialog and table without overflow. An independent WCAG review and completed product routes remain pending. |
| 11.4 | Exercise the worked example and both failure cases with the real client. Record the visible result, keyboard path and recovery after the interrupted or invalid state. | Verified locally | At 1440 the service scene and evidence appeared together. At 1099 the layout stacked and at 759 rows used labels. Keyboard navigation opened and dismissed details with focus restored. Ambiguous links returned to the list. An injected live change preserved dirty text and focus and blocked stale submission. |

## [#12](https://github.com/pavanraghavakumar/Digital-Twin/issues/12) · Set up traceable automated tests and the phase feedback cycle

Integrate after #1. See [test_quality.py](../../backend/tests/test_quality.py), [test_registry.py](../../backend/tests/acceptance/test_registry.py), [README.md](../../docs/test-rounds/README.md).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 12.1 | CI enforces ≥90% branch coverage on fusion, picture, simulation, options and batches. Test ordering, ties, determinism, reconciliation, concurrent edits and OpenAPI drift. | Partial | A per-module branch gate rejects missing data and results below 90% for each implemented calculation package. All five are future modules. Ordering, transaction races, repeatability, fixture reconciliation and contract drift were exercised. Domain-level coverage remains unmeasured. |
| 12.2 | Each phase records version, reviewers, screens, features, test results, findings and regressions added. Critical faults stop affected work, High and Medium close within phase, Low before final. | Verified locally | The registry and templates require build, fixture pins, roles, reviewers, outcomes and regressions. Severity rules stop affected work on Critical, require High and Medium fixes in phase and Low fixes before final. The current review records open evidence explicitly. |
| 12.3 | Require a failing regression first, root fix, independent retest and affected-feature rerun. Repeat the full round after closure and restart the cycle for new bugs. | Verified locally | A failing freshness case blocked a clean round. The validator required a regression, repair, distinct retester, downstream checks and a fresh repeat. New findings reopen the cycle. |
| 12.4 | Record the worked example and both edge cases with actual evidence, named reviewer and tested revision. Any missing sign-off evidence stays explicitly open. | Partial | The harness exercised a one-millisecond boundary error, flaky or missing results and a separate scope request. The implementation review is recorded by version, but no independent human reviewer has signed this round. |

## [#13](https://github.com/pavanraghavakumar/Digital-Twin/issues/13) · Prototype representative models and set the laptop graphics budget

No prerequisite issue. See [test_prototypes.py](../../backend/tests/test_prototypes.py), [README.md](../../docs/graphics-budget/README.md), [graphics.py](../../tools/graphics.py).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 13.1 | Record load time, frame distribution, GPU memory estimate, triangles, draw calls, texture sizes, detailed movers and fallbacks for each preset. Review the first-view 40 MiB and 200 MiB compressed area targets. | Partial | Each of three presets has 120 samples, peak calls and triangles, estimates, detailed counts and marker fallbacks. The first-view transfer is under 40 MiB. The complete 200 MiB area, driver-level allocation and actual presentation laptop await final content. |
| 13.2 | At Medium check 45,000 triangles per close vehicle/building and 18,000 per person. Produce a per-family cost, rights, owner, remaining effort and rework register. | Partial | Medium reached 312 triangles per person, 984 per tracked vehicle and 180 per building. The seven-family register identifies owners, rights status, geometry and corrections. Measured labour, independent rights review and rework estimates remain outstanding. |
| 13.3 | Flag licence failure, new artwork or a role exceeding its allowance by 20% for re-estimation. Document agreed budgets and retest changed limits. | Partial | A removed licence failed validation. New artwork or an allowance exceeded by more than 20% triggered re-estimation. Injected overruns failed the limit checks. Actual budget changes require lead agreement and repeat measurements. |
| 13.4 | Attach the versioned inventory or review report, including the worked example, both failure cases and any remaining proxy, rights or quality gaps. | Verified locally | The dated inventory includes digests, one shared allocation for reused geometry, 59 separate placements, all three presets, missing-licence rejection, boundary trials, an accessible fallback and explicit quality gaps. |

## [#14](https://github.com/pavanraghavakumar/Digital-Twin/issues/14) · Review Phase 0 evidence and record the v2.4 build decision

Integrate after #2, #7, #10, #11, #12, #13. See [test_prototypes.py](../../backend/tests/test_prototypes.py), [wave-1.md](../../docs/phase-reviews/wave-1.md), [register.md](../../docs/phase-reviews/register.md).

| ID | Acceptance criterion from GitHub | Result | Observation and outstanding work |
| --- | --- | --- | --- |
| 14.1 | The review links the one-command offline start, verified versions, schema and retention results, interruption trials and graphics budget. Record gaps and an explicit go or hold decision. | Verified locally | The review links launch, locks, schema, retention, interruption, migration and the graphics report. The recorded decision is HOLD. |
| 14.2 | A delivery plan identifies owners and software plus asset checkpoints for Essential phases 1–4, Advanced phase 5 and integrated phase 6. Dates and staff remain estimates until approved. | Verified locally | The register assigns role owners to Essential phases 1–4, Advanced phase 5 and integrated phase 6. It separates software and art exits and keeps dates, staffing and remaining effort provisional. |
| 14.3 | List demo-only security, backup and performance limits. Separate any operational expansion into a scope decision. All 21 defaults have an owner and no unanswered demo blocker. | Verified locally | The 21 non-consecutive defaults have demo answers and accountable roles. Security, recovery and performance boundaries are separate from any future operational authorisation. |
| 14.4 | Record the worked example and both edge cases with actual evidence, named reviewer and tested revision. Any missing sign-off evidence stays explicitly open. | Partial | The 330-day baseline, missing-migration hold and early Core preview case are recorded and tested. The review identifies the candidate and pending conditions. Named technical, asset and owner signatures are still outstanding. |
