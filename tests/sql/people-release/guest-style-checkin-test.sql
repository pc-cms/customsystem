-- Synthetic records only: photo metadata and actual times in the existing scoped staff board.
RESET ROLE;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary,photo_url) VALUES
(test.id('checkin-profile'),test.id('aru'),'Synthetic Profile Staff','Floor','Receptionist',123456789,test.id('checkin-profile')::text||'/photo.jpg'),
(test.id('checkin-unknown'),test.id('aru'),'Synthetic Unknown Times','Floor','Cashier',0,NULL),
(test.id('checkin-many'),test.id('aru'),'Synthetic Repeated Sessions','Floor','Cashier',0,NULL);
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.ok(public.cms_staff_checkin_desk(test.id('aru'))->>'desk_version'='2','guest-style staff board announces the installed read contract');
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'people') p WHERE p->>'id'=test.id('checkin-profile')::text AND p->>'photo_url'=test.id('checkin-profile')::text||'/photo.jpg' AND p->>'position'='Receptionist'),'board reuses the existing employee photo and position');
SELECT test.ok(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'people') p WHERE p ? 'basic_salary' OR p ? 'nssf_number' OR p ? 'tax_id' OR p ? 'phone'),'check-in profile contains no payroll identifiers or private HR contact details');
SELECT test.ok(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'people') p WHERE p->>'id'=test.id('foreign_employee')::text),'profile directory remains location scoped');
SELECT public.cms_staff_manual_record(test.id('aru'),test.id('checkin-profile'),'start','Synthetic profile browser',test.id('checkin-profile-start'),NULL,'Observed extra duty');
RESET ROLE;
INSERT INTO test.results VALUES('profile-start', (SELECT v FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') v WHERE v->>'employee_id'=test.id('checkin-profile')::text));
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-profile')::text AND p->>'state'='inside' AND p->>'check_in_at' IS NOT NULL AND p->>'check_out_at' IS NULL),'manual check-in has a saved entry time without a card or invented exit');
SELECT public.cms_staff_manual_record(test.id('aru'),test.id('checkin-profile'),'temporary_exit','Synthetic profile browser',test.id('checkin-profile-exit'),NULL,NULL);
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-profile')::text AND p->>'state'='away' AND p->>'check_out_at' IS NULL AND jsonb_array_length(p->'events')=2),'temporary exit stays distinct from final checkout');
SELECT public.cms_staff_manual_record(test.id('aru'),test.id('checkin-profile'),'return','Synthetic profile browser',test.id('checkin-profile-return'),NULL,NULL);
SELECT public.cms_staff_manual_record(test.id('aru'),test.id('checkin-profile'),'end','Synthetic profile browser',test.id('checkin-profile-end'),NULL,NULL);
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-profile')::text AND p->>'state'='ended' AND p->>'check_out_at' IS NOT NULL AND p->>'check_in_at'=(SELECT v->>'check_in_at' FROM test.results WHERE k='profile-start') AND jsonb_array_length(p->'events')=4),'checkout retains original entry, all temporary movements and its own exit time');
SELECT public.cms_staff_manual_record(test.id('aru'),test.id('checkin-profile'),'end','Synthetic profile browser',test.id('checkin-profile-end'),NULL,NULL);
SELECT test.ok((SELECT count(*)=1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-profile')::text),'replayed checkout creates no duplicate displayed visit');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);SET ROLE authenticated;
INSERT INTO test.results VALUES('profile-unknown',public.cms_staff_correction_propose(test.id('aru'),test.id('checkin-unknown'),NULL,'[{"operation":"append_manual","event_kind":"start","occurred_at":null},{"operation":"append_manual","event_kind":"end","occurred_at":null}]'::jsonb,'Actual times unavailable','Synthetic signed fallback record',test.id('profile-unknown')));
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);SET ROLE authenticated;
SELECT public.cms_staff_correction_review((SELECT (v->>'proposal_id')::uuid FROM test.results WHERE k='profile-unknown'),true,true,'Independently checked the source; times unknown',test.id('profile-unknown-review'));
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-unknown')::text AND p->>'check_in_at' IS NULL AND p->>'check_out_at' IS NULL AND (p->>'has_unknown_times')::boolean AND p->>'last_recorded_at' IS NOT NULL),'unknown actual times are never replaced by server recording times');
RESET ROLE;
DO $$DECLARE i integer; s uuid; d timestamptz:=((clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date)::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';BEGIN
 FOR i IN 1..201 LOOP
  INSERT INTO people_private.sessions(casino_id,employee_id,unplanned_reason,state,opened_at,last_event_at) VALUES(test.id('aru'),test.id('checkin-many'),'Synthetic load fixture','inside',d-interval '1 hour',d) RETURNING id INTO s;
  INSERT INTO people_private.presence_events(casino_id,employee_id,session_id,card_id,actor_id,kind,device_label,method,verification,request_id,request_fingerprint,recorded_at)
  VALUES(test.id('aru'),test.id('checkin-many'),s,NULL,test.id('reception'),'start','Synthetic browser','manual_observation','operator_confirmed',gen_random_uuid(),'synthetic',d-interval '1 hour'),
  (test.id('aru'),test.id('checkin-many'),s,NULL,test.id('reception'),'end','Synthetic browser','manual_observation','operator_confirmed',gen_random_uuid(),'synthetic',d+interval '1 second');
 END LOOP;
END $$;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.ok((SELECT count(*)=201 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-many')::text),'today attendance is not truncated by the old 200-session correction selector limit');
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'attendance') p WHERE p->>'employee_id'=test.id('checkin-many')::text AND (p->>'check_in_at')::timestamptz<(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam' AND p->>'check_out_at' IS NOT NULL),'overnight entry and today checkout retain both actual timestamps');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,false);SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_checkin_desk(test.id('aru'))$q$,'unrelated role cannot read staff photos or attendance');
RESET ROLE;
UPDATE people_private.flags SET reception_staff=false WHERE casino_id=test.id('aru');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_checkin_desk(test.id('aru'))$q$,'server-off flag blocks enriched photo and attendance read');
RESET ROLE;
UPDATE people_private.flags SET reception_staff=true WHERE casino_id=test.id('aru');
RESET ROLE;
UPDATE public.employees SET photo_url='https://synthetic.invalid/storage/v1/object/sign/employee-photos/'||id::text||'/portrait.jpg?token=SYNTHETIC-NOT-A-CREDENTIAL' WHERE id=test.id('checkin-profile');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'people') p WHERE p->>'id'=test.id('checkin-profile')::text AND p->>'photo_url' NOT LIKE '%token=%' AND p->>'photo_url' LIKE '%portrait.jpg'),'stored signed photo tokens are not returned to the check-in directory');
RESET ROLE;
UPDATE public.employees SET photo_url=test.id('foreign_employee')::text||'/portrait.jpg' WHERE id=test.id('checkin-profile');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);SET ROLE authenticated;
SELECT test.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.cms_staff_checkin_desk(test.id('aru'))->'people') p WHERE p->>'id'=test.id('checkin-profile')::text AND p->>'photo_url' IS NULL),'a photo reference for another employee is not displayed as this person');
RESET ROLE;
