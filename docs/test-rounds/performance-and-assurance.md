# Information intake, synchronization and recovery

**28 December 2026, India time.** Engineering evidence for #101, #109, #114–118 and master tracker #107. All runs use synthetic information, temporary accounts and disposable databases. The measurements apply to the indicated workload. The release remains on hold.

## Changes under test

- The journal computes the request digest once for both audit and retry. It handles transfers, expiry-only changes and ordinary updates separately so one changed label does not force a rewrite of every other record's indexes. A batch can reuse field projections only for distinct subjects with identical observations and no contributing history or resolution. Each receipt retains its own ID and complete history. Corrections, prior claims and ambiguous matches still use the ordinary evidence path.
- SQLite keeps synchronous FULL commits, foreign keys, transactional audit, idempotency and the bounded four-writer admission queue. Server notifications follow a durable commit. Up to four live subscriptions share a worker thread, each with its own read-only SQLite connections and separate authorization before reading and after serialization. Sends and heartbeat waits happen outside the worker. All 16 slots can operate with four threads. Shutdown leaves a reader's own thread available for connection cleanup.
- The source of exercise status and exercise clock is now one query per authorization check. A closed exercise denies reads, replay and publication. The complete small live view rejects duplicate query arguments without constructing an unused cursor. Paged and filtered requests still use scope-bound cursor checks.
- The [model review](../ai-internal-review.md) describes the expanded validation exclusions and synthetic checks. The [security review](../security-internal-review.md) records three recovery fixes, retests and remaining sign-off. The [operator instructions](../offline-operation.md) cover fresh login and separate recovery destinations.

## How to reproduce

Use a clean checkout with the locked Python environment and a freshly built production frontend. Run the scripts from the repository root. Keep the benchmark away from the live service. The manual [Windows workflow](../../.github/workflows/information-trials.yml) runs on main with read-only repository access and no supplied account secrets. It keeps the browser and rate thresholds strict, runs the recovery rehearsal even when a performance check fails, and uploads measurement files only. A failed performance step leaves its evidence available.

```powershell
$py = (Resolve-Path backend/.venv/Scripts/python.exe).Path
$env:PYTHONPATH = "$PWD\backend;$PWD\tools"
& $py tools/profile_information.py
& $py tools/scale_information.py --entities 100100 --restart-midway --burst --seconds 60
$env:AIMI_PROFILE_SYNC = '1'
$env:AIMI_PROFILE_SAMPLES = '250'
$env:AIMI_ENFORCE_SYNC = '1'
$env:AIMI_BROWSER = 'chrome'
Push-Location frontend
node tools/e2e.mjs e2e/performance/information.spec.ts
Pop-Location
```

Save `artifacts/information-latency.json` before repeating with `AIMI_BROWSER=msedge`. Run `tools/rehearse_disconnected.py` with a private empty scratch directory after preparing the locked build cache. The trial generates disposable signing and encryption keys. Never pass the live home, operator credentials or production keys.

### Reading the results

The process profile counts client and server CPU for 12 authenticated, in-process requests of 1,000 reports each. It checks 4,000 inserts, 4,000 refreshes and 4,000 mixed updates, including 800 transfers, then reconciles every receipt. It excludes startup and remote transport. Only the separate HTTP test measures the offered rate.

The HTTP generator schedules one batch of 1,000 reports every 10 ms and keeps at most four pending batches. It counts unsent reports separately from rejected ones. The durable rate includes drain time. The target requires every scheduled report to be acknowledged inside the window. A restart checks receipt identities, order, record totals and database integrity. The extended check also compares audit entries, retained change IDs and predecessors and counts the history rows. Resource samples cover child processes and the journal, with no claim of continuous peak monitoring.

Five signed-in browser contexts share a 1440 × 900 viewport size. The operator submits 250 sequential status changes over loopback with the first write included. Each measurement starts before fetch and ends two animation frames after both visible rows and map markers agree. The application measurement ends at the matching DOM mutation. The frame measurement is the remaining time to two animation callbacks. Their paired sum is the visible stage. Timing is based on server monotonic intervals anchored to request UTC and the browsers' performance origins on the same host. Clock conversion and scheduling introduce uncertainty. This measures rendering opportunities. Physical display timing is outside the test. Any missing, duplicate, hidden, negative or at least 100 ms end-to-end observation fails the strict check.
