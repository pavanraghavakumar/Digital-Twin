# Operational information

The **Live information** link in an open exercise uses the active assignment as an access boundary. It opens a separate operational workspace. The exercise's demonstration picture, clock, prepared reports, decisions and archives never receive these records. An empty workspace is intentional. The server does not invent data, contact remote services or connect to sensors.

## Operator guide

1. Sign in as the assigned planner and open **Live information**. Choose **Sources and report history**, enter a unique source code and name, select **Operator entry** and enter trust (1–100) and the reporting interval in minutes. Operator entry binds the source to your account. A source configured for **Business JSON** has no default writer. Explicitly select an eligible assigned account and register it.
2. In **Submit information**, choose one of your enabled sources. For operator entry, supply a stable business key, a native report ID unique at that source, an observation time in UTC and a quality score. Supply only observed values. Local X and Y are metres in one named area. Supply both coordinates and the area together. A move without a replacement point removes the old marker. Name and capacity are optional. Zero is a measured quantity.
3. For a business source, use the displayed source UUID in a local JSON file of at most 1 MiB. Supply 1–1,000 rows for one source. The following **shape** uses placeholders. Replace all identifiers and the timestamp with authorised source values. Do not submit demonstration data to a real workspace.

```json
{
  "adapter": "business_v1",
  "reports": [{
    "source_id": "<registered UUID>",
    "native_id": "<unique export row>",
    "business_key": "<stable key>",
    "observed_at": "<UTC ISO timestamp>",
    "quality": 90,
    "values": {"status": "limited", "area": "<area code>", "capacity": 0}
  }]
}
```

4. Confirm the accepted, duplicate and quarantined counts. Identical native IDs and content do not add claims. A reused source ID and native ID with different content fails. To correct a report, use a new native ID and the original report UUID as `corrects_id`. This must be an uncorrected report from the same source and entity. Use only exact authorised aliases. Ambiguous matches stay in **Quarantined reports** for review. A quarantined row cannot overwrite a record.
5. Filter records by exact key or prefix, area, status, age and conflict. Counts cover the filtered register. The keyset page contains at most 200 rows and the viewport renders a short visible window. The local map covers positioned records in the selected area on the loaded page. Open a marker or record to inspect the winning fields, confidence inputs, receipt history, prior resolutions and original values. The source History control also includes entries that could not be matched.
6. Choose **Resolve** on a disputed field, select a current claim and give a reason of at least ten characters. Use **Resolve Area** for a disputed position, including two locations within the same area. Check the source and native report ID against the original reports. The selected area and both coordinates travel together. A source giving just an area clears the marker if chosen. A superseding resolution must cite the latest decision and current record version. If another person changes the record first, inspect the new values and choose the claim again. A new observation can reopen a disagreement. Provenance and the previous competing claims remain available.
7. Select **Replay receipt** to inspect a past receipt sequence. Writes and live updates pause during replay. **Return to live** obtains a fresh projection. If disconnected, the last verified data and connection state remain visible. Signed cursors are bound to the identity, scope, generation, filters and sequence. When a live change invalidates a later page, paging restarts with the same filters and selected record. A disabled source cannot accept submissions or replay a prior write, but its evidence remains inspectable.

## Access and request contract

The API prefix is `/api/v1/dt/exercises/{scope_id}/information`. Use an authenticated local session, the active assignment's `X-Generation`, and for writes the session's `X-CSRF-Token` plus a fresh `Idempotency-Key`. Retry a timeout with the same key, path and content. Use quoted `If-Match` values for source edits, submissions (the source's version), and resolutions (the record's version). Queue saturation returns HTTP 429 with retry guidance. After a generation or permission change return to the workspace directory. Never reuse a previous user's draft.

| Endpoint | Purpose |
| --- | --- |
| GET /actors, GET or POST /sources, PATCH /sources/{id} | Eligible writers, scoped source registry and reasoned enable/disable |
| POST /reports | The file's `reports` array inside a JSON object. The UI validates the adapter before sending. The API derives the adapter from the registered source. |
| GET /snapshot or /records | Cursor, limit, business_key or prefix, status, area, freshness, has_conflict and optional as_of_seq |
| GET /records/{id}/evidence, /sources/{id}/history, /quarantine | Paged original reports, optional as_of_seq. Evidence includes field resolution history. |
| POST /records/{id}/resolutions | Field, chosen report_id, reason and optional supersedes_id |
| GET /stream | Same-origin SSE, generation and after (last applied receipt). Last-Event-ID overrides after. once=true supports bounded diagnostics. |

Read access requires `dt.exercise.read`. Registration and source changes require `dt.baseline.create`. Intake requires both read and `dt.report.ingest` plus the actor explicitly bound to this source. The synthetic feed service lacks read access. Resolution requires `dt.assumption.record`. The server checks grants, open scope and generation both before access and before publication. The UI cannot override these checks.

