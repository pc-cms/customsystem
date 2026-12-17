-- Disposable database only. No production reader or fixture command.
DO $$ BEGIN IF to_regprocedure('test.task(integer)') IS NULL THEN RAISE EXCEPTION 'lab only'; END IF; END $$;
CREATE OR REPLACE FUNCTION public.business_date_of(_ts timestamptz) RETURNS date LANGUAGE sql AS $$
 SELECT ((_ts AT TIME ZONE 'Africa/Dar_es_Salaam')-interval '7 hours 1 second')::date
$$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT ON storage.objects,public.incidents TO authenticated;
CREATE POLICY "Role-gated cross-casino select incident photos" ON storage.objects FOR SELECT TO authenticated USING(bucket_id='incident-photos');
BEGIN;
\ir drizzle/migrations/0093_city_report_inbox.sql
COMMIT;
BEGIN;
\ir drizzle/migrations/0093_city_report_inbox.sql
COMMIT;
BEGIN;
UPDATE people_private.report_rules SET shared_city=true,manager_window=NULL,hr_window=NULL WHERE casino_id=test.id('aru');
COMMIT;
BEGIN;
SELECT test.ok(people_private.report_business_end(NULL,'2026-12-17 07:00:00+03')='2026-12-17 07:00:01+03','07:00 belongs to prior business day');
SELECT test.ok(people_private.report_business_end(NULL,'2026-12-17 07:00:01+03')='2026-12-18 07:00:01+03','new business day');
SELECT test.ok(people_private.report_business_end('2026-12-31','2027-01-02 01:00+03')='2027-01-01 07:00:01+03','respect source day across year end');
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,photo_url,business_date)
SELECT test.id('historical-'||g),test.id('aru'),'Lab journal','2026-12-14','23:01',
CASE WHEN g<=289 THEN '2026-12-14 20:00+00'::timestamptz ELSE '2026-12-16 12:00+00'::timestamptz END,
CASE WHEN g=292 THEN 'https://example.test/storage/v1/object/public/incident-photos/2026-12-14/123.jpg' END,'2026-12-14'
FROM generate_series(1,292) g;
INSERT INTO storage.objects(name,bucket_id) VALUES('2026-12-14/123.jpg','incident-photos'),('2026-12-14/404.jpg','incident-photos');
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
CREATE POLICY lab_visible ON public.incidents FOR SELECT TO authenticated USING (id<>test.id('invisible'));
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok((SELECT count(*)=3 FROM unnest(public.cms_report_archive_extras(test.id('aru'))) x
 WHERE x IN (SELECT test.id('historical-'||g) FROM generate_series(1,292) g)),'only three supplemental IDs');
SELECT test.ok(public.cms_report_archive_extras(test.id('aru'))=public.cms_report_archive_extras(test.id('aru')),'stable archive order');
SELECT test.ok((SELECT count(*)=1 FROM storage.objects WHERE bucket_id='incident-photos'),'HR allowed linked file only');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects),'other casino cannot read legacy file');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects),'reception cannot read legacy file');
SELECT test.ok(cardinality(public.cms_report_archive_extras(test.id('aru')))=0,'no archive for reception');
SELECT set_config('request.jwt.claim.sub',test.id('pitrole')::text,true);
SELECT test.ok(EXISTS(SELECT FROM storage.objects),'pit with explicit report access');
RESET ROLE;
DROP POLICY lab_visible ON public.incidents;
SET LOCAL ROLE authenticated;
SELECT test.ok(NOT EXISTS(SELECT FROM storage.objects),'denied report also denies its photo');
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
