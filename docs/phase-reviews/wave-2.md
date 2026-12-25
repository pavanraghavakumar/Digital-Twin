# Wave 2 review · Identity, access and assets

**Release on hold.** The automated checks cover the current application. The Phase 0 decision and the human asset review remain open. The [Wave 2 plan](../../documentation/IMPLEMENTATION_WAVES.md#wave-2--identity-access-and-assets) requires both R1 and the separate asset review. No signature, laptop approval or production rights have been inferred from passing tests.

Of the **39 acceptance criteria**, 35 have passing automated evidence for the current implementation. The Phase 1 results for #21 are recorded here and the matrix must run again at each later gate. Three criteria still await a human decision.

| Outstanding criterion | Evidence needed for closure |
| --- | --- |
| #21, item 5 | A named reviewer confirms the R1 scenarios and visible controls on the tested revision. |
| #22, item 2 | The asset lead checks the near and far samples, contact points, movement, materials and production rights. |
| #22, item 3 | The asset lead reviews the family-by-family inventory and supplies the matching [receipt](../assets/receipt-template.json). The report keeps missing work visible. |

The [evidence record](wave-2/verification.json) pins the tested Git files, live issue descriptions, contract, package inputs and observations. The candidate fingerprint identifies the changes over `28a80f74871f204d8ecf1b126047bcfbc405d5bd`. The parent commit alone does not contain Wave 2. Codex performed the automated integration review on 25 December 2026. Parallel reviews covered session handling, the launcher, permissions, administration, history, the client and the asset handover. The [master tracker](https://github.com/pavanraghavakumar/Digital-Twin/issues/107) separates issue closure from release approval. The release owner and asset lead have not signed.

## What to run

Run from the repository root with the [locked tools](../../README.md#run-on-windows). The checks create disposable accounts and exercises. Leave `AIMI_BASE_URL` unset so Playwright starts a local test service. The service supplies a new random password for each test run and keeps authenticated traces, video and failure screenshots off.

```powershell
$python = '.\backend\.venv\Scripts\python.exe'
& $python tools/check.py all
& $python -m pytest backend/tests/access backend/tests/test_permissions.py backend/tests/test_history.py backend/tests/test_admin.py -q
& $python tools/assets.py check
$env:AIMI_BROWSER = 'msedge'
Push-Location frontend
npm.cmd run e2e
Pop-Location
Remove-Item Env:AIMI_BROWSER
```

[Firefox ESR instructions](../../frontend/README.md) cover the additional native zoom trial. [Administration](../administration.md) describes safe first setup and the grant rules. [Asset intake](../assets/README.md) describes how to repeat the offline render and verify a receipt.

## Results and limits

| Check | Observed on the local synthetic candidate |
| --- | --- |
| Software | 367 backend tests passed. Ruff, import boundaries, branch reporting, OpenAPI and generated type checks, the package checks and two-scope restore rehearsal passed. The backend test client reports a Starlette deprecation warning about its HTTP transport. |
| Browser | 49 Angular tests, the production build and 23 browser scenarios in each of Chrome and Edge passed. The access tests include keyboard actions, role visibility, network failures, 360 and 720 CSS pixel widths and automated accessibility checks. |
| Supervised stack | Five separately authenticated Chrome sessions attempted one versioned change. One committed, four saw 409, a cross-session token returned 403, a replay returned the original result and a modified retry returned 409. Revocation returned 401 for the affected session. The other four retained archive access. Exactly one edit, event and idempotency record survived reopening. |
| Independent browser | Firefox ESR 153.9.0 passed native 200% zoom, shrinking the viewport from 1366 to 683 CSS pixels. Keyboard sign-in, role-specific navigation, the grant dialog, settings, audit inspection and sign-out passed. Firefox printed headless Windows compositor, taskbar and browser shutdown diagnostics. This run cannot certify hardware acceleration or independent accessibility acceptance. |
| Review holds | [Phase 0](wave-1.md) still requires the approved laptop, authoritative migration evidence and designated sign-offs. This development computer has two physical cores and about 8 GB RAM. The target requires four and 16 GB. The asset lead must review the [register](../assets/inventory-v1.json), the visual quality and production rights. |

The supervised captures show [sign-in](wave-2/login.png), [user management](wave-2/users.png), [settings](wave-2/settings.png) and [audit history](wave-2/audit.png). Only disposable data is shown. The API logged no credentials in the redaction and five-session tests. The Chrome capture recorded no external page requests or page errors.

## Acceptance evidence

Each row below follows the checklist order on the indicated issue. The checklist text and source hashes are in the evidence record. Scenarios use synthetic exercise A (`scope`, active generation `gen`) and a second, separately generated exercise B with the same display name. The tests use distinct identifiers so that a name match cannot establish access.

### [#15 · Authentication](https://github.com/pavanraghavakumar/Digital-Twin/issues/15)

1. Six wrong-password and six unknown-account attempts returned the same neutral response. Median loopback login times were 95.66 and 94.18 ms respectively. The [authentication suite](../../backend/tests/access/test_auth.py) checks one verification with equivalent Argon2id parameters per attempt. Attempt five returns 429 with 60 seconds remaining, the final millisecond returns one second and the exact unlock boundary accepts a valid password.
2. A 120-second bootstrap challenge is bound to an HttpOnly, SameSite Strict cookie. Reuse, a wrong cookie, a missing header, malformed input and a two-client race cannot create an extra session. Password change, disablement and grant changes invalidate all affected sessions. Sign-out invalidates its own session.
3. Stored session and CSRF credentials are digests. Unknown actors stay unknown. Successful identity events retain the sole applicable assignment when unambiguous. Multiple assignments are never combined into an invented acting role. First-use users see no operational permissions.
4. The [contract](../../contracts/openapi.json) declares pre-login, session and CSRF requirements. The [access matrix](../../backend/tests/access/test_route_matrix.py) checks synthetic headers and bodies, missing credentials, wrong-context writes and redacted rejection history.
5. The injected clock expires a session at exactly 60 idle minutes and at 12 hours despite continued use. The stored timestamp, header and body remain consistent on clock correction. Failed password changes and an injected history failure preserve the former password and both active sessions. A disabled account cannot complete an in-flight login.

### [#16 · Scoped access](https://github.com/pavanraghavakumar/Digital-Twin/issues/16)

1. [Permission tests](../../backend/tests/test_permissions.py) compare missing and foreign IDs, mismatched parents, asset references, tasks, event positions and cached replies. The SQL filter runs before counts, search and pagination.
2. The data-only migration covers 7 roles and 20 capabilities. A planner in A who is a viewer in B can read both and reset only A. Administrators can make the first assignment and see management metadata. Only the auditor can search full history. Only the provisioned service can run a feed.
3. Revocation blocks the next request. Reset preserves logical membership, changes the resolved generation and invalidates stale writes. The old callback cannot run.
4. Synthetic origin and unchanged denied-write state are asserted on every protected operation. Public contract examples are confined to 51 scripted records and cannot expose unrelated settings.
5. A wrong child/parent pair and an absent record both return 404. Duplicate live grants are rejected and revoked rows survive re-grant. The option author cannot approve the same option after losing planning access. A separate decision owner can approve it.

### [#17 · Decision history](https://github.com/pavanraghavakumar/Digital-Twin/issues/17)

1. Forced history insertion failure rolls back account version, role grant and revocation. A denied operation appends one rejection after rollback and leaves domain rows and stream positions unchanged.
2. [History tests](../../backend/tests/test_history.py) cover read-only search, actor, action, object, time bounds, scope, generation and operation. Descending keyset pages preserve their initial high-water mark. The [archive suite](../../backend/tests/test_archives.py) and restore rehearsal check preserved history across activation.
3. Later role changes leave recorded role, scope and exercise time intact. Nested reports, passwords and tokens are removed from historical payloads and error responses.
4. The auditor can read the endpoint. An administrator acting only as administrator gets 403. An anonymous reader gets 401. The response uses ISO timestamps and a synthetic origin.
5. The planner history example remains searchable after revocation and reset. Unknown sign-in failures preserve correlation without an attributed account. Re-activation appends history without rewriting earlier generations.

### [#18 · Provisioning and administration](https://github.com/pavanraghavakumar/Digital-Twin/issues/18)

1. The [rehearsal](../../backend/tests/access/test_rehearsal.py) changed all six initial passwords, reopened the database, repeated setup and reauthenticated with only the replacements. The [launcher](../../backend/tests/test_launcher.py) restarted the unattended service. Idle expiry and grant revocation both trigger fresh authentication.
2. [Administration tests](../../backend/tests/test_admin.py) reject duplicate live grants, wrong scope kinds, case-only name collisions, empty revocation reasons, invalid setting values and stale versions without partial updates.
3. Correct global permissions are checked again in the committing transaction. Role changes and disablement invalidate the target's sessions. Unrelated users retain access. File creation uses a protected owner ACL on Windows or mode 0600 on POSIX.
4. Writes use a quoted current version and return the saved version. Conflict responses carry the current version and correlation ID. The two configurable settings are user-list and history page sizes, each defaulting to 50 with a 1–200 range. The plan did not name setting keys.
5. Repeating setup preserves renamed accounts, revoked assignments and changed credentials. Restart with a missing service file stops before spawning a process. Restoring the matching protected file allowed a clean launch. Recovery never prints or regenerates a password.

### [#19 · Sign-in and recovery](https://github.com/pavanraghavakumar/Digital-Twin/issues/19)

1. [Browser tests](../../frontend/e2e/access.spec.ts) submit with Enter, check the synthetic banner, show neutral failure and retry guidance, and require a password change before opening protected pages. [Identity tests](../../frontend/src/app/core/identity.spec.ts) exercise first use and expiry across all six human roles. The service cannot sign in interactively.
2. The store retains eligible drafts only in memory. It checks the actor, account version, roles, permissions, generation and pinned package. A different administrator or a changed grant cannot recover another session's text. The reset and changed-package cases use the client identity adapter and the server generation tests. There is no reset page yet.
3. On a failed settings refresh, the last verified value and time remain visible with a warning. Sign-out clears state and a delayed response cannot restore it. Browser storage checks find no operational keys.
4. The [client guide](../../frontend/README.md) covers login, keyboard operation, empty and failed states and recovery. The narrow tests check for page overflow, control size and automated accessibility violations.
5. With the audit page size draft at 47, advancing the browser clock shows the two-minute warning and then a login screen with no protected elements. Reauthentication under the same unchanged identity restores the draft with a warning. Explicit logout discards it. Token refresh after a rejected login and role changes during the interruption are covered separately.

### [#20 · User, settings and audit pages](https://github.com/pavanraghavakumar/Digital-Twin/issues/20)

1. A grant and a reasoned revocation each force the affected browser to sign in again. A competing settings edit saved 26 at version 2. The other browser preserved 27, reported 409 and disabled resubmission until the user reconciled the value. It then saved version 3.
2. An administrator can create, edit, disable and grant access. History is absent from that navigation. An auditor sees read-only history and inspection details without user or settings actions.
3. Enter opens the creation and audit dialogs. Escape closes them and returns focus. Back and Forward retain the current saved settings. Direct denied links remove the old content without fetching the restricted list.
4. The browser suite checks keyboard, narrow screens, search, empty lists, page changes, stale reads, field errors, cancellation and retry. [Screens and usage](../../frontend/README.md) are documented.
5. In the two-context example, filtering by administrator and scope returns exactly the grant and revocation. Inspecting the latter shows the reason, original role, before and after values, generation and operation ID. Direct API attempts remain subject to authorization independently of the hidden controls.

### [#21 · R1 identity and scope](https://github.com/pavanraghavakumar/Digital-Twin/issues/21)

1. The [route test](../../backend/tests/access/test_route_matrix.py) enumerates 26 live method/path entries, including hidden routes, the SPA, both health endpoints and OpenAPI HEAD. It exercises every entry for all seven roles, a planner/viewer, an unassigned account and an anonymous client. Public reads and bootstrap are explicit exceptions. Unauthorized, forbidden and concealed records are checked separately.
2. The matrix supplies forged identity headers, omits CSRF on every management write, checks one rejection per denial and compares business tables and stream positions before and after rejection. A service scoped to A sees paused when only B runs. Replayed responses are authorized again before return.
3. This report records the Phase 1 software run. The default CI driver includes the route matrix and browser suite. An extra hidden route introduced by a regression test fails classification. Later exercise, stream, playback, file and report routes must add real positive and negative cases as they land.
4. R1 software checks passed for tokens, role changes, service renewal, access boundaries, separation of duties, controls, archives and acting role. Automated checks cover only currently implemented operations. The remaining product features stay assigned to later waves.
5. **Human review open.** The pinned evidence and independent automated review cover the two-exercise example, foreign IDs and direct requests for hidden actions. Operator and reviewer acceptance must be recorded by the designated people. No human identity has been supplied as a signatory.

### [#22 · Versioned local assets](https://github.com/pavanraghavakumar/Digital-Twin/issues/22)

1. [Asset tests](../../backend/tests/test_assets.py) validate one offline sample each for land, air and harbour. Rejection cases include unsafe references, malformed and cyclic attachments, bad units, missing rights metadata, duplicate identifiers, altered bytes and incompatible animation clips. Failed intake leaves the store unchanged.
2. **Visual approval open.** The [browser trial](../assets/trial.png) loaded 20 GLBs across five families. Joint motion, attachment transforms, hand grips, boots, seating, near, medium, far and proxy exports have automated evidence. A proxy cannot pass close-up inspection. Proportions, appearance and full motion still require the asset lead's review.
3. **Signature open.** The [inventory](../assets/inventory-v1.json) counts 136 required placements or grouped surfaces, six tested, 130 outstanding and zero approved for production. It separates 30 training figures and 8 chapter figures, 12 yard vehicles, 8 airbase aircraft, 8 vessels, parked deck aircraft and 4 chapter vehicles. The complete production catalogue spans later waves. A matching human receipt is still required for this inventory.
4. The [handover](../assets/README.md) records the two generators' independent state and shared family. Invalid parents, clips and external links stop validation. A missing report yields Unknown even when scripted cues exist. The trial preserves the evidence or activity source for each mode.

## Corrections verified during integration

| Reproduction | Correction and retest |
| --- | --- |
| Present a stored service assignment on a human account or an interactive assignment on the service. | Migration, grant lookup, scoped SQL and the write guard all fail closed. Both malformed directions were retested. |
| Append a nested report collection with free text. | Audit filtering retains allowed identifiers and strips the embedded bodies. The regression also checks typed and nested records. |
| Advance the wall clock between a session touch and response, then correct it backward. | SQLite returns the persisted activity timestamp. The body and header match that deadline in both directions. |
| Remove the protected service file after setup. | Startup directs recovery to the matching private backup. A separate reviewer verified a successful supervised restart after recovery. |
| Inspect successful identity events for an account with exactly one grant. | The record now retains that assignment. A matrix assertion covers each role and confirms no arbitrary role is chosen for a mixed identity. |
| Run the account-switch case before the two-event audit search. | The added grant originally shared exercise A. The test now grants in B and verifies that the filtered A list still contains exactly two events. All 23 Chrome and 23 Edge cases passed on fresh stores. |
| Observe idle or absolute expiry and then set the clock back. Attempt a denied archive read just before idle expiry. | The rejection transaction records a confirmed expiry. Rejected reads cannot extend the idle deadline. The old session stays invalid when time moves back. |
| Send duplicate cookies or extra logout fields, use a service cookie outside the launcher or request private runtime files through the web server. | Ambiguous credentials and unexpected fields fail. A service session requires the launcher context. Credential files, databases and logs are unavailable through the static route. |
| Launch with a disabled feed, enable it, disable it and enable it again. Remove run permission while a feed is running. | Administration remains available. Recovery requires a fresh authenticated contact. Each heartbeat checks the current active generation and grant in one transaction. Removing the permission produces a paused intent. |
| Reissue a revoked role, submit a stale receipt, cross the scope of a nested record or attempt a decision as the author. | The previous grant ID, mismatched active pointer and foreign parent fail the access checks. A read-only grant cannot start a write. An independent decision owner can still approve. |
| Race two account edits, revoke the actor while creating an account, insert a user between pages or send invalid audit time bounds. | The race produces a single version change and event. Revocation blocks the pending write. Pagination holds its original upper bound, including long Unicode queries. Invalid offsets and cursors fail validation. |
| Complete a delayed login after sign-out, change identities in another tab or modify the current user's own grant. | Late responses cannot reinstate an identity. Another tab clears typed credentials, incompatible drafts and protected navigation. The public health request remains usable after a denied request. |
| Submit a duplicate grant, omit the required exercise or correct a rejected password field. | The form blocks invalid grants and lets the user correct current errors. Malformed server field details cannot break recovery. |
| Change an attachment at a shared timestamp, scale a projected interval, substitute rendered material or send a proxy for inspection. | The asset tests verify the hierarchy per mode and time, projected transitions and the exact render evidence. A proxy remains development-only. A real archive round trip verifies file digests and seat attachment after activation. |
| Compare the local asset requirements with their bytes after Git checkout. | Mixed line endings changed the inventory digest on checkout. The requirements now use LF. The 20-variant trial and inventory were rebuilt. A fresh checkout of the staged files reproduced the register digest and passed all 59 asset tests. |
