# Wave 1 regression review

25 December 2026 · Synthetic fixtures only · [Phase decision](wave-1.md) · [Criteria and issue dependencies](acceptance.md) · [Pinned evidence](evidence.json)

This review covers the Foundation work in GitHub issues 1–14. The starting suite passed 102 backend tests, 10 Angular tests and six browser scenarios. Additional cases exposed failures in previously untested paths. The table below groups related defects by behaviour. Multiple failing cases can represent one root cause.

## Defects reproduced and corrected

| Area | Reproduction and original failure | Correction and observed result |
| --- | --- | --- |
| #2, #10 · startup | Remove an entry script, use a nonlocal dependency, omit a lazy chunk or place a private home in the web root. The launcher could accept an unusable or unsafe layout. | [Preflight](../../backend/aimi/cli/preflight.py) checks the root component, file presence, local asset paths, imported chunks and storage separation before creating a store. It now counts the legacy rollback directory separately. |
| #3 · store admission | Use a wrong revision or replace a guard while keeping the object count unchanged. Initial checks either wrote a WAL header before refusing the file or failed to detect the change. | The [connection factory](../../backend/aimi/core/db/connection.py) checks the revision and definitions against the original DDL on a read-only connection. The original bytes stayed unchanged on rejection. Tests also exercise the linked SQLite floor and admission on reopen. |
| #4 · history | Interleave revocation and new receipts between authorisation and a history read. The earlier implementation could combine results from different snapshots. | [Transaction tests](../../backend/tests/test_transaction.py) now confirm a coherent read transaction, preserve the caller's transaction, permit historical reads during capture and roll back failed receipt allocation. |
| #5 · backup command | Supply a missing path, zero-byte file, empty database, unversioned schema or corrupt file. Four inputs originally reached SQLite operations without a controlled refusal. | The [command](../../backend/aimi/cli/backup.py) opens only an admitted existing database. [CLI tests](../../backend/tests/test_cli.py) verify exit status 2, no credential prompt, no new archive and unchanged bytes. The valid scoped password case still succeeds. |
| #5–6 · catalogue and rollback | Damage a manifest or version, change membership or revoke access during staging. Interrupt a capture or inject a fault in activation. An invalid record could hide valid backups or interfere with recovery. | [Archive tests](../../backend/tests/test_archives.py) verify damaged rows cannot be restored, usable predecessors remain selectable, orphaned staging is reclaimed, shared content survives, and failed activation preserves the current generation. |
| #6 · earlier global backup | Capture all scopes, then add another exercise and preview the old backup. The previous preview could include a scope absent from the snapshot, so its own confirmation failed. | Confirmation now uses the originally captured scopes. The later exercise remains active with the same generation. A replayed operation does not switch any pointer twice. |
| #7 · migration | Supply an orphaned evidence link, a missing exercise grant, a coercible but incompatible column type or an ambiguous historical outcome. | [Legacy tests](../../backend/tests/test_legacy.py) reject unsupported mappings and prevent an unresolved grant becoming global. Ambiguous evidence stays quarantined. The CLI trial checked JSON reconciliation and a second conversion to the same destination was refused. |
| #8 · public example isolation | Insert private, case-variant and extra numbered settings sharing the example prefix. The list returned 55 rows instead of 51. | [The repository](../../backend/aimi/dt/fixture/repository.py) uses the same exact set of seeded keys for listing, totals, reads and edits. Unrelated settings remain unchanged and inaccessible through this API. |
| #8 · wire validation | Repeat a page limit, send an unknown filter, duplicate a JSON key or repeat a conditional, CSRF or idempotency header. Method errors also lost the allowed-method header. | [HTTP tests](../../backend/tests/test_http.py) verify rejection before mutation or replay caching, safe problem details, retained Allow headers, synthetic binary headers and correlation. Invalid sessions and locked accounts cannot replay a saved response. |
| #8–9 · retries and work | Submit a boolean instead of a numeric payload under the same deduplication key, change a leased job before publication or prune a generation receipt submitted through a reports endpoint. | [Worker tests](../../backend/tests/test_worker.py) confirm typed comparison, rechecking immutable job inputs and lease ownership, scope isolation and lifetime retention independent of the submission route. Ordinary cached replies still expire at 24 hours. |
| #10 · restart and readiness | Supply malformed heartbeat fields, corrupt shutdown metadata or a corrupt database. Stop with a pending feed interval and queue a probe before restarting. | [Launcher tests](../../backend/tests/test_launcher.py) reject invalid heartbeats, preserve unrelated files, give a database diagnostic and exercise real child processes. A restarted probe added 75 and 120 once, produced 195 and stayed complete through another restart. A pending interval retained its receipt and exercise clock. No scenario part was fabricated. |
| #11 · identity and navigation | Change actors during an HTTP request or retry, supply contradictory generation links, or use the login skip link. Earlier responses could reach the replacement session, and keyboard navigation could change route. | [Session](../../frontend/src/app/core/session.spec.ts) and [HTTP](../../frontend/src/app/core/api.spec.ts) tests cover stale requests, invalidation and evidence selection. The skip link keeps login active and moves focus to the main content. |
| #11 · displayed values | Interrupt a page turn, request an empty chart, return an impossible health state or omit the synthetic marker on a response. | [Browser cases](../../frontend/e2e/shell.spec.ts) retain the last verified rows, cursor and timestamp until retry. The empty chart offers the table. Unavailable metrics show Unknown. Client tests reject invalid data and honour retry guidance. |
| #12 · review evidence | Provide duplicated JSON fields, invalid fixture metadata, falsely passing manual results, mismatched types or stale final captures. | [Evidence tests](../../backend/tests/acceptance/test_registry.py) reject the packet or preserve the hold. Final observations require timestamps from the current round and a positive result with a usable reference. |
| #13–14 · graphics and estimates | Supply non-finite or boolean effort, a boolean placement count, blank ownership, non-text fallback or locally approved families without a release decision. | [Prototype tests](../../backend/tests/test_prototypes.py) reject these cases. Graphics measurement validates the local package before loading it. Recorded trial metrics are separate from production rights and staffing approval. |

