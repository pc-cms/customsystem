-- Run only in the disposable acceptance fixture. All keys, people and marks are synthetic.
UPDATE public.casinos SET code='ARU' WHERE id=test.id('aru');
INSERT INTO people_private.staff_actual_sites(casino_id,enabled) VALUES(test.id('aru'),true)
ON CONFLICT (casino_id) DO UPDATE SET enabled=true;
INSERT INTO people_private.aru_hikvision_source(casino_id,terminal_serial,first_live_at,pilot_employee_id,device_key_hash,enabled)
VALUES(test.id('aru'),'SYNTHETIC-EARLY','2026-12-16T18:00:00+03:00','100000',sha256(convert_to(repeat('a',64),'UTF8')),true);
INSERT INTO public.employees(id,casino_id,full_name,department,position)
SELECT test.id(n),test.id('aru'),'Synthetic early check-in','Floor','Receptionist'
FROM unnest(ARRAY['early','on-time','too-far','overnight-early','ambiguous-early','no-plan']) n;
INSERT INTO public.shift_codes(id,casino_id,department,code,start_time,end_time,is_working)
VALUES(test.id('early-day'),test.id('aru'),'floor','M','18:00','22:00',true),
(test.id('early-next'),test.id('aru'),'floor','X','00:00','04:00',true),
(test.id('early-duplicate-plan'),test.id('aru'),'floor','SW','18:15','22:15',true);
UPDATE public.shift_codes SET hours=4 WHERE id=test.id('early-day');
CREATE TABLE IF NOT EXISTS public.attendance_hours(casino_id uuid,employee_id uuid,date date);
CREATE TABLE IF NOT EXISTS public.staff_attendance(casino_id uuid,employee_id uuid,date date,value text,
 recorded_by uuid, UNIQUE(casino_id,employee_id,date));
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) VALUES
(test.id('early-plan'),test.id('aru'),test.id('early'),'2026-12-17','M',test.id('manager')),
(test.id('on-time-plan'),test.id('aru'),test.id('on-time'),'2026-12-17','M',test.id('manager')),
(test.id('far-plan'),test.id('aru'),test.id('too-far'),'2026-12-17','M',test.id('manager')),
(test.id('midnight-plan'),test.id('aru'),test.id('overnight-early'),'2026-12-18','X',test.id('manager')),
(test.id('ambiguous-plan'),test.id('aru'),test.id('ambiguous-early'),'2026-12-17','M',test.id('manager'));
INSERT INTO public.pit_rota(id,casino_id,employee_id,date,shift,created_by) VALUES
(test.id('ambiguous-second'),test.id('aru'),test.id('ambiguous-early'),'2026-12-17','SW',test.id('manager'));
CREATE FUNCTION test.early_employee(p_person text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT employee_no FROM people_private.hr_numbers WHERE employee_id=test.id(p_person)
$$;
CREATE FUNCTION test.early_device(person text, event text, stamp text, action text DEFAULT 'start') RETURNS text
LANGUAGE sql AS $$
 SELECT public.cms_aru_hikvision_device('SYNTHETIC-EARLY','2026-12-16T18:00:00+03:00',jsonb_build_object(
   'source_event_id',event,'employee_id',test.early_employee(person),'occurred_at',stamp,'action',action))->>'status'
$$;
SELECT set_config('request.headers',jsonb_build_object('x-hikvision-key',repeat('a',64))::text,false);
SET ROLE anon;
SELECT test.ok(test.early_device('early','1','2026-12-16T17:59:59+03:00')='before_cutover','cutoff is still absolute');
SELECT test.ok(test.early_device('too-far','2','2026-12-17T16:59:59+03:00')='accepted','a start outside the upcoming shift window opens Extra');
SELECT test.ok(test.early_device('no-plan','3','2026-12-17T17:50:00+03:00')='accepted','no Rota opens an Extra shift');
SELECT test.ok(test.early_device('ambiguous-early','4','2026-12-17T17:45:00+03:00')='review_plan','two upcoming shifts stay on review');
SELECT test.ok(test.early_device('early','5','2026-12-17T17:00:00+03:00')='accepted','exactly one hour early is accepted');
SELECT test.ok(test.early_device('early','5','2026-12-17T17:00:00+03:00')='duplicate','early acceptance remains idempotent');
SELECT test.ok(test.early_device('early','6','2026-12-17T21:00:00+03:00','end')='accepted','checkout closes the early session');
SELECT test.ok(test.early_device('overnight-early','7','2026-12-17T23:55:00+03:00')='accepted','arrival just before midnight binds to next day');
SELECT test.ok(test.early_device('on-time','8','2026-12-17T18:00:00+03:00')='accepted','on-time arrival still works');
SELECT test.ok(test.early_device('on-time','9','2026-12-17T22:00:00+03:00','end')='accepted','on-time shift closes normally');
SELECT test.ok(test.early_device('no-plan','3','2026-12-17T17:50:00+03:00')='duplicate','Extra delivery remains idempotent');
SELECT test.ok(test.early_device('no-plan','10','2026-12-17T17:51:00+03:00')='review_order','a second start cannot open another Extra session');
SELECT test.ok(test.early_device('no-plan','11','2026-12-17T19:00:00+03:00','temporary_exit')='accepted','Extra break is recorded');
SELECT test.ok(test.early_device('no-plan','12','2026-12-17T19:15:00+03:00','return')='accepted','Extra return is recorded');
SELECT test.ok(test.early_device('no-plan','13','2026-12-18T00:25:00+03:00','end')='accepted','Extra checkout may cross midnight');
SELECT test.ok(test.early_device('no-plan','13','2026-12-18T00:25:00+03:00','end')='duplicate','Extra checkout replay is idempotent');
SELECT test.ok(test.early_device('too-far','14','2026-12-18T17:00:00+03:00','end')='review_order','a stale Extra is held for review');
RESET ROLE;
SELECT test.ok((SELECT count(*)=10 FROM people_private.aru_hikvision_facts),'only the accepted facts are stored');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) x
WHERE x->>'employee_id'=test.id('early')::text AND (x->>'start_at')::timestamptz='2026-12-17T17:00:00+03:00'
AND x->>'status'='closed' AND (x->>'seconds')::numeric=14400),'Attendance shows the observed start and elapsed time');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) x
WHERE x->>'employee_id'=test.id('overnight-early')::text AND x->>'day'='2026-12-18'
AND (x->>'start_at')::timestamptz='2026-12-17T23:55:00+03:00'),'overnight tab shows actual timestamp on the scheduled day');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) x
WHERE x->>'employee_id'=test.id('no-plan')::text AND x->>'day'='2026-12-17'
AND x->>'shift'='E' AND x->>'status'='closed' AND (x->>'seconds')::numeric=23700
AND jsonb_array_length(x->'events')=4),'Actuals show Extra, actual elapsed seconds and both break marks');
RESET ROLE;
SELECT test.ok(public.attendance_autofill_day(test.id('aru'),'2026-12-17')=1,'on-time attendance still autofills payable hours');
SELECT test.ok((SELECT count(*)=1 AND bool_and(employee_id=test.id('on-time')) FROM public.staff_attendance),'early attendance does not autofill payable hours');
