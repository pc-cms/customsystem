-- Source registry is loaded only in this synthetic database.
RESET ROLE;
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$SELECT '2026-12-14 12:00:00+03'::timestamptz$$;
INSERT INTO public.employees(id,casino_id,full_name,department,position) VALUES
 (test.id('h-person'),test.id('aru'),'Synthetic A','Floor','Receptionist'),
 (test.id('h-other'),test.id('aru'),'Synthetic B','Floor','Receptionist');
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
 VALUES(test.id('h-slot'),test.id('aru'),test.id('h-person'),'2026-11-30','N',test.id('manager'));
INSERT INTO people_private.device_sources(id,casino_id,device_id,profile_verified)
 VALUES(test.id('h-source'),test.id('aru'),'SYN-T',true);
INSERT INTO people_private.hik_sources(source_id) VALUES(test.id('h-source'));
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok(public.cms_hik_sources(test.id('aru'))='[]','unverified source hidden');
RESET ROLE;
UPDATE people_private.hik_sources SET profile_checked=true,images_disabled=true;
SET ROLE authenticated;
SELECT test.ok(public.cms_hik_link(test.id('aru'),test.id('h-source'),test.id('h-person'),'0007')='linked','link existing stable employee ID');
SELECT test.ok(public.cms_hik_link(test.id('aru'),test.id('h-source'),test.id('h-person'),'0007')='existing','same number is idempotent');
SELECT test.ok(public.cms_hik_link(test.id('aru'),test.id('h-source'),test.id('h-other'),test.id('h-other')::text)='existing','matching UUID does not insert another ID');
SELECT test.reject($q$SELECT public.cms_hik_link(test.id('aru'),test.id('h-source'),test.id('h-other'),'0007')$q$,'Conflicting','reject reused employee ID');
SELECT test.reject($q$SELECT public.cms_hik_link(test.id('aru'),test.id('h-source'),test.id('foreign_employee'),'X')$q$,'Invalid','no cross-location links');
SELECT test.denied($q$SELECT public.cms_hik_link(test.id('aru'),test.id('bad-source'),test.id('h-other'),'9')$q$,'wrong device blocked');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SELECT test.denied($q$SELECT public.cms_hik_sources(test.id('aru'))$q$,'reception cannot manage terminal mappings');
SELECT test.denied($q$SELECT people_private.hik_accept(test.id('aru'),test.id('h-source'),'{}')$q$,'client cannot submit automatic marks');
SELECT test.denied($q$SELECT public.cms_staff_actual_month(test.id('aru'),'2026-11-01')$q$,'reception has no monthly access');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM people_private.device_employee_map),'only one physical link');
CREATE FUNCTION test.hik(eid text,k text,t text,staff text DEFAULT '0007') RETURNS text LANGUAGE sql AS $$
 SELECT people_private.hik_accept(test.id('aru'),test.id('h-source'),jsonb_build_object('source_event_id',eid,'device_id','SYN-T','device_employee_id',staff,'occurred_at',t,'action',k))
$$;
SELECT test.ok(test.hik('1','start','2026-11-30T21:00:00+03:00')='disabled','live acceptance defaults off');
UPDATE people_private.hik_sources SET events_enabled=true;
SELECT test.ok(test.hik('1','start','2026-11-30T21:00:00+03:00','7')='review_mapping','leading zeroes never stripped');
SELECT test.ok(test.hik('1','unknown','2026-11-30T21:00:00+03:00')='review_status','unknown action never inferred');
SELECT test.ok(test.hik('1','start','2026-11-30T21:00:00Z')='review_time','unverified timezone held');
SELECT test.ok(test.hik('1','start','2026-11-30T21:00:00+03:00')='accepted','automatic arrival for a single active rota slot');
SELECT test.ok(test.hik('1','start','2026-11-30T21:00:00+03:00')='duplicate','replay creates no second event');
SELECT test.ok(test.hik('1','end','2026-11-30T21:00:00+03:00')='conflict','source ID conflict held');
SELECT test.ok(test.hik('2','temporary_exit','2026-11-30T22:00:00+03:00')='accepted','break out');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_desk(test.id('aru'))->'attendance') t WHERE t->>'employee_id'=test.id('h-person')::text AND t->>'state'='away' AND t->>'plan_key'='staff:'||test.id('h-slot') AND t->'events'->0->>'method'='hikvision'),'automatic event in existing desk with slot, break and source');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-11-01')) t WHERE t->>'employee_id'=test.id('h-person')::text AND t->>'status'='open' AND t->>'seconds' IS NULL),'break does not close or accrue hours');
RESET ROLE;
SELECT test.ok(test.hik('stale','end','2026-12-02T05:00:00+03:00')='review_plan','forgotten shift not auto-closed days later');
SELECT test.ok(test.hik('3','return','2026-11-30T22:15:00+03:00')='accepted','break in');
SELECT test.ok(test.hik('4','end','2026-12-01T05:30:00+03:00')='accepted','final checkout across month boundary');
SELECT test.ok(test.hik('5','start','2026-11-30T21:30:00+03:00')='review_order','late mark held');
SELECT test.ok(test.hik('6','start','2026-12-10T15:00:00+03:00')='review_plan','unplanned terminal arrival held');
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-11-01')) t WHERE t->>'employee_id'=test.id('h-person')::text AND t->>'status'='closed' AND (t->>'seconds')::numeric=30600 AND jsonb_array_length(t->'events')=4),'overnight 8h30 includes break and keeps raw timestamps');
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) t WHERE t->>'employee_id'=test.id('h-person')::text),'no second month counting');
RESET ROLE;

