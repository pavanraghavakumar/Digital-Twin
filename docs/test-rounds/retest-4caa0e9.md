# Planning, execution and playback retest

[Source revision](https://github.com/pavanraghavakumar/Digital-Twin/commit/4caa0e9692a311e86210f2deb738f1e311daf85a) · [Clean Windows checks](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/51970937449) · [Master tracker](https://github.com/pavanraghavakumar/Digital-Twin/issues/107)

Four issues closed after retesting 19 acceptance criteria. Four further issues have automated evidence and remain open for the Wave 4 review and their own outstanding checks. The [previous review](../phase-reviews/wave-3.md) remains on hold. No independent approval was recorded.

## Defects and reproducible checks

Creating an objective identified the exercise in the audit record instead of the newly created objective. The failing test now verifies the correct ID on the audit and change event, including an idempotent retry. The planning contract and generated client now require the version header on edits, dismissals and reference changes and describe the stale-version and validation responses.

From the backend directory, run the following with the locked test environment. Use package-wide tracing so the application initialises in its normal order.

~~~powershell
python -m pytest -q tests/test_simulation_engine.py tests/test_simulation.py tests/test_options.py tests/test_decision_path.py tests/test_execution_races.py tests/test_storyboard.py tests/test_playback_upgrade.py tests/test_http.py tests/test_batches.py --cov=aimi --cov-branch --cov-report= --cov-report=json:coverage.json
~~~

103 tests passed in 353.25 seconds with one Starlette deprecation warning. The scheduler file covered 80 of 82 branches and 139 of 141 statements. Each link below includes the expected values, observed outcomes, failure checks and links to the exact regression files.

| Ticket | Result | Evidence |
| --- | --- | --- |
| [#52](https://github.com/pavanraghavakumar/Digital-Twin/issues/52#issuecomment-8097455906) | Closed | Validate objectives, activity dependencies and frozen run inputs |
| [#53](https://github.com/pavanraghavakumar/Digital-Twin/issues/53#issuecomment-8097457194) | Closed | Implement the deterministic discrete-event readiness simulator |
| [#55](https://github.com/pavanraghavakumar/Digital-Twin/issues/55#issuecomment-8097458539) | Closed | Manage versioned plans, a single reference and dismissals |
| [#63](https://github.com/pavanraghavakumar/Digital-Twin/issues/63#issuecomment-8097459856) | Closed | Expose read-only playback data from a pinned successful run |
| [#66](https://github.com/pavanraghavakumar/Digital-Twin/issues/66#issuecomment-8097461094) | Open | Pin approved execution attempts and ingest their recorded outcomes |
| [#68](https://github.com/pavanraghavakumar/Digital-Twin/issues/68#issuecomment-8097461741) | Open | Rebuild the picture as known at any exercise instant |
| [#72](https://github.com/pavanraghavakumar/Digital-Twin/issues/72#issuecomment-8097462420) | Open | Prepare two saved Lantern Basin arrival schedules |
| [#73](https://github.com/pavanraghavakumar/Digital-Twin/issues/73#issuecomment-8097463098) | Open | Validate story bindings and compute paired deadline frames |

## Browser rehearsal

All 14 additional Playwright checks passed in 9.8 minutes with a single worker on disposable data. The local frontend bundle came from an earlier production build. The only frontend source difference at the focused retest was a generated API type declaration. The server and browser tests came from the revision above. The first Windows run passed 739 backend tests and 243 Angular checks but reported 387 pixels of page width at 360 pixels in the replay test. Four local attempts on the original bundle passed, so the exact original trigger remains uncertain. [The follow-up](https://github.com/pavanraghavakumar/Digital-Twin/commit/322e070841ca64ddce75ac501eb861891c78afdb) bounds the controls and identifiers and verifies both 360 and 320 pixels after fonts settle. The isolated production build passed this workflow. The next Windows job passed replay but failed to open the second keyboard capture dialog on the Lean planning walkthrough. The [clean run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/51970937449) covers the replay correction and the connection fix. Later database performance work has a separate [five-session record](live-e81e2d0.md).

Run the Lantern verification, story scorecard and performance navigation specs in the frontend with the disposable server. Set AIMI_LANTERN_REALTIME and AIMI_PROFILE_SCENES to 1 and leave AIMI_BASE_URL unset. The two entry screens each completed A then B and B then A at normal speed. The other checks covered seek, pause on graphics loss or network interruption, revalidation, keyboard use without WebGL, session revocation, bad integrity data, changes to arrivals and recovery.

| Cycle | Yard frames within budget | Air frames within budget | Harbour frames within budget | Retained JS heap in bytes |
| --- | ---: | ---: | ---: | ---: |
| Warm-up | 58/60 | 60/60 | 60/60 | 10,053,016 |
| 1 | 60/60 | 60/60 | 60/60 | 10,580,596 |
| 2 | 60/60 | 60/60 | 60/60 | 11,165,744 |
| 3 | 60/60 | 60/60 | 60/60 | 11,346,392 |

The local headless browser recorded 718 of 720 animation intervals within 33.3 ms. The slowest interaction took 1,150.8 ms and the slowest playback control took 196.4 ms across the 12 visits. Each cycle settled at 479 nodes and 47 listeners. JavaScript heap increased between measured cycles. Graphics memory, the disconnected presentation laptop, operator observation and report timing still require #104. These measurements describe the sampled browser callbacks, not multi-session event delivery.

The published throughput and synchronisation targets remain open on #115 and #116. The independent security and model checks remain with #117 and #118.

## Keyboard capture and offline delivery

The first replay repair exposed a separate intermittent keyboard failure during planning. A local instrumented run failed the second path before opening its second dialog. The trace showed that the live list disabled and re-enabled the focused button. Keeping the action available during a background read with a previous successful result preserved focus. Initial loads, errors and missing access still block the action. The dialog obtains a fresh preview and rechecks its sequence when writing. All three original planning paths passed in an isolated build after the fix, with no retry or timeout changes. The 245-test Angular suite passed. These automated results support #57. The manual walkthrough and independent #65 review are pending.

## Clean build scope

The green Windows job ran 739 backend tests, 245 Angular tests and 72 standard Playwright cases. Six opt-in browser checks were skipped in that job. The additional 14 checks above were run separately. Later commits received targeted local checks and have their own CI status. Evidence from one job cannot sign off a subsequent installation.
