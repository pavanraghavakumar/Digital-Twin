# R4 recovery trials for #79

29 December 2026 · Windows · CPython 3.14.7 · SQLite 3.53.1 · application 2.4.0

**Engineering result** — Two storage defects reproduced and fixed. The formal R4 review remains open. No customer account, live store or service restart was involved.

## Test conditions

Tests used disposable SQLite files and the real ASGI endpoints. The new HTTP checks denied external socket connections and DNS lookups in the Python process. Windows asyncio required a loopback socket pair. The existing archive process-loss suite separately denied socket connections and DNS in its child. These controls cover the test processes. A physically disconnected installation still needs an operator and independent review.

The starting revision was `970cea521f9f54a81dfd83d18c2272def8c22f75` with the R4 patch. The final R4 file revisions below identify the source even if the integration commit includes other work.

| Relative to `backend/` | Git blob prefix |
| --- | --- |
| `aimi/core/archives/files.py` | `4cbc940c33b4` |
| `aimi/core/archives/routes.py` | `1e88e75a6bd2` |
| `aimi/core/archives/service.py` | `1713427ee9c7` |
| `aimi/core/recovery/activation.py` | `fa114ff6bb45` |
| `aimi/core/recovery/__init__.py` | `ce2f97b8fdf5` |
| `aimi/dt/reset.py` | `27ddd992acb7` |
| `tests/test_r4_recovery.py` | `0363b527677d` |

The two exercise packages were `EX-NORTH-01` and `EX-YARD-01`, both 1.1.0. Additional fixtures were [synthetic evidence](../../fixtures/db/evidence.sql) and [the v2.3 migration profile](../../fixtures/legacy/v23.sql). Test roles covered the scoped planner, ingest service and global administrator. IDs and operation keys were generated in the disposable installation. Assertions compare the actual IDs returned in each operation.

## Observations

| Requirement | Observed behaviour |
| --- | --- |
| Scoped reset | North Hall advanced from 09:00:00 to 09:01:30 with one confirmed transfer. Reset activated a fresh paused 09:00:00 exercise with zero sent items. Glass Yard retained its generation and remained readable. |
| Global reset | Both active generations changed. The old administrator session was refused. The reauthenticated planner saw a paused 09:00:00 North Hall with zero sent items. |
| Archive restore after each reset | The administrator previewed and restored the separate rollback archive. Repeating the same operation returned the same identity. The reopened store restored 09:01:30 and the confirmed item, matched the pre-reset replay signature, passed integrity checks and had zero foreign-key errors. |
| Worker isolation | The original worker was rejected with `STALE_GENERATION` immediately after each reset and again after each restore. The restored task obtained a different ID and lease. Only its successful publication appeared in the worker audit. |
| Earlier packages and current access | The original model digest was restored despite an installed newer version. Removing both original copies blocked the operation and kept the newer generation active. Reopening preserved the later grant revocation. The migrated two-scope fixture preserved replay signatures and current permissions. |
| Historical evidence | The [replay comparison](../../backend/tests/test_wave45_recovery.py) includes clock, package identity, counts, actor, original decision times, input and result digests, activity milestones, execution, two linked observations, corrections, notes, receipt order and positions. It compares evidence across remapped generation IDs. Rollback restored the second version. |
| Interruption | Disposable child processes exited during object staging, before activation, after activation and during collection. Recovery resolved each journal exactly once. The first two cases retained the previous generation. The last two retained the committed switch. |
| Storage failures | Low-space checks refused a restore before reservation, showed the byte count, kept the active generation and allowed retry. Scoped reset also reported bytes. Injected filesystem `ENOSPC` and SQLite `SQLITE_FULL` during the safety copy preserved all five older snapshots, discarded the operation and allowed a later verified restore. |
| Retention | A transient sharing violation during rotation left one retired database file. The next guarded rotation reclaimed it, preserved shared package content and kept five verified copies. |

## Reproduced defects

1. **Restore preview and low-space guidance.** The original API advertised 4,068,134 bytes on a fixture where the 2,019,328-byte live database alone required a capture budget of at least 6,057,984 bytes. The preflight now takes the larger of the live capture budget and the safety copy plus incoming staging budget. It rechecks free space after the copy. The HTTP 507 response includes the required bytes in the administrator form's existing field list. These figures are conservative estimates. Concurrent storage changes can still cause a safe failure.
2. **Retired database cleanup.** On the original code a sharing violation left the retired database on disk after a second successful rotation. Startup and routine rotation now share a guarded sweep of retired content. Installed package files and every retained archive stay protected.

## Reproduction

From the repository root in PowerShell with the locked backend environment installed, run the following commands. The first group passed **84 tests in 261.59 s** after the storage correction. The group below selects the original five new cases explicitly. After the cleanup correction, the second group passed **5 tests in 13.69 s**, including four repeated checks. The two groups overlap. Both runs had one upstream Starlette test-client deprecation warning.

```powershell
$py = "$PWD\backend\.venv\Scripts\python.exe"
$env:PYTHONPATH = "$PWD\backend;$PWD\backend\tests\information;$PWD\tools"
$tests = @(
  'backend/tests/test_r4_recovery.py::test_reset_then_real_restore_rejects_the_original_worker'
  'backend/tests/test_r4_recovery.py::test_restore_previews_live_rollback_cost_and_reports_storage_before_reservation'
  'backend/tests/test_r4_recovery.py::test_full_disk_during_safety_copy_cannot_rotate_good_snapshots'
  'backend/tests/test_wave45_recovery.py'
  'backend/tests/test_archive_hardening.py'
  'backend/tests/test_archives.py'
  'backend/tests/test_legacy.py'
  'backend/tests/test_wave3.py::test_scope_reset_preserves_prior_generation_and_replays'
  'backend/tests/test_wave3.py::test_global_reset_revalidates_every_target_and_revokes_sessions'
  'backend/tests/test_wave3.py::test_reset_space_failure_and_race_leave_no_partial_activation'
  'backend/tests/test_wave3.py::test_restart_finishes_committed_reset_exactly_once'
)
& $py -m pytest -q -o tmp_path_retention_policy=failed --tb=short @tests
$repeat = @(
  'backend/tests/test_r4_recovery.py::test_later_rotation_reclaims_retired_blob_after_transient_cleanup_error'
  'backend/tests/test_r4_recovery.py::test_full_disk_during_safety_copy_cannot_rotate_good_snapshots'
  'backend/tests/test_wave45_recovery.py::test_offline_restore_version_pins_preserve_replay_then_rollback_and_collect'
  'backend/tests/test_wave45_recovery.py::test_hard_process_loss_recovers_exactly_once_and_respects_retention[collecting]'
)
& $py -m pytest -q -o tmp_path_retention_policy=failed --tb=short @repeat
```

## Remaining review

Keep #79 open for the named R4 witness on the physically disconnected candidate, the phase review in #65 and independent confirmation of both fixes. Repeat the two reset paths, capture the exact candidate identity and correlation IDs, verify the archived decision and notes in the browser, and record separate operator and reviewer results. The storage trials used controlled faults on disposable media. They do not demonstrate physical disk exhaustion, custody of production keys or independent security approval under #117.
