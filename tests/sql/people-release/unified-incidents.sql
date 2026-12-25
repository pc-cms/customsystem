-- Run after report-city.sql and 0105 in the disposable people-release database.
DO $$ BEGIN IF to_regprocedure('test.task(integer)') IS NULL THEN RAISE EXCEPTION 'Lab only'; END IF; END $$;
BEGIN;
DELETE FROM people_private.report_rules WHERE casino_id=test.id('aru');
-- @unified-migration
SELECT test.ok((SELECT enabled AND shared_city FROM people_private.report_rules WHERE casino_id=test.id('aru')),'Arusha routing enabled');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_incident_lane(uuid,text,date,date,boolean)','EXECUTE'),'anonymous denied');
INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_at,business_date)
VALUES(test.id('late-legacy'),test.id('aru'),'Historical row after cutoff','2026-12-20','03:46','2026-12-21 09:00+03','2026-12-19'),
      (test.id('unrouted-legacy'),test.id('aru'),'Unrouted prior entry','2026-12-19','10:00','2026-12-19 10:15+03','2026-12-19');
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.incidents TO authenticated;
CREATE POLICY test_incidents_permissions ON public.incidents FOR ALL TO authenticated USING (true) WITH CHECK (true);
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
VALUES(test.id('lab10'),test.id('aru'),'Synthetic employee','Pit','Dealer',0),
      (test.id('legacy-person'),test.id('aru'),'Historical employee','Floor','Server',0);

-- Model the released HR account: discipline access without a separate incidents grant.
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid)
RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
LANGUAGE sql AS $$ SELECT k, NOT(p_user_id=test.id('hr') AND (k='incidents' OR
  (k='disciplinary_cases' AND coalesce(current_setting('test.hr_cases',true),'on')='off'))),true,'all'::public.day_horizon
FROM unnest(ARRAY['staff_master','disciplinary_cases','incidents','staff_presence']) k $$;

CREATE FUNCTION test.incident_lane(lane text) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT public.cms_incident_lane(test.id('aru'),lane,'2026-10-01','2027-01-01')
$$;
CREATE FUNCTION test.incident_task(lane text, report uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT (row->'tasks')->0 FROM jsonb_array_elements(test.incident_lane(lane)->'rows') row WHERE row->>'id'=report::text
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SET LOCAL test.stamp='2026-10-14 12:00+03';
SELECT public.cms_report_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('unified-submit'));
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(test.incident_lane('cctv')->'rows') i
 WHERE i->>'id'=test.id('late-legacy')::text AND i->>'structured'='false'),'late legacy row visible without an import');
SELECT test.ok(test.incident_task('manager',test.report(10))->>'stage'='Manager','CCTV sees the Manager queue');
SELECT test.ok(test.incident_task('manager',test.report(10))->>'actionable'='false','CCTV cannot take Manager action');
SELECT test.ok(test.incident_task('hr',test.report(10)) IS NULL,'CCTV submission does not go straight to HR');

SET LOCAL test.stamp='2026-12-22 12:00+03';
SELECT public.cms_incident_send_existing(test.id('aru'),test.id('late-legacy'),test.id('legacy-person'),test.id('send-legacy'));
SELECT public.cms_incident_send_existing(test.id('aru'),test.id('late-legacy'),test.id('legacy-person'),test.id('send-legacy'));
SELECT test.ok(test.incident_task('manager',test.id('late-legacy'))->>'stage'='Manager','forward stays on the original id');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM people_private.report_tasks WHERE incident_id=test.id('late-legacy')),'historical forward is idempotent');
SELECT test.ok((SELECT incident='Historical row after cutoff' FROM public.incidents WHERE id=test.id('late-legacy')),'historical facts unchanged');
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT test.denied($q$SELECT public.cms_report_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('manager-submit'))$q$,'Manager cannot act as CCTV');
SELECT test.ok(test.incident_task('manager',test.report(10))->>'actionable'='true','Manager receives the action');
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Record',test.payload(10)||'{"kind":"Observation","manager_label":"Duty","photo":""}',test.id('manager-legacy-record'))$q$,'Manager cannot create via the older intake');
SELECT test.denied($q$INSERT INTO public.incidents(id,casino_id,incident,incident_date,incident_time,created_by) VALUES(test.id('direct-source'),test.id('aru'),'Direct source','2026-12-19','10:00',auth.uid())$q$,'direct source creation is denied at Arusha');
SELECT test.denied($q$UPDATE public.incidents SET incident='Changed' WHERE id=test.report(10)$q$,'original facts cannot be updated');
SELECT test.denied($q$SELECT public.cms_case_open_v2(test.id('aru'),test.id('unrouted-legacy'),test.id('legacy-person'),test.id('manager2'),test.id('hr'),test.id('legacy-direct-case'))$q$,'existing source needs Manager and HR handoff');
SELECT test.ok((public.cms_incident_lane(test.id('aru'),'manager','2026-12-20','2026-12-23')->>'pending')::int>=1
 AND EXISTS(SELECT FROM jsonb_array_elements(public.cms_incident_lane(test.id('aru'),'manager','2026-12-20','2026-12-23',true)->'rows') i
             WHERE i->>'id'=test.report(10)::text),'pending queue and total include earlier dates');
