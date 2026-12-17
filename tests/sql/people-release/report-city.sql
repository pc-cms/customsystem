-- Disposable database only. No production reader or fixture command.
DO $$ BEGIN IF to_regprocedure('test.task(integer)') IS NULL THEN RAISE EXCEPTION 'lab only'; END IF; END $$;
CREATE OR REPLACE FUNCTION public.business_date_of(_ts timestamptz) RETURNS date LANGUAGE sql AS $$
 SELECT ((_ts AT TIME ZONE 'Africa/Dar_es_Salaam')-interval '7 hours 1 second')::date
$$;
BEGIN;
ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT ON storage.objects,public.incidents TO authenticated;
GRANT INSERT ON storage.objects TO authenticated;
-- Original SELECT policies are loaded from the two repository migrations by run.cjs.
-- The reduced fixture uses text instead of the full CMS role enum.
CREATE OR REPLACE FUNCTION public.has_role(actor uuid, wanted text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.user_roles WHERE user_id=actor AND role::text=wanted)
$$;
CREATE OR REPLACE FUNCTION storage.foldername(k text) RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array(k,'/') $$;
GRANT SELECT ON public.profiles TO authenticated;
CREATE POLICY lab_self_profile ON public.profiles FOR SELECT TO authenticated USING (user_id=auth.uid());
-- Keep the capability distinct from the title in this isolated fixture.
INSERT INTO auth.users SELECT test.id(v) FROM unnest(ARRAY['finance_no_cap','finance_no_module','finance_no_storage','foreign_finance']) v;
INSERT INTO public.profiles(user_id,casino_id,display_name)
 SELECT test.id(v),test.id(CASE WHEN v='foreign_finance' THEN 'other' ELSE 'aru' END),'QA'
 FROM unnest(ARRAY['finance_no_cap','finance_no_module','finance_no_storage','foreign_finance']) v;
INSERT INTO public.user_roles(user_id,role) VALUES (test.id('finance_no_cap'),'finance_manager'),
 (test.id('finance_no_module'),'finance_manager'),(test.id('finance_no_storage'),'cashier'),(test.id('foreign_finance'),'finance_manager');
CREATE FUNCTION public.can_finance(actor uuid) RETURNS boolean LANGUAGE SQL STABLE AS $$
 SELECT actor IN (test.id('finance'),test.id('finance_no_module'),test.id('finance_no_storage'),test.id('foreign_finance'))
$$;
-- @prior-incident-policies
INSERT INTO auth.users SELECT test.id(v) FROM unnest(ARRAY['foreign_hr','foreign_pit','pit_no_acl','shift_manager']) v;
INSERT INTO public.profiles(user_id,casino_id,display_name)
 SELECT test.id(v),test.id(CASE WHEN v LIKE 'foreign%' THEN 'other' ELSE 'aru' END),'QA'
 FROM unnest(ARRAY['foreign_hr','foreign_pit','pit_no_acl','shift_manager']) v;
INSERT INTO public.user_roles(user_id,role) VALUES (test.id('foreign_hr'),'hr'),(test.id('foreign_pit'),'pit'),
 (test.id('pit_no_acl'),'pit'),(test.id('shift_manager'),'shift_manager');
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid) RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
LANGUAGE sql AS $$ SELECT k,p_user_id NOT IN (test.id('pit_no_acl'),test.id('finance_no_module')),true,'all'::public.day_horizon FROM unnest(ARRAY['staff_master','disciplinary_cases','incidents','staff_presence']) k $$;
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
 SELECT test.id(path),test.id('other'),'Other site','2026-12-14','23:01','2026-12-14 20:00+00',path,'2026-12-14'
 FROM unnest(ARRAY['2026-12-14/other.jpg',test.id('other')::text||'/branch.jpg']) path;
