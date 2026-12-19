-- Synthetic-only. Run after 0118 on the local people-release fixture.
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Synthetic fixtures required'; END IF; END $$;
BEGIN;
CREATE TABLE IF NOT EXISTS public.breaklist (
 casino_id uuid NOT NULL, employee_id uuid NOT NULL, date date NOT NULL, time_slot text NOT NULL, role public.dealer_role NOT NULL
);

UPDATE people_private.flags SET reception_staff=true WHERE casino_id=test.id('other');
INSERT INTO public.employees(id,casino_id,full_name,department,position)
SELECT test.id(name),test.id(site),name,'Pit','Staff'
FROM (VALUES ('break-actual','aru'),('break-planned','aru'),('break-other','other'),('break-incomplete','aru')) e(name,site);
INSERT INTO people_private.aru_hikvision_source(source_id,casino_id,terminal_serial,first_live_at,pilot_employee_id,enabled)
VALUES (test.id('break-source'),test.id('aru'),'SYNTHETIC BREAK TEST',now()-interval '2 days','PILOT',true);
INSERT INTO people_private.sessions(id,casino_id,employee_id,state,opened_at,unplanned_reason)
SELECT test.id(name||'-session'),test.id('aru'),test.id(name),'inside',now()-interval '10 minutes','Synthetic break test'
FROM (VALUES ('break-actual'),('break-incomplete')) e(name);

WITH anchor AS (SELECT now() AS now_at,
 ((timezone('Africa/Dar_es_Salaam',now())-interval '7 hours')::date+time '07:00')
  AT TIME ZONE 'Africa/Dar_es_Salaam' AS day_start),
 marks AS (
 SELECT name, kind, step, now_at - step*least(interval '1 minute',(now_at-day_start)/12) AS at
 FROM anchor CROSS JOIN (VALUES
   ('break-actual','start',10),('break-actual','temporary_exit',9),('break-actual','return',8),('break-actual','temporary_exit',6),
   ('break-incomplete','start',10),('break-incomplete','temporary_exit',9),('break-incomplete','end',3)
 ) m(name,kind,step)
 )
INSERT INTO people_private.aru_hikvision_facts(source_id,source_event_id,employee_no,employee_id,session_id,kind,occurred_at,recorded_at)
SELECT test.id('break-source'),name||step,'10',test.id(name),test.id(name||'-session'),kind,at,at
FROM marks ORDER BY name,step DESC;
SELECT people_private.staff_reproject(test.id('break-actual-session'));
SELECT people_private.staff_reproject(test.id('break-incomplete-session'));
INSERT INTO people_private.sessions(id,casino_id,employee_id,state,opened_at,unplanned_reason)
VALUES(test.id('break-planned-stale'),test.id('aru'),test.id('break-planned'),'inside',now()-interval '2 days','Synthetic old check-in');
INSERT INTO people_private.staff_projections(session_id,state,effective_opened_at,effective_last_event_at,last_recorded_at,has_unknown_times,event_count)
VALUES(test.id('break-planned-stale'),'inside',now()-interval '2 days',now()-interval '2 days',now()-interval '2 days',false,1);
INSERT INTO public.breaklist(casino_id,employee_id,date,time_slot,role)
SELECT test.id(site),test.id(name),(timezone('Africa/Dar_es_Salaam',now())-interval '7 hours')::date,slot,role::public.dealer_role
FROM (VALUES ('aru','break-planned','23:40','BR'),('aru','break-planned','00:00','BR'),
             ('aru','break-planned','00:20','TR'),('aru','break-planned','unknown','BR'),('other','break-other','00:00','BR')) p(site,name,slot,role);

SELECT test.ok(NOT has_function_privilege('anon','public.cms_staff_breaks(uuid)','EXECUTE'),'anonymous callers cannot open Breaks');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
WITH board AS (SELECT public.cms_staff_breaks(test.id('aru')) AS result),
 people AS (SELECT e FROM board CROSS JOIN LATERAL jsonb_array_elements(result->'people') e)
SELECT test.ok((SELECT result->>'business_date' FROM board)=(timezone('Africa/Dar_es_Salaam',now())-interval '7 hours')::date::text,
 'Breaks uses the Check-in business date'),
 test.ok((SELECT e->'breaks'->0->>'status'='complete' AND e->'breaks'->1->>'status'='open' AND e->>'presence'='away'
   FROM people WHERE e->>'name'='break-actual'),'device out/return is completed and second device out is open'),
 test.ok((SELECT jsonb_array_length(e->'planned')=2
   AND (e->'planned'->0->>'end_at')::timestamptz=(e->'planned'->1->>'start_at')::timestamptz
   AND (e->'planned'->1->>'start_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam' =
    ((timezone('Africa/Dar_es_Salaam',now())-interval '7 hours')::date+1)::timestamp
   FROM people WHERE e->>'name'='break-planned'),'only BR slots, including the next calendar date after midnight'),
 test.ok((SELECT e->'breaks'->0->>'status'='review' AND e->>'presence'='ended'
   FROM people WHERE e->>'name'='break-incomplete'),'checkout without return cannot be counted as a completed break'),
 test.ok((SELECT (e->'presence')='null'::jsonb FROM people WHERE e->>'name'='break-planned'),
   'plan-only employee with an earlier unclosed check-in is not shown at work'),
 test.ok(NOT EXISTS(SELECT 1 FROM people WHERE e->>'name'='break-other'),'no planned break from another casino');
SELECT test.denied($q$SELECT public.cms_staff_breaks(test.id('other'))$q$,'Reception cannot open Breaks in another casino');
SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,true);
SELECT test.denied($q$SELECT public.cms_staff_breaks(test.id('aru'))$q$,'Finance permissions for Corrections do not grant access to operational Breaks');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.ok((public.cms_staff_breaks(test.id('other'))->'people'->0->>'name')='break-other','the same function works in another enabled casino');
RESET ROLE;
ROLLBACK;
