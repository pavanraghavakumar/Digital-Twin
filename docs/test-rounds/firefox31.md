# Firefox ESR role checks, 31 December 2026

## Result for #103, #104 and #106

The isolated browser pass finished with exit code 0 on Windows. It used Mozilla Firefox ESR 153.9.0 in headless mode and GeckoDriver 0.37.1. The Mozilla release SHA-512 checksum and the GeckoDriver Windows release SHA-256 checksum matched before extraction. Temporary browser binaries were removed after the run.

The Angular build came from `b2c79bb`. The launcher compared the login entry, allowing only per-response CSP nonce attributes to vary, then compared the full served JavaScript entry against the selected build. The entry was `main-RP6UQFQP.js` with SHA-256 `db39d09c6d7952b57c7233381297216d5a976aec34ff227116be72ed1a2c31e6`.

| Check | Result on the completed run |
|---|---|
| Public overview | English labels, unknown effort, conversion from 75 staff-minutes to 1.25 staff-hours and Escape dismissal passed. |
| Native zoom | The overview viewport measured 1,366 CSS pixels at 100%, 1,093 at 125%, 911 at 150% and 683 at 200%. The table and detail dialog fit the page at each tested zoom. |
| Administrator and auditor | Both roles reached the expected dashboard via keyboard. The administrator opened the grant dialog and settings. The auditor opened audit details. Each role lacked the other role's management links. Both signed out. |
| Planner | Four assigned exercises, search for EX-NORTH-01, guide, filter clearing, keyboard focus, List and Cards passed at 200%. The planner inspected TF-02, could capture a baseline and reached planning, comparison, decisions and review. |
| Practice | The planner opened the 53-item Yard, selected the scripted tour, checked playback controls, retained the exercise generation in 3D Combat and completed the first turn via keyboard. |
| Decision owner, reviewer and viewer | Each received only North Hall, opened the same exercise generation, saw no capture control both before and after a refresh, and signed out. |
| Page resources | Resource timing entries checked on the public and authenticated screens used the loopback application origin. |

The first attempt timed out on a WebDriver call reading the overview. After bounding native navigation and using a direct connection in the disposable Firefox profile, a fresh run completed. This is one successful repeat. The cause of the initial stall remains unconfirmed. Firefox reported headless compositor, taskbar, WebGL texture and internal form-actor messages. Nine cropped-to-viewport captures were reviewed locally. They show the two platform roles, the exercise directory header, planner guide, record selection, practice view and the three read-only baseline views. The local artifacts are `artifacts/firefox31/check2.log` and `artifacts/firefox31/screens2/`.

## Repeat on an isolated store

Build the production frontend. Set `FIREFOX_ESR` and `GECKODRIVER` to absolute local executable paths. From the repository root run

```powershell
.\backend\.venv\Scripts\python.exe frontend/e2e/firefox_esr.py --screens artifacts/firefox31/repeat
```

Use `--web` to select another production browser directory. This run used `--web artifacts/perf31/web/browser`. The launcher binds an ephemeral loopback port, creates a new SQLite database, uses the existing test grants and passes a generated password only to the test process. The browser and driver receive a fresh profile without those credentials in their environment. The launcher does not sign in to the operator service.

## Remaining verification

These checks cover keyboard interaction, visible role boundaries, responsive layout and a subset of 3D practice. They do not exercise the background simulation worker, every route or each approval, measure graphics performance or verify physical disconnection. The read-only roles saw the same generic baseline help as the planner, although the capture control was correctly absent. Keep the complete browser matrix, graphics budget, assistive technology, independent security and witnessed release acceptance open.

## Retest on `e92f688`

Firefox ESR 153.9.0 and GeckoDriver 0.37.1 were checked against the same official release checksums. The selected build at `artifacts/perf31/fixed/browser` matched the served login page and `main-OQW6GTJO.js` with SHA-256 `a43d7a5cd7a798f4ce4d2e9f280edcdf9a4f34a0d3f410531fb4b7e6dd81daf2`. The first run timed out waiting for an overview table row. A new disposable profile and store passed all six role checks, the zoom checks and the Yard practice checks with the original time limits. The process exited with code 0. The initial startup delay remains unexplained.

The local retest added two checks to the preceding sequence. The decision owner, reviewer and viewer each saw the new explanation that a planner can save the first baseline. None had a capture control, including after refresh. On the North Hall digital twin, the planner focused **Availability by record** at 200% zoom. Home selected Available and Arrow Down selected Limited, including its zero count.

| Visible option with whitespace normalised | HTML accessible label | Firefox WebDriver computed name |
|---|---|---|
| Available · 7 of 10 · 70% | Matched | Matched |
| Limited · 0 of 10 · 0% | Matched | Matched |
| Unavailable · 2 of 10 · 20% | Matched | Matched |
| Unknown · 1 of 10 · 10% | Matched | Matched |

The supplemental check compared each option’s rendered `innerText`, `aria-label` and WebDriver `computedlabel`. All four matched after collapsing whitespace. Ten viewport captures under `artifacts/firefox31/screens4/` were inspected during this internal check. The separate attempt logs are `check3.log` and `check4.log` in the parent artifact directory. The temporary browser and driver were removed. The original verification limits still apply.

## Count formatting retest on `748eb20905f57676f78fa5838ca31e347b7a7870`

The isolated run used `--web artifacts/perf31/counts/browser`. The served login page and JavaScript matched that build. The entry was `main-HA5QRLEF.js` with SHA-256 `56d4b7f918365b81865a60f4714f2111be0c8208f41e668332373c394105f2fb`. The first profile on this build completed with exit code 0 using the same checksum-verified Firefox ESR 153.9.0 and GeckoDriver 0.37.1 releases.

The six roles, native overview zoom through 200%, keyboard planning, Yard playback, practice turn, role-specific baseline help and read-only controls before and after reload passed. The local supplemental check repeated the four North Hall availability label comparisons above. All four rendered labels matched the HTML labels and Firefox computed names. Each option had exactly one `strong` element. In display order its visible text was `7`, `0`, `2` and `1`. Home and Arrow Down selected Available and Limited respectively.

Ten viewport captures in `artifacts/firefox31/screens5/` were inspected. The local output is `artifacts/firefox31/check5.log`. The temporary binaries were removed. The earlier startup timeouts, headless browser diagnostics and remaining verification limits are still recorded above.
