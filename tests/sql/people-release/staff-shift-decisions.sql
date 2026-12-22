-- Synthetic only. Apply the people-release schema, 0060/61/63/66, Hikvision migrations and
-- 0073/0074, 0115, 0116 and the separately tracked 0121 and 0122 before running this in a throwaway PostgreSQL database.
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Synthetic fixtures required'; END IF; END $$;
BEGIN;
SET CONSTRAINTS ALL IMMEDIATE;
CREATE TABLE IF NOT EXISTS public.staff_attendance(casino_id uuid,employee_id uuid,date date,value text,recorded_by uuid);
CREATE TABLE IF NOT EXISTS public.dealer_attendance(LIKE public.staff_attendance);
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz
LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(nullif(current_setting('test.shift_clock',true), '')::timestamptz, clock_timestamp())
$$;
SELECT set_config('test.shift_clock','2026-12-22 12:00:00+03',true);

INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
SELECT test.id('decision-'||x),test.id('aru'),'Synthetic '||x,'Floor','Staff',0
FROM unnest(ARRAY['absent','cancel','late','upcoming','past','occupied','unknown','overnight']) x;
INSERT INTO public.shift_codes(id,casino_id,department,code,start_time,end_time,is_working)
VALUES (test.id('decision-day-code'),test.id('aru'),'floor','QA','09:00','18:00',true),
       (test.id('decision-late-code'),test.id('aru'),'floor','QB','14:00','22:00',true),
       (test.id('decision-night-code'),test.id('aru'),'floor','QC','22:00','10:00',true);
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
SELECT test.id('decision-plan-'||x),test.id('aru'),test.id('decision-'||x),d,code,test.id('manager')
FROM (VALUES ('absent',date '2026-12-22','QA'),('cancel',date '2026-12-22','QA'),('late',date '2026-12-22','QA'),
 ('upcoming',date '2026-12-22','QB'),('past',date '2026-12-21','QA'),('occupied',date '2026-12-22','QA'),('unknown',date '2026-12-22','QA'),
 ('overnight',date '2026-12-21','QC')) q(x,d,code);
INSERT INTO people_private.sessions(id,casino_id,employee_id,plan_snapshot,state,opened_at,last_event_at)
SELECT test.id('decision-occupied-session'),test.id('aru'),test.id('decision-occupied'),to_jsonb(p),'inside',p.starts_at,p.starts_at
FROM people_private.plans(test.id('aru'),date '2026-12-22') p WHERE p.employee_id=test.id('decision-occupied');
INSERT INTO people_private.sessions(id,casino_id,employee_id,plan_snapshot,state,opened_at,last_event_at)
SELECT test.id('decision-unknown-session'),test.id('aru'),test.id('decision-unknown'),to_jsonb(p),'ended',p.starts_at,p.ends_at
FROM people_private.plans(test.id('aru'),date '2026-12-22') p WHERE p.employee_id=test.id('decision-unknown');
INSERT INTO people_private.staff_projections(session_id,state,last_recorded_at,has_unknown_times,event_count)
VALUES(test.id('decision-unknown-session'),'ended','2026-12-22 09:30:00+03',true,2);