INSERT INTO storage.objects(name,bucket_id) VALUES('2026-12-14/other.jpg','incident-photos'),(test.id('other')::text||'/branch.jpg','incident-photos'),(test.id('other')::text||'/pending.jpg','incident-photos');
INSERT INTO storage.objects(name,bucket_id) VALUES('2026-11-15/1.jpg','incident-photos'),('2026-11-16/1.jpg','incident-photos');
INSERT INTO public.incidents_audit(incident_id,casino_id,changes)
 SELECT (SELECT id FROM public.incidents WHERE casino_id=test.id(CASE WHEN k=5 THEN 'aru' ELSE 'other' END) ORDER BY id LIMIT 1),test.id(CASE WHEN k=5 THEN 'aru' ELSE 'other' END),
 jsonb_build_object('photo_url',jsonb_build_object('old','https://example.test/storage/v1/object/public/incident-photos/2026-11-1'||k||'/1.jpg','new',null))
 FROM generate_series(5,6) k;
COMMIT;
-- Preserve the actual upload policy. A date-only key can be created by a
-- super admin. A normal manager must upload to their own site folder.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.denied($q$INSERT INTO storage.objects(name,bucket_id,owner_id) VALUES('2026-12-14/7000000000000.jpg','incident-photos',auth.uid()::text)$q$,'original INSERT rejects bare date for manager');
INSERT INTO storage.objects(name,bucket_id,owner_id)
 VALUES(test.id('other')::text||'/7000000000000.jpg','incident-photos',auth.uid()::text);
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name=test.id('other')::text||'/7000000000000.jpg'),'other site folder manager preview before SQL');
ROLLBACK;
-- Reproduce the shared date-only upload before the journal row exists.
-- This is a release gate, not a request to grant access to orphaned keys.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,true);
INSERT INTO storage.objects(name,bucket_id,owner_id)
VALUES('2026-12-14/8888888888888.jpg','incident-photos',auth.uid()::text);
COMMIT;
CREATE FUNCTION test.other_photo_matrix() RETURNS text[] LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE actor text; result text[]:='{}';
BEGIN
 FOREACH actor IN ARRAY ARRAY['finance','foreign_finance','finance_no_cap','finance_no_module','finance_no_storage','foreign','foreign_hr','foreign_pit','manager','hr','cctv','shift_manager','pitrole','reception'] LOOP
   PERFORM set_config('request.jwt.claim.sub',test.id(actor)::text,true);
   result:=result||ARRAY(SELECT actor||'/'||name FROM storage.objects WHERE bucket_id='incident-photos'
     AND name IN ('2026-12-14/other.jpg',test.id('other')::text||'/branch.jpg',test.id('other')::text||'/pending.jpg') ORDER BY name);
 END LOOP;
 RETURN result;
END $$;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,true);
CREATE TEMP TABLE preview_before AS
 SELECT EXISTS(SELECT FROM storage.objects WHERE bucket_id='incident-photos' AND name='2026-12-14/8888888888888.jpg') AS allowed;
SELECT test.ok((SELECT allowed FROM preview_before),'prior rule permits date-only pre-save preview');
CREATE TEMP TABLE before_access AS SELECT test.other_photo_matrix() AS matrix;
SELECT test.ok((SELECT cardinality(matrix)>0 AND 'foreign/2026-12-14/other.jpg'=ANY(matrix)
  AND ('foreign_hr/'||test.id('other')::text||'/branch.jpg')=ANY(matrix)
  AND ('foreign_hr/'||test.id('other')::text||'/pending.jpg')=ANY(matrix)
  AND NOT 'foreign_pit/2026-12-14/other.jpg'=ANY(matrix) FROM before_access),'non-empty baseline with branch allow and denial');
COMMIT;
BEGIN;
-- Compare old permissions and policies before prepare, during enforcement and after undo.
INSERT INTO storage.objects(name,bucket_id)
 SELECT 'qa/'||n||'.jpg','incident-photos' FROM generate_series(1,4) n;
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
 SELECT test.id('gate-'||n),test.id('aru'),'Scope check','2026-12-01','06:45','2026-12-01 03:45+00',
 'qa/'||n||'.jpg',(ARRAY[DATE '2026-11-30',DATE '2026-12-01',DATE '2026-12-31',DATE '2027-01-01'])[n]
 FROM generate_series(1,4) n;
CREATE TEMP VIEW original_acl AS SELECT md5(string_agg(row_to_json(p)::text,'|' ORDER BY policyname)) AS signature
 FROM pg_catalog.pg_policies p WHERE schemaname='storage' AND tablename='objects';