## Interpretation and storage

The latest observation per source and field competes by observation time, receipt time and stable identifiers. The reporting interval of the newest observation bounds the agreement set. For a location, agreement requires the same area and the same optional point. Confidence is rounded trust × quality × agreeing sources ÷ (100 × participating sources). It expresses evidence quality and drops to zero after expiry. It is not a calibrated probability. Unreported status, explicit unknown status and an old reported value are distinct. Pre-1970 timestamps use UTC arithmetic and exact expiry comparisons so they cannot be counted as unreported. Previously saved receipt views are immutable.

The companion file is the active database path with the suffix `.information.sqlite3`. Provision the same protected local filesystem permissions for this file, its WAL and shared memory. No enterprise writer is preconfigured. A generation change isolates earlier data. Exercise reset and synthetic archive/restore do not back up or erase the companion. Preserve it separately with an approved, consistent SQLite backup procedure and an identity-store backup from the same environment. Do not restore a single database file by copying it under an active WAL writer.

Schema revision 2 backfills transactional counts from existing current records. Counters use expiry minutes with exact millisecond refinement at the boundary. A frozen receipt reads the immutable state log. A write atomically publishes claims, changes, evidence, audit and idempotency results. The companion admits four writers and sixteen concurrent subscriptions per process. Subscribers recheck access before every read and again before delivering changes. They hold no read transaction while waiting. The outbox retains at most 2,048 changes and 24 hours, with a 128-event replay window. A predecessor gap requires resynchronisation. A batch can advance several receipt numbers in one event. The final event for at most 25 records can carry the exact full projection. Filtered, paged and larger displays use a new bounded read. Business evidence and audit retention are independent of the outbox.

## Verification performed on 26 December 2026 IST

- The follow-up on Windows ran `.venv\Scripts\python.exe -m pytest -q tests/information --tb=short -x` from `backend`. All 32 then-collected tests passed in 267.95 s. An additional `tests/information/test_fusion_replay.py::test_parallel_retry_commits_once_and_padded_disable_reason_has_no_effect` passed separately in 38.30 s after tightening the trimmed source-change reason. Both commands emitted a Starlette deprecation warning. The original point test lost the selected coordinates, and a 1960 observation caused HTTP 500 on a Windows snapshot. Both now pass.
- **#91**. The Cloud Field profile fixture (SHA-256 `b26a194ac835363a22ed746bb5affe0de017767cb8e5e1c32fb6ccb3db486b07`) preserved all six source families and six layers across reimport and API restart. Seven matched reports and one unresolved report retained their original IDs, units, positions, geometry, times and quality. Five malformed or conflicting rows kept the same receipt watermark. The shared reference was limited and disputed at 13:58 and available with the dispute closed at 13:59. A denied viewer and a stale generation published no records. The older North Hall reports remained identical.
- **#111**. Two separately authorised test accounts submitted four receipts for one business entity. Opposing status and capacity values showed 1/2 support with confidence 30. Two concurrent amendments to the same resolution produced one successor and one version conflict. A fresh Python process retried all four submissions, checked all six stored states and all seven final field winners, and verified both source histories. The logical contents of the entire journal were unchanged after retries and foreign, malformed, unknown-source and revoked writes. Concurrent same-key retries produced one receipt, one audit record and one change event. These tests used local, invented business records on disposable stores. Actual deployment data review and independent security approval remain release checks for #105, #106 and #117.
- From `backend`, run `.venv\Scripts\python.exe -m pytest -q tests/information`. The focused run passed all six tests on real disposable SQLite stores, including restart, duplicate correction, concurrent resolution, scope denial, source disable, rollback, event gaps, v1-to-v2 rollup recovery, exact expiry, both 1,000-record transfers and the offline profiles. One dependency deprecation warning was emitted.
- From `frontend`, after a production build, run `npm run e2e -- information.spec.ts` against the built-in disposable server. The initial integrated Chromium check passed 1/1 across a planner and narrow-screen viewer with list/map/detail updates, history, access restrictions, local JSON validation, replay, source revocation and a WCAG scan. This check preceded the final small-snapshot optimisation. Use the consolidated build and browser results for final revision acceptance.
- The 1,000-row fictional fixture query measured 187.3 ms for a 197-row page and 203.9 ms for totals at inclusive p95 over ten in-process HTTP reads each on this shared Windows host. The prefix plan used the indexed `dt_entity(exercise_id, exercise_ref)` range. Both count distributions were 400/350/250 and then 399/351/250. This is a local engineering measurement. It does not certify the release hardware, latency budget, concurrency or 100,000-event intake. Consult the separate scale and browser trial results for those decisions.
