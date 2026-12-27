# Internal security and recovery review

**28 December 2026, India time.** Codex engineering review for [#114](https://github.com/pavanraghavakumar/Digital-Twin/issues/114) and [#117](https://github.com/pavanraghavakumar/Digital-Twin/issues/117). This review identified and fixed defects in the same development cycle. An independent assessor still needs to repeat the checks and decide whether to accept the release. Both issues remain open.

The review used temporary synthetic accounts, local SQLite files, disposable keys and isolated installation folders. No operator account, active home, host firewall or external service was changed. The base revision was `b139d0b6a43ae515f85a73b9c5f0f45827ffb1a7`. The host ran Windows 11 build 26300, CPython 3.14.7 and SQLite 3.53.1 with approximately 8 GB of installed memory. It did not satisfy the presentation preflight for CPU cores or memory. Hardware graphics acceleration was unverified.

## Findings and retests

| Priority | Observation on a disposable fixture | Correction and evidence |
| --- | --- | --- |
| High | A session that was active at backup could authenticate after recovery. A cookie accepted by the original home also received HTTP 200 from the restored identity endpoint. Revocations made after the backup would be unknown to that copy. | Recovery now validates all original bytes, schemas, package and archive pins, then revokes outstanding sessions in quarantine and verifies the main database again before publication. The same cookie returned HTTP 401 with `SESSION_EXPIRED` from the recovered service. The original still returned 200. Two outstanding sessions were revoked, an earlier revocation timestamp was preserved and the original database and encrypted file hashes stayed unchanged. An injected failure in this step prevented publication. |
| High | Direct restore reached the decryption step when the requested destination was on the backup directory tree. Temporary plaintext could have been left with the protected media. | The restore command rejects the backup directory and its descendants before creating temporary plaintext. The regression test intercepted the decryption call before the change. Both direct and nested destinations now fail before that call. Use a separate, encrypted recovery volume. Directory checks cannot establish physical separation. |
| High | File creation mode alone did not produce a private Windows access control list for a generated recovery key. The previous extraction code used the same file creation mode for the service credential. | Generated signing secrets, recovery keys and restored service credentials now use the existing provisioning routine that restricts access to the current Windows account at creation. The focused test verified one explicit full-control entry and no inherited entry on the new recovery key and recovered service file. Public signing metadata remains separate. This check does not validate earlier keys, parent directories or the custodian's effective privileges. |

The [recovery tests](../backend/tests/test_offline_recovery.py) and [disconnected rehearsal tests](../backend/tests/test_disconnected_rehearsal.py) cover publication, catalogue integrity and the required difference between a snapshot and a usable recovered copy. The drill compares the source's full logical contents before and after recovery. It builds the expected result in memory, changing only previously empty session revocation timestamps to a single time within the restore interval. It compares both recovered databases against that expectation, including earlier session history, user records and audit rows. A test rejected an unchanged session, an earlier timestamp, a changed token identifier, altered past revocation history and deletion of history in either store.

## Reproducing the review

The initial corrected recovery suite passed **33 of 33 tests** in 79.65 seconds. A later focused run passed **2 of 2 tests** in 31.21 seconds for the Windows file permissions and exact rehearsal comparison. These were separate runs on successive edits. Both emitted the existing Starlette test-client deprecation warning. Ruff lint and formatting checks passed for the five changed Python files. The [integrated test record](test-rounds/performance-and-assurance.md) covers the joint rerun with the other application changes. The focused counts here do not substitute for that combined run.

Use a trusted local checkout with the locked development environment. From the repository root on Windows run the following commands on disposable data.

~~~powershell
$py = (Resolve-Path .\backend\.venv\Scripts\python.exe).Path
Push-Location backend
try {
    & $py -m pytest -q tests/test_offline_recovery.py tests/test_disconnected_rehearsal.py tests/access tests/test_permissions.py tests/test_http.py tests/test_admin.py tests/test_admin_support.py tests/test_history.py tests/test_archive_hardening.py tests/test_archives.py tests/test_wave45_recovery.py --tb=short
    if ($LASTEXITCODE -ne 0) { throw "Security regression failed" }
} finally {
    Pop-Location
}
~~~

The [HTTP matrix](../backend/tests/access/test_route_matrix.py) classifies registered methods including hidden routes. Its actors include the six human roles, the ingest service, one planner with a different viewer scope, an account with no grants and an anonymous caller. Its denial checks include CSRF, current grants, scope, generation, unchanged business records and audit counts. Separate suites cover one-use login challenges, mandatory password changes, expiry, grant revocation, replay authorization, evidence redaction, account races, archive rollback, interrupted activation and migration. A denial test with foreign objects or stale versions does not establish the success of a complete operator workflow.

For the signed installation drill, follow [the offline operating procedure](offline-operation.md) with a clean production build, an approved preparation cache, an empty private scratch directory and space for two installations. Check that the tested package matches the intended candidate.

~~~powershell
& $py tools/rehearse_disconnected.py $privateScratch
if ($LASTEXITCODE -ne 0) { throw "Disconnected rehearsal failed" }
~~~

The first internal drill used the earlier 135-asset dashboard build with the session and destination fixes. It completed installation, encrypted capture, temporary verification, restore and comparison of both databases. The restored service then timed out on the HTTP read of `/api/v1/openapi.json` under concurrent local workloads. That trial failed. It did not establish the complete restart, authentication and duplicate receipt checks. The file access correction was added after that trial began. Consult the [integrated test record](test-rounds/performance-and-assurance.md) for the subsequent candidate and its outcome.

### Source identification

These SHA-256 values identify the reviewed source with line endings normalized to LF. A signed release manifest additionally identifies the combined backend, frontend and packaged libraries.

| File | SHA-256 |
| --- | --- |
| [Recovery](../backend/aimi/core/offline/__init__.py) | `718852b7b642b51e7b64f9fad478755be08af9157c73f042ea820a6e73cea1d8` |
| [Offline CLI](../tools/offline.py) | `15e42cf2e1eb1a578c1e48844b8e93e4ac2015e4f2f30cc3a4ae5d4bd2f380e0` |
| [Rehearsal](../tools/rehearse_disconnected.py) | `9fa513d1683c87f806a089d3996d22044ac21acc53eb1686a3bd266d256375c0` |

## Outstanding controls and owners

- **Operator and account administrator.** Keep recovery offline while reconciling accounts, grants, disabled identities and credential changes since the backup. The snapshot contains the identities and password hashes effective when captured. Session expiry cannot reconstruct a subsequent password reset or role change. Reapply required changes before enabling access. Check the service identity, fresh human login, restricted operation, original receipt identifiers and audit history before switching homes. Keep the previous home intact for rollback.
- **Key custodian.** Verify effective access on existing and imported keys, encrypted data and temporary storage, backups, service files, logs, WAL files, exports and rollback media. Test rotation, escrow, loss and recovery with separate custodians. Run the restore under the designated account. Review older restored homes separately. The new file creation rules apply prospectively.
- **Independent security assessor.** Repeat clean and migrated installation on one frozen candidate with separately trusted verification material, physical egress denial and operating system monitoring. Record prior and recovered state, interrupted activation, disk exhaustion, migration and guarded rollback. Inspect native, browser and service traffic. Python socket guards cannot attest all network isolation.
- **Performance and acceptance reviewers.** Repeat the five-session race, 30-minute sustained workload and recovery with per-stage timing distributions on the same qualified candidate. Retain the Chrome, Edge and Firefox ESR checks for denied, stale, overloaded and recovered views, keyboard access, narrow layouts and 200% zoom. Record unresolved risk, responsible owner and decision under #101, #105, #106 and #117. A passing functional suite does not confer performance or security approval.