CREATE TEMP TABLE saved_acl AS SELECT * FROM original_acl;
CREATE TEMP VIEW original_rows AS SELECT md5(string_agg(item,'|' ORDER BY item)) AS signature FROM (
 SELECT row_to_json(i)::text item FROM public.incidents i UNION ALL SELECT row_to_json(a)::text FROM public.incidents_audit a
 UNION ALL SELECT row_to_json(o)::text FROM storage.objects o UNION ALL SELECT row_to_json(t)::text FROM people_private.report_tasks t
 UNION ALL SELECT row_to_json(m)::text FROM people_private.matters m) u;
CREATE TEMP TABLE saved_rows AS SELECT * FROM original_rows;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,false);
CREATE TEMP TABLE prior_keys AS SELECT array_agg(name ORDER BY name) visible FROM storage.objects WHERE name LIKE 'qa/%';
RESET ROLE;
\ir drizzle/migrations/0093_city_report_inbox.sql
SELECT test.ok((SELECT a.signature=b.signature FROM original_acl a,saved_acl b),'prepare leaves all Storage policies identical');
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.aru_photo_bindings) AND NOT EXISTS(SELECT FROM people_private.aru_photo_cutover)
 AND NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='aru_photo_binding'),'prepare has no bindings, cutover or incident trigger');
SELECT test.ok(NOT has_function_privilege('authenticated','people_private.set_aru_photo_guard(uuid,boolean)','EXECUTE')
 AND NOT has_function_privilege('anon','people_private.set_aru_photo_guard(uuid,boolean)','EXECUTE')
 AND NOT has_function_privilege('authenticated','people_private.aru_photo_scope(text,uuid,text,timestamptz)','EXECUTE'),'no UI grant during preparation');
-- A database role with EXECUTE only must have no delegated authority.
CREATE ROLE qa_no_storage_owner NOLOGIN;
GRANT USAGE ON SCHEMA test,people_private,storage TO qa_no_storage_owner;
GRANT EXECUTE ON FUNCTION people_private.set_aru_photo_guard(uuid,boolean) TO qa_no_storage_owner;
SET LOCAL ROLE qa_no_storage_owner;
SELECT test.reject($q$SELECT people_private.set_aru_photo_guard(test.id('aru'),true)$q$,'Storage policy owner required','non-owner blocked before activation');
RESET ROLE;
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.aru_photo_cutover),'no partial activation');
SELECT test.reject($q$SELECT people_private.set_aru_photo_guard(test.id('other'),true)$q$,'Expected Arusha','wrong site activation rejected');
SELECT test.reject($q$UPDATE people_private.report_rules SET shared_city=true,manager_window=NULL,hr_window=NULL WHERE casino_id=test.id('aru')$q$,'photo protection first','no routing without protection');
SET LOCAL ROLE authenticated;
SELECT test.ok((SELECT matrix=test.other_photo_matrix() FROM before_access),'other site baseline after prepare');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok((SELECT visible=ARRAY(SELECT name FROM storage.objects WHERE name LIKE 'qa/%' ORDER BY name) AND cardinality(visible)=4 FROM prior_keys),'prior access unchanged until activation');
SELECT test.denied($q$SELECT people_private.set_aru_photo_guard(test.id('aru'),true)$q$,'client cannot activate');
RESET ROLE;
SELECT people_private.set_aru_photo_guard(test.id('aru'),true);
SELECT people_private.set_aru_photo_guard(test.id('aru'),true);
SELECT test.ok((SELECT count(*)=2 AND bool_and(object_key IN ('qa/2.jpg','qa/3.jpg')) FROM people_private.aru_photo_bindings),'December only, no former or unlinked pins');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok(ARRAY(SELECT name FROM storage.objects WHERE name LIKE 'qa/%' ORDER BY name)=ARRAY['qa/1.jpg','qa/4.jpg'],'December protects Arusha only and leaves other months unchanged');
RESET ROLE;
UPDATE people_private.report_rules SET shared_city=true,manager_window=NULL,hr_window=NULL WHERE casino_id=test.id('aru');
SET LOCAL ROLE qa_no_storage_owner;
SELECT test.reject($q$SELECT people_private.set_aru_photo_guard(test.id('aru'),false)$q$,'Storage policy owner required','non-owner cannot weaken protection');
RESET ROLE;
SELECT people_private.set_aru_photo_guard(test.id('aru'),false);
SELECT people_private.set_aru_photo_guard(test.id('aru'),false);
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.report_rules WHERE enabled AND shared_city) AND NOT EXISTS(SELECT FROM people_private.aru_photo_cutover WHERE active),'rollback stops city inbox and storage together');
SELECT test.ok((SELECT a.signature=b.signature FROM original_acl a,saved_acl b) AND
 (SELECT a.signature=b.signature FROM original_rows a,saved_rows b) AND NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='aru_photo_binding'),'reverted policies, unchanged sources, files, tasks and matters');
