# Data dictionary and verification

The [v2.4 migration SQL](../backend/migrations/v24_initial.sql) contains the original §7.1, §7.3 and §7.4 blocks in order. Each linked definition below lists every column, null rule, type, default, check, unique constraint, primary key and deferred reference. The last two columns name the 32 explicit indexes and 65 triggers. The 71 STRICT application tables exclude SQLite internals and the independent Alembic version table. The baseline revision is `v24_initial`.

## Admission and migration

Use a local file. `aimi.core.db.initialize(path)` creates the new store under a single Alembic transaction or validates an existing v2.4 file. It rejects unversioned populated files. Stop all applications before a staged upgrade and retain a verified backup. Never delete an incompatible store to force setup. Each application connection applies and checks foreign keys, WAL, synchronous FULL, a 5000 ms busy timeout and trusted schema OFF. The SQLite version floor is 3.51.3 with 3.52.0 excluded. Use `contextlib.closing` to release the handle.

The logical scope survives resets. Each operational row refers to one generation. Create scope, initial generation and activation together. Resolve a request against its authenticated identity, check the active generation and effective grant again under the write lock, then append the business evidence, audit, follow-up job and stream event together. A receipt sequence orders simultaneous exercise events. Store wall time as UTC milliseconds, exercise time as exercise-calendar milliseconds and dates as YYYY-MM-DD. Keep UUIDs independent from source keys.

## Application schema

