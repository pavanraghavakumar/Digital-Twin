# Offline archives and recovery

This is the Wave 1 operating and verification guide for [#5](https://github.com/pavanraghavakumar/Digital-Twin/issues/5), [#6](https://github.com/pavanraghavakumar/Digital-Twin/issues/6) and [#7](https://github.com/pavanraghavakumar/Digital-Twin/issues/7).

## Create and inspect a snapshot

Use the same local database and service account permissions as the demo. Run these commands from `backend` with the locked virtual environment active.

```powershell
aimi backup --db C:\Demo\twin.sqlite --actor ADMINISTRATOR_USER_ID --scope EXERCISE_SCOPE_ID
```

Use the durable exercise scope ID. Omit `--scope` for all active exercises. The CLI asks for the administrator password without echoing it. The caller needs an active global `PLATFORM_ADMIN` assignment with `core.archive.manage`. The access check is repeated before publishing. Fresh Wave 1 stores have no bootstrap accounts. The authentication and account-management wave supplies provisioning. The tests exercise isolated accounts and sessions.

The HTTP routes are relative to `/api/v1` and require the same permission. Mutations require a valid session and `X-CSRF-Token`. Times on the wire use UTC ISO 8601. No route exposes the archive files or credentials.

| Method and route | Request and result |
| --- | --- |
| `GET /admin/archives` | Returns verified, unretired metadata, newest first. Use `limit` from 1 to 200, default 50. Pass the previous `next_cursor` as `cursor`. Unknown, duplicate or empty paging controls are rejected. Damaged catalogue entries are excluded from the page and total. |
| `POST /admin/archives` | Send `{"scope_id":"scope"}` for one scope or `{}` for all. The 201 response contains the snapshot ID and affected generations. |
| `POST /admin/archives/{id}/verify` | Recompute checksums, schema fingerprint, integrity, foreign keys, membership, counts and replay proof. A failure removes the damaged snapshot from restore choices. |
| `POST /admin/archives/{id}/restore` | Send `{}` to preview affected generations, date, verified content and staging size. Confirm with the exact `current_generations` from the preview, the same archive ID and a fresh operation UUID. |

Example confirmation body for a preview that returned `{"scope":"gen"}` follows.

```json
{
  "confirm": true,
  "operation_id": "a00ac079-4a27-4e4e-89c0-9cfb0b6dc59c",
  "expected_generations": {"scope": "gen"}
}
```

Retry a lost response with the same body and operation UUID. A committed operation returns its original generation mapping without a second switch. A stale preview or changed operation input requires a new preview. After a successful restore, discard cached data in each affected scope, reconnect and fetch the new generation. Other exercises keep their own pointers. A snapshot taken for all exercises restores the set present at capture. An exercise added later keeps its current generation, feed and clock.

## Storage and integrity

The database directory owns `content/<package_id>/<relative_path>` and `archives/<database_filename>/blobs/<sha256>`. Keep this private local tree off the web root and restrict access to the demo operator. A SQLite backup is a full-store copy and includes account hashes and session metadata. The scope limits publication and activation. Do not distribute these files as exercise exports. Keep the live catalogue and blob tree together for recovery.

Each versioned `dt_package.manifest_json` declares a `files` mapping from relative keys to SHA-256 hashes, or a list of objects with `path` and `sha256`. Include all packaged dependencies, including scenario and seed files, model variants, textures, clips, shader and decoder files, captions, layers and historical playback data. Nested path descriptors, terrain and the asset catalogue are reconciled against the pinned file inventory. The verifier rejects traversal, hash disagreement, unregistered dependencies, missing originals and incompatible schemas.

An online SQLite backup captures committed WAL pages. Stage files are checked before catalogue publication. A durable scope guard in `core_recovery` blocks affected writers. Unrelated scoped writes remain available. Store versions in separate package directories and never overwrite a historical file with another revision. The archive retains the newest five verified snapshots per scope, plus the outgoing rollback snapshot through activation checks. Digest reclamation excludes all retained snapshots and files referenced by installed packages, including historical generations.

## Interruption and repair

1. Preserve the database, its WAL and shared-memory files, and the archive directory. Stop the local processes before manual work.
2. Startup checks the journal before normal publication. A pre-commit failure leaves the previous pointers in place. The uncommitted generation is discarded. Cleanup removes only newly staged blobs with no catalogue references, preserving material shared with verified snapshots. A committed switch is reconciled against every activation record and completed once. A mismatch stops automatic recovery.
3. Confirm the active generation, check the audit record, replay evidence and exercise clock and inspect the rollback snapshot. If activation never committed, obtain a new preview and operation UUID.
4. On missing content, restore the exact logical key and digest. On storage failure, free space for the database, staged copy, rollback and package bytes. Never use a newer asset as a substitute.

The switch preserves current users, grants and audit history. It copies exercise evidence into a new generation, remaps operational keys, retains historical actor IDs and times, cancels pending feed reservations, invalidates old task leases and emits `generation.reload` events for both generations. Full browser stream handling belongs to the later live-update work.

## Rehearse a legacy upgrade

The supplied plan includes the v2.4 target SQL but no representative v2.3 store or authoritative v2.3 source DDL. Only the explicit synthetic profile in [v23.sql](../fixtures/legacy/v23.sql), SQLite `user_version=20300`, is admitted. A real-source migration remains unverified until the source shape and anonymised evidence can be reviewed. Unknown tables, missing or unexpected fields, changed column types, triggers, views, unsupported withdrawal semantics and an ambiguous original feed stop conversion.

With the service stopped, stage a separate target on a local filesystem that supports hard links. Use the CLI only on a copy of a reviewed profile.

```powershell
aimi migrate --source C:\Rehearsal\legacy.sqlite --target C:\Rehearsal\candidate\twin.sqlite
```

The source stays read-only. A content-addressed online copy is retained under `legacy-rollback` beside the target. Both a reopened candidate and an independent restored copy must match before publication. The command refuses an existing destination. The JSON reconciliation includes source and target counts, roster, selected projections, decision identities, references, ordered events, scope mappings, quarantined keys, file hashes and rollback digest.

- A legacy exercise ID becomes the initial generation. A deterministic scope ID carries its code and grants. Keep the one named feed and pause the others. Missing and unknown exercise grants fail validation. Only a global role may have an unscoped grant.
- A decision needs one uniquely matched successful run. Link an outcome only to a unique execution attempt. Retain ambiguous source records in `dt_migration_issue` with original keys and reasons. The quarantine reader returns no variance for unlinked outcomes.
- Use a marker or list when original artwork or an unambiguous placement is unavailable. If physical bytes are missing or changed, record their pinned digest in `missing_files`. A full verified archive still requires the original content.
- If conversion stops, leave the live application on the original store. Verify the saved rollback digest, correct the issue and rerun to an unused path. Review and approve the reconciliation before any change to the active data directory.

## Automated verification

```powershell
python -m pytest tests/test_archives.py tests/test_legacy.py -q
```

The suites use disposable files, actual Alembic migrations and SQLite WAL. They exercise retention across six snapshots, deduplication, scoped publication, preflight failure, missing and corrupt assets, stale confirmation, current role enforcement, the backup CLI and HTTP API, decision and outcome replay, failed-run retries, lease invalidation, crash recovery before and after commit, two-exercise migration, interruption and safe retry, original model loss and inspection of quarantined records. The expanded Wave 1 run passed all 51 cases, including damaged catalogue paging, generation membership, failed-capture cleanup, in-transaction rollback, orphaned evidence, malformed legacy grants and type drift. Independent review and representative legacy-store verification remain open.
