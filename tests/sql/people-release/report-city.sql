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
BEGIN;

-- The test helpers model incident SELECT. They are not part of the migration.
CREATE FUNCTION public.can_manage(actor uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT people_private.role_is(actor,ARRAY['manager','hr'])
$$;
CREATE FUNCTION public.has_casino_scope(actor uuid,site uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT people_private.local_scope(actor,site) AND actor<>test.id('source_denied')
$$;
CREATE FUNCTION public.user_has_casino_access(actor uuid,site uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT people_private.local_scope(actor,site)
$$;
INSERT INTO auth.users VALUES(test.id('source_denied'));
INSERT INTO public.profiles(user_id,casino_id,display_name) VALUES(test.id('source_denied'),test.id('aru'),'QA');
INSERT INTO public.user_roles(user_id,role) VALUES(test.id('source_denied'),'pit');
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
VALUES(test.id('past'),test.id('aru'),'Prior report','2026-09-12','12:30','2026-09-12 09:30+00','2026-09-12/other.jpg','2026-09-12');
INSERT INTO storage.objects(name,bucket_id) VALUES('2026-09-12/other.jpg','incident-photos');
CREATE TEMP VIEW previous_state AS SELECT
 (SELECT md5(string_agg(row_to_json(p)::text,'|' ORDER BY policyname)) FROM pg_policies p WHERE schemaname='storage') AS policies,
 (SELECT md5(string_agg(row_to_json(o)::text,'|' ORDER BY name)) FROM storage.objects o) AS objects,
 (SELECT md5(row_to_json(i)::text) FROM public.incidents i WHERE id=test.id('past')) AS old_report,
 (SELECT count(*) FROM people_private.cases) AS cases;
CREATE TEMP TABLE saved_state AS SELECT * FROM previous_state;
COMMIT;
BEGIN;
\ir drizzle/migrations/0093_city_report_inbox.sql
COMMIT;
BEGIN;
\ir drizzle/migrations/0093_city_report_inbox.sql
SELECT test.ok((SELECT a=b FROM previous_state a,saved_state b),'prepare preserves historic links, files, cases and policies');
SELECT test.ok(NOT EXISTS (SELECT FROM people_private.report_rules WHERE shared_city),'mode defaults off');
SELECT test.reject($q$INSERT INTO people_private.report_rules(casino_id,enabled,shared_city,manager_window,hr_window) VALUES(test.id('other'),true,true,NULL,NULL)$q$,'restricted to Arusha','other site cannot opt in');
UPDATE people_private.report_rules SET shared_city=true,manager_window=NULL,hr_window=NULL WHERE casino_id=test.id('aru');
COMMIT;
BEGIN;
SELECT test.ok((SELECT a=b FROM previous_state a,saved_state b),'activation does not touch history or storage');
SET LOCAL ROLE authenticated;
SELECT test.ok((SELECT matrix=test.other_photo_matrix() FROM before_access),'same foreign allow and deny decisions');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,true);
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-09-12/other.jpg'),'existing Arusha legacy access');
SELECT test.ok(EXISTS(SELECT FROM storage.objects WHERE name='2026-12-14/8888888888888.jpg'),'existing draft access');
RESET ROLE;
SELECT test.reject($q$INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
 VALUES(test.id('unsafe'),test.id('aru'),'New','2026-12-17','10:00',now(),'2026-09-12/other.jpg','2026-12-17')$q$,'New report','old client cannot attach a URL to a new Arusha report');
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
 VALUES(test.id('outside'),test.id('other'),'Other','2026-12-17','10:00',now(),'2026-12-14/other.jpg','2026-12-17');
SELECT test.ok(EXISTS(SELECT FROM public.incidents WHERE id=test.id('outside')),'old client at other site unchanged');
ROLLBACK;
BEGIN;
SELECT test.ok(people_private.report_business_end(NULL,'2026-12-17 07:00:00+03')='2026-12-17 07:00:01+03','exact cutoff');
SELECT test.ok(people_private.report_business_end(NULL,'2026-12-17 07:00:01+03')='2026-12-18 07:00:01+03','following second');
SELECT test.ok(people_private.report_business_end('2026-12-31','2027-01-02 01:00+03')='2027-01-01 07:00:01+03','source business date across year end');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.reject($q$SELECT public.cms_report_submit(test.id('aru'),test.payload(8)||'{"manager_label":"Duty","image":"YQ=="}',test.id('invalid-image'))$q$,'check constraint','invalid photo rolls back submit');
SELECT test.reject($q$SELECT public.cms_report_submit(test.id('aru'),test.payload(8)||jsonb_build_object('manager_label','Duty','image',repeat('A',2000001)),test.id('large-image'))$q$,'smaller image','oversize rolls back submit');
RESET ROLE;
SELECT test.ok(test.task(8) IS NULL AND NOT EXISTS(SELECT FROM people_private.operations WHERE request_id IN (test.id('invalid-image'),test.id('large-image'))),'no orphan tasks or receipts');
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

BEGIN;
SELECT test.ok((SELECT a=b FROM previous_state a,saved_state b),'submission adds no public objects, no case, no changes to old report or policies');
SELECT test.ok((SELECT count(*)=1 FROM people_private.report_evidence e JOIN public.incidents i ON e.incident_id=i.id AND i.casino_id=e.casino_id WHERE e.incident_id=test.report(9) AND e.casino_id=test.id('aru') AND i.photo_url IS NULL),'server linked one private photo without public URL');
SELECT test.reject($q$UPDATE public.incidents SET photo_url='2026-09-12/other.jpg' WHERE id=test.report(9)$q$,'New report','cannot add fallback URL after save');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_report_photo(uuid,uuid)','EXECUTE'),'no anonymous RPC');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.ok(length(public.cms_report_photo(test.id('aru'),test.report(9)))>0,'manager can view new photo');
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('other'),test.report(9))$q$,'wrong site rejected');
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.id('past'))$q$,'cannot use private RPC to read legacy image');
SELECT test.denied($q$SELECT * FROM people_private.report_evidence$q$,'direct byte access forbidden');
SELECT set_config('request.jwt.claim.sub',test.id('source_denied')::text,true);
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.report(9))$q$,'role and module without source scope denied');
SELECT test.denied($q$SELECT public.cms_report_board(test.id('aru'),'photos')$q$,'source scope required for photo list too');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM people_private.report_reads WHERE incident_id=test.report(9)),'audit includes exactly successful private read');
UPDATE people_private.report_rules SET enabled=false WHERE casino_id=test.id('aru');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.denied($q$SELECT public.cms_report_photo(test.id('aru'),test.report(9))$q$,'disabled queue refuses new reads');
SELECT test.ok(public.cms_report_board(test.id('aru'),'manager') IS NULL,'disabled inbox is closed');
RESET ROLE;
SELECT test.ok(EXISTS(SELECT FROM people_private.report_evidence WHERE incident_id=test.report(9)) AND EXISTS(SELECT FROM people_private.report_tasks WHERE incident_id=test.report(9)),'rollback retains evidence and task');
ROLLBACK;
ALTER TABLE storage.objects ADD COLUMN lab_png bytea;