CREATE FUNCTION test.shift_decide(x text, action text, why text, req text, prior uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE d date := CASE WHEN x IN ('past','overnight') THEN date '2026-12-21' ELSE date '2026-12-22' END;
        planned_start time := CASE x WHEN 'upcoming' THEN time '14:00' WHEN 'overnight' THEN time '22:00' ELSE time '09:00' END;
        planned_end time := CASE x WHEN 'upcoming' THEN time '22:00' WHEN 'overnight' THEN time '10:00' ELSE time '18:00' END;
BEGIN
 RETURN public.cms_staff_shift_decide(test.id('aru'),test.id('decision-'||x),'staff:'||test.id('decision-plan-'||x),d,
 (d+planned_start) AT TIME ZONE 'Africa/Dar_es_Salaam',
 CASE WHEN x='overnight' THEN (d+1+planned_end) ELSE (d+planned_end) END AT TIME ZONE 'Africa/Dar_es_Salaam',
 action,why,test.id(req),prior);
END $$;
GRANT EXECUTE ON FUNCTION test.shift_decide(text,text,text,text,uuid) TO authenticated;
SELECT test.ok(NOT has_function_privilege('anon','public.cms_staff_shift_decisions(uuid)','EXECUTE'),'anonymous read denied');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.staff_shift_decisions','INSERT'),'direct writes denied');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.ok(NOT (public.cms_staff_shift_decisions(test.id('aru'))->>'can_decide')::boolean,'Reception can see statuses but cannot act');
SELECT test.denied($q$SELECT test.shift_decide('absent','absent','Confirmed','denied-reception')$q$,'Reception cannot mark absent');
SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,true);
SELECT test.denied($q$SELECT test.shift_decide('cancel','cancelled','Roster instruction','denied-finance')$q$,'Finance cannot cancel operational shifts');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.denied($q$SELECT public.cms_staff_shift_decisions(test.id('aru'))$q$,'foreign casino cannot see the decision list');
SELECT test.denied($q$SELECT test.shift_decide('absent','absent','Confirmed','denied-foreign')$q$,'foreign casino cannot write');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.reject($q$SELECT test.shift_decide('absent','absent',' ','empty')$q$,'reason','a reason is required');
SELECT test.reject($q$SELECT test.shift_decide('upcoming','absent','Confirmed','future')$q$,'outside','absence only after shift starts');
SELECT test.reject($q$SELECT test.shift_decide('past','cancelled','Roster instruction','past')$q$,'outside','previous business day guarded');
SELECT test.reject($q$SELECT test.shift_decide('occupied','absent','Confirmed','occupied')$q$,'already recorded','existing open shift blocks decision');
SELECT test.reject($q$SELECT test.shift_decide('unknown','absent','Confirmed','unknown')$q$,'already recorded','linked attendance with unknown times also blocks absence');
SELECT test.ok(test.shift_decide('absent','absent','Confirmed','repeat')=test.shift_decide('absent','absent','Confirmed','repeat'),'identical request is idempotent');
SELECT test.reject($q$SELECT test.shift_decide('absent','absent','Different','repeat')$q$,'Idempotency key','same key with another payload rejected');
SELECT test.reject($q$SELECT test.shift_decide('absent','cancelled','Roster instruction','duplicate')$q$,'already recorded','new request cannot override active decision');
SELECT test.shift_decide('late','absent','No entry in log','late');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(test.shift_decide('cancel','cancelled','Confirmed by duty manager','cancel')=test.shift_decide('cancel','cancelled','Confirmed by duty manager','cancel'),'cancellation without duplicate decision on retry');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_shift_decisions(test.id('aru'))->'rows') r
 WHERE r->>'status'='cancelled' AND r->>'reason'='Confirmed by duty manager'),'HR can cancel, with a reason');
SELECT test.reject($q$SELECT test.shift_decide('cancel','withdrawn','Reason','stale-undo',test.id('wrong'))$q$,'decision changed','withdrawal requires the displayed decision');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,true);
SELECT test.shift_decide('cancel','withdrawn','Shift remains scheduled','undo',
 (SELECT (r->>'id')::uuid FROM jsonb_array_elements(public.cms_staff_shift_decisions(test.id('aru'))->'rows') r WHERE r->>'employee_id'=test.id('decision-cancel')::text));
SELECT set_config('test.shift_clock','2026-12-22 08:00:00+03',true);
SELECT test.shift_decide('overnight','cancelled','Confirmed before the end','overnight');
SELECT set_config('test.shift_clock','2026-12-22 19:00:00+03',true);
SELECT test.reject($q$SELECT test.shift_decide('absent','cancelled','Too late','duplicate-after')$q$,'already recorded','finished active decision preserved');
SELECT test.reject($q$SELECT test.shift_decide('cancel','cancelled','Too late','after-ended')$q$,'already ended','ended shift cannot be cancelled');

