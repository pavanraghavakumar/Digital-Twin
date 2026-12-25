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

The last command requires the backend virtual environment and a local copy of the production bundle. It uses a temporary database, a local API and an isolated browser profile. It leaves the worker and feed offline. To exercise all three supervised processes, set `AIMI_BASE_URL` to the loopback origin printed by the demo CLI, without the trailing slash or login path. Use a disposable, seeded instance. Override `AIMI_PYTHON` to select a different backend interpreter. These tests check the public service health and scripted contract examples, including 75, 120 and absent staff-minute values.

The default browser on Windows is installed Chrome when available. Set `AIMI_BROWSER=msedge` to select installed Edge. In CI without a local Chrome installation, provision the Playwright 1.66.1 Chromium revision in advance with `npx --no-install playwright install chromium`. Runtime only uses installed browser binaries. The harness rejects external base URLs. No remote fonts, scripts or charts are required.

For a stock Firefox ESR smoke pass, set `AIMI_BASE_URL`, `FIREFOX_ESR` and `GECKODRIVER` to the supervised loopback origin and absolute executable paths, then run `node e2e/firefox-esr.mjs`. The script uses an ephemeral local WebDriver port and a clean profile. Mozilla ESR and GeckoDriver must be provisioned independently of Playwright’s patched Firefox. In a disposable loopback supervisor, complete first-use changes for `admin` and `auditor`. Supply both `AIMI_ESR_ADMIN_PASSWORD` and `AIMI_ESR_AUDITOR_PASSWORD` in the test process environment to also exercise keyboard sign-in, user and role controls, settings, read-only audit detail and sign-out at native 200% zoom. Omit these variables for the public smoke. Do not put credentials in command arguments, test output or source files.

## Sign in and work locally

Open `/login`. Check **Local services** if the workstation is unavailable. **Open system overview** shows public synthetic examples. Use Tab to move between controls, Enter to activate them and Escape to cancel a dialog. The first Tab reaches **Skip to content**. The amber flag marks synthetic data. The human account credentials come from the operator’s protected setup file.

1. Enter your username and password, then press Enter. Each attempt uses a fresh security token. If sign-in fails, check both fields. Five failures trigger a one-minute lock. Wait for the displayed retry interval and enter the password again.
2. At first sign-in enter your current password and choose a different password of 10 to 256 characters. Enter the same new password twice, then select **Change password and sign out**. Sign in again. This ends all existing sessions for the account. Use **Change password** in the header to repeat this later.
3. The main navigation follows the verified grants. **Exercises** lists an operator’s authorised assignments. **Users** and **Settings** are management areas. **Audit history** is read-only. A person with no assignment sees **Access unavailable**. Contact the administrator to request an assignment. The unattended feed identity uses its own service login.
4. The warning appears with at most two minutes left. **Keep working** checks the current session and refreshes eligible idle time. The 60-minute idle and 12-hour absolute limits use wall time. The absolute limit still applies after a refresh. Expiry hides all protected content. Sign in again, then open **Settings** to recover an unsaved entry. Recovery checks the user ID, account version, roles, permissions, exercise generation and package version. Changing identity or access discards the entry. Explicit sign-out and a full reload also discard it.

The browser shares its sign-in cookie across tabs. When another tab signs in, signs out, changes a password or changes its own grants, open tabs clear protected content and any unfinished sign-in fields. Select **Reload sign-in** to verify the cookie and continue with the current account. A successful refresh cannot move an existing workspace to a different identity.

## Manage access and settings

- Open **Users**. Search by username, display name or exact account ID. Select **Create user**, enter a unique username, display name, temporary password and reason, then confirm. Deliver the temporary password privately. A new user must change it on first use and needs an assignment to open a workspace. **Edit**, **Disable** and **Enable** require a reason. Disabling ends all of that person’s sessions.
- Choose **Grant role** beside a user. Select a role, then an exercise for an exercise role. Administrator and auditor grants are global. A separate service account supports only the ingest role. Check the named user and scope and enter a reason. Select **Grant role** to confirm. **Revoke** shows the selected role and scope. Enter a reason and choose **Revoke role**. Both operations end the affected account’s sessions. **Cancel** or Escape makes no change.
- Open **Settings** to change the default or audit page size. Enter a whole number from 1 to 200. The current server value and version remain visible. If someone else saves first, compare their new value with your retained entry. Choose **Discard edits** or **Keep my entry against version …** and then save. Reconciliation never silently overwrites another edit. A failed refresh keeps the last verified snapshot and time. Retry before saving.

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
- The bundle is `dist/aimi/browser`. Three.js 0.188.0 pins its example loaders and the local DRACO and Basis assets copied into `decoders/`. ECharts 6.1.0 loads only when Chart is selected. Rendering an approved scenario is a later phase.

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
