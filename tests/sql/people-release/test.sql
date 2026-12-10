INSERT INTO public.casinos(id,name,code) VALUES(test.id('aru'),'Synthetic Arusha','SYN-ARU'),(test.id('other'),'Synthetic Other','SYN-OTHER');
INSERT INTO auth.users SELECT test.id(s) FROM unnest(ARRAY['reception','manager','manager2','hr','cctv','finance','foreign','admin']) s;
INSERT INTO public.profiles(user_id,casino_id,display_name) SELECT id,CASE WHEN id=test.id('foreign') THEN test.id('other') ELSE test.id('aru') END,'Synthetic Operator' FROM auth.users;
INSERT INTO public.user_roles(user_id,role) SELECT id,(CASE
 WHEN id=test.id('reception') THEN 'reception' WHEN id IN(test.id('manager'),test.id('manager2'),test.id('foreign')) THEN 'manager'
 WHEN id=test.id('hr') THEN 'hr' WHEN id=test.id('cctv') THEN 'surveillance' WHEN id=test.id('finance') THEN 'finance_manager' ELSE 'super_admin' END)::public.app_role FROM auth.users;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) VALUES
(test.id('employee'),test.id('aru'),'Synthetic Employee A','Floor','Receptionist',1234567),
(test.id('employee2'),test.id('aru'),'Synthetic Employee B','Pit','Dealer',999999),
(test.id('foreign_employee'),test.id('other'),'Synthetic Other','Floor','Receptionist',999999);
INSERT INTO public.incidents(id,casino_id,incident,employees,points,incident_date,incident_time) SELECT s."id"::uuid,s."casino_id"::uuid,s."incident"::text,s."employees"::text,s."points"::integer,CURRENT_DATE,time '09:00' FROM (VALUES(test.id('incident'),test.id('aru'),'Synthetic observed fact','unresolved source name',15),
(test.id('incident2'),test.id('aru'),'Synthetic fact 2','unresolved name',0),
(test.id('foreign_incident'),test.id('other'),'Synthetic other','name',0)) AS s(id,casino_id,incident,employees,points);
INSERT INTO public.players(id,casino_id,first_name,last_name) VALUES(test.id('guest-player'),test.id('aru'),'Synthetic','Guest');
INSERT INTO public.player_cards(id,rfid_uid,player_id,card_number) VALUES(test.id('guest_card'),'GUEST-ONLY',test.id('guest-player'),'999990001');
INSERT INTO people_private.flags(casino_id) VALUES(test.id('aru')),(test.id('other'));
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.ok(public.cms_people_capabilities(test.id('aru'))->>'presence'='false','flags default off');
SELECT test.denied($q$SELECT public.cms_staff_board(test.id('aru'))$q$,'flag blocks direct RPC');
SELECT test.denied($q$SELECT * FROM people_private.cases$q$,'direct private access denied');
RESET ROLE;
UPDATE people_private.flags SET reception_staff=true,disciplinary_cases=true WHERE casino_id=test.id('aru');
INSERT INTO public.shift_codes(id,casino_id,department,unit,code,start_time,end_time,is_working) SELECT s."id"::uuid,s."casino_id"::uuid,s."department"::text,s."unit"::text,s."code"::text,s."start_time"::time without time zone,s."end_time"::time without time zone,s."is_working"::boolean FROM (VALUES
(test.id('code_legacy'),test.id('aru'),'floor',NULL,'N','19:00','07:00',true),
(test.id('code_unit'),test.id('aru'),'floor','reception','N','20:00','08:00',true),
(test.id('offcode'),test.id('aru'),'pit','dealers','O',NULL,NULL,false)) AS s(id,casino_id,department,unit,code,start_time,end_time,is_working);
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) SELECT s."id"::uuid,s."casino_id"::uuid,s."employee_id"::uuid,s."date"::date,s."shift"::text,test.id('manager') FROM (VALUES(test.id('plan'),test.id('aru'),test.id('employee'),(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date,'N'),
(test.id('yesterday'),test.id('aru'),test.id('employee'),(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date-1,'N')) AS s(id,casino_id,employee_id,date,shift);
INSERT INTO public.pit_rota(id,casino_id,employee_id,date,shift,created_by) SELECT s."id"::uuid,s."casino_id"::uuid,s."employee_id"::uuid,s."date"::date,s."shift"::shift_type,test.id('manager') FROM (VALUES(test.id('offplan'),test.id('aru'),test.id('employee2'),(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date,'O')) AS s(id,casino_id,employee_id,date,shift);
SET ROLE authenticated;
SELECT test.ok(jsonb_array_length(public.cms_staff_board(test.id('aru'))->'plans')=2,'today and overnight yesterday visible; leave excluded');
SELECT test.ok((public.cms_staff_board(test.id('aru'))->'plans'->0->>'starts_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam'=
 ((now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date-1)+time '20:00','unit-specific EAT start overrides legacy');
SELECT test.ok(public.cms_staff_board(test.id('aru'))::text NOT LIKE '%1234567%','roster excludes salary');
SELECT test.denied($q$SELECT public.cms_staff_board(test.id('other'))$q$,'cross-location board denied');
SELECT test.denied($q$SELECT public.cms_staff_card_manage(test.id('aru'),test.id('employee'),'issue','STAFF-001','issue')$q$,'reception cannot issue cards');
SELECT test.denied($q$SELECT public.cms_case_inbox(test.id('aru'))$q$,'reception cannot access cases');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT public.cms_staff_card_manage(test.id('aru'),test.id('employee'),'issue','STAFF-001','Synthetic card issue');
SELECT test.denied($q$SELECT public.cms_staff_card_manage(test.id('aru'),test.id('employee2'),'issue','GUEST-ONLY','test')$q$,'guest UID cannot be enrolled as staff');
SELECT public.cms_staff_card_manage(test.id('aru'),test.id('employee2'),'issue','STAFF-002','Synthetic card issue');
SELECT test.denied($q$SELECT public.cms_staff_card_manage(test.id('aru'),test.id('foreign_employee'),'issue','X','test')$q$,'cross-location employee card denied');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'GUEST-ONLY','start','Synthetic reader',test.id('guest'),NULL,'test')$q$,'guest-only UID denied');
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('mismatch'),'pit:'||test.id('offplan'),NULL)$q$,'employee-plan mismatch denied');
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('no_reason'),NULL,NULL)$q$,'unplanned start requires reason');
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('start'),'staff:'||test.id('plan'),NULL);
SELECT test.ok((public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('start'),'staff:'||test.id('plan'),NULL)->>'replayed')::boolean,'same request replays without second event');
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','end','Synthetic reader',test.id('start'),'staff:'||test.id('plan'),NULL)$q$,'same key with different action denied');
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('double'),NULL,'test')$q$,'second start denied');
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','return','Synthetic reader',test.id('bad_return'),NULL,NULL)$q$,'return while inside denied');
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','temporary_exit','Synthetic reader',test.id('exit'),NULL,NULL);
SELECT test.ok(public.cms_staff_board(test.id('aru'))->'presence'->0->>'state'='away','temporary exit records away');
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','return','Synthetic reader',test.id('return'),NULL,NULL);
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','temporary_exit','Synthetic reader',test.id('exit2'),NULL,NULL);
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','return','Synthetic reader',test.id('return2'),NULL,NULL);
SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','end','Synthetic reader',test.id('end'),NULL,NULL);
SELECT test.ok(jsonb_array_length(public.cms_staff_board(test.id('aru'))->'presence')=0,'explicit end closes session');
RESET ROLE;
SELECT test.ok((SELECT count(*)=6 FROM people_private.presence_events),'replay produced exactly six events');
SELECT test.ok((SELECT bool_and(verification='unverified') FROM people_private.presence_events),'UID events never promoted to verified presence');
SELECT test.denied($q$UPDATE people_private.presence_events SET kind='end'$q$,'original events cannot be overwritten');
SELECT test.denied($q$DELETE FROM people_private.presence_events$q$,'original events cannot be deleted');

