-- Disposable CMS database and existing people-release fixtures only.
UPDATE public.casinos SET code = 'ARU' WHERE id = test.id('aru');
INSERT INTO auth.users(id) VALUES (test.id('hik-collector'));
INSERT INTO people_private.staff_actual_sites (casino_id, enabled)
VALUES (test.id('aru'), true) ON CONFLICT (casino_id) DO UPDATE SET enabled = EXCLUDED.enabled;
INSERT INTO public.employees (id, casino_id, full_name, department, position) VALUES
(test.id('hik-employee'), test.id('aru'), 'Synthetic Employee', 'Floor', 'Receptionist'),
(test.id('hik-pilot'), test.id('aru'), 'Synthetic Pilot', 'Floor', 'Receptionist');
INSERT INTO public.staff_rota(id, casino_id, employee_id, date, shift, created_by)
VALUES (test.id('hik-slot'), test.id('aru'), test.id('hik-employee'), '2026-11-30', 'N', test.id('manager'));
CREATE FUNCTION test.hik_id(person_fixture text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    SELECT employee_no FROM people_private.hr_numbers WHERE employee_id = test.id(person_fixture)
$$;
INSERT INTO people_private.aru_hikvision_source(legacy_collector_user, casino_id, terminal_serial, first_live_at, pilot_employee_id)
VALUES (test.id('hik-collector'), test.id('aru'), 'SYNTHETIC', '2026-11-30T20:00:00+03:00', test.hik_id('hik-pilot'));

CREATE FUNCTION test.hik_status(n text, t text, mark text, employee text DEFAULT NULL) RETURNS text
LANGUAGE sql AS $$
    SELECT public.cms_aru_hikvision_attendance(jsonb_build_object(
        'source_event_id', n, 'occurred_at', t, 'action', mark, 'employee_id', coalesce(employee,test.hik_id('hik-employee'))
    ), current_setting('test.hik_cutover')::timestamptz)->>'status'
$$;
SELECT set_config('test.hik_cutover', '2026-11-30T20:00:00+03:00', false);
SELECT set_config('request.jwt.claim.sub', test.id('manager')::text, false);
SET ROLE authenticated;
SELECT test.denied($q$ SELECT public.cms_aru_hikvision_attendance() $q$, 'ordinary CMS user cannot send marks');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', test.id('hik-collector')::text, false);
SET ROLE authenticated;
SELECT test.ok(public.cms_aru_hikvision_attendance()->>'status' = 'disabled', 'newly registered receiver stays disabled');
RESET ROLE;
INSERT INTO public.user_roles(user_id,role) VALUES (test.id('hik-collector'),'reception');
SET ROLE authenticated;
SELECT test.denied($q$ SELECT public.cms_aru_hikvision_attendance() $q$, 'service identity with a CMS role is rejected');
RESET ROLE;
DELETE FROM public.user_roles WHERE user_id=test.id('hik-collector');
INSERT INTO public.user_casino_access(user_id,casino_id,granted_by) VALUES(test.id('hik-collector'),test.id('aru'),test.id('manager'));
SET ROLE authenticated;
SELECT test.denied($q$ SELECT public.cms_aru_hikvision_attendance() $q$, 'service identity with casino membership is rejected');
RESET ROLE;
DELETE FROM public.user_casino_access WHERE user_id=test.id('hik-collector');
INSERT INTO public.profiles(user_id,casino_id,display_name) VALUES(test.id('hik-collector'),test.id('aru'),'Synthetic service profile');
SET ROLE authenticated;
SELECT test.denied($q$ SELECT public.cms_aru_hikvision_attendance() $q$, 'service profile with a default casino is rejected');
RESET ROLE;
DELETE FROM public.profiles WHERE user_id=test.id('hik-collector');
UPDATE people_private.aru_hikvision_source SET enabled = true;
SET ROLE authenticated;
SELECT test.ok(public.cms_aru_hikvision_attendance()->>'terminal_serial' = 'SYNTHETIC', 'ready signal is bound to the selected device');
SELECT test.ok(test.hik_status('01','2026-11-30T19:00:00+03:00','start') = 'before_cutover', 'no replay from before cutover');
SELECT test.ok(test.hik_status('01','2026-11-30T21:00:00+03:00','start',test.hik_id('hik-pilot')) = 'pilot', 'pilot stays excluded even with a valid staff ID');
SELECT test.ok(test.hik_status('02','2026-11-30T21:00:00+03:00','start','0'||test.hik_id('hik-employee')) = 'review_mapping', 'leading zeros are significant');
SELECT test.ok(test.hik_status('02','2026-11-30T21:10:00+03:00','temporary_exit') = 'review_order', 'a break requires an open shift');
SELECT test.ok(public.cms_aru_hikvision_attendance('{"source_event_id":"2","employee_id":"0007ARU","occurred_at":"2026-11-30T21:00:00+03:00","action":"start","picture":""}', current_setting('test.hik_cutover')::timestamptz)->>'status' = 'invalid', 'rejects extra payload fields');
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

-- Rollout boundary fixtures. No production data or time changes.
UPDATE public.shift_codes SET start_time='18:00'::time, end_time='02:00'::time
WHERE casino_id=test.id('aru') AND department='floor' AND code='N';
INSERT INTO public.employees(id,casino_id,full_name,department,position)
VALUES (test.id('hik-reception-fallback'),test.id('aru'),'Synthetic fallback','Floor','Receptionist');
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
VALUES(test.id('hik-fallback-rota'),test.id('aru'),test.id('hik-reception-fallback'),'2026-12-02','N',test.id('manager'));
SELECT test.ok(EXISTS(SELECT FROM people_private.plans(test.id('aru'),'2026-12-02')
WHERE employee_id=test.id('hik-reception-fallback') AND starts_at='2026-12-02T18:00:00+03:00'),'18:00 shift loaded');
SELECT set_config('request.jwt.claim.sub',test.id('hik-collector')::text,false);
SET ROLE authenticated;
SELECT test.ok(test.hik_status('6','2026-12-02T17:55:00+03:00','start',test.hik_id('hik-reception-fallback'))='review_plan','17:55 check-in for an 18:00 shift stays in review');
SELECT test.ok(test.hik_status('1','2026-11-30T21:00:00+03:00','start')='duplicate','delayed original check-in after shift close is idempotent');
RESET ROLE;
ALTER TABLE people_private.presence_events ALTER COLUMN recorded_at SET DEFAULT '2026-12-02T18:00:00+03:00'::timestamptz;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES ('hik-reception-start',
    public.cms_staff_manual_record(test.id('aru'),test.id('hik-reception-fallback'),'start',
        'Synthetic desk',test.id('hik-manual-first'),NULL,'Synthesized fallback'));
SELECT test.ok((SELECT v->>'method'='manual_observation' FROM test.results WHERE k='hik-reception-start'),
    'Reception fallback opened a shift');
RESET ROLE;
ALTER TABLE people_private.presence_events ALTER COLUMN recorded_at SET DEFAULT clock_timestamp();
SELECT set_config('request.jwt.claim.sub',test.id('hik-collector')::text,false);
SET ROLE authenticated;
SELECT test.ok(test.hik_status('7','2026-12-02T18:01:00+03:00','start',test.hik_id('hik-reception-fallback'))='review_order','terminal check-in after Reception is held');
SELECT test.ok(test.hik_status('7','2026-12-02T18:01:00+03:00','start',test.hik_id('hik-reception-fallback'))='review_order','late replay of held event still cannot open another shift');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM people_private.sessions WHERE employee_id=test.id('hik-reception-fallback')),'one Reception session, no second shift');
SELECT test.ok((SELECT count(*)=0 FROM people_private.aru_hikvision_facts WHERE employee_id=test.id('hik-reception-fallback')),'held marks contribute no attendance time');

