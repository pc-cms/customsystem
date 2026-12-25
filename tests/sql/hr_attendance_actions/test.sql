-- Synthetic-only users and employees. Never execute this fixture in production.
INSERT INTO public.casinos(id,name,code) VALUES(test.id('hr-aru'),'Synthetic Arusha','ARU'),(test.id('hr-other'),'Synthetic Other','OTHER');
INSERT INTO people_private.flags(casino_id,reception_staff,disciplinary_cases) VALUES(test.id('hr-aru'),true,true),(test.id('hr-other'),true,true);
INSERT INTO people_private.staff_actual_sites(casino_id,enabled) VALUES(test.id('hr-aru'),true),(test.id('hr-other'),true);
INSERT INTO auth.users(id) SELECT test.id('hr-'||r) FROM unnest(ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr','reception','surveillance','disabled']) r;
INSERT INTO public.profiles(user_id,casino_id,display_name,disabled_at)
 SELECT id,test.id('hr-aru'),'Synthetic Operator',CASE WHEN id=test.id('hr-disabled') THEN now() END FROM auth.users;
INSERT INTO public.user_roles(user_id,role) SELECT test.id('hr-'||r),r::public.app_role FROM unnest(ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr','reception','surveillance']) r;
INSERT INTO public.user_roles(user_id,role) VALUES(test.id('hr-disabled'),'manager');
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
 SELECT test.id('employee-'||r),test.id('hr-aru'),'Synthetic '||r,'Office','IT',0 FROM unnest(ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr']) r;
CREATE TABLE test.results(key text PRIMARY KEY,value jsonb);
GRANT SELECT,INSERT,UPDATE ON test.results TO authenticated;
SET ROLE authenticated;
DO $$ DECLARE r text; saved jsonb; replay jsonb; changes jsonb:='[{"operation":"append_manual","event_kind":"start","occurred_at":"2001-12-24T23:50:00+03:00"},{"operation":"append_manual","event_kind":"end","occurred_at":"2001-12-25T00:10:00+03:00"}]'; BEGIN
 FOREACH r IN ARRAY ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr'] LOOP
  PERFORM set_config('request.jwt.claim.sub',test.id('hr-'||r)::text,true);
  PERFORM test.ok((public.cms_people_capabilities(test.id('hr-aru'))->>'staff_actual')::boolean,r||' can view the locally scoped staff desk');
  saved:=public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-'||r),NULL,changes,'Synthetic actual source','Synthetic source',test.id('save-'||r),NULL);
  replay:=public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-'||r),NULL,changes,'Synthetic actual source','Synthetic source',test.id('save-'||r),NULL);
  PERFORM test.ok(saved=replay AND saved->>'status'='saved',r||' saves once and retry returns the same result');
  INSERT INTO test.results VALUES(r,saved);
 END LOOP;
END $$;
SELECT set_config('request.jwt.claim.sub',test.id('hr-manager')::text,true);
SELECT test.denied($q$SELECT public.cms_staff_correction_context(test.id('hr-other'),NULL)$q$,'other casino is denied');
SELECT test.denied($q$SELECT public.cms_staff_correction_save(test.id('hr-other'),test.id('employee-manager'),NULL,'[]','Reason','Source',gen_random_uuid(),NULL)$q$,'cross-site save is denied');
SELECT test.denied($q$SELECT public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-manager'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager'),'[{"operation":"append_manual","event_kind":"end","occurred_at":"2001-12-25T01:00:00+03:00"}]','Synthetic','Synthetic',gen_random_uuid(),'stale')$q$,'stale event version is denied');
INSERT INTO test.results VALUES('illness',public.cms_staff_session_note(test.id('hr-aru'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager'),'work','illness','Synthetic confirmed early illness departure',NULL,test.id('illness-save')));
INSERT INTO test.results VALUES('visit',public.cms_staff_session_note(test.id('hr-aru'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager'),'visit',NULL,'Synthetic visit to HR',(SELECT (value->>'id')::uuid FROM test.results WHERE key='illness'),test.id('visit-save')));
SELECT test.ok((SELECT count(*)=1 FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('hr-aru'),'2001-12-01')) e WHERE e->>'employee_id'=test.id('employee-manager')::text AND e->>'status'='visit' AND (e->>'seconds')::numeric=0),'visit remains visible and contributes zero worked hours');
SELECT test.ok(jsonb_array_length(public.cms_staff_session_notes(test.id('hr-aru'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager')))=2,'visit and illness history retains both actors and reasons');
SELECT test.denied($q$SELECT public.cms_staff_session_note(test.id('hr-aru'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager'),'work',NULL,'Synthetic stale change',NULL,gen_random_uuid())$q$,'stale annotation version is denied');
INSERT INTO test.results VALUES('work-again',public.cms_staff_session_note(test.id('hr-aru'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager'),'work','authorised','Synthetic correction of purpose',(SELECT (value->>'id')::uuid FROM test.results WHERE key='visit'),test.id('work-again')));
SELECT test.ok((SELECT count(*)=1 FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('hr-aru'),'2001-12-01')) e WHERE e->>'employee_id'=test.id('employee-manager')::text AND e->>'status'='closed' AND (e->>'seconds')::numeric=1200),'restoring work preserves the original 20-minute interval across midnight');
WITH context AS (
 SELECT public.cms_staff_correction_context(test.id('hr-aru'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager')) c
), target AS (SELECT c,e FROM context CROSS JOIN LATERAL jsonb_array_elements(c->'events') e WHERE e->>'kind'='end')
INSERT INTO test.results
SELECT 'time-edit',public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-manager'),(SELECT (value->>'session_id')::uuid FROM test.results WHERE key='manager'),jsonb_build_array(jsonb_build_object('operation','change_time','target_event_id',e->>'event_id','occurred_at','2001-12-25T00:15:00+03:00')),'Synthetic verified time correction','Synthetic source',test.id('time-edit'),c->>'fingerprint') FROM target;
SELECT test.denied($q$SELECT public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-manager'),NULL,'[{"operation":"append_manual","event_kind":"start","occurred_at":"2999-01-01T00:00:00Z"}]','Synthetic future mark','Synthetic source',gen_random_uuid(),NULL)$q$,'future mark rejected atomically');
INSERT INTO test.results VALUES('sick-start',public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-manager'),NULL,'[{"operation":"append_manual","event_kind":"start","occurred_at":"2002-01-01T10:00:00+03:00"}]','Synthetic actual source','Synthetic source',test.id('sick-start'),NULL));
INSERT INTO test.results SELECT 'sick-end',public.cms_staff_departure_save(test.id('hr-aru'),test.id('employee-manager'),(value->>'session_id')::uuid,'2002-01-01T10:30:00+03:00','Synthetic reported illness','illness',public.cms_staff_correction_context(test.id('hr-aru'),(value->>'session_id')::uuid)->>'fingerprint',NULL,test.id('sick-end')) FROM test.results WHERE key='sick-start';
SELECT test.ok((SELECT count(*)=1 FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('hr-aru'),'2002-01-01')) e WHERE e->>'departure_reason'='illness' AND (e->>'seconds')::numeric=1800),'illness checkout and reason save atomically with actual hours preserved');
INSERT INTO test.results VALUES('observed-visit',public.cms_staff_visit_save(test.id('hr-aru'),test.id('employee-manager'),'Synthetic observed visit now',test.id('observed-visit')));
SELECT test.ok(public.cms_staff_visit_save(test.id('hr-aru'),test.id('employee-manager'),'Synthetic observed visit now',test.id('observed-visit'))=(SELECT value FROM test.results WHERE key='observed-visit'),'observed visit retry creates no duplicate');
SELECT test.ok((SELECT value->>'classification'='visit' FROM test.results WHERE key='observed-visit'),'new observed visit is classified on the same save');
SELECT set_config('request.jwt.claim.sub',test.id('hr-reception')::text,true);
SELECT test.denied($q$SELECT public.cms_staff_correction_save(test.id('hr-aru'),test.id('employee-manager'),NULL,'[]','Reason','Source',gen_random_uuid(),NULL)$q$,'reception cannot use direct save');
SELECT set_config('request.jwt.claim.sub',test.id('hr-disabled')::text,true);
SELECT test.denied($q$SELECT public.cms_staff_correction_context(test.id('hr-aru'),NULL)$q$,'disabled operator is denied');
RESET ROLE;
SELECT test.ok((SELECT count(*)=10 FROM people_private.staff_corrections),'one correction per role, no extra drafts from retries');
SELECT test.ok((SELECT count(*)=10 FROM people_private.staff_correction_reviews WHERE approved),'each direct save has its atomic audited decision');
SELECT test.ok((SELECT count(*)=16 FROM people_private.staff_manual_events),'exactly 14 synthetic facts survive rejected saves');
SELECT test.ok((SELECT count(*)=5 FROM people_private.staff_session_notes),'append-only annotation history retained');
SELECT test.denied($q$DELETE FROM people_private.staff_session_notes$q$,'annotation history cannot be deleted');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_staff_correction_save(uuid,uuid,uuid,jsonb,text,text,uuid,text)','EXECUTE'),'anonymous save denied');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.staff_session_notes','SELECT'),'private notes cannot be read directly');
SELECT test.ok((SELECT count(*)=84 AND bool_and(can_view AND day_horizon='all') FROM public.role_module_defaults),'all seven roles receive the scoped HR view baseline');

SELECT test.ok((SELECT bool_and(changes->0->>'old_occurred_at' IS NOT NULL AND changes->0->>'old_kind'='end') FROM people_private.staff_corrections WHERE reason='Synthetic verified time correction'),'time edit history includes old values');
SELECT test.ok((SELECT count(*)=7 FROM people_private.staff_manual_events WHERE kind='end' AND occurred_at='2001-12-25T00:10:00+03:00'),'original attendance records are preserved after editing the effective time');
