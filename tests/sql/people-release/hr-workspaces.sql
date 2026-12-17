-- Synthetic schema and source rows for the HR workspace release.
BEGIN;
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Lab only'; END IF; END $$;
CREATE TABLE IF NOT EXISTS people_private.mobility_sites(casino_id uuid PRIMARY KEY,former boolean NOT NULL);
CREATE TABLE IF NOT EXISTS people_private.hr_numbers(employee_id uuid,casino_id uuid,employee_no text);
INSERT INTO people_private.mobility_sites(casino_id,former) VALUES(test.id('aru'),true),(test.id('other'),true);
\ir drizzle/migrations/0105_hr_workspaces.sql
COMMIT;
BEGIN;
UPDATE public.employees SET payroll_status='inactive',termination_date='2026-01-01'
 WHERE id IN(test.id('archive1'),test.id('archive3'),test.id('archive4'));
INSERT INTO public.staff_warnings(id,casino_id,employee_id,business_date,kind,comment)
 VALUES(test.id('auditIssue'),test.id('aru'),test.id('lab9'),'2026-12-03','late','Synthetic HR-only comment');
INSERT INTO public.incidents(id,casino_id,incident_date,incident_time,incident,business_date,created_at)
 VALUES(test.id('noteFixture'),test.id('aru'),'2026-12-17','16:00','Original synthetic facts','2026-12-17','2026-12-17T13:00Z');
INSERT INTO people_private.cctv_reports(incident_id,casino_id,kind,area,type_id,label,created_by,recorded_at)
 SELECT test.id('noteFixture'),test.id('aru'),'Observation',area,id,label,test.id('cctv'),'2026-12-17T13:00Z'
 FROM people_private.cctv_types AS types WHERE casino_id=test.id('aru') AND area='game' ORDER BY types.id LIMIT 1;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_former_staff(test.id('aru'))) r
 WHERE r->>'profile'=test.id('archive1')::text),'former profile exact ID');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_former_staff(test.id('aru'))) r
 WHERE r->>'name'='Test 3' AND r->>'profile' IS NULL),'foreign list retains projection without profile link');
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(public.cms_former_staff(test.id('aru'))) r
 WHERE r->>'name'='Test 4'),'moved assignment excluded');
SELECT test.denied($q$SELECT public.cms_former_staff(test.id('other'))$q$,'former wrong site');
SELECT test.ok(jsonb_typeof(public.cms_case_numbers(test.id('aru')))='object','scoped case numbers');
SELECT test.denied($q$SELECT public.cms_case_numbers(test.id('other'))$q$,'case numbers wrong site');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.denied($q$SELECT public.cms_former_staff(test.id('aru'))$q$,'former no CCTV access');
SELECT test.ok(public.cms_cctv_attendance_issues(test.id('aru'),'2026-12-01')->0->>'kind'='late','automatic attendance exceptions for CCTV');
SELECT test.ok(public.cms_cctv_attendance_issues(test.id('aru'),'2026-12-01')->0->>'comment'='','CCTV cannot read HR comments');
SELECT test.denied($q$SELECT public.cms_cctv_attendance_issues(test.id('other'),'2026-12-01')$q$,'CCTV attendance wrong site');
SELECT test.ok((public.cms_cctv_note(test.id('aru'),test.id('noteFixture'),0,'First note')->>'version')::int=1,'audited note');
SELECT test.denied($q$SELECT public.cms_cctv_note(test.id('aru'),test.id('noteFixture'),0,'Conflicting update')$q$,'stale note');
SELECT test.ok(jsonb_array_length(public.cms_cctv_note(test.id('aru'),test.id('noteFixture'),1,'Second note')->'history')=2,'retained revisions');
SELECT test.denied($q$SELECT public.cms_cctv_note(test.id('aru'),test.id('archived'),0,'Old note')$q$,'legacy notes locked');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.denied($q$SELECT public.cms_cctv_note(test.id('aru'),test.id('noteFixture'),2,'Cannot edit')$q$,'manager cannot change CCTV notes');
RESET ROLE;
SELECT test.ok((SELECT incident FROM public.incidents WHERE id=test.id('noteFixture'))='Original synthetic facts','source unchanged');
INSERT INTO people_private.matters(id,casino_id,employee_id,manager_id,hr_id,created_by,subject_snapshot)
VALUES(test.id('newNumber'),test.id('aru'),test.id('lab9'),test.id('manager'),test.id('hr'),test.id('manager'),'{}');
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.case_numbers WHERE matter_id=test.id('newNumber')),'awaiting HR receives no case number');
UPDATE people_private.matters SET state='fact_review' WHERE id=test.id('newNumber');
SELECT test.ok(EXISTS(SELECT FROM people_private.case_numbers WHERE matter_id=test.id('newNumber')),'number assigned after review');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.cctv_notes','UPDATE')
 AND NOT has_table_privilege('authenticated','people_private.case_numbers','INSERT'),'no direct data modification');
ROLLBACK;
