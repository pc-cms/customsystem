-- Isolated PostgreSQL fixture only. The registry must stay off outside this fixture.
UPDATE public.casinos SET code='ARU' WHERE id=test.id('aru');
INSERT INTO public.employees(id,casino_id,full_name,department,position) VALUES(test.id('a-person'),test.id('aru'),'Synthetic C','Floor','Receptionist');
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
 VALUES(test.id('a-slot'),test.id('aru'),test.id('a-person'),'2026-11-30','N',test.id('manager'));
INSERT INTO people_private.device_sources(id,casino_id,device_id,profile_verified,enabled)
 VALUES(test.id('a-source'),test.id('aru'),'SYN-A',true,true);
INSERT INTO people_private.hik_sources(source_id,provider,profile_checked,images_disabled) VALUES(test.id('a-source'),'anviz',true,true);
INSERT INTO people_private.device_employee_map VALUES(test.id('a-source'),'0008',test.id('a-person'),test.id('manager'));
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_terminal_health(test.id('aru'))$q$,'diagnostics reserved for Super Admin');
SELECT test.denied($q$SELECT people_private.anviz_accept(test.id('aru'),test.id('a-source'),test.id('wrong'))$q$,'no browser promotion');
SELECT public.cms_device_attendance_stage(test.id('aru'),test.id('a-source'),
 '[{"source_event_id":"1","device_employee_id":"0008","local_time":"2026-11-30 21:00:00","direction":"IN"}]',test.id('batch1'));
SELECT public.cms_device_attendance_stage(test.id('aru'),test.id('a-source'),
 '[{"source_event_id":"1","device_employee_id":"0008","local_time":"2026-11-30 21:00:00","direction":"IN"},
 {"source_event_id":"2","device_employee_id":"0008","local_time":"2026-11-30 22:00:00","direction":"2"},
 {"source_event_id":"3","device_employee_id":"0008","local_time":"2026-11-30 22:15:00","direction":"2"},
 {"source_event_id":"4","device_employee_id":"0008","local_time":"2026-12-01 05:00:00","direction":"OUT"},
 {"source_event_id":"5","device_employee_id":"0999","local_time":"2026-12-01 05:01:00","direction":"OUT"}]',test.id('batch2'));
RESET ROLE;
CREATE FUNCTION test.anviz(n text) RETURNS text LANGUAGE sql AS $$
 SELECT people_private.anviz_accept(test.id('aru'),source_id,id) FROM people_private.device_staged_events WHERE source_event_id=n
$$;
SELECT test.ok(test.anviz('1')='disabled','staging cannot alter presence by default');
UPDATE people_private.hik_sources SET events_enabled=true WHERE source_id=test.id('a-source');
SELECT test.ok(test.anviz('1')='accepted','reviewed Anviz IN');
SELECT test.ok(test.anviz('1')='duplicate','restart is idempotent');
SELECT test.ok(test.anviz('4')='accepted','reviewed Anviz OUT');
SELECT test.ok((SELECT count(*)=2 FROM people_private.hik_facts WHERE provider='anviz'),'ambiguous pair never written');
SELECT people_private.terminal_result(test.id('aru'),test.id('a-source'),'empty_sync');
SELECT people_private.terminal_result(test.id('aru'),test.id('a-source'),'failed_sync');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_terminal_health(test.id('aru'))) h WHERE h->>'provider'='anviz' AND h->>'latest'='failed_sync' AND h->>'last_success' IS NOT NULL AND h->>'duplicates'='2' AND h->>'unknown'='1' AND (h->>'errors')::int>=3),'health separates failed, empty, unmapped and duplicate');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-11-01')) s WHERE s->>'employee_id'=test.id('a-person')::text AND s#>>'{events,0,method}'='anviz' AND (s->>'seconds')::numeric=28800),'same monthly ledger for Anviz');
RESET ROLE;