RESET ROLE;
SELECT test.ok((SELECT count(*)=5 FROM people_private.staff_shift_decisions),'both commands, withdrawal and overnight shift append exactly one record each');
SELECT test.ok((SELECT count(*)=8 FROM public.staff_rota WHERE id IN
 (SELECT test.id('decision-plan-'||x) FROM unnest(ARRAY['absent','cancel','late','upcoming','past','occupied','unknown','overnight']) x)),
 'original planned shifts remain');
SELECT test.ok(NOT EXISTS(SELECT FROM public.staff_attendance WHERE employee_id IN
 (SELECT employee_id FROM people_private.staff_shift_decisions)) AND NOT EXISTS(SELECT FROM public.dealer_attendance WHERE employee_id IN
 (SELECT employee_id FROM people_private.staff_shift_decisions)),'no employee-day attendance writes');
SELECT test.reject($q$DELETE FROM people_private.staff_shift_decisions WHERE decision='absent'$q$,'Append-only','audit history immutable');

-- Run the deployed receiver logic with a purely synthetic source. Replay the same delivery.
INSERT INTO people_private.aru_hikvision_source(source_id,casino_id,terminal_serial,first_live_at,pilot_employee_id,enabled)
VALUES(test.id('decision-terminal'),test.id('aru'),'SYNTHETIC-SHIFT-DECISIONS','2026-12-21 00:00:00+03','700999',true);
SELECT test.ok(people_private.aru_hikvision_record(source,
 jsonb_build_object('source_event_id','21','employee_id',
   (SELECT employee_no FROM people_private.hr_numbers WHERE employee_id=test.id('decision-late')),
   'action','start','occurred_at','2026-12-22T09:04:00+03:00'),source.first_live_at
 )->>'status'='accepted','real receiver accepts delayed device start after decision')
FROM people_private.aru_hikvision_source source WHERE source.source_id=test.id('decision-terminal');
SELECT test.ok(people_private.aru_hikvision_record(source,
 jsonb_build_object('source_event_id','21','employee_id',
   (SELECT employee_no FROM people_private.hr_numbers WHERE employee_id=test.id('decision-late')),
   'action','start','occurred_at','2026-12-22T09:04:00+03:00'),source.first_live_at
 )->>'status'='duplicate','real receiver ignores replay of that delivery')
FROM people_private.aru_hikvision_source source WHERE source.source_id=test.id('decision-terminal');
SELECT test.ok((SELECT count(*)=1 FROM people_private.sessions session
 CROSS JOIN LATERAL people_private.staff_effective(session.id) fact
 WHERE session.employee_id=test.id('decision-late') AND fact.method='hikvision'
 AND fact.occurred_at='2026-12-22 09:04:00+03'),'exactly one confirmed fact with the original time');
SELECT test.ok(people_private.aru_hikvision_record(source,
 jsonb_build_object('source_event_id','22','employee_id',
   (SELECT employee_no FROM people_private.hr_numbers WHERE employee_id=test.id('decision-overnight')),
   'action','start','occurred_at','2026-12-22T08:10:00+03:00'),source.first_live_at
 )->>'status'='accepted','real receiver accepts a check-in for a cancelled overnight shift')
FROM people_private.aru_hikvision_source source WHERE source.source_id=test.id('decision-terminal');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_shift_decisions(test.id('aru'))->'rows') r
 WHERE r->>'status'='review' AND r->>'decision'='absent' AND r->>'employee_id'=test.id('decision-late')::text
 AND r->>'reason' IS NULL),'replay moves absence into review, and Reception does not see private reasons');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_shift_decisions(test.id('aru'))->'rows') r
 WHERE r->>'status'='review' AND r->>'decision'='cancelled' AND r->>'employee_id'=test.id('decision-overnight')::text),
 'late fact also sends cancellation to review');
SELECT set_config('test.shift_clock','2026-12-23 08:00:00+03',true);
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_shift_decisions(test.id('aru'))->'rows') r
 WHERE r->>'status'='review' AND r->>'employee_id'=test.id('decision-late')::text),'unresolved replay remains discoverable on the next business day');
ROLLBACK;