UPDATE people_private.aru_hikvision_source SET first_live_at='2026-12-02T18:02:00+03:00';
SELECT set_config('request.jwt.claim.sub',test.id('hik-collector')::text,false);
SET ROLE authenticated;
SELECT test.ok(test.hik_status('10','2026-12-02T18:01:00+03:00','end')='cutover_changed',
    'old queued mark cannot be acknowledged as before-cutover after a cutoff change');
SELECT test.ok(public.cms_aru_hikvision_attendance('{"action":"start"}')->>'status'='cutover_changed',
    'events must carry the collector cutoff');
SELECT set_config('test.hik_cutover', '2026-12-02T18:02:00+03:00', false);
SELECT test.ok(test.hik_status('8','2026-12-02T18:05:00+03:00','temporary_exit',test.hik_id('hik-reception-fallback'))='review_order','pre-cutover Reception shift stays manual');
SELECT test.ok(test.hik_status('9','2026-12-02T22:00:00+03:00','end',test.hik_id('hik-reception-fallback'))='review_order','terminal checkout cannot close a pre-cutover shift');
RESET ROLE;
SELECT test.ok((SELECT state='inside' FROM people_private.sessions WHERE employee_id=test.id('hik-reception-fallback')),'existing Reception shift is still open');

UPDATE people_private.aru_hikvision_source SET enabled=false;
SELECT set_config('request.jwt.claim.sub',test.id('hik-collector')::text,false);
SET ROLE authenticated;
SELECT test.ok(public.cms_aru_hikvision_attendance()->>'status'='disabled' AND public.cms_aru_hikvision_attendance()->>'terminal_serial'='SYNTHETIC','paused source proves its identity without recording');
SELECT test.ok(test.hik_status('9','2026-12-02T22:00:00+03:00','end',test.hik_id('hik-reception-fallback'))='disabled','paused source rejects every event');
RESET ROLE;
ALTER TABLE people_private.presence_events ALTER COLUMN recorded_at SET DEFAULT '2026-12-02T22:00:00+03:00'::timestamptz;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.ok(public.cms_staff_manual_record(test.id('aru'),test.id('hik-reception-fallback'),'end','Synthetic desk',test.id('hik-manual-fallback-end'),NULL,NULL)->>'method'='manual_observation','Reception can close its shift while terminal delivery is paused');
RESET ROLE;
ALTER TABLE people_private.presence_events ALTER COLUMN recorded_at SET DEFAULT clock_timestamp();
SELECT test.ok((SELECT count(*)=4 FROM people_private.aru_hikvision_facts),'pausing delivery retains the four previously recorded facts');

