-- AI-01 has no foreign key to the readiness run, story or approval graphs.
CREATE TABLE IF NOT EXISTS dt_adversary_run (
    id TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL REFERENCES dt_exercise(id),
    baseline_id TEXT NOT NULL REFERENCES dt_baseline(id),
    requested_by TEXT NOT NULL REFERENCES core_user(id),
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','succeeded','cancelled','failed')),
    model_version TEXT NOT NULL,
    model_sha256 TEXT NOT NULL CHECK(length(model_sha256)=64),
    engine_version TEXT NOT NULL,
    inputs_json TEXT NOT NULL CHECK(json_valid(inputs_json) AND json_type(inputs_json)='object'),
    input_sha256 TEXT NOT NULL CHECK(length(input_sha256)=64),
    trace_json TEXT CHECK(trace_json IS NULL OR (json_valid(trace_json) AND json_type(trace_json)='array' AND json_array_length(trace_json)>0)),
    result_sha256 TEXT CHECK(result_sha256 IS NULL OR length(result_sha256)=64),
    error_code TEXT,
    data_origin TEXT NOT NULL DEFAULT 'synthetic' CHECK(data_origin='synthetic'),
    CHECK((status IN ('queued','running'))=(finished_at IS NULL)),
    CHECK((status='succeeded')=(trace_json IS NOT NULL)),
    CHECK((status='succeeded')=(result_sha256 IS NOT NULL)),
    CHECK((status IN ('cancelled','failed'))=(error_code IS NOT NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS ix_adversary_run_exercise ON dt_adversary_run(exercise_id, created_at DESC, id);

CREATE TRIGGER IF NOT EXISTS tr_adversary_run_scope
BEFORE INSERT ON dt_adversary_run
WHEN NOT EXISTS (SELECT 1 FROM dt_baseline WHERE id=NEW.baseline_id AND exercise_id=NEW.exercise_id)
BEGIN
    SELECT RAISE(ABORT,'Model run baseline must belong to the exercise');
END;

CREATE TRIGGER IF NOT EXISTS tr_adversary_run_update
BEFORE UPDATE ON dt_adversary_run
WHEN OLD.status NOT IN ('queued','running')
  OR NEW.status NOT IN ('running','succeeded','cancelled','failed')
  OR (NEW.status='succeeded' AND OLD.status!='running')
  OR NEW.version!=OLD.version+1
  OR NEW.id!=OLD.id OR NEW.exercise_id!=OLD.exercise_id OR NEW.baseline_id!=OLD.baseline_id
  OR NEW.created_at!=OLD.created_at OR NEW.requested_by!=OLD.requested_by
  OR NEW.model_version!=OLD.model_version OR NEW.model_sha256!=OLD.model_sha256
  OR NEW.engine_version!=OLD.engine_version OR NEW.data_origin!=OLD.data_origin
  OR NEW.inputs_json!=OLD.inputs_json OR NEW.input_sha256!=OLD.input_sha256
BEGIN
    SELECT RAISE(ABORT,'Frozen model inputs and terminal evidence are immutable');
END;

CREATE TRIGGER IF NOT EXISTS tr_adversary_run_delete
BEFORE DELETE ON dt_adversary_run
BEGIN
    SELECT RAISE(ABORT,'Model trace is immutable');
END;
