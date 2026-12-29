-- Exact requested overnight example, both ARU and an enabled non-ARU Staff site.
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT '2026-12-29T10:47:00+03:00'::timestamptz $$;
INSERT INTO public.casinos(id,name,code) VALUES(test.id('journal-dod'),'Synthetic Dodoma','DOD');
INSERT INTO people_private.flags(casino_id,reception_staff) VALUES(test.id('journal-dod'),true);
INSERT INTO people_private.staff_actual_sites(casino_id,enabled) VALUES(test.id('journal-dod'),true);
INSERT INTO people_private.aru_hikvision_source VALUES(test.id('journal-dod-source'),test.id('flow-manager'),test.id('journal-dod'),'SYNTHETIC-DOD-SERIAL','2026-12-01T00:00:00+03:00','PILOT',true);
INSERT INTO public.user_casino_access(user_id,casino_id,granted_by) VALUES(test.id('flow-manager'),test.id('journal-dod'),test.id('flow-manager'));
INSERT INTO public.shift_codes(casino_id,department,code,start_time,end_time,is_working,hours)
SELECT c,'office',code,starts::time,ends::time,true,hours FROM unnest(ARRAY[test.id('flow-aru'),test.id('journal-dod')])c
CROSS JOIN (VALUES('JN','19:00','06:00',11),('JD','07:00','18:00',11))v(code,starts,ends,hours);
CREATE FUNCTION test.journal_push(c uuid,number text,serial text,at_time text,action text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE source people_private.aru_hikvision_source; BEGIN
 SELECT * INTO source FROM people_private.aru_hikvision_source WHERE casino_id=c;
 RETURN people_private.aru_hikvision_record(source,jsonb_build_object('source_event_id',serial,'employee_id',number,'occurred_at',at_time,'action',action),source.first_live_at)->>'status'; END $$;
CREATE TABLE test.journal_next_before(id uuid PRIMARY KEY, fingerprint text);
DO $$ DECLARE c uuid; person uuid; sid uuid; last_status text; next_id uuid; result jsonb; n text; BEGIN
 FOREACH c IN ARRAY ARRAY[test.id('flow-aru'),test.id('journal-dod')] LOOP
  n:=CASE WHEN c=test.id('flow-aru') THEN 'JARU' ELSE 'JDOD' END;
  person:=test.id(n);
  INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) VALUES(person,c,'Synthetic overnight example','Office','IT',0);
  INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,assigned_by) VALUES(c,person,n,test.id('flow-manager'));
  INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) VALUES(test.id(n||'night'),c,person,'2026-12-28','JN',test.id('flow-manager')),(test.id(n||'day'),c,person,'2026-12-29','JD',test.id('flow-manager'));
  PERFORM test.ok(test.journal_push(c,n,CASE WHEN n='JARU' THEN '901' ELSE '911' END,'2026-12-28T19:00:00+03:00','start')='accepted',n||' original 19:00 start');
  PERFORM test.ok(test.journal_push(c,n,CASE WHEN n='JARU' THEN '902' ELSE '912' END,'2026-12-29T07:05:00+03:00','start')='accepted',n||' next 07:05 arrival');
  SELECT session_id INTO STRICT sid FROM people_private.staff_journal_sessions(c,'2026-12-28') WHERE employee_id=person;
  SELECT session_id INTO STRICT next_id FROM people_private.staff_journal_sessions(c,'2026-12-29') WHERE employee_id=person;
  INSERT INTO test.journal_next_before VALUES(next_id,people_private.staff_fingerprint(next_id));
  PERFORM set_config('request.jwt.claim.sub',test.id(CASE WHEN n='JARU' THEN 'journal-finance' ELSE 'flow-manager' END)::text,false);
  result:=public.cms_staff_day_checkout(c,sid,'2026-12-28','2026-12-29T06:00:00+03:00','Actual overnight exit confirmed',people_private.staff_fingerprint(sid),test.id(n||'save'));
  PERFORM test.ok(result->>'status'='saved',n||' yesterday single-save correction');
  last_status:=test.journal_push(c,n,CASE WHEN n='JARU' THEN '903' ELSE '913' END,'2026-12-29T06:00:00+03:00','end');
  PERFORM test.ok(last_status IN('review_order','conflict','duplicate'),n||' late native exit explicitly reviewed or deduplicated');
  PERFORM test.ok((SELECT count(*)=1 FROM people_private.staff_effective(sid) WHERE kind='end' AND occurred_at='2026-12-29T06:00:00+03:00'),n||' exactly one effective actual exit');
  PERFORM test.ok((SELECT fingerprint=people_private.staff_fingerprint(id) FROM test.journal_next_before WHERE id=next_id),n||' next shift facts unchanged');
  PERFORM test.ok((SELECT state='inside' AND effective_opened_at='2026-12-29T07:05:00+03:00' FROM people_private.staff_projections WHERE session_id=next_id),n||' next shift remains active at actual 07:05');
 END LOOP;
END $$;
SELECT set_config('request.jwt.claim.sub',test.id('flow-foreign')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_day_journal(test.id('journal-dod'),'2026-12-28')$q$,'non-ARU journal denies foreign manager');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('flow-manager')::text,false);