-- Duty manager refers source event 6 to Reception. Reception corrects the
-- existing start using the original terminal time; a different actor approves.
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('hik-correction',public.cms_staff_correction_propose(
    test.id('aru'),test.id('hik-reception-fallback'),
    (SELECT (v->>'session_id')::uuid FROM test.results WHERE k='hik-reception-start'),
    jsonb_build_array(jsonb_build_object(
        'operation','change_time','target_event_id',(SELECT v->>'event_id' FROM test.results WHERE k='hik-reception-start'),
        'occurred_at','2026-12-02T17:55:00+03:00'
    )),
    'Duty manager referred the verified early terminal check-in',
    'Hikvision Arusha / event 6 / review_plan',test.id('hik-propose-correction')));
SELECT test.ok((SELECT v->>'status'='pending' FROM test.results WHERE k='hik-correction'),
    'Reception submits the correction for independent review');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('hik-actual-before',
    public.cms_staff_actual_month(test.id('aru'),'2026-12-01'));
SELECT test.ok(EXISTS(SELECT FROM test.results r CROSS JOIN LATERAL jsonb_array_elements(r.v) item
    WHERE r.k='hik-actual-before' AND item->>'employee_id'=test.id('hik-reception-fallback')::text
      AND (item#>>'{events,0,time}')::timestamptz='2026-12-02T18:00:00+03:00'),
    'proposal leaves the timesheet unchanged until approval');
INSERT INTO test.results VALUES('hik-review',public.cms_staff_correction_review(
    (SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='hik-correction'),
    true,true,'Original 17:55 EAT terminal record independently checked',test.id('hik-approve-correction')));
SELECT test.ok((SELECT v FROM test.results WHERE k='hik-review')=public.cms_staff_correction_review(
    (SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='hik-correction'),
    true,true,'Original 17:55 EAT terminal record independently checked',test.id('hik-approve-correction')),
    'replayed approval returns the same outcome');
SELECT test.ok((SELECT count(*)=1 AND bool_and(
    item->>'status'='closed' AND (item->>'seconds')::numeric=14700
    AND jsonb_array_length(item->'events')=2
    AND item#>>'{events,0,kind}'='start'
    AND (item#>>'{events,0,time}')::timestamptz='2026-12-02T17:55:00+03:00'
    AND (item#>>'{events,0,corrected}')::boolean
    AND item#>>'{events,1,kind}'='end'
    ) FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) item
    WHERE item->>'employee_id'=test.id('hik-reception-fallback')::text),
    'the monthly view has one shift and one check-in at the original terminal time');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 AND bool_and(
    p.actor_id=test.id('reception') AND r.actor_id=test.id('manager')
    AND r.approved AND r.confirmed_actual_record
    AND p.source_reference='Hikvision Arusha / event 6 / review_plan'
    ) FROM people_private.staff_corrections p JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id
    WHERE p.employee_id=test.id('hik-reception-fallback')),
    'one audit entry links the terminal event and both actors');
SELECT test.ok((SELECT recorded_at='2026-12-02T18:00:00+03:00'
    FROM people_private.presence_events
    WHERE id=(SELECT (v->>'event_id')::uuid FROM test.results WHERE k='hik-reception-start')),
    'original Reception observation remains immutable');
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.aru_hikvision_facts WHERE source_event_id IN ('6','10')),
    'neither the held event nor the stale-cutoff request created a terminal fact');