## Five-session integration

The [test driver](../../tools/session_smoke.py) creates an isolated database and five random temporary sessions. Only token hashes go into SQLite. It starts a separate API, worker and feed and opens five clean English Chrome contexts against the compiled frontend. These are valid server-side sessions for synthetic test identities. No operator credential or home directory is used.

1. Submit one profile's CSRF token with another profile's cookie. The server returned 403 and no mutation.
2. Race five same-version requests sharing the same textual idempotency key. Only one write committed. The other four received 409 with current version 2.
3. Repeat the successful request. The response and correlation matched the original. A different body under that key returned 409.
4. Revoke the winning session. Replay returned 401. The other four could still access authorised archive metadata.
5. Stop the stack, reopen the store and inspect the audit, event and retry rows. Exactly one of each survived. The stored value was 120 at version 2. No session or CSRF value appeared in the logs. Browser origin storage was empty and the page requested no external resources.

## Repeat and interpret the result

From the repository root with the [locked tools](../../README.md), run `.\backend\.venv\Scripts\python.exe tools\check.py all`. The smoke stage uses an isolated browser server, then a full supervised stack for the session race. Run `tools\rebuild.py` with the same interpreter for two independent cache-only installations and `tools\graphics.py --frames 120` for the isolated graphics path. See [the browser guide](../../frontend/README.md) for the separately supervised Chrome, Edge and Firefox ESR runs.

Automated verification covers the supplied synthetic sources and development machine. The 20 later product tests require captured product results. They are not part of the passing foundation test count. Neither the regression run nor this report substitutes for named independent review. The [hold conditions](wave-1.md#evidence-still-required) remain in force.



## Measured results

- The complete backend rerun passed 197 tests. The earlier combined run passed 190 before the seven command-line cases were added. Count 197 once. The seven additional tests are included in that figure. The Angular suite passed 26 tests across four files. The nine Playwright scenarios passed against the isolated server and against the supervised stack in Chrome and Edge. Firefox ESR passed its separate smoke and native zoom checks.
- In-process Python coverage measured 2,208 of 2,557 statements (86.4%) and 703 of 908 branches (77.4%). Subprocess execution is verified separately and is not fully reflected in these values. The 90% branch threshold applies independently to each named future calculation module when implemented. It is not a claim of 90% coverage of the entire backend.
- The [second graphics capture](../graphics-budget/repeat/results.json) used the same file hashes and 120 samples per preset. All checks on the trial geometry, draw calls, detailed movers, texture edges and estimated allocations passed. Cold navigation took 704.69 ms. Compare the [original trial and its limits](../graphics-budget/README.md). No comparison to full authored content or presentation hardware is implied.

| Preset and frame intervals | P50 ms | P95 ms | Longest ms | Peak triangles | Peak draw calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Low](../graphics-budget/repeat/Low.json) | 16.7 | 16.8 | 16.9 | 19,368 | 6 |
| [Medium](../graphics-budget/repeat/Medium.json) | 16.7 | 16.8 | 16.9 | 36,048 | 6 |
| [High](../graphics-budget/repeat/High.json) | 16.7 | 16.8 | 17 | 67,824 | 6 |
