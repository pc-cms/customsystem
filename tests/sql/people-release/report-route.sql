-- Disposable people-release lab only. Load after cctv-workspace.sql.
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Lab only'; END IF; END $$;
CREATE TABLE public.management_people(id uuid PRIMARY KEY,kind text,is_active boolean);
CREATE TABLE public.management_slots(id uuid PRIMARY KEY,block text,casino_id uuid,person_id uuid);
CREATE TABLE public.management_rota(slot_id uuid,date date,shift text,city_casino_id uuid);
CREATE TABLE public.management_attendance(slot_id uuid,date date,value text);
BEGIN;
\ir drizzle/migrations/0091_report_route.sql
COMMIT;
BEGIN;
\ir drizzle/migrations/0091_report_route.sql
COMMIT;
BEGIN;
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.report_tasks),'no historical backfill');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.report_evidence','SELECT,INSERT,UPDATE,DELETE'),'evidence private');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_report_photo(uuid,uuid)','EXECUTE'),'no anonymous photo reads');
UPDATE people_private.cctv_sites SET enabled=true WHERE casino_id=test.id('aru');
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('test.stamp',true),'')::timestamptz,'2026-10-14 12:00+03'::timestamptz) $$;
SELECT people_private.register_report_matrix('LAB','synthetic','[{"code":"TEST","label":"Simulation","explanation":"Demo only"}]');
INSERT INTO people_private.report_rules VALUES(test.id('aru'),true,interval '1 hour',interval '2 hours','LAB',true);
INSERT INTO public.management_people VALUES(test.id('person'),'manager',true);
INSERT INTO public.management_slots VALUES(test.id('slot'),'casino',test.id('aru'),test.id('person')),(test.id('camera'),'cctv',NULL,NULL);
INSERT INTO public.management_rota VALUES(test.id('slot'),'2026-10-11','LABN',NULL),(test.id('camera'),'2026-10-11',NULL,test.id('aru'));
INSERT INTO public.shift_codes(casino_id,department,code,start_time,end_time) VALUES(test.id('aru'),'management','LABN','21:00','06:00');
INSERT INTO people_private.report_rota_users VALUES(test.id('aru'),test.id('person'),test.id('manager'));
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 01:00')=test.id('manager'),'overnight manager');
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 06:00') IS NULL,'exclusive shift boundary');
INSERT INTO public.management_attendance VALUES(test.id('slot'),'2026-10-11','A');
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 01:00') IS NULL,'absence drops assignment');
DELETE FROM public.management_attendance;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
 SELECT test.id('lab'||g),test.id('aru'),'Synthetic '||g,'Pit','Dealer',0 FROM generate_series(1,8) g;
CREATE FUNCTION test.payload(g int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT test.report_payload()||jsonb_build_object('people',jsonb_build_array(jsonb_build_object('id',test.id('lab'||g),'duty','Dealer')),
 'at',CASE WHEN g=6 THEN '2026-10-12T12:00' ELSE '2026-10-12T00:10' END,
 'catalog','LAB','code','TEST','image','/9j/AAECA//Z') $$;
CREATE FUNCTION test.task(g int) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
 SELECT id FROM people_private.report_tasks WHERE employee_id=test.id('lab'||g) $$;
CREATE FUNCTION test.report(g int) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
 SELECT incident_id FROM people_private.report_tasks WHERE employee_id=test.id('lab'||g) $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,false);
