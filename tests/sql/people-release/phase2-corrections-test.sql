CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT clock_timestamp() $$;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('staff_start',public.cms_staff_presence_record(test.id('aru'),'STAFF-002','start','Synthetic reader',test.id('v2-staff-start'),NULL,'Synthetic unplanned test'));
INSERT INTO test.results VALUES('staff_end',public.cms_staff_presence_record(test.id('aru'),'STAFF-002','end','Synthetic reader',test.id('v2-staff-end'),NULL,NULL));
INSERT INTO test.results VALUES('time_proposal',public.cms_staff_correction_propose(test.id('aru'),test.id('employee2'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start'),
 jsonb_build_array(jsonb_build_object('operation','change_time','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='staff_start'),'occurred_at',clock_timestamp()-interval '2 minutes')),
 'Synthetic reader receipt later than observed time','Synthetic paper log checked',test.id('time-proposal')));
SELECT test.ok((SELECT v->>'status'='pending' FROM test.results WHERE k='time_proposal'),'time correction is only proposed, not applied by Reception');
SELECT test.reject($q$SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='time_proposal'),true,true,'Self review',test.id('bad-self'))$q$,'unavailable','Reception cannot approve own proposal');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='time_proposal'),true,true,'Synthetic independent source review',test.id('approve-time'));
SELECT test.ok((public.cms_staff_correction_context(test.id('aru'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start'))->'events'->0->>'corrected')::boolean,'approved time is an effective projection');
RESET ROLE;
SELECT test.ok((SELECT e.recorded_at=(r.v->>'recorded_at')::timestamptz FROM people_private.presence_events e JOIN test.results r ON e.id=(r.v->>'event_id')::uuid WHERE r.k='staff_start'),'original scan timestamp unchanged after time correction');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('manager_proposal',public.cms_staff_correction_propose(test.id('aru'),test.id('employee2'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start'),
 jsonb_build_array(jsonb_build_object('operation','change_time','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='staff_end'),'occurred_at',NULL)),
 'Actual checkout time cannot be established','Synthetic confirmed source: time unknown',test.id('manager-proposal')));
SELECT test.reject($q$SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='manager_proposal'),true,true,'Self review',test.id('manager-self'))$q$,'different','a manager cannot approve their own correction');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT test.reject($q$SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='manager_proposal'),true,false,'Unknown source',test.id('without-confirmation'))$q$,'confirm the actual source','approval requires actual source confirmation');
SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='manager_proposal'),true,true,'Source reviewed; actual time remains unknown',test.id('manager-proposal-review'));
SELECT test.ok(public.cms_staff_correction_context(test.id('aru'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start'))->'events'->1->>'occurred_at' IS NULL,'unknown checkout time is not replaced by approval time');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('manual_unknown',public.cms_staff_correction_propose(test.id('aru'),test.id('p2employee2'),NULL,
 '[{"operation":"append_manual","event_kind":"start","occurred_at":null},{"operation":"append_manual","event_kind":"end","occurred_at":null}]',
 'Synthetic offline paper record','Two events confirmed; both actual times unknown',test.id('manual-unknown')));
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('manual_unknown_review',public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='manual_unknown'),true,true,'Confirmed paper events, not invented times',test.id('manual-unknown-review')));
SELECT test.ok((SELECT jsonb_array_length(public.cms_staff_correction_context(test.id('aru'),(v->>'session_id')::uuid)->'events')=2 FROM test.results WHERE k='manual_unknown_review'),'approved manual fallback has explicit start and end');
RESET ROLE;
SELECT test.ok((SELECT count(*)=2 AND bool_and(occurred_at IS NULL) FROM people_private.staff_manual_events WHERE session_id=(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='manual_unknown_review')),'manual unknown times persist as null');
SELECT test.ok(NOT EXISTS(SELECT 1 FROM people_private.presence_events WHERE employee_id=test.id('p2employee2')),'manual approval does not manufacture RFID facts');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('invalid_void',public.cms_staff_correction_propose(test.id('aru'),test.id('employee2'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start'),
 jsonb_build_array(jsonb_build_object('operation','void','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='staff_start'))),
 'Synthetic invalid isolated void','Synthetic source',test.id('invalid-void')));
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT test.reject($q$SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='invalid_void'),true,true,'Synthetic',test.id('invalid-void-review'))$q$,'invalid staff action sequence','approval rejects a void that leaves end without start');
RESET ROLE;
SELECT test.ok(NOT EXISTS(SELECT 1 FROM people_private.staff_correction_reviews WHERE proposal_id=(SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='invalid_void')),'invalid projection rolls back the approval atomically');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('void_batch',public.cms_staff_correction_propose(test.id('aru'),test.id('employee2'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start'),
 jsonb_build_array(jsonb_build_object('operation','void','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='staff_start')),
 jsonb_build_object('operation','void','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='staff_end'))),
 'Synthetic duplicate session invalidated as one consistent batch','Synthetic approved reconciliation',test.id('void-batch')));
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='void_batch'),true,true,'Both synthetic events voided together, originals retained',test.id('void-batch-review'));
RESET ROLE;
SELECT test.ok((SELECT count(*)=2 FROM people_private.presence_events WHERE session_id=(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start')),'void batch retains both original facts');
SELECT test.ok((SELECT voided AND event_count=0 FROM people_private.staff_projections WHERE session_id=(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start')),'consistent void batch changes only projection');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('staff_start2',public.cms_staff_presence_record(test.id('aru'),'STAFF-002','start','Synthetic reader',test.id('v2-staff-start2'),NULL,'Synthetic new shift'));
INSERT INTO test.results VALUES('stale_proposal',public.cms_staff_correction_propose(test.id('aru'),test.id('employee2'),(SELECT (v->>'session_id')::uuid FROM test.results WHERE k='staff_start2'),
 jsonb_build_array(jsonb_build_object('operation','change_time','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='staff_start2'),'occurred_at',clock_timestamp()-interval '1 minute')),
 'Synthetic stale proposal','Paper log',test.id('stale-proposal')));
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-002','temporary_exit','Synthetic reader',test.id('v2-staff-exit2'),NULL,NULL);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT test.reject($q$SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='stale_proposal'),true,true,'Synthetic',test.id('stale-review'))$q$,'Session changed','new scan invalidates a stale correction proposal');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-002','end','Synthetic reader',test.id('v2-staff-end2'),NULL,NULL);
INSERT INTO test.results VALUES('review_race',public.cms_staff_correction_propose(test.id('aru'),test.id('p2employee2'),NULL,
 '[{"operation":"append_manual","event_kind":"start","occurred_at":null}]','Synthetic concurrent approval','Actual source with unknown time',test.id('review-race')));
SELECT test.reject($q$SELECT public.cms_staff_correction_context(test.id('other'),NULL)$q$,'unavailable','correction history remains location-scoped');
RESET ROLE;
SELECT test.reject($q$UPDATE people_private.staff_corrections SET reason='replace'$q$,'Append-only','correction proposals are immutable');
SELECT test.reject($q$DELETE FROM people_private.staff_correction_reviews$q$,'Append-only','approval history cannot be erased');
SELECT 'ATTENDANCE CORRECTION CHECKS PASSED';
