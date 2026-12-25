# Wave 1 · Phase 0 decision

**HOLD · 25 December 2026 · v2.4.0 · candidate `485ad50e353eacf6`.** The local foundation is runnable. Presentation approval is open under [#14](https://github.com/pavanraghavakumar/Digital-Twin/issues/14). The development laptop fails two hardware limits. The original v2.3 source format, full asset cost and release rights, disconnected rehearsal and independent review have not been established. This is an engineering record prepared by Codex. No sponsor, technical lead, asset lead or independent reviewer has signed it.

[QA findings and fixes](qa-results.md) · [Run the application](../../README.md) · [All 60 acceptance criteria](acceptance.md) · [Machine-readable evidence](evidence.json) · [Owners, forecasts, defaults and risks](register.md) · [Graphics measurements](../graphics-budget/README.md)

**48 criteria verified locally and 12 partially verified.** All 14 GitHub issues matched the implementation inputs at review time. The [manifest](evidence.json) pins the source files, GitHub body digests, plan versions, fixture files, package locks, browser bundle hashes and measured results for the candidate reviewed before the first commit. Closing the implementation tickets leaves the 12 partial criteria and the presentation hold in effect until the designated reviewers verify the remaining evidence.

## Integration order

The work was separated by file ownership. The database and transaction owner supplied the storage interface. The recovery owner implemented the snapshot and activation chain. The client owner used the generated HTTP schema. The integration owner controlled process startup, API composition, tools, graphics and review evidence. These are merge checkpoints, not permission to skip unresolved release gates.

| Step | Parallel or sequential work | Inputs and boundary |
| --- | --- | --- |
| 1 | #1, #2, #3, #8 and #13 in parallel | Workspace and CI, runtime pins, fresh schema, HTTP contract and isolated prototype. Coordinate lockfile and registration edits through one integrator. |
| 2 | #4 after #3, #11 after #1 and #8, #12 after #1 | Transactions own scope and sequence allocation. The Angular team consumes the exported types. The test registry owns fixture mappings and evidence format. |
| 3 | #5 and #9 in parallel after #4 | #5 also requires #3. Capture and leases use the same write guards. Keep recovery code and worker dispatch separate. |
| 4 | #6 after #5 and #4, #10 after #1, #2, #9 and #8 | Integrate activation and supervised process startup separately. Call recovery before publication. Hardware approval for #2 remains open. |
| 5 | #7 after #3, #5 and #6 | Migrate into a fresh candidate only. Compare both reopened and restored copies. Never modify a source store in place. |
| 6 | #14 after #2, #7, #10, #11, #12 and #13 | Combine the actual evidence and record any gap as a hold. Retain the full seven-wave scope. |

## Runtime and host

| Check | Observed result |
| --- | --- |
| Platform and power | Windows 11 build 26300, model 81X7, Intel Core i3-1115G4, Balanced power profile |
| CPU and memory | **Hold.** Two physical cores and four logical processors, 8,379,490,304 RAM bytes. The presentation baseline requires four physical cores and 16 GB. |
| Graphics | Local Chrome reported hardware WebGL 2 through Intel UHD, ANGLE Direct3D 11, driver 30.0.101.1692. A browser probe is explicit. Ordinary startup does not infer GPU admission. |
| Disk | Preflight observed 22,415,511,552 bytes available against a 10,000,000,000 byte minimum. It measured a 946,176-byte initial database. Recheck with all final packages before admission. |
| Python runtime | uv 0.13.7, Python 3.14.7 and its linked SQLite 3.53.1. The admission check consults the interpreter and rejects versions before 3.51.3 and the expressly excluded 3.52.0. Review [SQLite WAL guidance](https://www.sqlite.org/wal.html) on renewal. |
| Backend | FastAPI 0.168.4, Pydantic 2.14.4, SQLAlchemy 2.1.10, Alembic 1.20.1, uvicorn 0.58.0, argon2-cffi 25.1.0 and structlog 26.2.0. See [the lock](../../backend/uv.lock). |
| Frontend | Node 24.24.0, npm 11.21.3, Angular 22.3.4, CLI and build 22.3.2, Material and CDK 22.3.5, TypeScript 6.0.3, RxJS 7.8.2, Three.js 0.188.0 and ECharts 6.1.0. See the [lock](../../frontend/package-lock.json), [compatibility table](https://angular.dev/reference/versions) and [support schedule](https://angular.dev/reference/releases). |
| Local rendering dependencies | The package check reads GLTF, KTX2 and DRACO loaders plus both WASM decoders and the Three.js licence. The build includes the local Basis and DRACO files. Decoder and bundle hashes are in the manifests. |
| Browser set | Chrome 159.0.8154.113, Edge 159.0.4402.78, Firefox ESR 153.9.0 via GeckoDriver 0.37.1 and Playwright 1.66.1. Browser versions are observations for this trial. Recheck after updates. |

The tested interpreter was `backend\.venv\Scripts\python.exe`. The toolchain used `%USERPROFILE%\.local\bin\uv.exe`, `%TEMP%\dt-node24\node_modules\node-win-x64\bin\node.exe` and `%TEMP%\dt-node24\node_modules\.bin\npm.cmd`. The existing system Node 24.5.0 was too old. The temporary installation leaves the system default unchanged. For another machine, put the specified Node and npm versions on PATH before following the runbook.

The browser paths were `%ProgramFiles%\Google\Chrome\Application\chrome.exe` and `%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe`. The isolated Firefox trial used `%TEMP%\dt-firefox-wave1\esr\core\firefox.exe` and `%TEMP%\dt-firefox-wave1\geckodriver.exe`. Temporary binaries are disposable and are not distributed in the repository.

## Reproducibility and tests

- Two clean source trees ran cache-only installation, API comparison, type regeneration, production build and 27 HTTP and launcher checks each. The builds took 328.1 and 482.9 seconds. Resolved Python packages, lock digests, schema, generated types and all 16 final browser files matched. The rebuild snapshot predates the backup CLI guard and the added CLI and session tests. The complete backend rerun and separate session trial cover those changes.
- The [shared verification command](../../tools/check.py) passed lint, module boundaries, the API contract, package validation, a two-scope recovery rehearsal, **26 Angular tests**, the production build, **9 Playwright scenarios** and a separate five-session check. The full backend rerun after the last CLI fix passed **197 tests**. These are local results. Starlette emitted a test-client transport deprecation warning. npm flagged a deprecated transitive resolver and install-script policies. No scripts were approved to suppress warnings.
- A new home reached `/login` in 6.554 seconds on loopback port 8877 with the database ready, worker running, feed paused, no waiting job and zero failures. The client received the correct CSP and synthetic headers. The runtime OpenAPI JSON equalled the [export](../../contracts/openapi.json). The 51-row example returned pages of 50 and 1. The launcher stopped its children and retained data. Repeated startup reused the same home.
- A second browser run used the actual three-process stack. Chrome and Edge each passed nine checks including five isolated English contexts, keyboard operation, refresh failure, access loss, responsive layout and the automated accessibility scan. The Firefox ESR smoke passed. Native zoom doubled its device pixel ratio and reduced the page from 1366 to 683 CSS pixels. The dialog remained usable, Escape closed it and the table fit. Headless ESR also emitted browser-internal taskbar and shutdown diagnostics. [Browser method and scope](../../frontend/README.md) explain the separate profiles and the limits of automation.
- With cached builds, clean browser profiles and loopback page checks, the tested screens made no third-party resource requests. No physical network interface was disconnected. The fresh public shell has no bootstrap sign-in. A [second browser trial](../../tools/session_smoke.py) used five pre-provisioned authenticated identities in separate contexts. One same-version edit committed, four conflicted and revoking one session left the other four authorised. All accounts and tokens existed only in disposable tests.

## Storage and failure trials

The [database dictionary](../data-dictionary.md) covers the 71 STRICT tables, 32 explicit indexes, 65 triggers and independent Alembic bookkeeping. Connection checks enforce WAL, foreign keys, synchronous FULL, a 5000 ms busy timeout and trusted schema off. The positive chain retained a decision, its supporting runs, two executions, a corrected outcome and the prior generation. All 21 invalid operations failed for their expected reason with rollback and unchanged event sequence. Simultaneous version-3 writers produced one revision at version 4 and one conflict reporting version 4.

[The reusable rehearsal](../../tools/rehearse.py) converted the explicit synthetic profile into a separate file. It sampled 2,060,288 staging bytes at verification, 167,936 rollback bytes, 150 content bytes and 4,788,374 archive bytes with five retained versions. These are logical file sizes at checkpoints, not peak storage for a complete package. The source stayed unchanged. Both named exercises survived, with the original feed running and the other paused. Ambiguous outcomes stayed unlinked and missing placement evidence retained a marker. Restore verified receipt sequences 1–6 and the original decision time, one activation per scope on retry, a clean integrity check and zero foreign-key failures.

Interruptions at backup, conversion, verification, capture, before activation and after activation were exercised. Storage exhaustion, corrupt snapshots, mismatched hashes and unavailable original artwork prevented unsafe activation. [The recovery guide](../recovery.md) covers retained rollback, secure archive access, permissions and the limitations of the synthetic source profile.

Worker tests exercised deduplication, expired leases, three-attempt failure, sibling progress and retention of generation-long receipts. A deliberate worker-spawn failure first reproduced an unhelpful raw error. The launcher now identifies the component, omits private paths and cleans up the already-started API. The injected failure test and full suite passed after the repair. A failed security or audit write cannot silently publish a business change.

## Evidence still required

| Accountable reviewer | Open evidence and next decision |
| --- | --- |
| Technical lead and operations · #2, #10 | Repeat the cold, physically disconnected launch, restart and stop on the designated four-core, 16 GB or better laptop. Measure the complete archive, content, staging and rollback workload. Repeat the five-session test through the interactive login workflow once identity is available. |
| Data owner and backend lead · #7 | Supply and reconcile an authoritative, anonymised v2.3 source shape and expected evidence. The converter rejects unknown profiles. Do not approve a real cutover using the synthetic fixture alone. |
| Feed and identity owners · #10, #11 | Verify actual sign-in and revocation after #15–19. Restart currently recovers feed intent and leaves pending evidence untouched. Test delivery of missing parts against #35–37 once those APIs exist. Never infer a receipt or advance the exercise clock to simulate delivery. |
| Accessibility reviewer and QA lead · #11, #12 | Independently review keyboard and screen-reader operation, announcements, final 3D routes, alternatives and fullscreen. Repeat the complete round on the same candidate after fixes. The five future calculation packages have no measured coverage yet. Their per-module 90% gate is tested. |
| 3D and animation leads · #13 | Review rights and visual quality, record labour and correction time for all seven families and price repeated placements. Retest the busiest completed area, including effects and inset, on the actual presentation hardware. Review [the measured trial](../graphics-budget/README.md). |
| Sponsor and owner · #14 | Confirm the missing original feature specification if supplied, review remaining risk and cost, and record names, dates and the actual decision. The current 330 person-day estimate plus 20% contingency remains provisional. |

**Next review** follows receipt of the missing source and asset inputs and a repeat run on the designated machine. The technical lead, asset lead, QA reviewer and owner should record their own decisions against the pinned candidate. If migration or restore evidence is absent, the gate remains on hold even with a clean fresh schema. An early Essential-only showing must be identified as a Core preview with the missing Advanced, content and integrated checks listed in the [scope register](register.md). The [feedback protocol](../test-rounds/README.md) requires a failing regression, root fix, independent retest, downstream rerun and a new clean round before closure.
