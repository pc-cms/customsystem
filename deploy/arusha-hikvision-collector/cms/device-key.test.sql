-- Synthetic fixtures only, run in the same disposable transaction as receiver.test.sql.
UPDATE public.casinos SET code='OTHER' WHERE id=test.id('other');
INSERT INTO people_private.staff_actual_sites(casino_id,enabled) VALUES (test.id('other'),true)
ON CONFLICT (casino_id) DO UPDATE SET enabled=true;
INSERT INTO people_private.aru_hikvision_source(casino_id,terminal_serial,first_live_at,pilot_employee_id,device_key_hash,enabled)
VALUES (test.id('other'),'SYNTHETIC-OTHER','2026-11-30T20:00:00+03:00','100000',sha256(convert_to(repeat('b',64),'UTF8')),true);
UPDATE people_private.aru_hikvision_source SET device_key_hash=sha256(convert_to(repeat('a',64),'UTF8')),
 first_live_at='2026-12-06T20:00:00+03:00'
WHERE casino_id=test.id('aru');
INSERT INTO public.employees(id,casino_id,full_name,department,position)
VALUES(test.id('hik-device-employee'),test.id('aru'),'Synthetic device flow','Floor','Receptionist');
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
VALUES(test.id('hik-device-rota'),test.id('aru'),test.id('hik-device-employee'),'2026-12-06','N',test.id('manager'));
CREATE FUNCTION test.device_event(mark text, serial text, happened text) RETURNS jsonb
LANGUAGE sql AS $$
SELECT jsonb_build_object('source_event_id',serial,'employee_id',test.hik_id('hik-device-employee'),
 'occurred_at',happened,'action',mark)
$$;
CREATE FUNCTION test.send_device(event jsonb DEFAULT NULL) RETURNS text
LANGUAGE sql AS $$
SELECT public.cms_aru_hikvision_device('SYNTHETIC','2026-12-06T20:00:00+03:00',event)->>'status'
$$;
SELECT set_config('request.headers','{}',false);
SET ROLE anon;
SELECT test.denied($q$SELECT test.send_device()$q$,'missing device credential rejected');
SELECT test.denied($q$SELECT * FROM people_private.aru_hikvision_source$q$,'device role cannot read sources');
SELECT test.denied($q$SELECT * FROM people_private.aru_hikvision_facts$q$,'device role cannot read facts');
SELECT set_config('request.headers',jsonb_build_object('x-hikvision-key',repeat('c',64))::text,false);
SELECT test.denied($q$SELECT test.send_device()$q$,'incorrect device credential rejected');
SELECT set_config('request.headers',jsonb_build_object('x-hikvision-key',repeat('b',64))::text,false);
SELECT test.denied($q$SELECT public.cms_aru_hikvision_device('SYNTHETIC-OTHER','2026-11-30T20:00:00+03:00')$q$,'valid device hash for a different casino rejected');
SELECT set_config('request.headers',jsonb_build_object('x-hikvision-key',repeat('a',64))::text,false);
SELECT test.denied($q$SELECT public.cms_aru_hikvision_device('SYNTHETIC-OTHER','2026-12-06T20:00:00+03:00')$q$,'valid key with different terminal serial rejected');
SELECT test.ok(public.cms_aru_hikvision_device('SYNTHETIC','2026-12-06T20:00:00+03:00')='{"status":"disabled"}'::jsonb,'disabled health check returns no device or attendance data');
SELECT test.ok(test.send_device(test.device_event('start','701','2026-12-06T20:05:00+03:00'))='disabled','disabled registration blocks writes');
SELECT test.ok(public.cms_aru_hikvision_device('SYNTHETIC','2026-12-06T20:00:01+03:00')->>'status'='cutover_changed','changed client cutoff is rejected');
RESET ROLE;
UPDATE people_private.aru_hikvision_source SET enabled=true WHERE casino_id=test.id('aru');
SET ROLE anon;
SELECT test.ok(test.send_device(jsonb_build_object('too_big',repeat('x',2048)))='invalid','oversized device body rejected');
SELECT test.ok(test.send_device(test.device_event('start','700','2026-12-06T19:59:59+03:00'))='before_cutover','historical event excluded');
SELECT test.ok(test.send_device(test.device_event('start','701','2026-12-06T20:05:00+03:00'))='accepted','device check-in accepted');
SELECT test.ok(test.send_device(test.device_event('start','701','2026-12-06T20:05:00+03:00'))='duplicate','device replay deduplicated');
SELECT test.ok(test.send_device(test.device_event('temporary_exit','702','2026-12-06T21:00:00+03:00'))='accepted','device break out accepted');
SELECT test.ok(test.send_device(test.device_event('return','703','2026-12-06T21:05:00+03:00'))='accepted','device break in accepted');
SELECT test.ok(test.send_device(test.device_event('end','704','2026-12-07T01:45:00+03:00'))='accepted','device check-out accepted');
RESET ROLE;
SELECT test.ok((SELECT count(*)=4 FROM people_private.aru_hikvision_facts WHERE employee_id=test.id('hik-device-employee')),'exactly four device facts persist despite replay');
UPDATE people_private.aru_hikvision_source SET device_key_revoked_at=now() WHERE casino_id=test.id('aru');
SET ROLE anon;
SELECT test.denied($q$SELECT test.send_device()$q$,'revoked credential rejected');
RESET ROLE;
