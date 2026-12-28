# AIMI Digital Twin · offline foundation

This workspace implements the offline platform, administration, operating picture, feed, planning, decision review and synthetic demonstrations in the [v2.4 implementation plan](documentation/IMPLEMENTATION_PLAN_Digital_Twin_v2.4_FINAL.md). Review the [planning evidence](docs/phase-reviews/wave-4.md), [execution and recovery evidence](docs/phase-reviews/wave-5.md), [Wave 3 verification record](docs/phase-reviews/wave-3.md), [Wave 2 review](docs/phase-reviews/wave-2.md), [asset inventory](docs/assets/README.md) and [Phase 0 decision](docs/phase-reviews/wave-1.md) before scheduling a demonstration. The [seven-wave plan](documentation/IMPLEMENTATION_WAVES.md) defines the release gates. Independent acceptance remains open.

## Current engineering evidence

Use the [capability and acceptance matrix](documentation/PRODUCT_TRACEABILITY.md) for the implementation state and measured limits. The [operator workflows](docs/expanded-workflows.md), [signed installation and recovery guide](docs/offline-operation.md) and [sequential review procedure](docs/test-rounds/wave-handoff.md) cover the expanded scope. The release is on hold.

Use the [15 synthetic defence exercises](docs/test-rounds/defence-training.md) for land, air, maritime, logistics, equipment readiness and multi-domain training. Search **Exercises**, then select **How to run**. The [guided collection](docs/exercise-collection.md) includes ten full handovers. Administrators can also [create a new training exercise](docs/test-rounds/connected-mvp.md) with an offline language model. Preview an existing installation before changing its active packages.

For animation, selection, keyboard controls, recovery and scoring, see the [3D scene guide](docs/scene-guide.md).

## Run on Windows

Use a local disk and PowerShell at the repository root. The tested tools are uv 0.13.7, Python 3.14.7, Node 24.24.0 and npm 11.21.3. Check the active versions with `uv --version`, `node --version` and `npm.cmd --version`. The first install needs the locked packages and interpreter in local caches or access to the package registries. Install the browser in advance. No Node server or remote service is needed at runtime.

~~~powershell
uv sync --directory backend --locked
Push-Location frontend
npm.cmd ci --no-audit --no-fund
npm.cmd run build
Pop-Location
.\backend\.venv\Scripts\aimi.exe preflight --probe-browser
~~~

