# Reconnection and five-session delivery

[Client 322e070](../../frontend/src/app/dt/information/service.ts) · [Journal e81e2d0](../../backend/aimi/dt/information/storage.py) · #112, #115 and #116 remain open.

The browser kept displaying Live when a reader went offline with an existing event stream. A two-session reproduction failed before the change. The channel now retires the stream, ignores late callbacks and re-reads the latest authorised snapshot on return. Replay stays isolated. After two missed source registrations, the viewer matched the writer’s receipt. The focused record remained selected with one row and one marker. A separate status change reached both list and map. The [browser workflow](../../frontend/e2e/information.spec.ts) passed once and then three more times on an isolated store. All 245 Angular tests passed, including clock-only expiry, old-generation rejection and connection events during replay. These use controlled transport for deterministic edge cases. A real installation reset with the clients disconnected and the full latency requirement still need evidence.

The journal now keeps at most two idle handles on serialized SQLite builds. Every request still checks file identity, schema revision and current permissions. A failed lease or an unfinished transaction discards the handle. A changed store cannot use another file's pooled connection. Thread-affine builds and clients without lifespan support retain one connection per request. The [information tests](../../backend/tests/information/test_delivery_lifecycle.py) passed all 29 cases in the information suite, including initialization under contention, rollback, revocation, shutdown, incompatible revisions and path separation. The first run caught an outdated one-argument tracing fixture. Its callback is now detached before lease return and all query-count limits still apply.

## End-to-end timing

Five isolated browser sessions watched 20 writes each in each local trial. The [profile](../../frontend/e2e/performance/information.spec.ts) starts before the writer submits, checks both list and map and waits two animation callbacks. Timings include the first write. Each linked JSON retains all observations and the individual intake, processing, persistence, delivery and visibility distributions. Times are milliseconds. Intake has 20 server observations per trial. Each total column uses 100 paired browser observations.

| Local trial | Intake median | Visible total median | p95 | p99 | Maximum | At least 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Baseline](../measurements/information-latency-e81e2d0-baseline.json) | 20.34 | 77.70 | 130.80 | 248.40 | 251.80 | 22/100 |
| [Trial](../measurements/information-latency-e81e2d0-trial.json) | 4.43 | 53.45 | 80.30 | 147.80 | 181.10 | 5/100 |
| [Candidate](../measurements/information-latency-e81e2d0-candidate.json) | 8.05 | 72.35 | 239.00 | 405.50 | 470.90 | 31/100 |
| [Repeat](../measurements/information-latency-e81e2d0-repeat.json) | 5.70 | 63.35 | 142.00 | 227.40 | 231.50 | 16/100 |

The baseline used the reconnect fix with fresh journal handles. The exploratory trial reused journal handles before the startup retry and cache-reset refinements. Candidate and repeat used the final journal code. All used the same local browser bundle and synthetic store setup. These are separate trials on a shared workstation with variable contention. Each recorded zero missing and zero duplicate updates. Every strict latency assertion **failed**. The lower median intake cost did not guarantee a consistent end-to-end bound.

Reproduce with the locked production frontend and matching server in a disposable checkout. From the frontend directory with local Playwright installed and the backend environment available, leave the external base URL unset and run the following in PowerShell.

~~~powershell
$env:AIMI_PROFILE_SYNC='1'
$env:AIMI_ENFORCE_SYNC='1'
$env:AIMI_PROFILE_SAMPLES='20'
.\node_modules\.bin\playwright.cmd test e2e/performance/information.spec.ts --workers=1
~~~

Retain the raw report before another trial. Run the qualified-machine concurrency, recovery and sustained ingest tests independently. These timings do not determine the event throughput ceiling.
