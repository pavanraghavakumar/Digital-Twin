PRAGMA foreign_keys = ON;      -- SQLite leaves this off by default
PRAGMA journal_mode = WAL;     -- readers continue while one writer commits
PRAGMA synchronous = FULL;     -- a committed decision survives power loss
PRAGMA busy_timeout = 5000;
PRAGMA trusted_schema = OFF;
CREATE TABLE core_user (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0,1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until_at INTEGER,
  created_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE core_session (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES core_user(id),
  csrf_hash TEXT NOT NULL,
  client_address TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT;
CREATE INDEX ix_session_user ON core_session(user_id) WHERE revoked_at IS NULL;

CREATE TABLE core_role (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('global','exercise'))
) STRICT;
CREATE TABLE core_permission (code TEXT PRIMARY KEY, description TEXT NOT NULL) STRICT;
CREATE TABLE core_role_permission (
  role_code TEXT NOT NULL REFERENCES core_role(code),
  permission_code TEXT NOT NULL REFERENCES core_permission(code),
  PRIMARY KEY (role_code, permission_code)
) STRICT;

CREATE TABLE core_role_assignment (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES core_user(id),
  role_code TEXT NOT NULL REFERENCES core_role(code),
  scope_id TEXT REFERENCES dt_exercise_scope(id),
  granted_by TEXT REFERENCES core_user(id),
  granted_at INTEGER NOT NULL,
  revoked_by TEXT REFERENCES core_user(id),
  revoked_at INTEGER,
  revoke_reason TEXT,
  CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
) STRICT;
CREATE UNIQUE INDEX ux_role_assignment ON core_role_assignment
  (user_id, role_code, ifnull(scope_id,'')) WHERE revoked_at IS NULL;

CREATE TABLE core_audit_event (           -- decision history
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at INTEGER NOT NULL,            -- real time
  exercise_xt INTEGER,
  actor_user_id TEXT REFERENCES core_user(id),
  actor_role_code TEXT REFERENCES core_role(code),
  scope_id TEXT REFERENCES dt_exercise_scope(id),
  operation_id TEXT NOT NULL,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  exercise_id TEXT REFERENCES dt_exercise(id),
  reason TEXT,
  previous_json TEXT CHECK (previous_json IS NULL OR json_valid(previous_json)),
  new_json TEXT CHECK (new_json IS NULL OR json_valid(new_json)),
  correlation_id TEXT NOT NULL,
  client_address TEXT
) STRICT;
CREATE INDEX ix_audit_object ON core_audit_event(object_type, object_id, seq);
CREATE INDEX ix_audit_exercise ON core_audit_event(exercise_id, seq);

CREATE TABLE core_change_event (          -- live updates; pruned after 24 hours
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at INTEGER NOT NULL,
  topic TEXT NOT NULL,
  object_id TEXT NOT NULL,
  exercise_id TEXT REFERENCES dt_exercise(id)
) STRICT;

CREATE TABLE core_task (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  exercise_id TEXT REFERENCES dt_exercise(id),
  version INTEGER NOT NULL DEFAULT 1,
  lease_token TEXT,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  not_before_at INTEGER NOT NULL,
  lease_until_at INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
) STRICT;
CREATE INDEX ix_task_queue ON core_task(status, not_before_at);
CREATE UNIQUE INDEX ux_task_dedupe ON core_task(ifnull(exercise_id,''), dedupe_key)
  WHERE status IN ('queued','running');

CREATE TABLE core_idempotency (
  user_id TEXT NOT NULL REFERENCES core_user(id),
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  route TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  generation_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, method, route, scope_key, generation_key, key)
) STRICT;

CREATE TABLE core_import_batch (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('dt_package','dt_reports')),
  file_name TEXT,
  sha256 TEXT NOT NULL,
  accepted_count INTEGER NOT NULL,
  rejected_count INTEGER NOT NULL,
  problems_json TEXT NOT NULL CHECK (json_valid(problems_json)),
  imported_by TEXT NOT NULL REFERENCES core_user(id),
  imported_at INTEGER NOT NULL,
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK (data_origin = 'synthetic')
) STRICT;