RESET ROLE;
INSERT INTO public.player_cards(id,rfid_uid,player_id,card_number) VALUES(test.id('late_guest_conflict'),'STAFF-001',test.id('guest-player'),'999990002');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('guest_conflict'),NULL,'test')$q$,'guest UID collision introduced later cannot create a staff event');
RESET ROLE;
DELETE FROM public.player_cards WHERE id=test.id('late_guest_conflict');

SELECT test.ok((SELECT bool_and(uid_digest NOT LIKE '%STAFF%') FROM people_private.cards),'raw UID not stored');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT public.cms_staff_card_manage(test.id('aru'),test.id('employee'),'revoke',NULL,'Synthetic lost card');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'STAFF-001','start','Synthetic reader',test.id('revoked'),NULL,'test')$q$,'lost/revoked card denied');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_board(test.id('aru'))$q$,'foreign manager has no network-wide bypass');
SELECT test.denied($q$SELECT public.cms_case_inbox(test.id('aru'))$q$,'foreign manager cannot read cases');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_case_inbox(test.id('aru'))$q$,'finance excluded from new cases');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,false);
SET ROLE authenticated;
SELECT public.cms_case_open(test.id('aru'),test.id('incident'),test.id('employee'),test.id('manager'),test.id('hr'),test.id('case_open'));
SELECT public.cms_case_open(test.id('aru'),test.id('incident'),test.id('employee'),test.id('manager'),test.id('hr'),test.id('case_open'));
SELECT test.denied($q$SELECT public.cms_case_inbox(test.id('aru'))$q$,'CCTV links source without HR inbox read');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM public.incidents WHERE id=test.id('incident')),'source incident not duplicated');
SELECT test.ok((SELECT count(*)=1 FROM people_private.cases),'case link idempotent');
UPDATE public.incidents SET incident='Later synthetic correction' WHERE id=test.id('incident');
SELECT test.ok((SELECT source_snapshot->>'incident'='Synthetic observed fact' FROM people_private.cases),'source snapshot preserved across incident edit');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,false);
SET ROLE authenticated;
SELECT test.ok(jsonb_array_length(public.cms_case_inbox(test.id('aru')))=0,'manager sees assigned cases only');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok(public.cms_case_inbox(test.id('aru'))->0->>'state'='queued','manager inbox queue uses alleged fact');
SELECT public.cms_case_record((public.cms_case_inbox(test.id('aru'))->0->>'id')::uuid,'begin_review','Synthetic review starts',1,test.id('review'));
SELECT test.denied($q$SELECT public.cms_case_record((public.cms_case_inbox(test.id('aru'))->0->>'id')::uuid,'verify_facts','facts',1,test.id('stale'))$q$,'stale case version denied');
SELECT public.cms_case_record((public.cms_case_inbox(test.id('aru'))->0->>'id')::uuid,'verify_facts','Only observed facts checked; misconduct not decided',2,test.id('verify'));
SELECT public.cms_matter_refer(test.id('aru'),test.id('incident'),test.id('employee'),'Synthetic CMA reference');
SELECT test.denied($q$SELECT public.cms_case_record((public.cms_case_inbox(test.id('aru'))->0->>'id')::uuid,'begin_review','continue',3,test.id('blocked'))$q$,'CMA referral blocks continuation');
SELECT public.cms_case_record((public.cms_case_inbox(test.id('aru'))->0->>'id')::uuid,'archive_note','File received for historical retention only',3,test.id('archive'));
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT public.cms_matter_refer(test.id('aru'),test.id('incident2'),test.id('employee'),'Synthetic court reference before case');
SELECT test.denied($q$SELECT public.cms_case_open(test.id('aru'),test.id('incident2'),test.id('employee'),test.id('manager'),test.id('hr'),test.id('preblocked'))$q$,'referral blocks commencement');
RESET ROLE;
SELECT test.denied($q$DELETE FROM people_private.case_events$q$,'case history append only');
SELECT test.ok(NOT EXISTS(SELECT 1 FROM pg_proc WHERE proname IN('cms_case_decide','cms_warning_issue')),'first slice exposes no automatic decision or warning');
SELECT test.ok((SELECT count(*)=3 FROM public.incidents),'source episode count unchanged');
SELECT 'ALL SQL CHECKS PASSED' AS result;

