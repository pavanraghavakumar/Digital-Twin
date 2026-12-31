# Security and recovery retest, 31 December 2026

**Internal engineering checks only.** Codex ran these trials using synthetic accounts, disposable signing and recovery keys, temporary databases and loopback services on Windows 11 build 26300, Python 3.14.7 and SQLite 3.53.1. The local operator installation on port 8765 was outside the trial. The base revision was `b2c79bb9c2d973d016d071fd4c18b040b7feb4a9`. The engineering host had approximately 8 GB RAM and two physical CPU cores. It falls below the presentation hardware requirement.

## Findings

| Risk | Observation and change | Check |
| --- | --- | --- |
| High for recovery evidence | The previous drill compared SQL dumps. SQLite quoted text only up to the first embedded zero byte. Changing the rest of a text value escaped detection in both databases. The verifier now compares schema, row keys and typed values directly in stable key order. No row contents leave the trial. | The two regressions failed before the fix and passed afterwards. They also check a byte change in a table without a row ID. |
| High for package preparation | Signing a directory containing unrelated files could include an operator file in the release. The preparation command now checks the browser entry and dependencies, rejects unexpected files and changed static assets, and keeps the supplied signing secret outside every packaged source directory. It repeats the browser check in staging. | The new test rejects an absent imported chunk, a stray credentials file, a modified public file and a signing key placed in the build directory. |
| Medium for recovery procedures | One successful restore did not demonstrate rollover to a new key. The guarded drill now protects the verified, stopped copy again with a second key, rejects both wrong pairings, compares the new recovery against both stores, and rechecks the previous backup with its own key. | A different failure such as insufficient space cannot count as a wrong-key rejection. Temporary plaintext remaining after a rejected recovery also fails the check. |

## Test record

The first run of 249 existing tests passed in 728.02 seconds. It included the following groups. The route tests check all six human roles, the ingest service, a mixed-scope account, an unassigned account and anonymous access. They exercise denials and invariants, without claiming a full browser workflow for every role.

| Group | Passed |
| --- | ---: |
| Authentication, rehearsal, registered route matrix, permissions, HTTP, administration, history and loopback | 127 |
| Archive hardening, archives, interruption, R4 and legacy migration | 81 |
| Encrypted backup, signed installation and guarded launcher | 41 |

The combined offline rerun passed all 41 existing offline checks and four of the five added cases. The new rotation fixture lacked its primary exercise, so the store validator correctly rejected it. Loading the matching synthetic evidence fixture fixed the setup. All five added checks passed together in 13.00 seconds. The existing Starlette test-client deprecation warning remains.

## Guarded installation and recovery

The first offline preparation stopped because the builder cache lacked the locked Alembic 1.20.1 package. Preparing a separate builder cache required an internet connection. The builder used the existing lockfile, the public PyPI registry, hash checks and binary distributions only. It installed 29 runtime dependencies into a disposable preparation folder. The subsequent signed trial ran with package downloads disabled. The client used its own empty caches for uv, pip, npm and XDG. These remained empty after recovery.

The [redacted trial record](../measurements/security-retest-31.json) covers a temporary snapshot taken at 08:39:13 UTC, including in-progress backend and verification edits. It identifies the signed manifest and the isolated production browser build. The public assets matched the source tree used for that build byte for byte. Both launches passed the 10 GB free-space check. The trial took 258.81 seconds.

| Observed check | Result |
| --- | --- |
| Signed release and service | Verified 1,901 signed files, the `v24_analysis` database revision, 130 API paths, 205 browser assets and the application entry before and after restart. The installed offline model evaluation source matched the snapshot. |
| Sessions and role limits | A synthetic planner changed the initial password and signed in. The restored service rejected the old cookie and accepted a fresh login. The planner received HTTP 403 for the administrator's user list on both installations. |
| Backup and recovery | Both databases matched their expected logical contents including audit history. Only open sessions acquired a restore-time revocation timestamp. Both wrong key pairings failed with empty scratch. Recovery with a new key succeeded and the original volume remained usable. |
| Duplicate messages | All 12 synthetic reports retained their original receipts and sequence numbers under a new request key. The sequence stayed at 13. Four records each remained available, limited and unavailable. |
| Socket checks | All 21 guarded Python processes reported readiness. The guard recorded zero unexpected socket denials. Native code, browser and OS traffic still require separate observation. |

The signed trial used disposable keys and media. It cannot attest later edits to `fusion.py` or other code. The two tree digests in the record cover the staged backend inputs and the browser files. Each is the SHA-256 of a Python `json.dumps` object with sorted keys mapping relative POSIX paths to SHA-256 hex values. File hashes use actual bytes.

## Repeat on the candidate

Run from the repository root with the locked development interpreter. Supply a private local scratch folder, a clean production browser build matching the checkout and a prepared, hash-verified dependency cache. The optional `--web` argument on `tools/offline.py prepare` and `tools/rehearse_disconnected.py` selects that build while keeping the usual signed installation layout. Leave it out to use `frontend/dist/aimi/browser`.

~~~powershell
$py = (Resolve-Path .\backend\.venv\Scripts\python.exe).Path
Push-Location backend
try {
    & $py -m pytest -q tests/test_offline_recovery.py tests/test_disconnected_rehearsal.py tests/test_disconnected_integrity.py tests/access tests/test_permissions.py tests/test_http.py tests/test_admin.py tests/test_admin_support.py tests/test_history.py tests/test_archive_hardening.py tests/test_archives.py tests/test_wave45_recovery.py tests/test_r4_recovery.py tests/test_legacy.py tests/test_loopback.py --tb=short
    if ($LASTEXITCODE -ne 0) { throw "Security regression failed" }
} finally {
    Pop-Location
}
& $py tools/rehearse_disconnected.py $privateScratch --web $productionBrowser
if ($LASTEXITCODE -ne 0) { throw "Recovery rehearsal failed" }
~~~

## Outstanding acceptance

- **Recovery owner, #79.** Repeat the complete migration, historical replay, interruption, rollback and permission matrix offline on one frozen candidate. Capture the reviewer and independent result for R4. The fresh installation drill and the separate temporary legacy tests do not establish that combined result.
- **Key custodian and independent security assessor, #114 and #117.** Verify protected volumes, access controls on actual storage, separate custody, escrow and recovery after key loss. Test installation on approved hardware with external networking disabled and OS-level monitoring of native, service and browser traffic. A Python socket guard cannot establish physical isolation. Review the [operator procedure](../offline-operation.md) before switching a restored home into service.
- **Release owner, #106.** Keep approval open pending the separate load, availability and browser criteria, independent reviews and human acceptance.