SET LOCAL ROLE authenticated;
SELECT test.ok((SELECT matrix=test.other_photo_matrix() FROM before_access),'foreign matrix unchanged after rollback');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok((SELECT visible=ARRAY(SELECT name FROM storage.objects WHERE name LIKE 'qa/%' ORDER BY name) FROM prior_keys),'rollback restores previous visibility');
RESET ROLE;
ROLLBACK;
BEGIN;
\ir drizzle/migrations/0093_city_report_inbox.sql
COMMIT;
BEGIN;
\ir drizzle/migrations/0093_city_report_inbox.sql
COMMIT;
BEGIN;
SELECT people_private.set_aru_photo_guard(test.id('aru'),true);
COMMIT;
BEGIN;
INSERT INTO storage.objects(name,bucket_id,owner_id)
VALUES('2026-12-14/9999999999998.jpg','incident-photos',test.id('reception')::text);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.denied($q$INSERT INTO storage.objects(name,bucket_id,owner_id) VALUES('2026-12-14/7000000000000.jpg','incident-photos',auth.uid()::text)$q$,'INSERT still rejects bare date for manager');
INSERT INTO storage.objects(name,bucket_id,owner_id)
 VALUES(test.id('other')::text||'/7000000000000.jpg','incident-photos',auth.uid()::text);
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name=test.id('other')::text||'/7000000000000.jpg'),'other site folder manager preview after SQL');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,true);
INSERT INTO storage.objects(name,bucket_id,owner_id)
VALUES('2026-12-14/9999999999999.jpg','incident-photos',auth.uid()::text);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-11-15/1.jpg'),'audit only is not a live ARU read grant');
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-11-16/1.jpg'),'other site historical link preserves prior decision');
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/8888888888888.jpg'),'old orphan stays quarantined even to owner');
CREATE TEMP TABLE preview_after AS
 SELECT EXISTS(SELECT FROM storage.objects WHERE bucket_id='incident-photos' AND name='2026-12-14/9999999999999.jpg') AS allowed;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/9999999999999.jpg'),'pending image denied to another uploader');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/9999999999998.jpg'),'not an uploader role');