-- Additional defense-in-depth and unknown-plan cases.
SELECT set_config('request.jwt.claim.sub','',false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_board(test.id('aru'))$q$,'missing authenticated subject denied');
RESET ROLE;
UPDATE public.profiles SET disabled_at=clock_timestamp() WHERE user_id=test.id('reception');
INSERT INTO public.user_casino_access(user_id,casino_id,granted_by) VALUES(test.id('reception'),test.id('aru'),test.id('manager'));
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_board(test.id('aru'))$q$,'disabled operator denied even with explicit location membership');
RESET ROLE;
UPDATE public.profiles SET disabled_at=NULL WHERE user_id=test.id('reception');
UPDATE public.pit_rota SET shift='D' WHERE id=test.id('offplan');
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_board(test.id('aru'))->'plans') p WHERE p->>'shift_code'='D' AND p->>'starts_at' IS NULL AND p->>'ends_at' IS NULL),'unknown plan never invents times');
RESET ROLE;
SET ROLE anon;
SELECT test.denied($q$SELECT public.cms_people_capabilities(test.id('aru'))$q$,'anonymous cannot invoke public capability RPC');
SELECT test.denied($q$SELECT public.cms_staff_presence_record(test.id('aru'),'X','start','test',test.id('anon'),NULL,'test')$q$,'anonymous cannot invoke presence writer');
RESET ROLE;
SELECT test.ok((SELECT bool_and(relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='people_private' AND relkind='r'),'all private tables have RLS defense in depth');
SELECT test.ok(NOT EXISTS(SELECT 1 FROM information_schema.role_table_grants WHERE table_schema='people_private' AND grantee IN ('authenticated','anon')),'no direct table grants to client roles');
