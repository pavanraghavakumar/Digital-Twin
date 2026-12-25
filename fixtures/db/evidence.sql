-- Minimal synthetic evidence chain for on-disk migration and recovery tests.
-- Short deterministic IDs make broken links obvious in assertion output.
BEGIN IMMEDIATE;
INSERT INTO core_user(id,username,display_name,password_hash,created_at)
VALUES ('owner','owner','Test owner','!disabled',0),('author','planner','Test planner','!disabled',0);
INSERT INTO core_role VALUES('test_owner','Test owner','exercise');
INSERT INTO core_permission VALUES('test.write','Write proof data');
INSERT INTO core_role_permission VALUES('test_owner','test.write');
INSERT INTO core_import_batch(id,kind,sha256,accepted_count,rejected_count,problems_json,imported_by,imported_at)
VALUES ('import','dt_package','fixture-hash',1,0,'[]','author',0);
INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id)
VALUES ('pkg','EX-TEST','1','fixture-hash','{"files":{}}','import');
INSERT INTO dt_exercise_scope(id,code,active_id) VALUES('scope','EX-TEST','gen');
INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,committed_seq,name,context,package_id,
                        start_xt,clock_xt,version)
VALUES('gen','scope',1,'initial',6,'Synthetic test','corps_division','pkg',0,5000,3);
INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES('scope','gen',0,'first');
INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
VALUES ('grant','owner','test_owner','scope',0);
INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES('gen','EX-TEST',42);
INSERT INTO core_feed_batch(id,exercise_id,batch_no,attempt,from_xt,to_xt,lease_owner,lease_token,lease_until_at,
    expected_parts,expected_count,manifest_json,digest,state)
VALUES ('confirmed','gen',1,1,0,3000,'owner','old',1000,1,1,'{}','part-digest','confirmed');
INSERT INTO core_feed_part VALUES('confirmed',1,'part-digest','[]',1000);
INSERT INTO core_feed_receipt VALUES('confirmed',1000,3000,1,'{}');
UPDATE core_feed SET batch_no=1,items_sent=1 WHERE exercise_id='gen';
INSERT INTO dt_area(id,exercise_id,code,name,boundary_json) VALUES('area','gen','AREA','Training area','[]');
INSERT INTO dt_record_type VALUES('type','gen','SITE','Site','site',1,30);
INSERT OR IGNORE INTO dt_field_def(code,name) VALUES('availability','Availability');
INSERT INTO dt_source_type VALUES('manual','Staff');
INSERT INTO dt_source VALUES('source','gen','manual','STF-1','Test source');
INSERT INTO dt_entity(id,exercise_id,record_type_id,exercise_ref,name,domain,registered_area_id,registered_source_id)
VALUES ('entity','gen','type','EXTERNAL-01','Equipment','land','area','source');
INSERT INTO dt_report(id,exercise_id,source_id,external_ref,entity_id,association,observed_xt,received_xt,
    ingested_at,receipt_seq,source_event_key,payload_digest)
VALUES ('report','gen','source','R001','entity','resolved',900,1000,1000,1,'E001','hash-1'),
       ('actual','gen','source','R002','entity','resolved',2900,3000,3000,4,'E002','hash-2'),
       ('later','gen','source','R003','entity','resolved',3000,4000,4000,5,'E003','hash-3'),
       ('spare','gen','source','R004','entity','resolved',4000,5000,5000,6,'E004','hash-4');
INSERT INTO dt_report_value VALUES('report','availability','known_available');
INSERT INTO dt_entity_field VALUES('entity','availability','known_available','report',900,1000);
INSERT INTO dt_state_change VALUES('change','gen','entity','availability',NULL,'known_available','report',900,1000,1);
INSERT INTO dt_entity_state(entity_id,projection_seq,exercise_id,record_type_id,area_id,availability,freshness_observed_xt)
VALUES ('entity',1,'gen','type','area','known_available',900);
INSERT INTO dt_assumption(id,entity_id,field_code,value,reason,adopted_by,adopted_xt,adopted_at)
VALUES ('assumption','entity','availability','known_available','Training scenario','author',1000,1000);
INSERT INTO dt_objective(id,exercise_id,name,completion_json,deadline_xt,created_by,created_at)
VALUES ('objective','gen','Complete check','{}',5000,'author',1000);
INSERT INTO dt_baseline VALUES('baseline','gen','pkg','Initial',1000,'[]','baseline-hash','author',1000);
INSERT INTO dt_baseline_record VALUES('baseline','entity','area','known_available','current',900,'report',0,
    'assumption','known_available');