SELECT public.cms_report_submit(test.id('aru'),test.payload(g),test.id('report'||g)) FROM generate_series(1,7) g;
SELECT test.ok(public.cms_report_submit(test.id('aru'),test.payload(1),test.id('report1'))->>'id'=test.report(1)::text,'submit replay');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET test.stamp='2026-10-12 05:59+03';
SELECT test.ok(jsonb_array_length(public.cms_report_board(test.id('aru'),'manager')->'rows')=0,'hidden until close');
SET test.stamp='2026-10-12 06:00+03';
SELECT test.ok(jsonb_array_length(public.cms_report_board(test.id('aru'),'manager')->'rows')=6,'exactly once at close');
RESET test.stamp;
SELECT test.ok(length(public.cms_report_photo(test.id('aru'),test.report(1)))>0,'authorized photo');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,false);
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.report(1))$q$,'foreign user denied');
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('other'),test.report(1))$q$,'foreign photo denied');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.report(1))$q$,'reception photo denied');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,false);
SELECT test.denied($q$SELECT public.cms_report_step(test.id('aru'),test.task(1),1,'Make Action','{"action":"Suspend","reason":"Test"}',gen_random_uuid())$q$,'wrong owner');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
CREATE OR REPLACE FUNCTION pg_temp.action(g int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.cms_report_step(test.id('aru'),test.task(g),1,'Make Action',jsonb_build_object('action',
 (ARRAY['Verbal Warning','Request Written Explanation','Written Warning (Notification)','Schedule Hearing','Suspend'])[g],
 'reason','Synthetic grounds','spoken','2026-10-12 07:00'),test.id('choose'||g)) $$;
SELECT pg_temp.action(g) FROM generate_series(1,5) g;
SELECT test.ok((pg_temp.action(1)->>'version')::int=2,'manager replay');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_report_board(test.id('aru'),'hr')->'rows') a
 WHERE (a->>'unassigned')::boolean AND (a->>'late')::boolean AND a->>'boundary'='Operating day'),'missing manager escalates with deadline');
SELECT public.cms_report_step(test.id('aru'),test.task(6),1,'Assign',jsonb_build_object('manager',test.id('manager2'),'reason','Duty cover'),gen_random_uuid());
SELECT public.cms_report_step(test.id('aru'),test.task(g),2,'Review','{"reason":"Verify the facts"}',test.id('link'||g)) FROM generate_series(1,5) g;
SELECT public.cms_report_step(test.id('aru'),test.task(1),2,'Review','{"reason":"Verify the facts"}',test.id('link1'));
RESET ROLE;
SELECT test.ok((SELECT count(*)=5 FROM people_private.report_tasks t JOIN people_private.matters m ON t.matter_id=m.id WHERE m.state='queued'),'five independent links without verdict');
SELECT test.ok((SELECT count(*)=1 FROM people_private.report_reads),'photo read audited');
SELECT test.ok((SELECT count(*)=7 FROM people_private.report_tasks WHERE code='TEST' AND catalog='LAB'),'pinned edition');

SELECT test.ok((SELECT count(*)=5 FROM people_private.report_tasks WHERE stage='Case' OR stage='Suspension'),'HR workflow stages');
CREATE FUNCTION test.matter(g int) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
 SELECT matter_id FROM people_private.report_tasks WHERE id=test.task(g) $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT test.reject($q$SELECT public.cms_report_step(test.id('aru'),test.task(5),3,'Record suspension','{"reason":"Review","start":"2026-10-14 11:00","end":"2026-10-14 18:00"}',gen_random_uuid())$q$,'Private file','policy file gate');
INSERT INTO test.results SELECT 'authority',test.command(test.matter(5),'file_upload','{"category":"incident_evidence","filename":"synthetic.pdf","mime":"application/pdf","base64":"JVBERi0xLjcKc3ludGhldGlj"}');
SELECT public.cms_report_step(test.id('aru'),test.task(5),3,'Record suspension',jsonb_build_object('reason','Review','start','2026-10-14 11:00','end','2026-10-14 18:00','file',(SELECT v->>'file_id' FROM test.results WHERE k='authority')),gen_random_uuid());
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT test.denied($q$SELECT public.cms_report_step(test.id('aru'),test.task(5),4,'Make Action','{"action":"Schedule Hearing","reason":"Test"}',gen_random_uuid())$q$,'no premature next action');
SET test.stamp='2026-10-14 18:00+03';
SELECT public.cms_report_step(test.id('aru'),test.task(5),4,'Make Action','{"action":"Schedule Hearing","reason":"Next review"}',gen_random_uuid());
SELECT test.reject($q$SELECT public.cms_report_step(test.id('aru'),test.task(5),4,'Make Action','{"action":"Suspend","reason":"Test"}',gen_random_uuid())$q$,'Changed by','stale revision rejected');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT public.cms_report_step(test.id('aru'),test.task(5),5,'Review','{"reason":"Second review"}',gen_random_uuid());
RESET ROLE;
SELECT test.ok((SELECT count(*)=6 FROM people_private.report_events WHERE task=test.task(5)),'next action keeps suspension history');
SELECT test.ok((SELECT count(*)=1 FROM people_private.cases WHERE incident_id=test.report(5)),'next action reuses case');
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.matters WHERE id=test.matter(5) AND state<>'queued'),'no automatic sanction');
INSERT INTO auth.users VALUES(test.id('pitrole'));
INSERT INTO public.profiles(user_id,casino_id,display_name) VALUES(test.id('pitrole'),test.id('aru'),'Test pit');
INSERT INTO public.user_roles(user_id,role) VALUES(test.id('pitrole'),'pit');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('pitrole')::text,false);
SELECT test.ok(length(public.cms_report_photo(test.id('aru'),test.report(1)))>0,'pit evidence with ACL');
SELECT test.denied($q$SELECT public.cms_report_board(test.id('aru'),'hr')$q$,'pit cannot read HR');
RESET ROLE;