SELECT test.ok((SELECT matrix=test.other_photo_matrix() FROM before_access),'unchanged other casino access across roles and two key formats');
RESET ROLE;
SELECT test.reject($q$INSERT INTO people_private.report_rules(casino_id,enabled,shared_city,manager_window,hr_window) VALUES(test.id('other'),true,true,NULL,NULL)$q$,'restricted to Arusha','no other location can opt into city mode');
UPDATE people_private.report_rules SET shared_city=true,manager_window=NULL,hr_window=NULL WHERE casino_id=test.id('aru');
COMMIT;
BEGIN;
SELECT test.ok(people_private.report_business_end(NULL,'2026-12-17 07:00:00+03')='2026-12-17 07:00:01+03','07:00 belongs to prior business day');
SELECT test.ok(people_private.report_business_end(NULL,'2026-12-17 07:00:01+03')='2026-12-18 07:00:01+03','new business day');
SELECT test.ok(people_private.report_business_end('2026-12-31','2027-01-02 01:00+03')='2027-01-01 07:00:01+03','respect source day across year end');
INSERT INTO storage.objects(name,bucket_id) VALUES('2026-12-14/123.jpg','incident-photos'),('2026-12-14/404.jpg','incident-photos');
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
SELECT test.id('historical-'||g),test.id('aru'),'Lab journal','2026-12-14','23:01',
CASE WHEN g<=289 THEN '2026-12-14 20:00+00'::timestamptz ELSE '2026-12-16 12:00+00'::timestamptz END,
CASE WHEN g=292 THEN 'https://example.test/storage/v1/object/public/incident-photos/2026-12-14/123.jpg' END,CASE WHEN g<=273 THEN DATE '2026-11-30' ELSE DATE '2026-12-14' END
FROM generate_series(1,292) g;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
CREATE POLICY lab_visible ON public.incidents FOR SELECT TO authenticated USING (id<>test.id('invisible'));
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,true);
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'existing finance reader retains photo');
SELECT test.ok(cardinality(public.cms_report_archive_extras(test.id('aru')))=0,'finance does not inherit HR archive');
SELECT set_config('request.jwt.claim.sub',test.id('finance_no_cap')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'title alone insufficient');
SELECT set_config('request.jwt.claim.sub',test.id('finance_no_module')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'finance without module permission denied');
SELECT set_config('request.jwt.claim.sub',test.id('finance_no_storage')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'finance capability cannot grant storage');
SELECT set_config('request.jwt.claim.sub',test.id('foreign_finance')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'finance from another casino denied');
RESET ROLE;
DROP POLICY lab_visible ON public.incidents;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'finance without source row denied');
RESET ROLE;
CREATE POLICY lab_visible ON public.incidents FOR SELECT TO authenticated USING (id<>test.id('invisible'));
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok((SELECT count(*)=19 FROM unnest(public.cms_report_archive_extras(test.id('aru'))) x
 WHERE x IN (SELECT test.id('historical-'||g) FROM generate_series(1,292) g)),'only 19 December reports, no earlier history');
SELECT test.ok(public.cms_report_archive_extras(test.id('aru'))=public.cms_report_archive_extras(test.id('aru')),'stable archive order');
SELECT test.ok((SELECT count(*)=1 FROM storage.objects WHERE bucket_id='incident-photos'),'HR allowed linked file only');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name IN ('2026-12-14/123.jpg','2026-12-14/404.jpg')),'other casino cannot read legacy file');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name IN ('2026-12-14/123.jpg','2026-12-14/404.jpg')),'reception cannot read legacy file');
SELECT test.ok(cardinality(public.cms_report_archive_extras(test.id('aru')))=0,'no archive for reception');
SELECT set_config('request.jwt.claim.sub',test.id('pitrole')::text,true);
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'pit with explicit report access');
SELECT set_config('request.jwt.claim.sub',test.id('pit_no_acl')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'Pit without permission denied');
SELECT set_config('request.jwt.claim.sub',test.id('pitrole')::text,true);
RESET ROLE;
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid) RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
LANGUAGE sql AS $$ SELECT 'incidents'::text,true,false,'today'::public.day_horizon $$;
SET LOCAL ROLE authenticated;
SET LOCAL test.stamp='2026-12-14 21:00+03';
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'today-only pit can see current source');
SET LOCAL test.stamp='2026-12-15 07:00:01+03';
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/123.jpg'),'today-only pit has no archive');
RESET ROLE;
SET LOCAL test.stamp='2026-12-14 21:00+03';
DROP POLICY lab_visible ON public.incidents;
SET LOCAL ROLE authenticated;
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name IN ('2026-12-14/123.jpg','2026-12-14/404.jpg')),'denied report also denies its photo');
ROLLBACK;