INSERT INTO dt_baseline_field VALUES('baseline','entity','availability','known_available','known_available',
    900,1000,'current','["report"]','assumption','[]');
INSERT INTO dt_option(id,exercise_id,name,is_reference,created_by,created_at)
VALUES ('plan','gen','Fast',0,'author',1000),('current','gen','Current',1,'author',1000);
INSERT INTO dt_option_version(id,option_id,version_no,plan_json,content_sha256,created_by,created_at)
VALUES ('version','plan',1,'{}','plan-hash','author',1000),
       ('reference-version','current',1,'{}','reference-hash','author',1000);
INSERT INTO dt_case_set(id,exercise_id,name) VALUES('set','gen','Fixed');
INSERT INTO dt_case VALUES('case','set',1,'Test case','{}');
UPDATE dt_case_set SET frozen_at=1000 WHERE id='set';
INSERT INTO dt_run(id,exercise_id,baseline_id,objective_id,option_version_id,horizon_xt,package_id,
                   inputs_json,conditions_json,resources_json,conditions_sha256,input_sha256,
                   engine_version,requested_by,created_at)
VALUES ('run','gen','baseline','objective','version',5000,'pkg','{}','{}','{}','same','a','1','author',1000),
       ('reference','gen','baseline','objective','reference-version',5000,'pkg','{}','{}','{}','same','b','1','author',1000),
       ('failed','gen','baseline','objective','version',5000,'pkg','{}','{}','{}','same','c','1','author',1000);
INSERT INTO dt_run_activity(run_id,activity_code,status,start_xt,end_xt,staff,staff_min)
VALUES ('run','check','completed',1000,2000,1,1),('reference','check','completed',1000,3000,1,2);
UPDATE dt_run SET status='succeeded',objective_met=1,result_sha256='ok-'||id,finished_at=1001
WHERE id IN ('run','reference');
UPDATE dt_run SET status='failed',error_code='TEST_FAILURE',finished_at=1001 WHERE id='failed';
INSERT INTO dt_comparison VALUES('compare','gen','Readiness','reference','author',1002);
INSERT INTO dt_comparison_run VALUES('compare','run');
INSERT INTO dt_decision_run VALUES('decision','run'),('decision','reference');
INSERT INTO dt_decision VALUES('decision','gen','version','compare','run','Earlier finish','[]',
    'New observations','owner',1000,1003,NULL,NULL);
INSERT INTO dt_execution(id,exercise_id,decision_id,run_id,attempt_no,started_xt,finished_xt,started_by,reason,state)
VALUES ('aborted','gen','decision','run',1,1000,1100,'owner','Stopped','cancelled'),
       ('execution','gen','decision','run',2,1200,3100,'owner','Restarted','completed');
INSERT INTO dt_outcome VALUES('observation','gen','execution','run','check',2900,1,'actual',4,NULL),
    ('correction','gen','execution','run','check',3000,2,'later',5,'observation');
INSERT INTO dt_receipt_order VALUES
 ('gen',1,1000,'report','report'),('gen',2,1000,'assumption','assumption'),
 ('gen',3,1000,'decision','decision'),('gen',4,3000,'report','actual'),
 ('gen',5,4000,'report','later'),('gen',6,5000,'report','spare');
INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES (1000,'report','report','gen');
INSERT INTO core_audit_event(occurred_at,actor_user_id,actor_role_code,scope_id,operation_id,action,object_type,
    object_id,exercise_id,correlation_id) VALUES(1003,'owner','test_owner','scope','approve','approve','decision',
    'decision','gen','test-correlation');
COMMIT;