-- A new simulated shift can catch up at the same cutoff after the pause.
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
VALUES(test.id('hik-after-pause-rota'),test.id('aru'),test.id('hik-employee'),'2026-12-03','N',test.id('manager'));
SELECT set_config('request.jwt.claim.sub',test.id('hik-collector')::text,false);
SET ROLE authenticated;
SELECT test.ok(test.hik_status('11','2026-12-03T18:00:00+03:00','start')='disabled',
    'paused receiver leaves a valid new check-in unacknowledged');
RESET ROLE;
UPDATE people_private.aru_hikvision_source SET enabled=true;
SET ROLE authenticated;
SELECT test.ok(test.hik_status('11','2026-12-03T18:00:00+03:00','start')='accepted',
    'resuming the same cutoff accepts the original check-in');
SELECT test.ok(test.hik_status('12','2026-12-03T22:00:00+03:00','end')='accepted',
    'same-cutoff resume accepts the check-out that occurred during the pause');
SELECT test.ok(test.hik_status('11','2026-12-03T18:00:00+03:00','start')='duplicate',
    'replaying the queued check-in after resume is idempotent');
RESET ROLE;
UPDATE people_private.aru_hikvision_source SET enabled=false;
SELECT test.ok((SELECT count(*)=2 FROM people_private.aru_hikvision_facts WHERE source_event_id IN ('11','12')),
    'exactly two catch-up facts are retained and the fixture finishes paused');

-- Reception's confirmed synthetic start arrived before the same planned
-- shift's Hikvision message. Keep both sources and show one effective start.
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) VALUES
(test.id('hik-matched-rota'),test.id('aru'),test.id('hik-employee'),'2026-12-04','N',test.id('manager')),
(test.id('hik-late-rota'),test.id('aru'),test.id('hik-reception-fallback'),'2026-12-05','N',test.id('manager'));
INSERT INTO people_private.sessions(id,casino_id,employee_id,state,plan_snapshot)
SELECT test.id('hik-matched-session'),test.id('aru'),p.employee_id,'inside',to_jsonb(p)
FROM people_private.plans(test.id('aru'),'2026-12-04') p WHERE p.employee_id=test.id('hik-employee')
UNION ALL
SELECT test.id('hik-late-session'),test.id('aru'),p.employee_id,'inside',to_jsonb(p)
FROM people_private.plans(test.id('aru'),'2026-12-05') p WHERE p.employee_id=test.id('hik-reception-fallback');
INSERT INTO people_private.presence_events(
    id,casino_id,employee_id,session_id,actor_id,kind,device_label,method,verification,recorded_at,request_id,request_fingerprint
) VALUES
(test.id('hik-matched-manual'),test.id('aru'),test.id('hik-employee'),test.id('hik-matched-session'),
 test.id('reception'),'start','Synthetic desk','manual_observation','operator_confirmed',
 '2026-12-04T18:00:00+03:00',test.id('hik-matched-manual-request'),'synthetic-matched'),
