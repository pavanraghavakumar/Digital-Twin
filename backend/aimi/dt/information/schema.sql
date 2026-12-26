-- This store contains operational records. Never attach it to an exercise bundle or demo archive.
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS info_head(
 generation TEXT PRIMARY KEY, scope_id TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
 received_at INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS info_source(
 generation TEXT NOT NULL, id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL,
 adapter TEXT NOT NULL CHECK(adapter IN ('operator_v1','business_v1')),
 actor_id TEXT NOT NULL, trust INTEGER NOT NULL CHECK(trust BETWEEN 1 AND 100),
 interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 1 AND 525600),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), version INTEGER NOT NULL,
 created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(generation,id), UNIQUE(generation,code)
) STRICT;
CREATE INDEX IF NOT EXISTS info_actor ON info_source(generation,actor_id,enabled,code);
CREATE TABLE IF NOT EXISTS info_record(
 generation TEXT NOT NULL, id TEXT NOT NULL, business_key TEXT NOT NULL, name TEXT NOT NULL,
 area TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL, seq INTEGER NOT NULL,
 received_at INTEGER NOT NULL, stale_at INTEGER, has_conflict INTEGER NOT NULL,
 state_json TEXT NOT NULL CHECK(json_valid(state_json)),
 PRIMARY KEY(generation,id), UNIQUE(generation,business_key)
) STRICT;
CREATE INDEX IF NOT EXISTS info_order ON info_record(generation,business_key,id);
CREATE INDEX IF NOT EXISTS info_area ON info_record(generation,area,business_key,id);
CREATE INDEX IF NOT EXISTS info_status ON info_record(generation,status,business_key,id);
CREATE INDEX IF NOT EXISTS info_expiry ON info_record(generation,stale_at);
CREATE TABLE IF NOT EXISTS info_alias(
 generation TEXT NOT NULL, alias TEXT NOT NULL, record_id TEXT NOT NULL, seq INTEGER NOT NULL,
 PRIMARY KEY(generation,alias,record_id),
 FOREIGN KEY(generation,record_id) REFERENCES info_record(generation,id)
) STRICT;
CREATE TABLE IF NOT EXISTS info_report(
 generation TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT NOT NULL, source_code TEXT NOT NULL,
 native_id TEXT NOT NULL, source_version INTEGER NOT NULL, actor_id TEXT NOT NULL,
 adapter TEXT NOT NULL, trust INTEGER NOT NULL, interval_minutes INTEGER NOT NULL, quality INTEGER NOT NULL,
 business_key TEXT NOT NULL, record_id TEXT, reason TEXT, digest TEXT NOT NULL,
 observed_at INTEGER NOT NULL, received_at INTEGER NOT NULL, seq INTEGER NOT NULL, corrects_id TEXT,
 claims_json TEXT NOT NULL CHECK(json_valid(claims_json)),aliases_json TEXT NOT NULL CHECK(json_valid(aliases_json)),
 PRIMARY KEY(generation,id), UNIQUE(generation,source_id,native_id), UNIQUE(generation,corrects_id),
 FOREIGN KEY(generation,source_id) REFERENCES info_source(generation,id),
 FOREIGN KEY(generation,record_id) REFERENCES info_record(generation,id),
 FOREIGN KEY(generation,corrects_id) REFERENCES info_report(generation,id)
) STRICT;
CREATE INDEX IF NOT EXISTS info_subject ON info_report(generation,record_id,seq);
CREATE INDEX IF NOT EXISTS info_by_source ON info_report(generation,source_id,seq);
CREATE INDEX IF NOT EXISTS info_by_receipt ON info_report(generation,seq);
CREATE TABLE IF NOT EXISTS info_claim(
 generation TEXT NOT NULL, report_id TEXT NOT NULL, field TEXT NOT NULL, value_json TEXT NOT NULL,
 PRIMARY KEY(generation,report_id,field), FOREIGN KEY(generation,report_id) REFERENCES info_report(generation,id)
) STRICT;
CREATE TABLE IF NOT EXISTS info_resolution(
 generation TEXT NOT NULL, id TEXT NOT NULL, record_id TEXT NOT NULL, field TEXT NOT NULL, report_id TEXT NOT NULL,
 actor_id TEXT NOT NULL, reason TEXT NOT NULL, supersedes_id TEXT, seq INTEGER NOT NULL, received_at INTEGER NOT NULL,
 PRIMARY KEY(generation,id), UNIQUE(generation,supersedes_id),
 FOREIGN KEY(generation,record_id) REFERENCES info_record(generation,id),
 FOREIGN KEY(generation,report_id,field) REFERENCES info_claim(generation,report_id,field),
 FOREIGN KEY(generation,supersedes_id) REFERENCES info_resolution(generation,id)
) STRICT;
CREATE INDEX IF NOT EXISTS info_resolution_order ON info_resolution(generation,record_id,field,seq);
CREATE TABLE IF NOT EXISTS info_winner(
 generation TEXT NOT NULL, record_id TEXT NOT NULL, field TEXT NOT NULL, report_id TEXT NOT NULL, stale_at INTEGER NOT NULL,
 PRIMARY KEY(generation,record_id,field), FOREIGN KEY(generation,record_id) REFERENCES info_record(generation,id),
 FOREIGN KEY(generation,report_id,field) REFERENCES info_claim(generation,report_id,field)
) STRICT;
CREATE INDEX IF NOT EXISTS info_field_expiry ON info_winner(generation,stale_at);
CREATE TABLE IF NOT EXISTS info_state_log(
 generation TEXT NOT NULL, id TEXT NOT NULL, business_key TEXT NOT NULL,name TEXT NOT NULL,area TEXT NOT NULL,
 status TEXT NOT NULL, version INTEGER NOT NULL,seq INTEGER NOT NULL,received_at INTEGER NOT NULL, stale_at INTEGER,
 has_conflict INTEGER NOT NULL,state_json TEXT NOT NULL,
 PRIMARY KEY(generation,id,seq), FOREIGN KEY(generation,id) REFERENCES info_record(generation,id)
) STRICT;
CREATE INDEX IF NOT EXISTS info_historical ON info_state_log(generation,seq,id);
CREATE TABLE IF NOT EXISTS info_change(
 generation TEXT NOT NULL, seq INTEGER NOT NULL, predecessor INTEGER NOT NULL, topic TEXT NOT NULL,
 operation_id TEXT NOT NULL, committed_at INTEGER NOT NULL, ids_json TEXT NOT NULL,
 PRIMARY KEY(generation,seq)
) STRICT;
CREATE INDEX IF NOT EXISTS info_change_expiry ON info_change(generation,committed_at);
CREATE TABLE IF NOT EXISTS info_audit(
 generation TEXT NOT NULL, scope_id TEXT NOT NULL, seq INTEGER NOT NULL, actor_id TEXT NOT NULL, role TEXT NOT NULL,
 operation_id TEXT NOT NULL, correlation_id TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL,
 digest TEXT NOT NULL, target TEXT NOT NULL, details TEXT NOT NULL, PRIMARY KEY(generation,operation_id)
) STRICT;
CREATE INDEX IF NOT EXISTS info_audit_receipt ON info_audit(generation,seq);
CREATE TABLE IF NOT EXISTS core_idempotency(
 user_id TEXT NOT NULL, method TEXT NOT NULL, route TEXT NOT NULL, scope_key TEXT NOT NULL, generation_key TEXT NOT NULL,
 key TEXT NOT NULL, request_hash TEXT NOT NULL, response_status INTEGER NOT NULL, response_json TEXT NOT NULL,
 created_at INTEGER NOT NULL, PRIMARY KEY(user_id,method,route,scope_key,generation_key,key)
) STRICT;
CREATE INDEX IF NOT EXISTS info_retry_expiry ON core_idempotency(created_at);
-- Current totals are independent of the (potentially large) lineage JSON.
-- Bucket ordinary expiry minutes and refine only the minute containing the
-- requested instant. NULL expiry is always unreported, represented by -1.
CREATE TABLE IF NOT EXISTS info_bucket(
 generation TEXT NOT NULL, area TEXT NOT NULL, status TEXT NOT NULL, has_conflict INTEGER NOT NULL,
 minute INTEGER NOT NULL, n INTEGER NOT NULL CHECK(n>=0),
 PRIMARY KEY(generation,area,status,has_conflict,minute)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS info_window ON info_record(generation,business_key,area,status,has_conflict,stale_at,id);
CREATE INDEX IF NOT EXISTS info_window_area ON info_record(generation,area,business_key,status,has_conflict,stale_at,id);
CREATE INDEX IF NOT EXISTS info_window_status ON info_record(generation,status,business_key,area,has_conflict,stale_at,id);
CREATE INDEX IF NOT EXISTS info_cutoff ON info_record(generation,stale_at,area,status,has_conflict);
INSERT OR REPLACE INTO info_bucket
 SELECT generation,area,status,has_conflict,coalesce(stale_at/60000,-1),count(*)
 FROM info_record WHERE version>0 GROUP BY generation,area,status,has_conflict,coalesce(stale_at/60000,-1);
-- New records are first registered as empty shells (version zero) and then
-- projected with the same UPDATE used for corrections and manual resolutions.
CREATE TRIGGER IF NOT EXISTS info_rollup AFTER UPDATE OF status,area,has_conflict,stale_at,version ON info_record
WHEN NEW.version>0 AND (OLD.version=0 OR OLD.status!=NEW.status OR OLD.area!=NEW.area
 OR OLD.has_conflict!=NEW.has_conflict OR OLD.stale_at/60000 IS NOT NEW.stale_at/60000)
BEGIN
 UPDATE info_bucket SET n=n-1 WHERE OLD.version>0 AND generation=OLD.generation AND area=OLD.area
   AND status=OLD.status AND has_conflict=OLD.has_conflict AND minute=coalesce(OLD.stale_at/60000,-1);
 DELETE FROM info_bucket WHERE generation=OLD.generation AND area=OLD.area AND status=OLD.status
   AND has_conflict=OLD.has_conflict AND minute=coalesce(OLD.stale_at/60000,-1) AND n=0;
 INSERT INTO info_bucket VALUES(NEW.generation,NEW.area,NEW.status,NEW.has_conflict,coalesce(NEW.stale_at/60000,-1),1)
   ON CONFLICT(generation,area,status,has_conflict,minute) DO UPDATE SET n=n+1;
END;
PRAGMA user_version=2;
COMMIT;