BEGIN;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) VALUES(test.id('lab9'),test.id('aru'),'Demo test','Pit','Dealer',0);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SET LOCAL test.stamp='2026-10-14 06:59:00+03';
SELECT public.cms_report_submit(test.id('aru'),test.payload(9)||'{"manager_label":"Demo manager","manager":"invalid"}',test.id('city-req'));
SELECT public.cms_report_submit(test.id('aru'),test.payload(9)||'{"manager_label":"Demo manager","manager":"invalid"}',test.id('city-req'));
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM people_private.report_tasks WHERE employee_id=test.id('lab9') AND manager_id IS NULL AND due_at='2026-10-14 07:00:01+03' AND release_at='2026-10-14 06:59:00+03'),'immediate once, no automatic assignment');
SELECT test.ok((SELECT manager='Demo manager' FROM public.incidents WHERE id=test.report(9)),'display name is preserved');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_report_board(test.id('aru'),'manager')->'rows') j WHERE j->>'id'=test.task(9)::text AND NOT (j->>'late')::boolean),'another manager sees it immediately');
SET LOCAL test.stamp='2026-10-14 07:00:01+03';
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_report_board(test.id('aru'),'manager')->'rows') j WHERE j->>'id'=test.task(9)::text AND (j->>'late')::boolean),'carried over at day boundary');
SELECT public.cms_report_step(test.id('aru'),test.task(9),1,'Make Action','{"action":"Schedule Hearing","reason":"test review"}',test.id('city-act'));
RESET ROLE;
SELECT test.ok((SELECT stage='HR' AND manager_id=test.id('manager2') AND due_at IS NULL FROM people_private.report_tasks WHERE id=test.task(9)),'actual reviewer, HR has no deadline');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SET LOCAL test.stamp='2027-01-01 07:00+03';
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_report_board(test.id('aru'),'hr')->'rows') j WHERE j->>'id'=test.task(9)::text AND NOT (j->>'late')::boolean AND j->>'due' IS NULL),'HR never overdue');
ROLLBACK;


-- Independent pending city report for the concurrent reviewer test.
BEGIN;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) VALUES(test.id('lab9'),test.id('aru'),'Demo test','Pit','Dealer',0);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SET LOCAL test.stamp='2026-10-14 06:59:00+03';
SELECT public.cms_report_submit(test.id('aru'),test.payload(9)||'{"manager_label":"Demo manager","manager":"invalid"}',test.id('city-req'));
SELECT public.cms_report_submit(test.id('aru'),test.payload(9)||'{"manager_label":"Demo manager","manager":"invalid"}',test.id('city-req'));
RESET ROLE;
COMMIT;

BEGIN;
INSERT INTO auth.users VALUES(test.id('third_mgr'));
INSERT INTO public.profiles(user_id,casino_id,display_name) VALUES(test.id('third_mgr'),test.id('aru'),'Test third');
INSERT INTO public.user_roles(user_id,role) VALUES(test.id('third_mgr'),'manager');
UPDATE people_private.report_tasks SET stage='Next Action' WHERE id=test.task(5);
SET LOCAL ROLE authenticated;
SET LOCAL test.stamp='2026-10-16 08:00+03';
SELECT set_config('request.jwt.claim.sub',test.id('third_mgr')::text,true);
SELECT public.cms_report_step(test.id('aru'),test.task(5),6,'Make Action','{"action":"Schedule Hearing","reason":"Follow-up review"}',gen_random_uuid());
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_report_board(test.id('aru'),'manager')->'rows') j WHERE j->>'id'=test.task(5)::text AND j->>'matter' IS NULL AND j->'history'='[]'::jsonb),'next reviewer cannot inspect original case history');
SELECT test.denied($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='authority'),gen_random_uuid())$q$,'new reviewer cannot download prior case evidence');
RESET ROLE;
SELECT test.ok((SELECT manager_id=test.id('manager') FROM people_private.matters WHERE id=test.matter(5)),'shared follow-up does not transfer ownership');
ROLLBACK;

-- Two sites can use the same basename. A detached Arusha object never
-- becomes eligible for the old permissive route when a link is reassigned.
BEGIN;
INSERT INTO storage.objects(name,bucket_id) VALUES
 ('2026-12-10/101.jpg','incident-photos'), ('2026-12-11/101.jpg','incident-photos');
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
SELECT test.id('pin'||g),test.id(CASE WHEN g=0 THEN 'aru' ELSE 'other' END),'Synthetic',
 '2026-12-10','20:00','2026-12-10 17:00+00','2026-12-1'||g||'/101.jpg','2026-12-10' FROM generate_series(0,1) g;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok((SELECT array_agg(name)=ARRAY['2026-12-11/101.jpg'] FROM storage.objects WHERE name LIKE '%/101.jpg'),'same basename sees only other site exact path');