BEGIN;
UPDATE people_private.staff_projections SET event_count=7 WHERE session_id=(SELECT session_id FROM people_private.hik_facts WHERE source_event_id='1');
SET LOCAL ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-11-01')) t
 WHERE t->>'employee_id'=test.id('h-person')::text AND t->>'status'='review' AND t->>'seconds' IS NULL),'inconsistent projection cannot accrue time');
ROLLBACK;

INSERT INTO test.results SELECT 'h-correct', jsonb_build_object('session_id',session_id,'event_id',id) FROM people_private.hik_facts WHERE source_event_id='1';
SET ROLE authenticated;
INSERT INTO test.results SELECT 'h-proposal',public.cms_staff_correction_propose(test.id('aru'),test.id('h-person'),(v->>'session_id')::uuid,
 jsonb_build_array(jsonb_build_object('operation','change_time','target_event_id',v->>'event_id','occurred_at','2026-11-30T21:10:00+03:00')),
 'Synthetic time adjustment after verification','Synthetic receipt',test.id('h-proposal')) FROM test.results WHERE k='h-correct';
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT public.cms_staff_correction_review((v->>'proposal_id')::uuid,true,true,'Confirmed synthetic time',test.id('h-review')) FROM test.results WHERE k='h-proposal';
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-11-01')) t
 WHERE t->>'employee_id'=test.id('h-person')::text AND (t->>'seconds')::numeric=30000 AND t->'events'->0->>'corrected'='true'),'approved correction recalculates elapsed duration');
RESET ROLE;
SELECT test.ok(EXISTS(SELECT FROM people_private.hik_facts WHERE source_event_id='1' AND occurred_at='2026-11-30T21:00:00+03:00'),'original time remains intact');

-- One synthetic employee, two attendance sessions on the same EAT checkout day.
INSERT INTO public.employees(id,casino_id,full_name,department,position)
 VALUES(test.id('two-spans'),test.id('aru'),'Synthetic two spans','Floor','Receptionist');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('span-1',public.cms_staff_correction_propose(test.id('aru'),test.id('two-spans'),NULL,
 '[{"operation":"append_manual","event_kind":"start","occurred_at":"2026-12-04T21:55:00+03:00"},
   {"operation":"append_manual","event_kind":"temporary_exit","occurred_at":"2026-12-05T01:00:00+03:00"},
   {"operation":"append_manual","event_kind":"return","occurred_at":"2026-12-05T01:20:00+03:00"},
   {"operation":"append_manual","event_kind":"end","occurred_at":"2026-12-05T06:05:00+03:00"}]',
 'Synthetic first span','Synthetic source one',test.id('p-span-1')));
