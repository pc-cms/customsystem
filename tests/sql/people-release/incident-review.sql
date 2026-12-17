-- Disposable HR fixture only.
BEGIN;
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Lab only'; END IF; END $$;
\ir drizzle/migrations/0103_incident_review.sql
COMMIT;
BEGIN;
CREATE TEMP TABLE before_reviews AS SELECT (SELECT count(*) FROM people_private.matters) matters,
 (SELECT count(*) FROM people_private.warnings) warnings,(SELECT count(*) FROM public.incidents) reports;
INSERT INTO public.staff_warnings(id,casino_id,employee_id,business_date,kind,updated_at)
SELECT test.id('issue'||g),test.id('aru'),test.id('lab9'),date '2026-12-01'+g,'sick','2026-12-12T08:00Z' FROM generate_series(1,7) g;
CREATE FUNCTION test.resolve_issue(n integer,a text,stamp text DEFAULT '2026-12-12T08:00Z') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.cms_attendance_review(test.id('aru'),'resolve',jsonb_build_object('id',test.id('issue'||n),'note','Synthetic reason',
 'employee',test.id('lab9'),'date',date '2026-12-01'+n,'kind','sick','updated',stamp,'action',a))
$$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.denied($q$SELECT public.cms_attendance_review(test.id('other'),'month','{}')$q$,'other site rejected');
SELECT test.denied($q$SELECT public.cms_attendance_review(test.id('aru'),'pending')$q$,'HR only');
SELECT test.resolve_issue(n::int,a) FROM unnest(ARRAY['verbal','explanation','written','hearing','suspend','excused']) WITH ORDINALITY s(a,n);
SELECT test.ok(jsonb_array_length(public.cms_attendance_review(test.id('aru'),'month','{"month":"2026-12-01"}'))=6,'six dispositions');
DO $$ BEGIN
 BEGIN PERFORM test.resolve_issue(1,'written');RAISE EXCEPTION 'duplicate';EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM test.resolve_issue(7,'fine');RAISE EXCEPTION 'invalid';EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM test.resolve_issue(7,'written','2026-01-01');RAISE EXCEPTION 'stale';EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Issue changed%' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(jsonb_array_length(public.cms_attendance_review(test.id('aru'),'pending'))=5,'excused excluded');
SELECT public.cms_attendance_review(test.id('aru'),'review',jsonb_build_object('id',public.cms_attendance_review(test.id('aru'),'pending')->0->>'id','note','Test verified'));
SELECT test.ok(jsonb_array_length(public.cms_attendance_review(test.id('aru'),'pending'))=4,'manual review');
SELECT test.ok(jsonb_typeof(public.cms_people_warning_register(test.id('aru'),'2026-01-01')->'register')='array','warning register');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.denied($q$SELECT public.cms_archive_names(test.id('aru'))$q$,'no archive names for reception');
SELECT test.denied($q$SELECT test.resolve_issue(7,'written')$q$,'no reception');
RESET ROLE;
SELECT test.ok((SELECT matters=(select count(*) FROM people_private.matters) AND warnings=(select count(*) FROM people_private.warnings)
 AND reports=(select count(*) FROM public.incidents) FROM before_reviews),'no sanction or case');
ROLLBACK;