COMMIT;
-- Check enforcement with an allowed local role and an explicit ACL denial.
BEGIN;
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid)
RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
LANGUAGE sql AS $$ SELECT 'incidents'::text,false,false,'all'::public.day_horizon $$;
SET LOCAL ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.report(1))$q$,'pit without ACL denied');
ROLLBACK;
BEGIN;
INSERT INTO public.management_people VALUES(test.id('person2'),'manager',true);
INSERT INTO public.management_slots VALUES(test.id('slot2'),'casino',test.id('aru'),test.id('person2'));
INSERT INTO public.management_rota VALUES(test.id('slot2'),'2026-10-11','LABN',NULL);
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 00:10') IS NULL,'ambiguous duty escalates');
INSERT INTO public.shift_codes(casino_id,department,code,start_time,end_time) VALUES(test.id('aru'),'management','LABM','00:30','08:00');
UPDATE public.management_rota SET shift='LABM',date='2026-10-12' WHERE slot_id=test.id('slot2');
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 00:29')=test.id('manager'),'overnight before overlap');
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 00:30') IS NULL,'newer unmapped slot cannot inherit');
INSERT INTO people_private.report_rota_users VALUES(test.id('aru'),test.id('person2'),test.id('manager2'));
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 00:30')=test.id('manager2'),'newer mapped slot wins in legacy mode');
SELECT test.ok(people_private.report_duty(test.id('aru'),'2026-10-12 07:01')=test.id('manager2'),'business day does not split active duty');
ROLLBACK;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.ok(public.cms_report_context(test.id('aru'),test.matter(1))->>'code'='TEST','case shows pinned code');
SELECT test.reject($q$SELECT public.cms_case_open_v2(test.id('aru'),test.report(7),test.id('lab7'),test.id('manager'),test.id('hr'),gen_random_uuid())$q$,'HR Inbox','no legacy link bypass');
SELECT test.reject($q$SELECT public.cms_report_step(test.id('aru'),test.task(7),1,'Make Action','{"action":"Other","reason":"Test"}',gen_random_uuid())$q$,'check constraint','single permitted action only');
SELECT test.reject($q$SELECT public.cms_report_step(test.id('aru'),test.task(7),1,'Make Action','{"action":"Verbal Warning","reason":"Test"}',gen_random_uuid())$q$,'conversation','verbal requires date');
SELECT test.reject($q$SELECT public.cms_report_submit(test.id('aru'),test.payload(8)||'{"image":"YQ=="}',gen_random_uuid())$q$,'check constraint','non JPEG rolled back');
SELECT test.ok(test.task(8) IS NULL,'attachment failure leaves no dangling route');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_feed(test.id('aru'),'2026-10-11','2026-10-12')) v WHERE v->>'id'=test.report(7)::text AND v->>'state'='Inbox' AND v->>'canReview'='false'),'routed reports distinct from legacy queue');
ROLLBACK;
BEGIN;
INSERT INTO people_private.matter_referrals(matter_id,forum,reference,referred_at,actor_id)
 VALUES(test.matter(5),'CMA','Synthetic hold',people_private.clock_now(),test.id('hr'));
