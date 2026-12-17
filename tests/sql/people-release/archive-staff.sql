-- Disposable report-inbox fixture only. The small base fixture omits mobility.
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Lab only'; END IF; END $$;
BEGIN;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS moved_out_at timestamptz;
CREATE TABLE IF NOT EXISTS people_private.assignment_moves(person uuid, next_id uuid UNIQUE,destination uuid,happened_at timestamptz);
CREATE TABLE IF NOT EXISTS public.employee_role_history(employee_id uuid,effective_from date,position text,department text);
INSERT INTO public.employees(id,casino_id,full_name,position,department,employment_date,basic_salary)
 SELECT test.id('archive'||g),test.id(case when g=3 then 'other' else 'aru' end),'Test '||g,'Dealer','Pit','2026-01-01',0 FROM generate_series(1,4) g;
INSERT INTO public.employee_role_history(employee_id,effective_from,position,department)
 SELECT test.id('archive'||g),'2026-01-01','Dealer','Pit' FROM generate_series(1,4) g;
INSERT INTO people_private.assignment_moves(person,next_id,destination,happened_at)
 VALUES(test.id('archive3'),test.id('archive2'),test.id('aru'),'2026-12-01T00:00Z');
UPDATE public.employees SET moved_out_at='2026-12-09T12:00Z' WHERE id=test.id('archive4');
INSERT INTO public.incidents(id,casino_id,incident_date,incident_time,incident,outcome,created_at)
 VALUES(test.id('archived'),test.id('aru'),'2026-12-10','14:00','Archive observation 292','Closed','2026-12-10T12:00Z'),
       (test.id('outside'),test.id('other'),'2026-12-10','14:00','Test only','Closed','2026-12-10T12:00Z');
CREATE TEMP TABLE baseline AS SELECT row_to_json(i)::text snapshot,(select count(*) from people_private.cases) cases,
 (select count(*) from people_private.report_tasks) tasks,(select count(*) from people_private.cctv_reports) reports,
 (select count(*) from people_private.matters) matters FROM public.incidents i WHERE i.id=test.id('archived');
\ir drizzle/migrations/0095_aru_report_staff_links.sql
\ir drizzle/migrations/0095_aru_report_staff_links.sql
COMMIT;
BEGIN;
CREATE FUNCTION test.arch_link(g int,r uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.cms_archive_staff(test.id('aru'),test.id('archived'),'Link',test.id('archive'||g),'Dealer',
 p_request=>r,p_version=>public.cms_archive_staff(test.id('aru'),test.id('archived'))->>'version')
$$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.denied($q$SELECT public.cms_archive_staff(test.id('aru'),test.id('outside'))$q$,'wrong source');
SELECT test.denied($q$SELECT test.arch_link(3,gen_random_uuid())$q$,'other branch');
SELECT test.denied($q$SELECT test.arch_link(4,gen_random_uuid())$q$,'already transferred');
SELECT test.ok(test.arch_link(1,test.id('reqA'))=test.arch_link(1,test.id('reqA')),'replay');
SELECT test.ok(test.arch_link(1,test.id('reqA'))=test.arch_link(1,gen_random_uuid()),'idempotent');
SELECT test.arch_link(2,gen_random_uuid());
SELECT test.ok(jsonb_array_length(public.cms_archive_staff(test.id('aru'),test.id('archived'))->'links')=2,'two participants');
SELECT test.ok(jsonb_array_length(public.cms_archive_history(test.id('aru'),test.id('archive2'),'2026-12-01'))=1,'profile');
SELECT set_config('request.jwt.claim.sub',test.id('foreign_hr')::text,true);
SELECT test.denied($q$SELECT test.arch_link(1,gen_random_uuid())$q$,'foreign HR');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.denied($q$SELECT test.arch_link(1,gen_random_uuid())$q$,'CCTV cannot edit archive');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT public.cms_archive_staff(test.id('aru'),test.id('archived'),'Unlink',test.id('archive1'),
 p_link=>(test.arch_link(1,test.id('reqA'))->>'id')::uuid,p_reason=>'Synthetic correction',p_request=>gen_random_uuid(),
 p_version=>public.cms_archive_staff(test.id('aru'),test.id('archived'))->>'version');
SELECT test.arch_link(1,test.id('reqA'));
SELECT test.ok(public.cms_archive_history(test.id('aru'),test.id('archive1'),'2026-12-01')='[]','stale retry cannot restore');
RESET ROLE;
SELECT test.ok(EXISTS(SELECT FROM people_private.archive_staff_links WHERE person_id=test.id('archive3') AND employee_id=test.id('archive2') AND removed_at IS NULL),'identity across transfer');
SELECT test.ok(EXISTS(SELECT FROM people_private.archive_staff_links WHERE removed_by=test.id('hr') AND reason='Synthetic correction'),'audit');
SELECT test.ok((SELECT snapshot=row_to_json(i)::text AND cases=(select count(*) from people_private.cases)
 AND matters=(select count(*) from people_private.matters) AND tasks=(select count(*) from people_private.report_tasks)
 AND reports=(select count(*) from people_private.cctv_reports) FROM baseline, public.incidents i WHERE i.id=test.id('archived')),'closed source preserved');
ROLLBACK;
