INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
 SELECT test.id(r),test.id('flow-aru'),'Synthetic '||r,'Office','IT',0 FROM unnest(ARRAY['EXTRA','BREAK','DESK']) r;
INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,assigned_by)
 SELECT test.id('flow-aru'),test.id(r),r,test.id('flow-manager') FROM unnest(ARRAY['EXTRA','BREAK','DESK']) r;
SELECT test.ok(test.flow('701','EXTRA','2026-12-24T07:00:00+03:00','start')='accepted','extra start');
SELECT test.ok(test.flow('702','BREAK','2026-12-24T21:00:00+03:00','start')='accepted','extra late start');
SELECT test.ok(test.flow('703','BREAK','2026-12-25T02:00:00+03:00','temporary_exit')='accepted','open overnight break');
SELECT test.ok(test.flow('704','EXTRA','2026-12-25T06:59:59+03:00','start')='review_order','prior day until 07:00');
SELECT test.ok(test.flow('705','BREAK','2026-12-25T06:59:59+03:00','start')='review_order','no early break rollover');
SELECT test.ok(test.flow('706','EXTRA','2026-12-25T07:00:00+03:00','start')='accepted','07:00 unplanned start');
SELECT test.ok(test.flow('707','BREAK','2026-12-25T07:00:00+03:00','start')='accepted','07:00 unplanned start after break');
SELECT test.ok(test.flow('707','BREAK','2026-12-25T07:00:00+03:00','start')='duplicate','safe replay');
SELECT test.ok(test.flow('708','EXTRA','2026-12-25T07:01:00+03:00','start')='review_order','no same day rollover');
SELECT test.ok((SELECT count(*)=2 AND count(DISTINCT previous_state)=2 AND bool_and(s.state='incomplete' AND r.occurred_at='2026-12-25 07:00+03')
 FROM people_private.staff_session_rollovers r JOIN people_private.sessions s ON s.id=r.session_id
 WHERE r.employee_id IN(test.id('BREAK'),test.id('EXTRA'))),'terminal uses actual timestamp and preserves both incomplete sessions');
SELECT test.ok(test.flow('709','DESK','2026-12-25T22:00:00+03:00','start')='accepted','open before manual arrival');
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT '2026-12-26T07:00:00+03:00'::timestamptz $$;
SELECT set_config('request.jwt.claim.sub',test.id('flow-manager')::text,false);
SELECT public.cms_staff_manual_record(test.id('flow-aru'),test.id('DESK'),'start','desk',test.id('desk-save'),NULL,'Extra cover') FROM generate_series(1,2);
SELECT test.ok((SELECT count(*)=1 FROM people_private.staff_session_rollovers WHERE employee_id=test.id('DESK') AND actor_id=test.id('flow-manager')),'one operator and audit despite retry');
SELECT test.ok((SELECT count(*)=1 FROM people_private.sessions WHERE employee_id=test.id('DESK') AND state='inside' AND unplanned_reason='Extra cover'),'one new shift with reason');
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.aru_hikvision_facts WHERE kind IN ('end','return')) AND NOT EXISTS(SELECT FROM people_private.presence_events WHERE kind IN ('end','return')),'no invented checkout or return');
