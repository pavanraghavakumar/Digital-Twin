# Digital Twin frontend

The Wave 1 shell uses Angular standalone components and signals, Material dialogs and CDK focus management. The server supplies every service status, timestamp of feed contact and example record. The last-check time comes from the successful client receipt. A failed refresh retains the last permitted result and time. A denied request clears it. No operational snapshot, credential or draft is written to browser storage.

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

For a stock Firefox ESR smoke pass, set `AIMI_BASE_URL`, `FIREFOX_ESR` and `GECKODRIVER` to the supervised loopback origin and absolute executable paths, then run `node e2e/firefox-esr.mjs`. The script uses an ephemeral local WebDriver port and a clean profile. Mozilla ESR and GeckoDriver must be provisioned independently of Playwright’s patched Firefox.

## Extension points

- `src/app/app.routes.ts` owns public routes and lazy area registrations. Replace the individual exercise and administration outlets in their feature areas once their APIs exist. Preserve server-side permission checks. Route guards only control navigation.
- `src/app/core/session.ts` accepts verified grants. The Wave 2 identity adapter must establish the actor, expiry, CSRF token, scoped permissions, link evidence and generation from the server. The Wave 1 login page has no credential form. A session expiry hides drafts. Reauthentication only restores a matching actor, generation, content version and permission set.
- `src/app/core/api.ts` owns origin checks, problem translation, interceptors and observable snapshot state. Use `npm run generate` after reviewing an intentional change to `../contracts/openapi.json`. Commit the matching `src/app/core/openapi.ts`. The check regenerates into a temporary directory and compares output without rewriting the working copy.
- `src/app/shared` contains display primitives, accessible table, confirmation dialog, service map and lazy ECharts plot. Use the textual basis next to evidence and show both synthetic banners on every 3D entry, including future fullscreen hosts. Keep the application’s security policy intact. The production API supplies the Angular style nonce on the root element.
- The bundle is `dist/aimi/browser`. Three.js 0.188.0 pins its example loaders and the local DRACO and Basis assets copied into `decoders/`. ECharts 6.1.0 loads only when Chart is selected. Rendering an approved scenario is a later phase.

## Evidence from the Wave 1 review

The 25 December 2026 production trial used Chrome 159.0.8154.113 and Edge 159.0.4402.78. Firefox ESR 153.9.0 used GeckoDriver 0.37.1. Chrome and Edge ran the keyboard, effort conversion, chart, recovery, route, responsive and automated accessibility tests on the loopback API. The initial accessibility scan found a logo accessible-name mismatch. Removing the conflicting override made the visible text the accessible name. The repeated automated scan passed. Automated checks do not certify full WCAG conformance.

The projector test placed services and evidence side by side at 1440×900. The responsive test covers 1280, 1100, 1099, 760, 759, 720, 640 and 360 CSS pixels with reduced motion. The 720 and 640 widths model the available CSS width at 200% zoom. The five-context Chrome test uses separate English profiles without persisted state. A separate [authenticated race](../tools/session_smoke.py) uses five pre-provisioned server sessions in disposable Chrome contexts. Four remain authorised after revoking one. Credential entry, sign-in and independent accessibility sign-off remain checks for the identity and integrated reviews.

The ESR smoke tested the service labels, null treatment, 1.25 staff-hour detail dialog, layout and loopback resource origins. A temporary test extension in the disposable GeckoDriver profile sets native page zoom to 200% on the exact local test origin and is then removed. The test measured 1366 to 683 CSS pixels with a doubled device pixel ratio, checked overflow with and without the dialog, and dismissed the dialog with Escape. On this headless Windows host Firefox reported internal software compositing and taskbar warnings. Browser resource checks cover the page’s network requests. The physical disconnected laptop, accelerated graphics and the supervised offline rehearsal require their own evidence.

## Regression review

The follow-up tests exercise the real Angular HTTP interceptor, router and signal stores. The browser tests use a disposable database with the production API. Playwright substitutes failed or malformed replies only in the targeted fault cases.

- A delayed response or automatic retry from a prior user cannot alter the new session. A stale generation clears its shortcuts and protected draft. Duplicate grants and conflicting generation parameters fail closed.
- Health, page and edit responses must carry a synthetic marker and a valid payload. Unavailable database metrics display Unknown. Malformed rows, contradictory health and unmarked edits cannot replace the last verified result. Rate-limit responses use the server’s retry interval or HTTP date when supplied.
- A failed page turn preserves the previous rows, cursor and timestamp. Retry opens the intended page. When a chart has no values the reader can still use the labelled table.
- On the login screen the keyboard skip link moves focus to the main region without navigating away. Both the login screen and overview receive automated WCAG checks.

The new regression cases reproduced 15 Angular failures and three browser failures before the fixes. These counts include separate inputs to the same underlying fault. Use the complete suites above after any change to the session boundary, contract or navigation.