SELECT public.cms_report_step(test.id('aru'),test.task(10),1,'Make Action','{"action":"Schedule Hearing","reason":"Private manager rationale"}',test.id('unified-handoff'));

SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(test.incident_task('cctv',test.report(10))->>'stage'='HR','HR sees the CCTV register');
SELECT test.ok(test.incident_task('hr',test.report(10))->>'actionable'='true','HR can review with the existing discipline grant');
SELECT test.ok(test.incident_task('hr',test.report(10))->>'number' IS NULL,'no case number before HR');
SELECT public.cms_report_step(test.id('aru'),test.task(10),2,'Review','{"reason":"Private HR rationale"}',test.id('unified-hr'));
SELECT test.ok(test.incident_task('hr',test.report(10))->>'number' LIKE 'CASE-%','HR review creates a numbered case');
SELECT test.ok(length(public.cms_report_photo(test.id('aru'),test.report(10)))>0,'HR original evidence access is retained');
RESET ROLE;
INSERT INTO people_private.files(id,matter_id,category,filename,mime,bytes,sha256,actor_id)
SELECT test.id('unified-file'),matter_id,'incident_evidence','Synthetic evidence.jpg','image/jpeg',
       decode('ffd8ffffd9','hex'),encode(sha256(decode('ffd8ffffd9','hex')),'hex'),test.id('hr')
FROM people_private.report_tasks WHERE id=test.task(10);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(public.cms_case_file_download(test.id('unified-file'),test.id('unified-download'))->>'filename'='Synthetic evidence.jpg',
 'entitled HR can download case evidence');
SET LOCAL test.hr_cases='off';
SELECT test.denied($q$SELECT public.cms_case_file_download(test.id('unified-file'),test.id('unified-download'))$q$,
 'revoked case permission also denies download replay');
SELECT test.denied($q$SELECT public.cms_case_inbox_v2(test.id('aru'))$q$,'revoked case permission denies the detailed case list');
SET LOCAL test.hr_cases='on';
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.denied($q$SELECT public.cms_case_file_download(test.id('unified-file'),test.id('unassigned-download'))$q$,
 'unassigned Manager cannot download private case evidence');
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(public.cms_case_inbox_v2(test.id('aru'))) c
 WHERE c->>'incident_ids' LIKE '%'||test.report(10)::text||'%'),'unassigned case is absent from the private case queue');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT public.cms_report_step(test.id('aru'),(test.incident_task('manager',test.id('late-legacy'))->>'id')::uuid,1,
 'Make Action','{"action":"No Action","reason":"No follow-up proposed"}',test.id('propose-no-action'));
SELECT test.ok(test.incident_task('hr',test.id('late-legacy'))->>'number' IS NULL,'proposal alone cannot number or close a case');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT public.cms_report_step(test.id('aru'),(test.incident_task('hr',test.id('late-legacy'))->>'id')::uuid,2,
 'Review','{"reason":"Confirmed no follow-up"}',test.id('confirm-no-action'));
SELECT test.ok(test.incident_task('hr',test.id('late-legacy'))->>'number' LIKE 'CASE-%'
 AND test.incident_task('hr',test.id('late-legacy'))->>'outcome'='no_action','HR confirmation closes a numbered case with no action');
RESET ROLE;
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.decisions d JOIN people_private.report_tasks t ON t.matter_id=d.matter_id WHERE t.incident_id=test.id('late-legacy'))
 AND NOT EXISTS(SELECT FROM people_private.warnings w JOIN people_private.report_tasks t ON t.matter_id=w.matter_id WHERE t.incident_id=test.id('late-legacy')),
 'no action records no formal finding or sanction');

WITH selected AS (SELECT matter_id FROM people_private.report_tasks WHERE id=test.task(10)),
 decision AS (INSERT INTO people_private.decisions(matter_id,outcome,findings,reasons,challenge_route,challenge_deadline,actor_id)
 SELECT matter_id,'no_action','["Synthetic finding"]','Private reasoning','HR','Test',test.id('hr') FROM selected RETURNING id,matter_id)
UPDATE people_private.matters m SET accepted_decision_id=d.id,state='closed',closed_at=people_private.clock_now()
FROM decision d WHERE m.id=d.matter_id;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.ok(test.incident_task('hr',test.report(10))->>'outcome'='no_action','CCTV can see the accepted result after closure');
SELECT test.ok(test.incident_task('hr',test.report(10))->>'matter' IS NULL,'CCTV does not receive private case access');
SELECT test.ok(test.incident_lane('hr')::text NOT LIKE '%Private HR rationale%','summary excludes private reasons');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT test.ok(test.incident_task('manager',test.report(10))->>'state'='closed','completed item remains in Manager history');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.denied($q$SELECT test.incident_lane('cctv')$q$,'cross-site denial');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.denied($q$SELECT test.incident_lane('hr')$q$,'unrelated role denied');
ROLLBACK;
