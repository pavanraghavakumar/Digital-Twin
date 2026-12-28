# Digital Twin frontend

The workstation uses Angular standalone components and signals, Material dialogs and CDK focus management. The server supplies every service status, timestamp of feed contact and example record. The last-check time comes from the successful client receipt. A failed refresh retains the last permitted result and time. A denied request clears it. No operational snapshot, credential or draft is written to browser storage.

## Build and check

Use Node 24.24.0 with npm 11.21.3. The [Angular compatibility table](https://angular.dev/reference/versions) lists Node 24.15.0 or newer in the 24 series, TypeScript 6.0.x and RxJS 7.4 or newer in the 7 series for Angular 22. The lock selects 22.3.4 core, 22.3.2 CLI/build, 22.3.5 Material/CDK, TypeScript 6.0.3 and RxJS 7.8.2. Review the [support schedule](https://angular.dev/reference/releases) when refreshing the lock. Node 24.5.0 is too old.

Run these from the frontend directory. Populate the npm cache once with the network available. Prepare the browser executable on the same machine before disconnecting.

```sh
npm ci --no-audit --no-fund
npm ci --offline --no-audit --no-fund
npm run check:api
npm run lint
npm test
npm run build
npm run e2e
```

The last command requires the backend virtual environment and a local copy of the production bundle. It uses a temporary database, a local API and an isolated browser profile. It seeds both approved packages, creates temporary users and runs the authenticated feed loop against the actual HTTP service. The worker is offline in this fixture. To exercise all three supervised processes, set `AIMI_BASE_URL` to the loopback origin printed by the demo CLI, without the trailing slash or login path. Use a disposable, seeded instance. Override `AIMI_PYTHON` to select a different backend interpreter. With an externally supplied URL, only the public smoke tests run. These check public service health and scripted contract examples, including 75, 120 and absent staff-minute values. Tests requiring private fixture identities skip automatically.

The default browser on Windows is installed Chrome when available. Set `AIMI_BROWSER=msedge` to select installed Edge. In CI without a local Chrome installation, provision the Playwright 1.66.1 Chromium revision in advance with `npx --no-install playwright install chromium`. Runtime only uses installed browser binaries. The harness rejects external base URLs. No remote fonts, scripts or charts are required.

For a stock Firefox ESR smoke pass, set `AIMI_BASE_URL`, `FIREFOX_ESR` and `GECKODRIVER` to the supervised loopback origin and absolute executable paths, then run `node e2e/firefox-esr.mjs`. The script uses an ephemeral local WebDriver port and a clean profile. Mozilla ESR and GeckoDriver must be provisioned independently of Playwright’s patched Firefox. In a disposable loopback supervisor, complete first-use changes for `admin` and `auditor`. Supply both `AIMI_ESR_ADMIN_PASSWORD` and `AIMI_ESR_AUDITOR_PASSWORD` in the test process environment to also exercise keyboard sign-in, user and role controls, settings, read-only audit detail and sign-out at native 200% zoom. Omit these variables for the public smoke. Do not put credentials in command arguments, test output or source files.

## Sign in and work locally

Open `/login`. Check **Local services** if the workstation is unavailable. **Open system overview** shows public synthetic examples. Use Tab to move between controls, Enter to activate them and Escape to cancel a dialog. The first Tab reaches **Skip to content**. The amber flag marks synthetic data. The human account credentials come from the operator’s protected setup file.

1. Enter your username and password, then press Enter. Each attempt uses a fresh security token. If sign-in fails, check both fields. Five failures trigger a one-minute lock. Wait for the displayed retry interval and enter the password again.
2. At first sign-in enter your current password and choose a different password of 10 to 256 characters. Enter the same new password twice, then select **Change password and sign out**. Sign in again. This ends all existing sessions for the account. Use **Change password** in the sidebar to repeat this later.
3. Planners, decision owners, reviewers and viewers start on **Dashboard**. Select **View exercises** to open the authorised assignments. Administrators start on **Users** and auditors on **Audit history**. The sidebar follows verified grants. Use the panel button to collapse or expand it. On narrow screens, open the menu at the top left and use Escape to close it. A person with no assignment sees **Access unavailable**. Contact the administrator to request an assignment. The unattended feed identity uses its own service login.
4. The warning appears with at most two minutes left. **Keep working** checks the current session and refreshes eligible idle time. The 60-minute idle and 12-hour absolute limits use wall time. The absolute limit still applies after a refresh. Expiry hides all protected content. Sign in again, then open **Settings** to recover an unsaved entry. Recovery checks the user ID, account version, roles, permissions, exercise generation and package version. Changing identity or access discards the entry. Explicit sign-out and a full reload also discard it.

The browser shares its sign-in cookie across tabs. When another tab signs in, signs out, changes a password or changes its own grants, open tabs clear protected content and any unfinished sign-in fields. Select **Reload sign-in** to verify the cookie and continue with the current account. A successful refresh cannot move an existing workspace to a different identity.

## Manage access and settings

- Open **Users**. Search by username, display name or exact account ID. Select a status count to filter the current page. Expand a name to see the account ID, version and role codes. Select **Create user**, enter a unique username, display name, temporary password and reason, then confirm. Deliver the temporary password privately. A new user must change it on first use and needs an assignment to open a workspace. **Edit**, **Disable** and **Enable** require a reason. Disabling ends all of that person’s sessions.
- Choose **Grant role** beside a user. Select a role, then an exercise for an exercise role. Administrator and auditor grants are global. A separate service account supports only the ingest role. Check the named user and scope and enter a reason. Select **Grant role** to confirm. The **×** beside a scope opens the revoke dialog for that assignment. Enter a reason and choose **Revoke role**. Both operations end the affected account’s sessions. **Cancel** or Escape makes no change.
- Open **Demo management** in the sidebar to manage exercise packages and archives. Open **Settings** to change the default or audit page size. Enter a whole number from 1 to 200. The current server value and version remain visible. If someone else saves first, compare their new value with your retained entry. Choose **Discard edits** or **Keep my entry against version …** and then save. Reconciliation never silently overwrites another edit. A failed refresh keeps the last verified snapshot and time. Retry before saving.

## Inspect history

Open **Audit history** with the security auditor role. Search by exact actor ID, action, object type or ID, logical scope, generation, operation ID or inclusive local times. Use **Next** and **Previous** to change pages, **Clear filters** for the full history and **Inspect** for recorded identity, effective role, scope, generation, wall and exercise times, operation, correlation, reason and before/after values. Times in the detail dialog include the UTC designator. Close with Escape to return focus. Audit entries have no edit controls.

## Access verification

Run `npm run e2e -- access.spec.ts` without `AIMI_BASE_URL`. The bundled server creates a temporary SQLite store and generates throwaway credentials. Tracing, screenshots and video are disabled for these flows. They are skipped for a supplied server to prevent account changes outside the test database. Use the shell suite alone for a supervised runtime.

The browser suite checks these outcomes using the production build and actual API.

- After a rejected sign-in the form accepts a fresh challenge. The fifth failure shows retry guidance. A forced password change blocks a protected URL until a valid password is set. An incorrect current password leaves the form available for correction.
- An administrator grants the planner role to the recipient in exercise A, then revokes it with a reason. A fresh request after each change returns the recipient to sign-in. Filtering history by administrator and scope reveals both events. The administrator’s direct history URL displays **Access unavailable** without fetching audit rows. Calling the endpoint directly returns 403.
- Two independent browser contexts edit one setting. The second save receives 409. The winning value, version and original entry all remain visible until explicit reconciliation. A failed refresh retains the last verified data. An advanced browser clock triggers the two-minute warning and expiry. The protected page disappears, the same account can recover its entry, and explicit sign-out prevents recovery.
- In two tabs sharing a session, an assignment change for the signed-in administrator clears the other tab’s protected settings, unsaved value and navigation. Signing in from another tab also clears previously entered credentials. A sign-out response reporting an already expired session still discards drafts.
- The account, directory, settings and history checks exercise keyboard controls, responsive widths of 720 and 360 CSS pixels, and automated accessibility checks. Angular tests exercise first-use and expiry rules for every human role, verify draft invalidation after identity or content changes and reject late responses after sign-out.

## Extension points

- `src/app/app.routes.ts` owns public routes and lazy area registrations. Add exercise features to the lazy exercise routes when their APIs exist. Add management controls as permission-guarded children of the settings outlet. Preserve server-side permission checks. Route guards only control navigation.
- `src/app/core/session.ts` implements sign-in, password changes, sign-out and route guards. `src/app/core/identity.ts` maps the server’s global and scoped grants independently. The store emits `accessLost` so future players can pause and dispose of protected resources. On expiry, the shell closes dialogs, unmounts protected pages and hides drafts. A full browser reload discards all drafts.
- `src/app/core/api.ts` owns origin checks, problem translation, interceptors and observable snapshot state. Use `npm run generate` after reviewing an intentional change to `../contracts/openapi.json`. Commit the matching `src/app/core/openapi.ts`. The check regenerates into a temporary directory and compares output without rewriting the working copy.
- `src/app/shared` contains display primitives, accessible table, confirmation dialog, service map and lazy ECharts plot. Use the textual basis next to evidence and show both synthetic banners on every 3D entry, including future fullscreen hosts. Keep the application’s security policy intact. The production API supplies the Angular style nonce on the root element.
- The bundle is `dist/aimi/browser`. Three.js 0.188.0 pins its example loaders and the local DRACO and Basis assets copied into `decoders/`. ECharts 6.1.0 loads only when Chart is selected. The geography route lazy-loads the local renderer when its approved scene is available.

## Evidence from the Wave 1 review

The 25 December 2026 production trial used Chrome 159.0.8154.113 and Edge 159.0.4402.78. Firefox ESR 153.9.0 used GeckoDriver 0.37.1. Chrome and Edge ran the keyboard, effort conversion, chart, recovery, route, responsive and automated accessibility tests on the loopback API. The initial accessibility scan found a logo accessible-name mismatch. Removing the conflicting override made the visible text the accessible name. The repeated automated scan passed. Automated checks do not certify full WCAG conformance.

The projector test placed services and evidence side by side at 1440×900. The responsive test covers 1280, 1100, 1099, 760, 759, 720, 640 and 360 CSS pixels with reduced motion. The 720 and 640 widths model the available CSS width at 200% zoom. The five-context Chrome test uses separate English profiles without persisted state. A separate [authenticated race](../tools/session_smoke.py) uses the real bootstrap and login endpoints to establish five sessions in disposable Chrome contexts. Four remain authorised after revoking one. The access suite also exercises keyboard credential entry. Independent accessibility sign-off remains an integrated review task.

The ESR smoke tested the service labels, null treatment, 1.25 staff-hour detail dialog, layout and loopback resource origins. A temporary test extension in the disposable GeckoDriver profile sets native page zoom to 200% on the exact local test origin and is then removed. The test measured 1366 to 683 CSS pixels with a doubled device pixel ratio, checked overflow with and without the dialog, and dismissed the dialog with Escape. On this headless Windows host Firefox reported internal software compositing and taskbar warnings. Browser resource checks cover the page’s network requests. The physical disconnected laptop, accelerated graphics and the supervised offline rehearsal require their own evidence.

## Regression review

The follow-up tests exercise the real Angular HTTP interceptor, router and signal stores. The browser tests use a disposable database with the production API. Playwright substitutes failed or malformed replies only in the targeted fault cases.

- A delayed response or automatic retry from a prior user cannot alter the new session. A stale generation clears its shortcuts and protected draft. Duplicate grants and conflicting generation parameters fail closed.
- Health, page and edit responses must carry a synthetic marker and a valid payload. Unavailable database metrics display Unknown. Malformed rows, contradictory health and unmarked edits cannot replace the last verified result. Rate-limit responses use the server’s retry interval or HTTP date when supplied.
- A failed page turn preserves the previous rows, cursor and timestamp. Retry opens the intended page. When a chart has no values the reader can still use the labelled table.
- On the login screen the keyboard skip link moves focus to the main region without navigating away. Both the login screen and overview receive automated WCAG checks.

The new regression cases reproduced 15 Angular failures and three browser failures before the fixes. These counts include separate inputs to the same underlying fault. Use the complete suites above after any change to the session boundary, contract or navigation.

## Exercises and live updates

Open **Exercises** from **Dashboard**. Each card shows the exercise state and UTC exercise time. **How to run** opens a scrollable guide with role-specific steps and the package version and generation. Escape returns focus to the card. **Open picture** uses the logical exercise ID. **Training areas** appears only for packages with a scene. A planner can choose **Manage** and then **Close** after checking the name. **Cancel** returns to **Manage**. **Reopen** verifies the pinned package, restores saved evidence and time, and leaves the feed paused.

The status strip separates exercise time, the most recent report, last successful local check, source feed and live connection. A paused feed can still have a healthy live connection. Each exercise shell subscribes with the verified generation and committed sequence. It refreshes the active view after a change and independently recalculates freshness as a running clock crosses a report deadline. On interruption the last checked picture stays visible with a warning. **Reconnect** requests a current snapshot. Gaps and expired cursors also trigger this check. A cold start with an unreachable API displays a retry action without values. Sign-out, revoked access and a replacement generation clear the prior view.

### North Hall walkthrough

1. Open **EX-NORTH-01**. At 09:00 the three areas contain ten readiness records. The tiles show 7 available, 0 limited, 2 unavailable and 1 unknown. OP-03 is unreported. SV-07 is current. Use Tab and Enter to activate a marker or table row. The same record is selected in both places.
2. Choose **4×** and leave story pauses on. Select **Start**. Choose TF-02, then **Record Availability assumption**. Choose **Known Available**, begin typing a reason and keep the dialog open. At 09:24 the picture should show 6 available, 1 limited, 2 unavailable, 1 unknown and SV-07 stale. The conflict compares SEN-1 at 09:20 with AER-1 observed at 09:22 and received at 09:24. The displayed recorded value is Limited.
3. Review the changed sources and select **Use reviewed evidence**. Enter “Limitation affects the car park only” and choose **Record assumption**. A working assumption records the author, exercise time, wall time and reason independently of both source reports. A reason must contain 10 to 1,000 characters after trimming. **Revise** preserves earlier assumptions. Viewers have no save action.
4. Select **Limited** for the exact matching records. **Back** restores the previous filters and selection. Expand **Field history** and open the source for a change. **Close** restores keyboard focus to that report trigger. **Unresolved reports** shows unmatched observations, each reason and the original report. It offers no manual association.
5. Select **Start** again. At 09:30 the feed pauses for planning. Switching between **Site picture**, **Geography** and **Unresolved reports** leaves feed settings untouched. Comparison requires eligible plan evidence. Post-decision timing belongs to the later planning phase.

Use **Apply** to run a record search. **Clear** removes filters. A zero-count tile can yield an empty intersection with the current filters. Choose another value and **Apply**, or use **Clear** to restore the full list. An off-page selected record remains labelled in the drawer. **Close details** returns focus to the selecting button when it is still available. A failed refresh retains the verified time. Use **Retry picture** or **Retry evidence** after service recovery.

### Feed controls and recovery

Planners can start, pause, set the next interval speed, change story stops and reset their assigned exercise. Viewers see status and contact times. **Awaiting confirmation** lists the pending interval and missing parts. Only confirmed reports appear in the picture. **Pausing** finishes the current batch. **Blocked** needs operator intervention. After ten seconds without expected contact, check the feed process and choose **Retry feed status**. The last confirmed time, evidence and independent navigation remain available.

**Reset this exercise** identifies the target and active generation. Confirm only after checking both. The server verifies an outgoing archive and activates a fresh paused starting state. Other exercises continue. The client rechecks the selection before sending a reset and asks for another review if it changed. A playback rewind only changes the local playhead.

Global administrators use **Settings → Demo management** for exercise metadata and feed controls. This page does not open operational records. **Import package** publishes a new verified ZIP. Use **Replace package** on a named row to replace an existing version. Empty files, invalid archives and changed content with an existing version are rejected. Correct the indicated file or assign a new version. An identical upload reports **Already installed**. Reopen the exercise from the refreshed directory.

For recovery, select an **Archive scope** and **Create archive**. **Verify** checks the saved files. **Preview restore** reports affected generations, file count and required space. Resolve missing dependencies or free space and repeat verification after a failure. **Review restore** opens the final confirmation. **Cancel** keeps active data unchanged. A confirmed restore archives outgoing state before activation. **Reset entire demo** lists all targets and ends all sessions. Check that list carefully before confirming.

### Browser regression checks

Run `npm run e2e -- north.spec.ts` against the disposable fixture. The suite measures a real feed confirmation against the first browser animation frame showing the changed TF-02 row in both an open picture and a separate geography tab. Both must be visible within two seconds. It exercises live draft retention, keyboard focus, a cold failure, a lost refresh, expired stream position, forced disconnect, revocation, reset across tabs and a running clock without new reports. Selected fault tests substitute the status or verification response to reproduce rare pending, blocked, no-contact and low-space cases. Width checks use 1,280, 720 and 360 CSS pixels. Automatic accessibility scans supplement keyboard checks. They do not certify WCAG conformance.