The preflight reports the linked SQLite version, installed libraries, disk budget, physical cores, memory and a WebGL 2 probe using local Chrome. It exits nonzero for presentation holds as well as fatal errors. Resolve any runtime error before launch. A development run may continue with hardware review warnings. Presentation requires four physical cores, 16 GB RAM, accelerated WebGL 2 and the greater of 10 GB free or the calculated staging and rollback budget. See [toolchain and hardware evidence](docs/phase-reviews/wave-1.md#runtime-and-host).

Once built, the single start command works offline.

~~~powershell
.\backend\.venv\Scripts\aimi.exe demo start
~~~

Open the printed [login address](http://127.0.0.1:8765/login) and choose the [system overview](http://127.0.0.1:8765/). The status page displays the live API, worker and feed state alongside scripted API examples. The first two records have 75 and 120 staff-minutes. Open their detail views to see 1.25 and 2.00 staff-hours. Missing effort stays unknown. The initial feed is paused. View [health](http://127.0.0.1:8765/health) or the [served API schema](http://127.0.0.1:8765/api/v1/openapi.json) on the same origin.

On a fresh store, startup installs North Hall, Glass Yard, Lantern Basin, Cloud Field, Blue Quay and the ten guided exercises with their feeds paused, then provisions six human identities and one unattended service. There is no shared password. Open the owner-only `credentials.json` under the private home directory to retrieve the initial credentials. Sign in as `admin`, change the password and sign in again. Use **Users** to manage access and **Settings** to change page sizes. Use `auditor` for read-only history. Complete every human password change before rehearsal. See [account setup and administration](docs/administration.md) and the [client guide](frontend/README.md).

Begin with the [North Hall walkthrough](docs/picture/README.md). Use separate planner, owner and reviewer profiles for the [Essential rehearsal](docs/presenter/essential.md). The [Glass Yard guide](docs/yard-guide.md) and [Lantern Basin guide](docs/storyboard.md) cover separate presentations. Startup preserves existing stores. Use the verified package installation flow to add Lantern Basin and install North Hall 1.0.1 for its recorded branches. Retain earlier package versions for historical evidence and assign users to the new exercise before opening it.

For a pre-existing store without demo accounts, stop the stack and run `./backend/.venv/Scripts/aimi.exe seed` with the same `--home`. Check the intended exercise scopes before seeding. Repeat setup preserves changed passwords and revoked assignments. On upgrade, only eligible original demo accounts receive same-role access to the ten newly installed scopes. Existing scopes retain their grants. See the [access rules](docs/exercise-collection.md#installation-and-preservation). [Import missing examples and grant access](docs/administration.md#exercise-packages-and-recovery) or choose a separate fresh `--home` for rehearsal. Keep the separate `service-credentials.json` private. The unattended service signs in over loopback, renews expired sessions and publishes complete batches only for assigned running exercises.

~~~powershell
.\backend\.venv\Scripts\aimi.exe demo stop
~~~

Start and stop use `%USERPROFILE%\.aimi` by default. Set `AIMI_HOME` or supply the same `--home` directory on both commands for an isolated run. If a port is busy, use `demo start --port 8877`. Preflight also checks the application entry point and its local scripts, styles and Angular chunks. Keep private data outside the public asset directory. On failure, check the reported component, the JSON logs in the runtime directory and `/health`. Stop an existing instance before restarting. Stop preserves SQLite, evidence and archives. Keep the directory private, outside the web root and off network shares. Never use real reports, credentials or operational artwork.

## Verify changes

After a frontend build, use `backend\.venv\Scripts\python.exe tools/verify_runtime.py --port 8765` to check the running installation. It compares the served API schema, local worker, database revision, deep links and every browser file against the checkout, without signing in. A stale API requires a graceful stop and start using the same home. Rebuilding Angular alone does not reload the Python services. See the [application review](docs/test-rounds/application-review.md) for the verification sequence, example packaging and current limits.

Use the repository-local Python executable so that the API and tests use the same SQLite library. The browser tests use installed Chrome on Windows or a pre-provisioned Playwright browser. See the [client guide](frontend/README.md) for Edge, Firefox ESR and the supervised browser run.

~~~powershell
$python = '.\backend\.venv\Scripts\python.exe'
& $python tools\check.py all
& $python tools\rebuild.py
& $python tools\graphics.py --frames 120
~~~

- `check.py` runs lint, dependency boundaries, pytest with branch measurement, API and generated type comparisons, fixture and loader checks, frontend tests, a production build and browser smoke. Stages `backend`, `contracts`, `packages`, `frontend` and `smoke` can be run separately. The [CI workflow](.github/workflows/checks.yml) uses the same driver. A failing stage returns a nonzero exit code.
- `session_smoke.py` runs in the smoke stage after Playwright. It signs five disposable users in through the actual bootstrap and login endpoints on a separate supervised stack and tests concurrent edits, cross-session CSRF, retries, revocation, redaction and persistence. No operator data is used.
- `check.py packages` checks the three offline asset samples and the versioned inventory. Follow the [asset review procedure](docs/assets/README.md) to repeat the browser trial or validate a signed receipt. Passing the automated checks leaves the manual release gate in place.
- `rebuild.py` installs twice in separate clean temporary trees with `uv sync --locked --offline` and `npm ci --offline`. It compares resolved versions, contract hashes and every compiled browser file, then records timings and hashes in `artifacts/rebuild.json`. Warm both dependency caches first. Missing packages require preparation before disconnecting.
- `rehearse.py` runs in the packages stage. It constructs a disposable two-exercise legacy fixture, samples disk usage during conversion, verifies six captures and five retained snapshots, restores both scopes and checks retry and restart. See `artifacts/rehearsal.json`.
- `graphics.py` opens a local, isolated Three.js trial in Chrome. Review `artifacts/graphics` against the [reference measurements](docs/graphics-budget/README.md). Keep the first run if a budget fails. Rerun after reducing optional detail and record both reports.
- [Test rounds](docs/test-rounds/README.md) describe the pinned evidence protocol. The 20 named product checks require real captures from later waves. A passing foundation suite alone cannot close them.

## Ownership and integration

| Change | Entry point and rule |
| --- | --- |
| Product API | Keep each feature's router, schemas, service and repository under `backend/aimi/dt`. Register its router in [the composition root](backend/aimi/app.py). Use the [fixture](backend/aimi/dt/fixture/) as a working example. |
| Shared services | `backend/aimi/core` owns transaction guards, permission checks, HTTP policy, archives and recovery. Pass explicit scope and generation to the write unit. Keep core independent of product imports. The separate feed can only contact the loopback API. |
| Storage | [The data dictionary](docs/data-dictionary.md) describes `v24_initial`. Keep the baseline immutable. Add separately reviewed revisions under `backend/migrations` with restart, rollback and isolation tests. See [recovery and migration](docs/recovery.md) before operating on any prior store. |
| Angular | Register lazy routes in `frontend/src/app/app.routes.ts`. Keep authentication and typed HTTP in `core`, reusable presentation in `shared` and product behaviour in `dt` or `admin`. Server-side permissions remain authoritative. |
| Fixtures and evidence | Add test inputs under `fixtures`, executable tests under `backend/tests` or `frontend/e2e` and update the [acceptance registry](fixtures/acceptance/registry.json). Never commit runtime databases, tokens, session cookies, archives or model files without rights review. |

For an intentional API change, review the exported diff and generated type changes together. Preserve stable operation IDs. The contract check compares both sides without rewriting them.

~~~powershell
.\backend\.venv\Scripts\python.exe -m aimi.contract
Push-Location frontend
npm.cmd run generate
Pop-Location
.\backend\.venv\Scripts\python.exe tools\check.py contracts
~~~
