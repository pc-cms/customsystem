-- Disposable CMS database and existing people-release fixtures only.
UPDATE public.casinos SET code = 'ARU' WHERE id = test.id('aru');
INSERT INTO auth.users(id) VALUES (test.id('hik-collector'));
INSERT INTO people_private.staff_actual_sites (casino_id, enabled)
VALUES (test.id('aru'), true) ON CONFLICT (casino_id) DO UPDATE SET enabled = EXCLUDED.enabled;
INSERT INTO public.employees (id, casino_id, full_name, department, position) VALUES
(test.id('hik-employee'), test.id('aru'), 'Synthetic Employee', 'Floor', 'Receptionist'),
(test.id('hik-pilot'), test.id('aru'), 'Synthetic Pilot', 'Floor', 'Receptionist');
INSERT INTO people_private.hr_numbers(casino_id, employee_id, employee_no, assigned_by) VALUES
(test.id('aru'), test.id('hik-employee'), '0007ARU', test.id('manager')),
(test.id('aru'), test.id('hik-pilot'), '0008ARU', test.id('manager'));
INSERT INTO public.staff_rota(id, casino_id, employee_id, date, shift, created_by)
VALUES (test.id('hik-slot'), test.id('aru'), test.id('hik-employee'), '2026-11-30', 'N', test.id('manager'));
INSERT INTO people_private.aru_hikvision_source(collector_user, casino_id, terminal_serial, first_live_at, pilot_employee_id)
VALUES (test.id('hik-collector'), test.id('aru'), 'SYNTHETIC', '2026-11-30T20:00:00+03:00', '0008ARU');

CREATE FUNCTION test.hik_status(n text, t text, mark text, employee text DEFAULT '0007ARU') RETURNS text
LANGUAGE sql AS $$
    SELECT public.cms_aru_hikvision_attendance(jsonb_build_object(
        'source_event_id', n, 'occurred_at', t, 'action', mark, 'employee_id', employee
    ))->>'status'
$$;
SELECT set_config('request.jwt.claim.sub', test.id('manager')::text, false);
SET ROLE authenticated;
SELECT test.denied($q$ SELECT public.cms_aru_hikvision_attendance() $q$, 'ordinary CMS user cannot send marks');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', test.id('hik-collector')::text, false);
SET ROLE authenticated;
SELECT test.ok(public.cms_aru_hikvision_attendance()->>'status' = 'disabled', 'newly registered receiver stays disabled');
RESET ROLE;
UPDATE people_private.aru_hikvision_source SET enabled = true;
SET ROLE authenticated;
SELECT test.ok(public.cms_aru_hikvision_attendance()->>'terminal_serial' = 'SYNTHETIC', 'ready signal is bound to the selected device');
SELECT test.ok(test.hik_status('01','2026-11-30T19:00:00+03:00','start') = 'before_cutover', 'no replay from before cutover');
SELECT test.ok(test.hik_status('01','2026-11-30T21:00:00+03:00','start','0008ARU') = 'pilot', 'pilot stays excluded even with a valid staff ID');
SELECT test.ok(test.hik_status('02','2026-11-30T21:00:00+03:00','start','7ARU') = 'review_mapping', 'leading zeros are significant');
SELECT test.ok(test.hik_status('02','2026-11-30T21:10:00+03:00','temporary_exit') = 'review_order', 'a break requires an open shift');
SELECT test.ok(public.cms_aru_hikvision_attendance('{"source_event_id":"2","employee_id":"0007ARU","occurred_at":"2026-11-30T21:00:00+03:00","action":"start","picture":""}')->>'status' = 'invalid', 'rejects extra payload fields');
SELECT test.ok(test.hik_status('1','2026-11-30T21:00:00+03:00','start') = 'accepted', 'check-in');
SELECT test.ok(test.hik_status('1','2026-11-30T21:00:00+03:00','start') = 'duplicate', 'same event is idempotent');
SELECT test.ok(test.hik_status('1','2026-11-30T21:00:01+03:00','start') = 'conflict', 'changed replay is flagged');
SELECT test.ok(test.hik_status('2','2026-11-30T22:00:00+03:00','temporary_exit') = 'accepted', 'break out');
SELECT test.ok(test.hik_status('3','2026-11-30T22:15:00+03:00','return') = 'accepted', 'break in');
SELECT test.ok(test.hik_status('4','2026-12-01T05:00:00+03:00','end') = 'accepted', 'overnight checkout');
RESET ROLE;
SELECT test.ok((SELECT count(*) = 4 FROM people_private.aru_hikvision_facts), 'exactly four recorded terminal marks');
SELECT test.ok((SELECT p.state = 'ended' AND p.event_count = 4 FROM people_private.staff_projections p
JOIN people_private.sessions s ON s.id = p.session_id WHERE s.employee_id = test.id('hik-employee')), 'normal CMS projection sees all four marks');
SELECT test.ok((SELECT count(*) = 0 FROM people_private.sessions WHERE employee_id = test.id('hik-pilot')), 'pilot created no session');
SELECT set_config('request.jwt.claim.sub', test.id('manager')::text, false);
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-11-01')) row
WHERE row->>'employee_id' = test.id('hik-employee')::text AND row#>>'{events,0,method}' = 'hikvision'
AND (row->>'seconds')::numeric = 28800 AND jsonb_array_length(row->'events') = 4), 'monthly CMS shows the four terminal marks under its existing elapsed time rule');
RESET ROLE;