INSERT INTO test.results VALUES('span-2',public.cms_staff_correction_propose(test.id('aru'),test.id('two-spans'),NULL,
 '[{"operation":"append_manual","event_kind":"start","occurred_at":"2026-12-05T14:00:00+03:00"}]',
 'Synthetic second span','Synthetic source two',test.id('p-span-2')));
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT public.cms_staff_correction_review((v->>'proposal_id')::uuid,true,true,'Verified synthetic source one',test.id('r-span-1')) FROM test.results WHERE k='span-1';
SELECT public.cms_staff_correction_review((v->>'proposal_id')::uuid,true,true,'Verified synthetic source two',test.id('r-span-2')) FROM test.results WHERE k='span-2';
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) s
 WHERE s->>'employee_id'=test.id('two-spans')::text AND s->>'day'='2026-12-04' AND (s->>'seconds')::numeric=29400 AND
 (s->'events'->2->>'time')::timestamptz-(s->'events'->1->>'time')::timestamptz=interval '20 minutes'),'21:55 to 06:05 = 8h10, includes 20m break represented separately');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) s
 WHERE s->>'employee_id'=test.id('two-spans')::text AND s->>'day'='2026-12-05' AND s->>'status'='open' AND s->>'seconds' IS NULL),'second shift has no accrued hours until final exit');
INSERT INTO test.results SELECT 'open-shift-of-month',s FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) s
 WHERE s->>'employee_id'=test.id('two-spans')::text AND s->>'status'='open';
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
INSERT INTO test.results SELECT 'span-3',public.cms_staff_correction_propose(test.id('aru'),test.id('two-spans'),(s->>'id')::uuid,
 '[{"operation":"append_manual","event_kind":"end","occurred_at":"2026-12-05T15:30:00+03:00"}]',
 'Synthetic end of second span','Synthetic source three',test.id('p-span-3'))
 FROM (SELECT v AS s FROM test.results WHERE k='open-shift-of-month') picked;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT public.cms_staff_correction_review((v->>'proposal_id')::uuid,true,true,'Verified final time',test.id('r-span-3')) FROM test.results WHERE k='span-3';
SELECT test.ok((SELECT count(*)=2 AND min((s->>'seconds')::numeric)=5400 AND sum((s->>'seconds')::numeric)=34800
 FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),'2026-12-01')) s
 WHERE s->>'employee_id'=test.id('two-spans')::text AND s->>'status'='closed'),'two separate spans 8h10 plus 1h30');
RESET ROLE;

-- Use the same database clock as the two existing Reception writers.
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$SELECT clock_timestamp()+interval '20 seconds'$$;
SET ROLE authenticated;
SELECT public.cms_staff_card_manage_v2(test.id('aru'),test.id('h-other'),'issue','SYN-SHARED-CARD','Synthetic link',test.id('h-card'));
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
INSERT INTO test.results VALUES('mixed',public.cms_staff_manual_record(test.id('aru'),test.id('h-other'),'start','Synthetic Reception',test.id('h-manual'),NULL,'Observed unplanned arrival'));
SELECT public.cms_staff_presence_record(test.id('aru'),'SYN-SHARED-CARD','temporary_exit','Synthetic reader',test.id('h-temporary'),NULL,NULL);
RESET ROLE;
CREATE FUNCTION test.mixed(eid text,k text,seconds int) RETURNS text LANGUAGE sql AS $$
 SELECT test.hik(eid,k,to_char(((SELECT (v->>'recorded_at')::timestamptz FROM test.results WHERE k='mixed')+make_interval(secs=>seconds)) AT TIME ZONE 'Africa/Dar_es_Salaam','YYYY-MM-DD"T"HH24:MI:SS')||'+03:00',test.id('h-other')::text)
$$;
SELECT test.ok(test.mixed('m1','start',2)='review_order','terminal cannot duplicate a manual start');
SELECT test.ok(test.mixed('m2','return',4)='accepted','return after card break');
SELECT test.ok(test.mixed('m3','end',8)='accepted','checkout from same shift');
SELECT test.ok(test.mixed('m3','end',8)='duplicate','repeated checkout ignored');
SELECT test.ok((SELECT array_agg(method ORDER BY ledger_order)=ARRAY['manual_observation','rfid_unverified','hikvision','hikvision']
 FROM people_private.staff_effective((SELECT (v->>'session_id')::uuid FROM test.results WHERE k='mixed'))),'one immutable ledger across three sources');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('aru'),date_trunc('month',(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam'))::date)) t
 WHERE t->>'employee_id'=test.id('h-other')::text AND t->>'status'='closed' AND (t->>'seconds')::numeric BETWEEN 7 AND 8),'one duration across manual, card and automatic events');
RESET ROLE;