(test.id('hik-late-manual'),test.id('aru'),test.id('hik-reception-fallback'),test.id('hik-late-session'),
 test.id('reception'),'start','Synthetic desk','manual_observation','operator_confirmed',
 '2026-12-05T18:05:00+03:00',test.id('hik-late-manual-request'),'synthetic-late');

UPDATE people_private.aru_hikvision_source SET enabled=true;
SELECT set_config('request.jwt.claim.sub',test.id('hik-collector')::text,false);
SET ROLE authenticated;
SELECT test.ok(test.hik_status('20','2026-12-04T17:55:00+03:00','start')='review_plan',
    'early terminal start still requires review against an already open Reception shift');
SELECT test.ok(test.hik_status('21','2026-12-04T18:01:00+03:00','start')='accepted',
    'Hikvision supersedes a same-shift Reception start');
SELECT test.ok(test.hik_status('21','2026-12-04T18:01:00+03:00','start')='duplicate',
    'replaying the replacement does not create another attendance mark');
SELECT test.ok(test.hik_status('22','2026-12-04T18:02:00+03:00','start')='review_order',
    'a different later terminal start cannot replace the accepted terminal start');
SELECT test.ok(test.hik_status('23','2026-12-04T20:00:00+03:00','temporary_exit')='accepted',
    'the existing shift accepts a break after the start was superseded');
SELECT test.ok(test.hik_status('24','2026-12-04T20:10:00+03:00','return')='accepted',
    'the existing shift accepts the return');
SELECT test.ok(test.hik_status('25','2026-12-05T02:00:00+03:00','end')='accepted',
    'the existing shift accepts an overnight checkout');
SELECT test.ok(test.hik_status('26','2026-12-05T18:00:00+03:00','start',
    test.hik_id('hik-reception-fallback'))='accepted',
    'a delayed terminal event can supply the earlier actual start for the same shift');
RESET ROLE;

SELECT test.ok((SELECT count(*)=1 AND bool_and(h.replaces_manual_start_id=e.id
    AND e.method='manual_observation' AND e.recorded_at='2026-12-04T18:00:00+03:00')
    FROM people_private.presence_events e
    JOIN people_private.aru_hikvision_facts h ON h.replaces_manual_start_id=e.id
    WHERE e.id=test.id('hik-matched-manual')),
    'the original Reception observation is preserved and linked in the terminal ledger');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok((SELECT count(*)=1 AND bool_and(
    item->>'status'='closed' AND (item->>'seconds')::numeric=28740
    AND jsonb_array_length(item->'events')=4
    AND item#>>'{events,0,method}'='hikvision'
    AND (item#>>'{events,0,time}')::timestamptz='2026-12-04T18:01:00+03:00')
    FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) item
    WHERE item->>'id'=test.id('hik-matched-session')::text),
    'one monthly row and one terminal check-in, with hours from the terminal time');
INSERT INTO test.results VALUES('hik-stale-closure',public.cms_staff_correction_propose(
    test.id('aru'),test.id('hik-reception-fallback'),test.id('hik-late-session'),
    '[{"operation":"append_manual","event_kind":"end","occurred_at":null}]',
    'Synthetic stale shift closure, actual exit time unknown',
    'Synthetic Reception open shift and available record',test.id('hik-stale-closure-request')));
SELECT test.reject($q$ SELECT public.cms_staff_correction_review(
    (SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='hik-stale-closure'),
    true,true,'Synthetic same-person review',test.id('hik-stale-self-review')) $q$,
    'different','the proposer cannot approve their own stale-shift closure');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT public.cms_staff_correction_review(
    (SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='hik-stale-closure'),
    true,true,'The shift is open and the exit time remains unknown',test.id('hik-stale-closure-review'));
SELECT test.ok((SELECT count(*)=1 AND bool_and(item->>'status'='review' AND item->>'seconds' IS NULL
    AND item#>>'{events,1,kind}'='end' AND item#>>'{events,1,time}' IS NULL)
    FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) item
    WHERE item->>'id'=test.id('hik-late-session')::text),
    'approved unknown checkout closes presence without recording elapsed hours');
RESET ROLE;
SELECT test.ok((SELECT state='ended' FROM people_private.sessions WHERE id=test.id('hik-late-session')),
    'approved unknown checkout clears the open status on the Reception desk');
UPDATE people_private.aru_hikvision_source SET enabled=false;