| Table and constraints | Referenced parents | Explicit indexes | Trigger guards |
| --- | --- | --- | --- |
| [`core_user`](../backend/migrations/v24_initial.sql#L6-L17) | — | — | — |
| [`core_session`](../backend/migrations/v24_initial.sql#L19-L28) | `core_user` | `ix_session_user` | — |
| [`core_role`](../backend/migrations/v24_initial.sql#L31-L35) | — | — | — |
| [`core_permission`](../backend/migrations/v24_initial.sql#L36-L36) | — | — | — |
| [`core_role_permission`](../backend/migrations/v24_initial.sql#L37-L41) | `core_permission`, `core_role` | — | — |
| [`core_role_assignment`](../backend/migrations/v24_initial.sql#L43-L54) | `core_role`, `core_user`, `dt_exercise_scope` | `ux_role_assignment` | — |
| [`core_audit_event`](../backend/migrations/v24_initial.sql#L58-L75) | `core_role`, `core_user`, `dt_exercise`, `dt_exercise_scope` | `ix_audit_object`, `ix_audit_exercise` | `core_audit_event_no_update`, `core_audit_event_no_delete` |
| [`core_change_event`](../backend/migrations/v24_initial.sql#L79-L85) | `dt_exercise` | — | — |
| [`core_task`](../backend/migrations/v24_initial.sql#L87-L102) | `dt_exercise` | `ix_task_queue`, `ux_task_dedupe` | — |
| [`core_idempotency`](../backend/migrations/v24_initial.sql#L107-L119) | `core_user` | — | — |
| [`core_import_batch`](../backend/migrations/v24_initial.sql#L121-L132) | `core_user` | — | — |
| [`core_feed`](../backend/migrations/v24_initial.sql#L134-L148) | `dt_exercise` | — | — |
| [`core_feed_batch`](../backend/migrations/v24_initial.sql#L149-L164) | `core_feed`, `core_user`, `dt_execution` | `ux_one_pending`, `ux_one_confirmed`, `ix_batch_lease` | — |
| [`core_feed_part`](../backend/migrations/v24_initial.sql#L168-L173) | `core_feed_batch` | — | `core_feed_part_no_update`, `core_feed_part_no_delete` |
| [`core_feed_receipt`](../backend/migrations/v24_initial.sql#L174-L178) | `core_feed_batch` | — | `core_feed_receipt_no_update`, `core_feed_receipt_no_delete` |
| [`core_archive`](../backend/migrations/v24_initial.sql#L179-L185) | `dt_exercise_scope` | — | — |
| [`core_recovery`](../backend/migrations/v24_initial.sql#L186-L192) | `core_archive` | — | — |
| [`core_archive_content`](../backend/migrations/v24_initial.sql#L193-L197) | `core_archive` | — | — |
| [`core_setting`](../backend/migrations/v24_initial.sql#L199-L205) | `core_user` | — | — |
| [`dt_package`](../backend/migrations/v24_initial.sql#L206-L215) | `core_import_batch` | — | `dt_package_no_update`, `dt_package_no_delete` |
| [`dt_exercise_scope`](../backend/migrations/v24_initial.sql#L217-L221) | `dt_exercise` | — | — |
| [`dt_exercise`](../backend/migrations/v24_initial.sql#L222-L241) | `dt_exercise_scope`, `dt_package` | — | — |
| [`dt_activation`](../backend/migrations/v24_initial.sql#L242-L246) | `dt_exercise` | — | `dt_activation_no_update`, `dt_activation_no_delete` |
| [`dt_package_update`](../backend/migrations/v24_initial.sql#L248-L259) | `core_user`, `dt_exercise` | — | — |
| [`dt_area`](../backend/migrations/v24_initial.sql#L261-L269) | `dt_exercise` | — | — |
| [`dt_location`](../backend/migrations/v24_initial.sql#L270-L277) | `dt_area` | — | — |
| [`dt_record_type`](../backend/migrations/v24_initial.sql#L279-L288) | `dt_exercise` | — | — |
| [`dt_field_def`](../backend/migrations/v24_initial.sql#L289-L294) | — | — | — |
| [`dt_source_type`](../backend/migrations/v24_initial.sql#L295-L295) | — | — | — |
| [`dt_source`](../backend/migrations/v24_initial.sql#L296-L303) | `dt_exercise`, `dt_source_type` | — | — |
| [`dt_entity`](../backend/migrations/v24_initial.sql#L305-L319) | `dt_area`, `dt_exercise`, `dt_location`, `dt_record_type`, `dt_source` | — | — |
| [`dt_report`](../backend/migrations/v24_initial.sql#L321-L345) | `core_feed_batch`, `dt_entity`, `dt_exercise`, `dt_package_update`, `dt_report`, `dt_source` | `ix_report_entity`, `ix_report_received`, `ix_report_unresolved` | `dt_report_no_update`, `dt_report_no_delete` |
| [`dt_report_value`](../backend/migrations/v24_initial.sql#L349-L354) | `dt_field_def`, `dt_report` | — | `dt_report_value_no_update`, `dt_report_value_no_delete` |
| [`dt_entity_field`](../backend/migrations/v24_initial.sql#L356-L364) | `dt_entity`, `dt_field_def`, `dt_report` | — | — |
| [`dt_entity_state`](../backend/migrations/v24_initial.sql#L365-L376) | `dt_area`, `dt_entity`, `dt_exercise`, `dt_location`, `dt_record_type` | `ix_state_area`, `ix_state_type`, `ix_state_availability`, `ix_state_observed` | — |
| [`dt_state_change`](../backend/migrations/v24_initial.sql#L382-L393) | `dt_entity`, `dt_exercise`, `dt_field_def`, `dt_report` | `ix_change_entity`, `ix_change_field` | `dt_state_change_no_update`, `dt_state_change_no_delete` |
| [`dt_conflict`](../backend/migrations/v24_initial.sql#L397-L404) | `dt_entity`, `dt_field_def`, `dt_report` | `ux_conflict_open` | — |
| [`dt_conflict_report`](../backend/migrations/v24_initial.sql#L406-L410) | `dt_conflict`, `dt_report` | — | — |
| [`dt_assumption`](../backend/migrations/v24_initial.sql#L411-L422) | `core_user`, `dt_assumption`, `dt_conflict`, `dt_entity`, `dt_field_def` | `ix_assumption_entity` | `dt_assumption_no_update`, `dt_assumption_no_delete` |
| [`dt_objective`](../backend/migrations/v24_initial.sql#L425-L436) | `core_user`, `dt_exercise`, `dt_objective` | — | `dt_objective_no_update`, `dt_objective_no_delete` |
| [`dt_activity_template`](../backend/migrations/v24_initial.sql#L437-L447) | `dt_exercise` | — | — |
| [`dt_baseline`](../backend/migrations/v24_initial.sql#L449-L460) | `core_user`, `dt_exercise`, `dt_package` | — | `dt_baseline_no_update`, `dt_baseline_no_delete` |
| [`dt_baseline_record`](../backend/migrations/v24_initial.sql#L461-L473) | `dt_area`, `dt_assumption`, `dt_baseline`, `dt_entity`, `dt_report` | — | `dt_baseline_record_no_update`, `dt_baseline_record_no_delete` |
| [`dt_baseline_field`](../backend/migrations/v24_initial.sql#L474-L484) | `dt_assumption`, `dt_baseline_record`, `dt_field_def` | — | `dt_baseline_field_no_update`, `dt_baseline_field_no_delete` |
| [`dt_generation`](../backend/migrations/v24_initial.sql#L486-L498) | `core_user`, `dt_baseline`, `dt_exercise`, `dt_objective` | — | — |
| [`dt_option`](../backend/migrations/v24_initial.sql#L499-L509) | `core_user`, `dt_exercise`, `dt_generation` | `ux_option_reference` | — |
| [`dt_option_version`](../backend/migrations/v24_initial.sql#L511-L522) | `core_user`, `dt_option`, `dt_option_version` | — | `dt_option_version_no_update`, `dt_option_version_no_delete` |
| [`dt_case_set`](../backend/migrations/v24_initial.sql#L524-L537) | `core_user`, `dt_exercise` | — | `case_set_freeze` |
| [`dt_case`](../backend/migrations/v24_initial.sql#L538-L545) | `dt_case_set` | — | `case_insert`, `case_update`, `case_delete` |
| [`dt_event_template`](../backend/migrations/v24_initial.sql#L546-L554) | `dt_exercise` | — | — |
| [`dt_injection`](../backend/migrations/v24_initial.sql#L555-L561) | `core_user`, `dt_event_template` | — | — |
| [`dt_batch`](../backend/migrations/v24_initial.sql#L562-L571) | `core_user`, `dt_baseline`, `dt_case_set`, `dt_exercise`, `dt_objective` | — | — |
| [`dt_batch_option`](../backend/migrations/v24_initial.sql#L572-L576) | `dt_batch`, `dt_option_version` | — | — |
| [`dt_run`](../backend/migrations/v24_initial.sql#L578-L617) | `core_user`, `dt_baseline`, `dt_batch`, `dt_case`, `dt_exercise`, `dt_injection`, `dt_objective`, `dt_option_version`, `dt_run`, `dt_scene` | `ix_run_baseline`, `ix_run_option`, `ix_run_batch`, `ux_effective_attempt` | `immutable_run`, `retain_run` |
| [`dt_run_activity`](../backend/migrations/v24_initial.sql#L623-L634) | `dt_injection`, `dt_run` | — | `close_activity_set`, `dt_run_activity_no_update`, `dt_run_activity_no_delete` |
| [`dt_rehearsal`](../backend/migrations/v24_initial.sql#L636-L645) | `core_user`, `dt_exercise`, `dt_injection`, `dt_run` | — | — |
| [`dt_comparison`](../backend/migrations/v24_initial.sql#L646-L653) | `core_user`, `dt_exercise`, `dt_run` | — | — |
| [`dt_comparison_run`](../backend/migrations/v24_initial.sql#L654-L658) | `dt_comparison`, `dt_run` | — | — |
| [`dt_decision`](../backend/migrations/v24_initial.sql#L660-L681) | `core_user`, `dt_comparison`, `dt_decision`, `dt_decision_run`, `dt_exercise`, `dt_option_version`, `dt_run` | `ix_decision_exercise` | `decision_scope`, `dt_decision_no_update`, `dt_decision_no_delete` |
| [`dt_decision_run`](../backend/migrations/v24_initial.sql#L683-L687) | `dt_decision`, `dt_run` | — | `decision_seal`, `dt_decision_run_no_update`, `dt_decision_run_no_delete` |
| [`dt_execution`](../backend/migrations/v24_initial.sql#L689-L701) | `core_user`, `dt_decision` | `ux_active_execution` | `execution_freeze`, `execution_keep` |
| [`dt_outcome`](../backend/migrations/v24_initial.sql#L703-L715) | `dt_execution`, `dt_outcome`, `dt_report`, `dt_run_activity` | `ux_first_outcome`, `ix_outcome_activity` | `outcome_order`, `dt_outcome_no_update`, `dt_outcome_no_delete` |
| [`dt_migration_issue`](../backend/migrations/v24_initial.sql#L718-L722) | — | — | — |
| [`dt_review_note`](../backend/migrations/v24_initial.sql#L723-L738) | `core_user`, `dt_decision`, `dt_entity`, `dt_exercise`, `dt_review_note` | — | `dt_review_note_no_update`, `dt_review_note_no_delete` |
| [`dt_receipt_order`](../backend/migrations/v24_initial.sql#L741-L745) | `dt_exercise` | `ix_receipt_time` | `dt_receipt_order_no_update`, `dt_receipt_order_no_delete` |
| [`dt_position`](../backend/migrations/v24_initial.sql#L747-L756) | `dt_area`, `dt_entity`, `dt_location`, `dt_report` | `ix_position_entity` | `dt_position_no_update`, `dt_position_no_delete` |
| [`dt_scene`](../backend/migrations/v24_initial.sql#L758-L764) | `dt_package` | `ix_scene_domain` | `dt_scene_no_update`, `dt_scene_no_delete` |
| [`dt_asset`](../backend/migrations/v24_initial.sql#L766-L773) | `dt_package` | — | `dt_asset_no_update`, `dt_asset_no_delete` |
| [`dt_placement`](../backend/migrations/v24_initial.sql#L774-L784) | `dt_asset`, `dt_placement`, `dt_scene` | — | `dt_placement_no_update`, `dt_placement_no_delete` |
| [`dt_track`](../backend/migrations/v24_initial.sql#L785-L790) | `dt_placement` | — | `dt_track_no_update`, `dt_track_no_delete` |
| [`dt_story_binding`](../backend/migrations/v24_initial.sql#L791-L796) | `dt_run`, `dt_scene` | — | `binding_guard`, `dt_story_binding_no_update`, `dt_story_binding_no_delete` |

## Service obligations

These contracts cover the complete v2.4 product. The baseline enforces the SQL constraints and supplies the shared primitives. Domain checks and interfaces remain with the corresponding feature owners in later waves.

| Data | Required structure and rule |
| --- | --- |
| Exercise generation | Give each logical exercise a stable scope and one active generation. Store each generation’s starting snapshot, package version, clock, sequence and activation history. Keep exercise code unique at the logical level. Key mutable exercise state and exercise-local references by generation. Assignments stay on the logical exercise. Archive prior generations read-only. |
| Feed state | One `core_feed` row per generation. `core_feed_batch` records reservations, attempt, bounds, expected references and lease ownership. Only one pending reservation is allowed per generation. |
| Feed receipts | Keep a batch header, part receipts and immutable final receipt. Uniqueness covers generation, batch number, attempt, chunk and source reference as applicable. Store expected counts, digests, validation errors, confirmed time and resulting stream sequence. Index pending work by scope and lease. |
| Retry and worker ownership | Extend idempotency records with operation and scope from 3.5. Bind jobs to generation, active lease token, attempt and a unique logical task key across queued and running states. Persist job completion and results together. A late worker cannot overwrite a finished job. |
| Register and history | Preserve registered area, location, source and position independently of the current projection. Keep complete coordinates, orientation, observation and receipt times, stable tie-break IDs and sequence for position events. Store one history row per material field of a resolved report. Support withdrawals. Record unresolved submissions only in reports and their queue. |
| Baselines | Freeze all decision-relevant field values, location, evidence references, gaps, included and excluded assumptions and package identity at capture. Preserve the original values alongside overrides. Use one child per baseline, record and field to support multiple assumptions. |
| Runs and conditions | Persist canonical inputs, immutable conditions, engine version, package and scene versions and result digest. Store planned and projected activity bounds, waits, reasons, charged minutes and reference to any delay event. Protect successful and failed runs and their activity children from edits or later additions once finalised. A repeat or retry is a new attempt. |
| Decisions and executions | Require one primary run per revision and a unique execution ID per attempt. Record generation, revision, matching option version, primary projection, start, finish, state and starter. Only one active execution per exercise generation. Permit multiple comparison runs as supporting evidence. Seal the evidence set at commit. |
| Outcomes | Require execution, activity and source report, with an immutable observation ID and optional superseded observation. Verify the projected activity exists in that execution. Prevent duplicate reports, forked corrections and cross-exercise links. Index by execution, activity and receipt sequence. |
| Search and case sets | Support Feasible, Proven infeasible and Inconclusive. Only proven infeasibility requires a verified shortfall. Store sampling method, seed, generator version and frozen realised cases. Keep one effective attempt per batch, option version and case. Preserve prior failures. |
| Scenes and assets | Index package, scene ID, domain and local model key. Register actors, clips, timed states, attachments, layers, fallback descriptions and immutable track versions. Pin the manifest to each generation, run and archive. A derived frame always includes a run ID, scene version and instant. |
| Versions | Apply versions to all editable users, settings, exercise state, feed controls, options, updates, case sets, rehearsals, jobs and active runs. Validate the latest parent on append, the worker lease on completion and the committed sequence on replaceable state. |
| Origin and audit | Require synthetic origin on every exercise, report, import, generation, run, scene, archive and derived result root. Enforce inherited origin on child rows through mandatory same-scope parent links. Forbid alternate origins. Capture the acting role and scope at action time in the audit record, including service identity, reason and operation ID. Preserve audit entries across resets. |
| Recovery | Keep a verified archive catalogue, content references, retention state and a restore/reset journal with operation ID, affected scopes, previous and candidate versions, current stage and outcome. Only verified versions may become active. |

- Resolve every entity, area, location, report, baseline, option, event, case, task and run to the authorised active generation. Refuse any stale generation, version, conflicting lease, disallowed role combination or mismatched primary conditions. For global operations use a reserved global cache key.
- On ingest verify typed units, report subject, part digest, receipt bounds, conflict order and source ID. Record withdrawals as new events referencing the old report. Append distinct receipt sequence numbers for each material event. Replay by time and sequence, including assumptions, decisions and corrections. Never infer the order from a random UUID.
- Confirm the complete manifest before writing any final receipt. Derive “Feed not responding” from time since contact. A cancelled or confirmed batch can never become pending again. Permit only the matching lease owner to commit. Store the effective user, role, scope and operation in the audit.
- Before comparing or starting an execution, require a complete snapshot, a frozen case set if used, a successful selected run in the comparison, a valid decision head and independent approval. Reject additions to published baseline and comparison children. Validate count, value ranges, IDs and durations of all realised cases before freezing.
- Verify that the approved package belongs to this generation. Validate model paths, licence rights, actor hierarchy, local file checksums, units and every track binding before import. Missing historical data goes into `dt_migration_issue`. No inferred replay may appear as recorded.
- A role assignment must match its role's `scope_kind`.
- Projections must equal a rebuild from source rows. `aimi rebuild-projections --check` runs in the tests and reports any difference.

## Reproduction

Run `uv run --frozen python -m pytest tests/test_db.py tests/test_transaction.py tests/test_worker.py` from `backend`. The synthetic [evidence fixture](../fixtures/db/evidence.sql) uses short test-only identifiers. The suite checks 21 specific errors and compares the entire database snapshot after each rollback. It verifies WAL readers, concurrent writers, restart, busy correlation, old generation reads, leases, retained receipts and a real pool with an isolated failure. The generation switch preserves decisions, two execution attempts and the corrected outcome. Use the archive and upgrade suites for the separate staged migration and recovery trials.