CREATE TABLE core_feed (
  exercise_id TEXT PRIMARY KEY REFERENCES dt_exercise(id),
  scenario_code TEXT NOT NULL,
  scenario_seed INTEGER NOT NULL,
  interval_ms INTEGER NOT NULL DEFAULT 3000 CHECK (interval_ms>0),
  state TEXT NOT NULL DEFAULT 'paused'
    CHECK (state IN ('paused','running','pausing','awaiting_confirmation','blocked')),
  speed INTEGER NOT NULL DEFAULT 1 CHECK (speed IN (1,2,4)),
  batch_no INTEGER NOT NULL DEFAULT 0,
  items_sent INTEGER NOT NULL DEFAULT 0,
  pause_points_on INTEGER NOT NULL DEFAULT 1 CHECK (pause_points_on IN (0,1)),
  pause_rules_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pause_rules_json)),
  last_contact_real_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE core_feed_batch (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES core_feed(exercise_id),
  batch_no INTEGER NOT NULL CHECK (batch_no>0),
  attempt INTEGER NOT NULL CHECK (attempt>0),
  from_xt INTEGER NOT NULL, to_xt INTEGER NOT NULL CHECK (to_xt>from_xt),
  execution_id TEXT REFERENCES dt_execution(id),
  lease_owner TEXT NOT NULL REFERENCES core_user(id),
  lease_token TEXT NOT NULL, lease_until_at INTEGER NOT NULL,
  expected_parts INTEGER NOT NULL CHECK (expected_parts>0),
  expected_count INTEGER NOT NULL CHECK (expected_count>=0),
  manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
  digest TEXT NOT NULL, error_json TEXT CHECK (error_json IS NULL OR json_valid(error_json)),
  state TEXT NOT NULL CHECK (state IN ('pending','cancelled','confirmed')),
  UNIQUE(exercise_id,batch_no,attempt)
) STRICT;
CREATE UNIQUE INDEX ux_one_pending ON core_feed_batch(exercise_id) WHERE state='pending';
CREATE UNIQUE INDEX ux_one_confirmed ON core_feed_batch(exercise_id,batch_no) WHERE state='confirmed';
CREATE INDEX ix_batch_lease ON core_feed_batch(state,lease_until_at);
CREATE TABLE core_feed_part (
  batch_id TEXT NOT NULL REFERENCES core_feed_batch(id),
  part_no INTEGER NOT NULL CHECK (part_no>0),
  digest TEXT NOT NULL, staged_json TEXT NOT NULL CHECK (json_valid(staged_json)),
  accepted_at INTEGER NOT NULL, PRIMARY KEY(batch_id,part_no)
) STRICT;
CREATE TABLE core_feed_receipt (
  batch_id TEXT PRIMARY KEY REFERENCES core_feed_batch(id),
  confirmed_at INTEGER NOT NULL, confirmed_xt INTEGER NOT NULL,
  stream_seq INTEGER NOT NULL, receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json))
) STRICT;
CREATE TABLE core_archive (
  id TEXT PRIMARY KEY, scope_id TEXT REFERENCES dt_exercise_scope(id),
  manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
  created_at INTEGER NOT NULL, verified_at INTEGER, retired_at INTEGER,
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic'),
  CHECK(retired_at IS NULL OR verified_at IS NOT NULL)
) STRICT;
CREATE TABLE core_recovery (
  operation_id TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK(action IN ('reset','restore','migrate')),
  archive_id TEXT REFERENCES core_archive(id),
  scope_versions_json TEXT NOT NULL CHECK(json_valid(scope_versions_json)),
  stage TEXT NOT NULL, outcome TEXT, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE core_archive_content (
  archive_id TEXT NOT NULL REFERENCES core_archive(id),
  file_key TEXT NOT NULL, content_digest TEXT NOT NULL,
  byte_count INTEGER NOT NULL CHECK(byte_count>=0), PRIMARY KEY(archive_id,file_key)
) STRICT;

CREATE TABLE core_setting (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_by TEXT REFERENCES core_user(id),
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE dt_package (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  package_version TEXT NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
  import_batch_id TEXT NOT NULL REFERENCES core_import_batch(id),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic'),
  UNIQUE (code, package_version)
) STRICT;

CREATE TABLE dt_exercise_scope (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, active_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (id,active_id) REFERENCES dt_exercise(scope_id,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE dt_exercise (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL REFERENCES dt_exercise_scope(id),
  generation_no INTEGER NOT NULL CHECK(generation_no>0),
  starting_snapshot TEXT NOT NULL,
  committed_seq INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  context TEXT NOT NULL CHECK (context IN ('corps_division','fleet_maritime','air_defence')),
  package_id TEXT NOT NULL REFERENCES dt_package(id),
  status TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('open','closed')),
  start_xt INTEGER NOT NULL,
  clock_state TEXT NOT NULL DEFAULT 'paused' CHECK (clock_state IN ('paused','running','feed')),
  clock_xt INTEGER NOT NULL,
  clock_anchor_at INTEGER,
  has_external_source INTEGER NOT NULL DEFAULT 0 CHECK (has_external_source IN (0,1)),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK (data_origin = 'synthetic'),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(scope_id,generation_no), UNIQUE(scope_id,id), UNIQUE(id,package_id),
  CHECK ((clock_state = 'running') = (clock_anchor_at IS NOT NULL))
) STRICT;
CREATE TABLE dt_activation (
  seq INTEGER PRIMARY KEY, scope_id TEXT NOT NULL, exercise_id TEXT NOT NULL,
  activated_at INTEGER NOT NULL, operation_id TEXT NOT NULL,
  FOREIGN KEY(scope_id,exercise_id) REFERENCES dt_exercise(scope_id,id)
) STRICT;

CREATE TABLE dt_package_update (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  sequence_no INTEGER NOT NULL,
  name TEXT NOT NULL,
  effective_xt INTEGER NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  applied_at INTEGER,
  applied_by TEXT REFERENCES core_user(id),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (exercise_id, sequence_no)
) STRICT;

CREATE TABLE dt_area (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  boundary_json TEXT NOT NULL CHECK (json_valid(boundary_json)),
  terrain_file TEXT,
  UNIQUE (exercise_id, code)
) STRICT;
CREATE TABLE dt_location (
  id TEXT PRIMARY KEY,
  area_id TEXT NOT NULL REFERENCES dt_area(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  x_m REAL NOT NULL, y_m REAL NOT NULL, z_m REAL NOT NULL,
  UNIQUE (area_id, code)
) STRICT;

CREATE TABLE dt_record_type (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asset','site','event')),
  tracks_availability INTEGER NOT NULL CHECK (tracks_availability IN (0,1)),
  reporting_interval_min INTEGER NOT NULL CHECK (reporting_interval_min > 0),
  UNIQUE (exercise_id, code)
) STRICT;
CREATE TABLE dt_field_def (
  code TEXT PRIMARY KEY,                    -- availability, area, location, status_note
  name TEXT NOT NULL,
  allowed_values_json TEXT CHECK (allowed_values_json IS NULL OR json_valid(allowed_values_json)),
  is_material INTEGER NOT NULL DEFAULT 1 CHECK (is_material IN (0,1))
) STRICT;
CREATE TABLE dt_source_type (code TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE dt_source (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  source_type_code TEXT NOT NULL REFERENCES dt_source_type(code),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (exercise_id, code)
) STRICT;

CREATE TABLE dt_entity (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  record_type_id TEXT NOT NULL REFERENCES dt_record_type(id),
  exercise_ref TEXT NOT NULL,
  name TEXT NOT NULL,
  domain TEXT NOT NULL CHECK (domain IN ('land','maritime','air')),
  in_scope INTEGER NOT NULL DEFAULT 1 CHECK (in_scope IN (0,1)),
  event_xt INTEGER,
  registered_area_id TEXT REFERENCES dt_area(id),
  registered_location_id TEXT REFERENCES dt_location(id),
  registered_source_id TEXT REFERENCES dt_source(id),
  original_position_json TEXT CHECK(original_position_json IS NULL OR json_valid(original_position_json)),
  UNIQUE (exercise_id,exercise_ref), UNIQUE (exercise_id,id)
) STRICT;

CREATE TABLE dt_report (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  source_id TEXT NOT NULL REFERENCES dt_source(id),
  external_ref TEXT NOT NULL,
  shared_ref TEXT,
  entity_id TEXT REFERENCES dt_entity(id),
  association TEXT NOT NULL CHECK (association IN ('resolved','unresolved')),
  association_reason TEXT,
  observed_xt INTEGER NOT NULL,
  received_xt INTEGER NOT NULL,
  ingested_at INTEGER NOT NULL,
  summary TEXT,
  package_update_id TEXT REFERENCES dt_package_update(id),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK (data_origin = 'synthetic'),
  receipt_seq INTEGER NOT NULL,
  source_event_key TEXT NOT NULL, payload_digest TEXT NOT NULL,
  batch_id TEXT REFERENCES core_feed_batch(id),
  withdraws_id TEXT UNIQUE REFERENCES dt_report(id),
  UNIQUE (exercise_id,id), UNIQUE(exercise_id,receipt_seq),
  UNIQUE (exercise_id,source_id,external_ref),
  CHECK (observed_xt <= received_xt),
  CHECK ((association = 'resolved') = (entity_id IS NOT NULL)),
  CHECK (association = 'resolved' OR association_reason IS NOT NULL)
) STRICT;
CREATE INDEX ix_report_entity ON dt_report(entity_id, observed_xt DESC);
CREATE INDEX ix_report_received ON dt_report(exercise_id, received_xt);
CREATE INDEX ix_report_unresolved ON dt_report(exercise_id) WHERE association = 'unresolved';
CREATE TABLE dt_report_value (
  report_id TEXT NOT NULL REFERENCES dt_report(id),
  field_code TEXT NOT NULL REFERENCES dt_field_def(code),
  value TEXT NOT NULL,
  PRIMARY KEY (report_id, field_code)
) STRICT;

CREATE TABLE dt_entity_field (              -- projection, can be rebuilt from reports
  entity_id TEXT NOT NULL REFERENCES dt_entity(id),
  field_code TEXT NOT NULL REFERENCES dt_field_def(code),
  value TEXT NOT NULL,
  report_id TEXT NOT NULL REFERENCES dt_report(id),
  observed_xt INTEGER NOT NULL,
  received_xt INTEGER NOT NULL,
  PRIMARY KEY (entity_id, field_code)
) STRICT;
CREATE TABLE dt_entity_state (              -- projection, one row per record
  entity_id TEXT PRIMARY KEY REFERENCES dt_entity(id),
  projection_seq INTEGER NOT NULL DEFAULT 0,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  record_type_id TEXT NOT NULL REFERENCES dt_record_type(id),
  area_id TEXT REFERENCES dt_area(id),
  location_id TEXT REFERENCES dt_location(id),
  availability TEXT NOT NULL DEFAULT 'unknown'
    CHECK (availability IN ('known_available','known_limited','known_unavailable','unknown')),
  freshness_observed_xt INTEGER,
  has_conflict INTEGER NOT NULL DEFAULT 0 CHECK (has_conflict IN (0,1))
) STRICT;
CREATE INDEX ix_state_area ON dt_entity_state(exercise_id, area_id);
CREATE INDEX ix_state_type ON dt_entity_state(exercise_id, record_type_id);
CREATE INDEX ix_state_availability ON dt_entity_state(exercise_id, availability);
CREATE INDEX ix_state_observed ON dt_entity_state(exercise_id, freshness_observed_xt);

CREATE TABLE dt_state_change (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  entity_id TEXT NOT NULL REFERENCES dt_entity(id),
  field_code TEXT NOT NULL REFERENCES dt_field_def(code),
  old_value TEXT,
  new_value TEXT, -- a withdrawal may leave no known value
  cause_report_id TEXT NOT NULL REFERENCES dt_report(id),
  observed_xt INTEGER NOT NULL,
  received_xt INTEGER NOT NULL,
  applied_to_current INTEGER NOT NULL CHECK (applied_to_current IN (0,1))
) STRICT;
CREATE INDEX ix_change_entity ON dt_state_change(entity_id, received_xt);
CREATE INDEX ix_change_field ON dt_state_change(exercise_id, field_code, received_xt);

CREATE TABLE dt_conflict (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES dt_entity(id),
  field_code TEXT NOT NULL REFERENCES dt_field_def(code),
  opened_xt INTEGER NOT NULL,
  closed_xt INTEGER,
  closed_by_report_id TEXT REFERENCES dt_report(id)
) STRICT;
CREATE UNIQUE INDEX ux_conflict_open ON dt_conflict(entity_id, field_code) WHERE closed_xt IS NULL;
CREATE TABLE dt_conflict_report (
  conflict_id TEXT NOT NULL REFERENCES dt_conflict(id),
  report_id TEXT NOT NULL REFERENCES dt_report(id),
  PRIMARY KEY (conflict_id, report_id)
) STRICT;
CREATE TABLE dt_assumption (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES dt_entity(id),
  field_code TEXT NOT NULL REFERENCES dt_field_def(code),
  conflict_id TEXT REFERENCES dt_conflict(id),
  value TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10),
  adopted_by TEXT NOT NULL REFERENCES core_user(id),
  adopted_xt INTEGER NOT NULL,
  adopted_at INTEGER NOT NULL,
  supersedes_id TEXT UNIQUE REFERENCES dt_assumption(id)
) STRICT;
CREATE INDEX ix_assumption_entity ON dt_assumption(entity_id, field_code);

CREATE TABLE dt_objective (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  name TEXT NOT NULL,
  completion_json TEXT NOT NULL CHECK (json_valid(completion_json)),
  deadline_xt INTEGER NOT NULL,
  max_staff_min INTEGER CHECK (max_staff_min > 0),
  max_concurrent_staff INTEGER CHECK (max_concurrent_staff > 0),
  created_by TEXT REFERENCES core_user(id),
  created_at INTEGER NOT NULL,
  supersedes_id TEXT UNIQUE REFERENCES dt_objective(id)
) STRICT;
CREATE TABLE dt_activity_template (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  modes_json TEXT NOT NULL CHECK (json_valid(modes_json)),            -- [{staff, duration_min}]
  predecessors_json TEXT NOT NULL CHECK (json_valid(predecessors_json)),
  required_refs_json TEXT NOT NULL CHECK (json_valid(required_refs_json)),
  accepts_limited INTEGER NOT NULL DEFAULT 0 CHECK (accepts_limited IN (0,1)),
  UNIQUE (exercise_id, code)
) STRICT;

CREATE TABLE dt_baseline (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  package_id TEXT NOT NULL REFERENCES dt_package(id),
  name TEXT NOT NULL,
  baseline_xt INTEGER NOT NULL,
  evidence_gaps_json TEXT NOT NULL CHECK (json_valid(evidence_gaps_json)),
  content_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL,
  UNIQUE (exercise_id, name)
) STRICT;
CREATE TABLE dt_baseline_record (
  baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
  entity_id TEXT NOT NULL REFERENCES dt_entity(id),
  area_id TEXT REFERENCES dt_area(id),
  reported_availability TEXT NOT NULL,
  freshness TEXT NOT NULL CHECK (freshness IN ('current','stale','unreported')),
  observed_xt INTEGER,
  report_id TEXT REFERENCES dt_report(id),
  has_conflict INTEGER NOT NULL CHECK (has_conflict IN (0,1)),
  assumption_id TEXT REFERENCES dt_assumption(id),
  decision_availability TEXT NOT NULL,      -- value the simulator uses
  PRIMARY KEY (baseline_id, entity_id)
) STRICT;
CREATE TABLE dt_baseline_field (
  baseline_id TEXT NOT NULL, entity_id TEXT NOT NULL,
  field_code TEXT NOT NULL REFERENCES dt_field_def(code),
  reported_value TEXT, effective_value TEXT, observed_xt INTEGER, received_xt INTEGER,
  freshness TEXT NOT NULL CHECK(freshness IN ('current','stale','unreported')),
  evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
  adopted_id TEXT REFERENCES dt_assumption(id),
  excluded_ids_json TEXT NOT NULL CHECK(json_valid(excluded_ids_json)),
  PRIMARY KEY(baseline_id,entity_id,field_code),
  FOREIGN KEY(baseline_id,entity_id) REFERENCES dt_baseline_record(baseline_id,entity_id)
) STRICT;

CREATE TABLE dt_generation (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
  objective_id TEXT NOT NULL REFERENCES dt_objective(id),
  inputs_json TEXT NOT NULL CHECK (json_valid(inputs_json)),
  result TEXT NOT NULL CHECK (result IN ('feasible','infeasible','inconclusive')),
  search_exhaustive INTEGER NOT NULL CHECK (search_exhaustive IN (0,1)),
  shortfall_json TEXT CHECK (shortfall_json IS NULL OR json_valid(shortfall_json)),
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL,
  CHECK ((result = 'infeasible') = (shortfall_json IS NOT NULL))
) STRICT;
CREATE TABLE dt_option (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  generation_id TEXT REFERENCES dt_generation(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','dismissed')),
  is_reference INTEGER NOT NULL DEFAULT 0 CHECK (is_reference IN (0,1)),
  created_by TEXT REFERENCES core_user(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX ux_option_reference ON dt_option(exercise_id) WHERE is_reference = 1;
CREATE TABLE dt_option_version (
  id TEXT PRIMARY KEY,
  option_id TEXT NOT NULL REFERENCES dt_option(id),
  version_no INTEGER NOT NULL,
  plan_json TEXT NOT NULL CHECK (json_valid(plan_json)),
  rationale_json TEXT CHECK (rationale_json IS NULL OR json_valid(rationale_json)),
  content_sha256 TEXT NOT NULL,
  derived_from_id TEXT REFERENCES dt_option_version(id),
  created_by TEXT REFERENCES core_user(id),
  created_at INTEGER NOT NULL,
  UNIQUE (option_id, version_no)
) STRICT;

CREATE TABLE dt_case_set (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  method TEXT NOT NULL DEFAULT 'fixed' CHECK(method IN ('fixed','seeded')),
  seed INTEGER, generator_version TEXT, sample_count INTEGER,
  ranges_json TEXT CHECK(ranges_json IS NULL OR json_valid(ranges_json)),
  frozen_at INTEGER,
  created_by TEXT REFERENCES core_user(id),
  UNIQUE (exercise_id, name),
  CHECK(method='fixed' OR (seed IS NOT NULL AND generator_version IS NOT NULL
    AND ranges_json IS NOT NULL AND sample_count IS NOT NULL AND sample_count>0))
) STRICT;
CREATE TABLE dt_case (
  id TEXT PRIMARY KEY,
  case_set_id TEXT NOT NULL REFERENCES dt_case_set(id),
  case_no INTEGER NOT NULL,
  name TEXT NOT NULL,
  changes_json TEXT NOT NULL CHECK (json_valid(changes_json)),
  UNIQUE (case_set_id, case_no)
) STRICT;
CREATE TABLE dt_event_template (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  effect_kind TEXT NOT NULL CHECK (effect_kind IN ('delay_activity','reduce_staff','record_unavailable')),
  effect_json TEXT NOT NULL CHECK (json_valid(effect_json)),
  UNIQUE (exercise_id, code)
) STRICT;
CREATE TABLE dt_injection (
  id TEXT PRIMARY KEY,
  event_template_id TEXT NOT NULL REFERENCES dt_event_template(id),
  at_xt INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE dt_batch (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
  objective_id TEXT NOT NULL REFERENCES dt_objective(id),
  case_set_id TEXT NOT NULL REFERENCES dt_case_set(id),
  horizon_xt INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE dt_batch_option (
  batch_id TEXT NOT NULL REFERENCES dt_batch(id),
  option_version_id TEXT NOT NULL REFERENCES dt_option_version(id),
  PRIMARY KEY (batch_id, option_version_id)
) STRICT;

CREATE TABLE dt_run (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
  objective_id TEXT NOT NULL REFERENCES dt_objective(id),
  option_version_id TEXT NOT NULL REFERENCES dt_option_version(id),
  case_id TEXT REFERENCES dt_case(id),
  injection_id TEXT REFERENCES dt_injection(id),
  batch_id TEXT REFERENCES dt_batch(id),
  retry_of_run_id TEXT UNIQUE REFERENCES dt_run(id),
  horizon_xt INTEGER NOT NULL,
  package_id TEXT NOT NULL, scene_id TEXT REFERENCES dt_scene(id),
  version INTEGER NOT NULL DEFAULT 1,
  inputs_json TEXT NOT NULL CHECK(json_valid(inputs_json)),
  conditions_json TEXT NOT NULL CHECK(json_valid(conditions_json)),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic'),
  resources_json TEXT NOT NULL CHECK (json_valid(resources_json)),
  conditions_sha256 TEXT NOT NULL,
  input_sha256 TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed')),
  represented_ms INTEGER,
  elapsed_us INTEGER,
  speed_ratio REAL,
  objective_met INTEGER CHECK (objective_met IN (0,1)),
  failure_reasons_json TEXT CHECK (failure_reasons_json IS NULL OR json_valid(failure_reasons_json)),
  completion_xt INTEGER,
  staff_min INTEGER,
  result_sha256 TEXT,
  error_code TEXT,
  requested_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE(exercise_id,id), UNIQUE(exercise_id,id,option_version_id),
  FOREIGN KEY(exercise_id,package_id) REFERENCES dt_exercise(id,package_id),
  FOREIGN KEY(package_id,scene_id) REFERENCES dt_scene(package_id,id),
  CHECK(batch_id IS NULL OR case_id IS NOT NULL),
  CHECK (status <> 'succeeded' OR (objective_met IS NOT NULL AND result_sha256 IS NOT NULL)),
  CHECK (status <> 'failed' OR error_code IS NOT NULL)
) STRICT;
CREATE INDEX ix_run_baseline ON dt_run(baseline_id);
CREATE INDEX ix_run_option ON dt_run(option_version_id);
CREATE INDEX ix_run_batch ON dt_run(batch_id);
CREATE UNIQUE INDEX ux_effective_attempt ON dt_run(batch_id,option_version_id,case_id)
  WHERE batch_id IS NOT NULL AND status IN ('queued','running','succeeded');
CREATE TABLE dt_run_activity (
  run_id TEXT NOT NULL REFERENCES dt_run(id),
  activity_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed','incomplete','not_started')),
  start_xt INTEGER,
  end_xt INTEGER,
  staff INTEGER NOT NULL,
  staff_min INTEGER NOT NULL,
  planned_start_xt INTEGER, planned_end_xt INTEGER,
  delay_cause TEXT, delay_event_id TEXT REFERENCES dt_injection(id),
  PRIMARY KEY (run_id, activity_code)
) STRICT;

CREATE TABLE dt_rehearsal (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  injection_id TEXT NOT NULL REFERENCES dt_injection(id),
  original_run_id TEXT NOT NULL REFERENCES dt_run(id),
  event_run_id TEXT NOT NULL REFERENCES dt_run(id),
  revised_run_id TEXT REFERENCES dt_run(id),
  created_by TEXT NOT NULL REFERENCES core_user(id),
  version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE dt_comparison (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  name TEXT NOT NULL,
  reference_run_id TEXT NOT NULL REFERENCES dt_run(id),
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE dt_comparison_run (
  comparison_id TEXT NOT NULL REFERENCES dt_comparison(id),
  run_id TEXT NOT NULL REFERENCES dt_run(id),
  PRIMARY KEY (comparison_id, run_id)
) STRICT;

CREATE TABLE dt_decision (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  option_version_id TEXT NOT NULL REFERENCES dt_option_version(id),
  comparison_id TEXT NOT NULL REFERENCES dt_comparison(id),
  primary_run_id TEXT NOT NULL,
  rationale TEXT NOT NULL CHECK (length(trim(rationale)) > 0),
  outstanding_assumptions_json TEXT NOT NULL CHECK (json_valid(outstanding_assumptions_json)),
  reconsider_condition TEXT NOT NULL,
  decided_by TEXT NOT NULL REFERENCES core_user(id),
  decided_xt INTEGER NOT NULL,
  decided_at INTEGER NOT NULL,
  supersedes_decision_id TEXT UNIQUE REFERENCES dt_decision(id),
  revision_reason TEXT,
  UNIQUE(exercise_id,id,primary_run_id),
  FOREIGN KEY(exercise_id,primary_run_id,option_version_id)
    REFERENCES dt_run(exercise_id,id,option_version_id),
  FOREIGN KEY(id,primary_run_id) REFERENCES dt_decision_run(decision_id,run_id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK ((supersedes_decision_id IS NULL) = (revision_reason IS NULL)),
  CHECK (revision_reason IS NULL OR length(trim(revision_reason))>0)
) STRICT;
CREATE INDEX ix_decision_exercise ON dt_decision(exercise_id, decided_xt);
CREATE TABLE dt_decision_run (
  decision_id TEXT NOT NULL REFERENCES dt_decision(id) DEFERRABLE INITIALLY DEFERRED,
  run_id TEXT NOT NULL REFERENCES dt_run(id),
  PRIMARY KEY (decision_id, run_id)
) STRICT;

CREATE TABLE dt_execution (
  id TEXT PRIMARY KEY, exercise_id TEXT NOT NULL,
  decision_id TEXT NOT NULL, run_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL CHECK(attempt_no>0),
  started_xt INTEGER NOT NULL, finished_xt INTEGER,
  started_by TEXT NOT NULL REFERENCES core_user(id),
  reason TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('active','completed','cancelled')),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic'),
  UNIQUE(exercise_id,id,run_id), UNIQUE(decision_id,attempt_no),
  FOREIGN KEY(exercise_id,decision_id,run_id) REFERENCES dt_decision(exercise_id,id,primary_run_id),
  CHECK((state='active')=(finished_xt IS NULL)),
  CHECK(finished_xt IS NULL OR finished_xt>=started_xt)
) STRICT;
CREATE UNIQUE INDEX ux_active_execution ON dt_execution(exercise_id) WHERE state='active';
CREATE TABLE dt_outcome (
  id TEXT PRIMARY KEY, exercise_id TEXT NOT NULL, execution_id TEXT NOT NULL,
  run_id TEXT NOT NULL, activity_code TEXT NOT NULL,
  completed_xt INTEGER, staff_min INTEGER CHECK(staff_min>=0),
  source_report_id TEXT NOT NULL, receipt_seq INTEGER NOT NULL,
  supersedes_id TEXT UNIQUE,
  UNIQUE(execution_id,activity_code,id),
  UNIQUE(execution_id,activity_code,source_report_id),
  FOREIGN KEY(exercise_id,execution_id,run_id) REFERENCES dt_execution(exercise_id,id,run_id),
  FOREIGN KEY(run_id,activity_code) REFERENCES dt_run_activity(run_id,activity_code),
  FOREIGN KEY(exercise_id,source_report_id) REFERENCES dt_report(exercise_id,id),
  FOREIGN KEY(execution_id,activity_code,supersedes_id) REFERENCES dt_outcome(execution_id,activity_code,id)
) STRICT;
CREATE UNIQUE INDEX ux_first_outcome ON dt_outcome(execution_id,activity_code) WHERE supersedes_id IS NULL;
CREATE INDEX ix_outcome_activity ON dt_outcome(execution_id,activity_code,receipt_seq);
CREATE TABLE dt_migration_issue (
  id TEXT PRIMARY KEY, source_key TEXT NOT NULL, reason TEXT NOT NULL,
  raw_json TEXT NOT NULL CHECK(json_valid(raw_json)),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic')
) STRICT;
CREATE TABLE dt_review_note (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  kind TEXT NOT NULL CHECK (kind IN ('lesson','follow_up')),
  body TEXT NOT NULL CHECK (length(trim(body)) > 0),
  decision_id TEXT REFERENCES dt_decision(id),
  event_entity_id TEXT REFERENCES dt_entity(id),
  owner_user_id TEXT REFERENCES core_user(id),
  due_date TEXT,
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_xt INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  supersedes_id TEXT UNIQUE REFERENCES dt_review_note(id),
  CHECK ((decision_id IS NULL) <> (event_entity_id IS NULL)),
  CHECK (kind = 'lesson' OR (owner_user_id IS NOT NULL AND due_date IS NOT NULL))
) STRICT;

-- Committed order and recoverable position history
CREATE TABLE dt_receipt_order (
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  seq INTEGER NOT NULL, received_xt INTEGER NOT NULL, kind TEXT NOT NULL,
  object_id TEXT NOT NULL, PRIMARY KEY(exercise_id,seq)
) STRICT;
CREATE INDEX ix_receipt_time ON dt_receipt_order(exercise_id,received_xt,seq);
CREATE TABLE dt_position (
  report_id TEXT PRIMARY KEY, exercise_id TEXT NOT NULL, entity_id TEXT NOT NULL,
  area_id TEXT NOT NULL REFERENCES dt_area(id),
  location_id TEXT REFERENCES dt_location(id),
  x_m REAL NOT NULL, y_m REAL NOT NULL, z_m REAL NOT NULL,
  orientation_json TEXT NOT NULL CHECK(json_valid(orientation_json)),
  motion_state TEXT NOT NULL,
  FOREIGN KEY(exercise_id,report_id) REFERENCES dt_report(exercise_id,id),
  FOREIGN KEY(exercise_id,entity_id) REFERENCES dt_entity(exercise_id,id)
) STRICT;
CREATE INDEX ix_position_entity ON dt_position(entity_id,report_id);
CREATE TABLE dt_scene (
  id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES dt_package(id),
  scene_code TEXT NOT NULL, revision TEXT NOT NULL, domain TEXT NOT NULL,
  layers_json TEXT NOT NULL CHECK(json_valid(layers_json)),
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic'),
  UNIQUE(package_id,id), UNIQUE(package_id,scene_code,revision)
) STRICT;
CREATE INDEX ix_scene_domain ON dt_scene(package_id,domain);
CREATE TABLE dt_asset (
  package_id TEXT NOT NULL REFERENCES dt_package(id), model_key TEXT NOT NULL,
  family TEXT NOT NULL, local_path TEXT NOT NULL, digest TEXT NOT NULL,
  owner TEXT NOT NULL, usage_rights TEXT NOT NULL, approval TEXT NOT NULL,
  variants_json TEXT NOT NULL CHECK(json_valid(variants_json)),
  clips_json TEXT NOT NULL CHECK(json_valid(clips_json)),
  fallback_label TEXT NOT NULL, PRIMARY KEY(package_id,model_key)
) STRICT;
CREATE TABLE dt_placement (
  scene_id TEXT NOT NULL, package_id TEXT NOT NULL, actor_key TEXT NOT NULL,
  model_key TEXT NOT NULL, exercise_ref TEXT, parent_key TEXT,
  basis TEXT NOT NULL CHECK(basis IN ('recorded','projected','scripted','decorative')),
  transform_json TEXT NOT NULL CHECK(json_valid(transform_json)),
  PRIMARY KEY(scene_id,actor_key),
  FOREIGN KEY(scene_id,parent_key) REFERENCES dt_placement(scene_id,actor_key)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(package_id,scene_id) REFERENCES dt_scene(package_id,id),
  FOREIGN KEY(package_id,model_key) REFERENCES dt_asset(package_id,model_key)
) STRICT;
CREATE TABLE dt_track (
  scene_id TEXT NOT NULL, actor_key TEXT NOT NULL, track_revision TEXT NOT NULL,
  states_json TEXT NOT NULL CHECK(json_valid(states_json)),
  PRIMARY KEY(scene_id,actor_key,track_revision),
  FOREIGN KEY(scene_id,actor_key) REFERENCES dt_placement(scene_id,actor_key)
) STRICT;
CREATE TABLE dt_story_binding (
  run_id TEXT PRIMARY KEY REFERENCES dt_run(id),
  scene_id TEXT NOT NULL REFERENCES dt_scene(id),
  story TEXT NOT NULL CHECK(story IN ('A','B')),
  bindings_json TEXT NOT NULL CHECK(json_valid(bindings_json))
) STRICT;
CREATE TRIGGER binding_guard BEFORE INSERT ON dt_story_binding
WHEN NOT EXISTS(SELECT 1 FROM dt_run WHERE id=NEW.run_id
 AND scene_id=NEW.scene_id AND status='succeeded')
BEGIN SELECT RAISE(ABORT,'INVALID_STORY_RUN'); END;

-- Reference checks and immutable evidence
CREATE TRIGGER decision_scope BEFORE INSERT ON dt_decision
WHEN NOT EXISTS(SELECT 1 FROM dt_comparison WHERE id=NEW.comparison_id AND exercise_id=NEW.exercise_id)
 OR NOT EXISTS(SELECT 1 FROM dt_decision_run WHERE decision_id=NEW.id AND run_id=NEW.primary_run_id)
 OR EXISTS(
   SELECT 1 FROM dt_decision_run x JOIN dt_run r ON r.id=x.run_id
   JOIN dt_comparison c ON c.id=NEW.comparison_id
   WHERE x.decision_id=NEW.id AND (r.exercise_id<>NEW.exercise_id OR r.status<>'succeeded'
    OR (c.reference_run_id<>x.run_id AND NOT EXISTS(
      SELECT 1 FROM dt_comparison_run m WHERE m.comparison_id=c.id AND m.run_id=x.run_id))))
 OR (NEW.supersedes_decision_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM dt_decision WHERE id=NEW.supersedes_decision_id AND exercise_id=NEW.exercise_id))
BEGIN SELECT RAISE(ABORT,'INVALID_EVIDENCE'); END;
CREATE TRIGGER decision_seal BEFORE INSERT ON dt_decision_run
WHEN EXISTS(SELECT 1 FROM dt_decision WHERE id=NEW.decision_id)
BEGIN SELECT RAISE(ABORT,'SEALED_EVIDENCE'); END;
CREATE TRIGGER execution_freeze BEFORE UPDATE ON dt_execution
WHEN OLD.state<>'active' OR NEW.id<>OLD.id OR NEW.run_id<>OLD.run_id
 OR NEW.exercise_id<>OLD.exercise_id OR NEW.decision_id<>OLD.decision_id
 OR NEW.attempt_no<>OLD.attempt_no OR NEW.started_xt<>OLD.started_xt
 OR NEW.started_by<>OLD.started_by OR NEW.reason<>OLD.reason
BEGIN SELECT RAISE(ABORT,'EXECUTION_LOCKED'); END;
CREATE TRIGGER execution_keep BEFORE DELETE ON dt_execution
BEGIN SELECT RAISE(ABORT,'EXECUTION_LOCKED'); END;
CREATE TRIGGER outcome_order BEFORE INSERT ON dt_outcome
WHEN NOT EXISTS(SELECT 1 FROM dt_report WHERE id=NEW.source_report_id AND receipt_seq=NEW.receipt_seq)
 OR (NEW.supersedes_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM dt_outcome WHERE id=NEW.supersedes_id AND receipt_seq<NEW.receipt_seq))
BEGIN SELECT RAISE(ABORT,'BAD_OUTCOME_ORDER'); END;
CREATE TRIGGER immutable_run BEFORE UPDATE ON dt_run
WHEN OLD.status IN ('succeeded','failed')
BEGIN SELECT RAISE(ABORT,'FINAL_RUN'); END;
CREATE TRIGGER retain_run BEFORE DELETE ON dt_run
BEGIN SELECT RAISE(ABORT,'RETAIN_RUN'); END;
CREATE TRIGGER close_activity_set BEFORE INSERT ON dt_run_activity
WHEN EXISTS(SELECT 1 FROM dt_run WHERE id=NEW.run_id AND status IN ('succeeded','failed'))
BEGIN SELECT RAISE(ABORT,'FINAL_RUN'); END;
CREATE TRIGGER case_set_freeze BEFORE UPDATE ON dt_case_set WHEN OLD.frozen_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'FROZEN_CASE_SET'); END;
CREATE TRIGGER case_insert BEFORE INSERT ON dt_case
WHEN EXISTS(SELECT 1 FROM dt_case_set WHERE id=NEW.case_set_id AND frozen_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'FROZEN_CASE_SET'); END;
CREATE TRIGGER case_update BEFORE UPDATE ON dt_case
WHEN EXISTS(SELECT 1 FROM dt_case_set WHERE id IN (OLD.case_set_id,NEW.case_set_id) AND frozen_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'FROZEN_CASE_SET'); END;
CREATE TRIGGER case_delete BEFORE DELETE ON dt_case
WHEN EXISTS(SELECT 1 FROM dt_case_set WHERE id=OLD.case_set_id AND frozen_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'FROZEN_CASE_SET'); END;
CREATE TRIGGER core_audit_event_no_update BEFORE UPDATE ON core_audit_event
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER core_audit_event_no_delete BEFORE DELETE ON core_audit_event
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER core_feed_part_no_update BEFORE UPDATE ON core_feed_part
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER core_feed_part_no_delete BEFORE DELETE ON core_feed_part
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER core_feed_receipt_no_update BEFORE UPDATE ON core_feed_receipt
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER core_feed_receipt_no_delete BEFORE DELETE ON core_feed_receipt
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_activation_no_update BEFORE UPDATE ON dt_activation
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_activation_no_delete BEFORE DELETE ON dt_activation
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_report_no_update BEFORE UPDATE ON dt_report
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_report_no_delete BEFORE DELETE ON dt_report
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_report_value_no_update BEFORE UPDATE ON dt_report_value
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_report_value_no_delete BEFORE DELETE ON dt_report_value
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_state_change_no_update BEFORE UPDATE ON dt_state_change
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_state_change_no_delete BEFORE DELETE ON dt_state_change
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_position_no_update BEFORE UPDATE ON dt_position
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_position_no_delete BEFORE DELETE ON dt_position
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_assumption_no_update BEFORE UPDATE ON dt_assumption
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_assumption_no_delete BEFORE DELETE ON dt_assumption
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_objective_no_update BEFORE UPDATE ON dt_objective
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_objective_no_delete BEFORE DELETE ON dt_objective
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_baseline_no_update BEFORE UPDATE ON dt_baseline
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_baseline_no_delete BEFORE DELETE ON dt_baseline
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_baseline_record_no_update BEFORE UPDATE ON dt_baseline_record
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_baseline_record_no_delete BEFORE DELETE ON dt_baseline_record
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_baseline_field_no_update BEFORE UPDATE ON dt_baseline_field
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_baseline_field_no_delete BEFORE DELETE ON dt_baseline_field
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_option_version_no_update BEFORE UPDATE ON dt_option_version
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_option_version_no_delete BEFORE DELETE ON dt_option_version
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_run_activity_no_update BEFORE UPDATE ON dt_run_activity
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_run_activity_no_delete BEFORE DELETE ON dt_run_activity
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_decision_no_update BEFORE UPDATE ON dt_decision
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_decision_no_delete BEFORE DELETE ON dt_decision
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_decision_run_no_update BEFORE UPDATE ON dt_decision_run
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_decision_run_no_delete BEFORE DELETE ON dt_decision_run
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_outcome_no_update BEFORE UPDATE ON dt_outcome
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_outcome_no_delete BEFORE DELETE ON dt_outcome
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_review_note_no_update BEFORE UPDATE ON dt_review_note
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_review_note_no_delete BEFORE DELETE ON dt_review_note
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_package_no_update BEFORE UPDATE ON dt_package
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_package_no_delete BEFORE DELETE ON dt_package
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_scene_no_update BEFORE UPDATE ON dt_scene
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_scene_no_delete BEFORE DELETE ON dt_scene
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_asset_no_update BEFORE UPDATE ON dt_asset
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_asset_no_delete BEFORE DELETE ON dt_asset
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_placement_no_update BEFORE UPDATE ON dt_placement
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_placement_no_delete BEFORE DELETE ON dt_placement
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_track_no_update BEFORE UPDATE ON dt_track
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_track_no_delete BEFORE DELETE ON dt_track
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_story_binding_no_update BEFORE UPDATE ON dt_story_binding
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_story_binding_no_delete BEFORE DELETE ON dt_story_binding
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_receipt_order_no_update BEFORE UPDATE ON dt_receipt_order
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
CREATE TRIGGER dt_receipt_order_no_delete BEFORE DELETE ON dt_receipt_order
BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