RESET ROLE;
UPDATE public.incidents SET photo_url=NULL WHERE id=test.id('pin0');
UPDATE public.incidents SET photo_url='2026-12-10/101.jpg' WHERE id=test.id('pin1');
SET LOCAL ROLE authenticated;
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-10/101.jpg'),'no foreign fallback after unlink');
RESET ROLE;
UPDATE public.incidents SET photo_url=NULL WHERE id=test.id('pin1');
UPDATE public.incidents SET photo_url='2026-12-10/101.jpg' WHERE id=test.id('pin0');
UPDATE storage.objects SET id=gen_random_uuid() WHERE name='2026-12-10/101.jpg';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name='2026-12-10/101.jpg'),'replaced storage UUID denied');
ROLLBACK;

BEGIN;
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
 VALUES(test.id('late-binding'),test.id('other'),'Synthetic','2026-12-14','20:00','2026-12-14 17:00+00',
 'https://example.test/storage/v1/object/public/incident-photos/2026-12-14/9999999999999.jpg','2026-12-14');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE bucket_id='incident-photos' AND name='2026-12-14/9999999999999.jpg'),'prior signed route restored once foreign journal save commits');
ROLLBACK;

-- Commit an isolated archive for the browser. Never apply to a live project.
BEGIN;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
CREATE POLICY lab_archive_visible ON public.incidents FOR SELECT TO authenticated
 USING (casino_id=(SELECT casino_id FROM public.profiles WHERE user_id=auth.uid())
        AND NOT public.has_role(auth.uid(),'reception') AND auth.uid()<>test.id('pit_no_acl'));
INSERT INTO storage.objects(name,bucket_id) SELECT path,'incident-photos' FROM unnest(ARRAY[
 '2026-12-13/archive.png','2026-12-14/archive.png','2026-12-14/ambiguous.png','2026-12-14/orphan.png',test.id('other')::text||'/conflict.png']) path;
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date,outcome)
SELECT test.id('other-collision'),test.id('other'),'Location two','2026-12-13','18:01',
'2026-12-13 15:00+00','https://example.test/storage/v1/object/public/incident-photos/2026-12-13/archive.png','2026-12-13',NULL;
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date,outcome)
SELECT test.id('past-'||g),test.id('aru'),'Archive '||g,'2026-12-14','23:01',
 CASE WHEN g<=289 THEN '2026-12-14 20:00+00'::timestamptz ELSE '2026-12-16 12:00+00'::timestamptz END,
 CASE WHEN g=292 THEN 'https://example.test/storage/v1/object/public/incident-photos/2026-12-14/archive.png' END,
 CASE WHEN g<=273 THEN DATE '2026-11-30' ELSE DATE '2026-12-14' END,CASE WHEN g>289 THEN 'Outcome retained' END FROM generate_series(1,292) g;
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
SELECT test.id('edge-'||g),test.id(CASE WHEN g=2 THEN 'other' ELSE 'aru' END),'Conflicting reference',
 '2026-12-14','21:00','2026-12-14 20:00+00',
 CASE WHEN g=3 THEN test.id('other')::text||'/conflict.png' ELSE '2026-12-14/ambiguous.png' END,
 '2026-12-14' FROM generate_series(1,3) g;
ALTER TABLE storage.objects ADD COLUMN lab_png bytea;
UPDATE storage.objects SET lab_png=decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64') WHERE bucket_id='incident-photos';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name LIKE '%ambiguous.png' OR name LIKE '%orphan.png' OR name LIKE '%conflict.png'),'unlinked, cross-site ambiguous and contradictory folder refused');
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/archive.png'),'unique legacy association with explicit report casino');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects WHERE name LIKE '%ambiguous.png' OR name LIKE '%conflict.png' OR name LIKE '%orphan.png' OR name='2026-12-14/archive.png'),'foreign legacy and unresolved paths blocked');
COMMIT;
