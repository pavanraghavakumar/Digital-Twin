-- Additive, generation-scoped journal and immutable model evidence.
CREATE TABLE IF NOT EXISTS dt_batch_cancellation (
  batch_id TEXT PRIMARY KEY REFERENCES dt_batch(id),
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  actor_id TEXT NOT NULL REFERENCES core_user(id),
  cancelled_at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason)) > 0)
) STRICT;
CREATE TABLE IF NOT EXISTS dt_recommendation (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
  objective_id TEXT NOT NULL REFERENCES dt_objective(id),
  case_set_id TEXT NOT NULL REFERENCES dt_case_set(id),
  inputs_json TEXT NOT NULL CHECK(json_valid(inputs_json)),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  model_json TEXT NOT NULL CHECK(json_valid(model_json)),
  model_sha256 TEXT NOT NULL CHECK(length(model_sha256)=64),
  input_sha256 TEXT NOT NULL CHECK(length(input_sha256)=64),
  result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
  created_by TEXT NOT NULL REFERENCES core_user(id),
  created_at INTEGER NOT NULL,
  data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic')
) STRICT;
CREATE INDEX IF NOT EXISTS ix_advice_exercise ON dt_recommendation(exercise_id,created_at);
CREATE TABLE IF NOT EXISTS dt_recommendation_option (
  recommendation_id TEXT NOT NULL REFERENCES dt_recommendation(id),
  option_version_id TEXT NOT NULL REFERENCES dt_option_version(id),
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  PRIMARY KEY(recommendation_id,option_version_id),
  UNIQUE(recommendation_id,ordinal)
) STRICT;
CREATE TRIGGER IF NOT EXISTS dt_case_set_retain_frozen BEFORE DELETE ON dt_case_set
WHEN OLD.frozen_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'FROZEN_CASE_SET'); END;
CREATE TRIGGER IF NOT EXISTS dt_batch_cancellation_retain_update BEFORE UPDATE ON dt_batch_cancellation
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_batch_cancellation_retain_delete BEFORE DELETE ON dt_batch_cancellation
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_recommendation_retain_update BEFORE UPDATE ON dt_recommendation
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_recommendation_retain_delete BEFORE DELETE ON dt_recommendation
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_recommendation_option_retain_update BEFORE UPDATE ON dt_recommendation_option
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_recommendation_option_retain_delete BEFORE DELETE ON dt_recommendation_option
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_injection_retain_update BEFORE UPDATE ON dt_injection
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_injection_retain_delete BEFORE DELETE ON dt_injection
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_event_template_retain_update BEFORE UPDATE ON dt_event_template
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_event_template_retain_delete BEFORE DELETE ON dt_event_template
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_batch_retain_update BEFORE UPDATE ON dt_batch
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_batch_retain_delete BEFORE DELETE ON dt_batch
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_batch_option_retain_update BEFORE UPDATE ON dt_batch_option
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_batch_option_retain_delete BEFORE DELETE ON dt_batch_option
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TABLE IF NOT EXISTS dt_injection_context (
  injection_id TEXT PRIMARY KEY REFERENCES dt_injection(id),
  exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
  baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
  horizon_xt INTEGER NOT NULL,
  effect_sha256 TEXT NOT NULL CHECK(length(effect_sha256)=64)
) STRICT;
CREATE TRIGGER IF NOT EXISTS dt_injection_context_retain_update BEFORE UPDATE ON dt_injection_context
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
CREATE TRIGGER IF NOT EXISTS dt_injection_context_retain_delete BEFORE DELETE ON dt_injection_context
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ANALYSIS'); END;