UPDATE people_private.report_tasks SET stage='Next Action' WHERE id=test.task(5);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.reject($q$SELECT public.cms_report_step(test.id('aru'),test.task(5),6,'Make Action','{"action":"Suspend","reason":"Test"}',gen_random_uuid())$q$,'referred matter','same matter hold blocks next action');
ROLLBACK;

BEGIN;
INSERT INTO public.shift_codes(casino_id,department,code,start_time,end_time)
 VALUES(test.id('aru'),'pit','LABR','21:00','04:30');
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
 VALUES(test.id('labplan'),test.id('aru'),test.id('lab8'),'2026-10-11','LABR',test.id('manager'));
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT public.cms_report_submit(test.id('aru'),jsonb_set(test.payload(8),'{people,0,plan}',to_jsonb('staff:'||test.id('labplan')::text)),gen_random_uuid());
RESET ROLE;
SELECT test.ok((SELECT plan_key='staff:'||test.id('labplan')::text FROM people_private.cctv_participants WHERE incident_id=test.report(8)),'stable selected 0076 plan key');
SELECT test.ok(EXISTS(SELECT FROM people_private.report_tasks WHERE id=test.task(8) AND boundary='Staff rota'
 AND release_at='2026-10-12 04:30+03'::timestamptz),'participant night rota takes precedence');
ROLLBACK;

BEGIN;
SELECT test.ok((SELECT count(*)=1 FROM public.incidents WHERE id=test.report(1) AND photo_url IS NULL),'one original, no direct photo URL');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.files','SELECT'),'no raw document URL table access');
SELECT test.ok((SELECT action IS NULL AND stage='Manager' FROM people_private.report_tasks WHERE id=test.task(6)),'late report remains open after assignment');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('pitrole')::text,true);
SELECT test.denied($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid())$q$,'pit photo access does not grant direct signed document download');
SELECT test.denied($q$SELECT public.cms_case_detail_v2(test.matter(1))$q$,'pit direct case ID denied');
SELECT test.denied($q$SELECT * FROM people_private.report_evidence$q$,'raw photo table denied');
SELECT test.denied($q$SELECT * FROM people_private.files$q$,'raw document table denied');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.denied($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid())$q$,'other site direct signed document ID denied');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.denied($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid())$q$,'report author cannot download signed reply');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid()) ? 'base64','HR signed document access');
ROLLBACK;
BEGIN;
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid)
RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
LANGUAGE sql AS $$ SELECT 'disciplinary_cases'::text,true,true,'all'::public.day_horizon $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(public.cms_report_board(test.id('aru'),'hr') IS NULL,'HR without incidents permission cannot see report inbox');
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.report(1))$q$,'HR without incidents permission denied direct photo');
ROLLBACK;

BEGIN;
INSERT INTO auth.users VALUES(test.id('shift_doc_lab'));
INSERT INTO public.profiles(user_id,casino_id,display_name) VALUES(test.id('shift_doc_lab'),test.id('aru'),'Simulated duty');
INSERT INTO public.user_roles(user_id,role) VALUES(test.id('shift_doc_lab'),'shift_manager');
INSERT INTO auth.users VALUES(test.id('third_mgr'));
INSERT INTO public.profiles(user_id,casino_id,display_name) VALUES(test.id('third_mgr'),test.id('aru'),'Test third');
INSERT INTO public.user_roles(user_id,role) VALUES(test.id('third_mgr'),'manager');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('shift_doc_lab')::text,true);
SELECT test.ok(length(public.cms_report_photo(test.id('aru'),test.report(1)))>0,'shift photo works');
SELECT test.denied($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid())$q$,'shift cannot open reply');
SELECT test.denied($q$SELECT public.cms_report_board(test.id('aru'),'manager')$q$,'shift cannot act as manager');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT test.ok(public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid()) ? 'base64','designated chair has case access');
SELECT set_config('request.jwt.claim.sub',test.id('third_mgr')::text,true);
SELECT test.ok(length(public.cms_report_photo(test.id('aru'),test.report(1)))>0,'third mgr sees report photo');
SELECT test.denied($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='explanation_file'),gen_random_uuid())$q$,'other manager cannot open reply');
ROLLBACK;
