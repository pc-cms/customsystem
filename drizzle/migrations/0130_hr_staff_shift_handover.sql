-- HR Staff / Check-in only. No production attendance rows are changed by installation.
SET LOCAL lock_timeout='3s';
--> statement-breakpoint
SET LOCAL statement_timeout='60s';
--> statement-breakpoint
LOCK TABLE people_private.sessions IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $preflight$ BEGIN
 IF to_regclass('people_private.staff_session_rollovers') IS NOT NULL OR to_regclass('people_private.staff_plan_changes') IS NOT NULL
  OR to_regprocedure('public.cms_staff_missing_action(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,timestamptz,uuid,text)') IS NOT NULL
  OR to_regprocedure('public.cms_staff_plan_options(uuid,uuid,text,date)') IS NOT NULL
  OR EXISTS(SELECT FROM people_private.sessions WHERE state NOT IN('inside','away','ended')) THEN
  RAISE EXCEPTION 'HR Staff baseline drift; stop before install'; END IF;
END $preflight$;
--> statement-breakpoint
CREATE SCHEMA hr_shift_flow_recovery_0130;
--> statement-breakpoint
REVOKE ALL ON SCHEMA hr_shift_flow_recovery_0130 FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TABLE hr_shift_flow_recovery_0130.functions(signature text PRIMARY KEY,definition text NOT NULL);
--> statement-breakpoint
CREATE TABLE hr_shift_flow_recovery_0130.metadata AS SELECT
 pg_get_indexdef('people_private.staff_one_open_session'::regclass) AS index_definition,
 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='people_private.sessions'::regclass AND conname='sessions_state_check') AS constraint_definition;
--> statement-breakpoint
CREATE TABLE people_private.staff_session_rollovers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL UNIQUE REFERENCES people_private.sessions(id),
 casino_id uuid NOT NULL,employee_id uuid NOT NULL,previous_state text NOT NULL,
 next_plan jsonb,occurred_at timestamptz NOT NULL,recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 actor_id uuid REFERENCES auth.users(id),reason text NOT NULL,original_fingerprint text NOT NULL
);
--> statement-breakpoint
ALTER TABLE people_private.staff_session_rollovers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.staff_session_rollovers FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.staff_session_rollovers
 FOR EACH ROW EXECUTE FUNCTION people_private.immutable();
--> statement-breakpoint
ALTER TABLE people_private.sessions DROP CONSTRAINT sessions_state_check;
--> statement-breakpoint
ALTER TABLE people_private.sessions ADD CONSTRAINT sessions_state_check CHECK(state IN('inside','away','ended','incomplete'));
--> statement-breakpoint
DROP INDEX people_private.staff_one_open_session;
--> statement-breakpoint
CREATE UNIQUE INDEX staff_one_open_session ON people_private.sessions(casino_id,employee_id) WHERE state IN('inside','away');
--> statement-breakpoint
CREATE FUNCTION people_private.staff_prepare_start(c uuid,e uuid,mark timestamptz,plan jsonb,actor uuid,why text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE old people_private.sessions; p people_private.staff_projections; old_end timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||c::text||e::text,0));
 SELECT * INTO old FROM people_private.sessions WHERE casino_id=c AND employee_id=e AND state IN('inside','away') FOR UPDATE;
 IF old.id IS NULL THEN RETURN; END IF;
 SELECT * INTO p FROM people_private.staff_projections WHERE session_id=old.id;
 IF p.effective_last_event_at IS NULL OR p.effective_last_event_at>=mark OR p.has_unknown_times OR p.voided OR old.state IS DISTINCT FROM p.state THEN
  RAISE EXCEPTION 'Previous attendance needs a verified correction before this time'; END IF;
 old_end:=(old.plan_snapshot->>'ends_at')::timestamptz;
 -- A new plan, not midnight alone, separates a night shift from the following shift.
 IF old_end IS NOT NULL AND plan->>'plan_key' IS NOT NULL THEN
  IF old.plan_snapshot->>'plan_key'=plan->>'plan_key' OR old_end>mark
     OR (plan->>'starts_at')::timestamptz<old_end THEN RAISE EXCEPTION 'Shift already open'; END IF;
 ELSE
  -- No business-day cutoff is inferred for an unplanned session. A unique,
  -- subsequent configured plan is the only automatic handover evidence.
  IF plan->>'plan_key' IS NULL OR (plan->>'starts_at')::timestamptz IS NULL
    OR p.effective_last_event_at>=(plan->>'starts_at')::timestamptz
    OR (old_end IS NOT NULL AND old_end>mark) THEN
    RAISE EXCEPTION 'Previous unplanned attendance requires HR review'; END IF;
 END IF;
 INSERT INTO people_private.staff_session_rollovers(session_id,casino_id,employee_id,previous_state,next_plan,occurred_at,actor_id,reason,original_fingerprint)
 VALUES(old.id,c,e,old.state,plan,mark,actor,why,people_private.staff_fingerprint(old.id));
 UPDATE people_private.sessions SET state='incomplete' WHERE id=old.id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.staff_prepare_start(uuid,uuid,timestamptz,jsonb,uuid,text) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('people_private.staff_reproject(uuid)'))) IS DISTINCT FROM '2d24e1a8b5f1cd0e3a85d42903989290' THEN RAISE EXCEPTION 'HR baseline drift: staff_reproject'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'people_private.staff_reproject(uuid)',pg_get_functiondef(to_regprocedure('people_private.staff_reproject(uuid)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.staff_reproject(s uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE e record; current_state text:='off_shift'; previous_known timestamptz; opened timestamptz;
 last_actual timestamptz; last_recorded timestamptz:=people_private.clock_now(); unknowns boolean:=false; n integer:=0;
BEGIN
 FOR e IN SELECT * FROM people_private.staff_effective(s) ORDER BY ledger_order LOOP
  IF e.occurred_at IS NOT NULL AND previous_known IS NOT NULL AND e.occurred_at<previous_known THEN RAISE EXCEPTION 'Correction makes known times run backwards; propose a consistent batch'; END IF;
  IF e.occurred_at IS NOT NULL THEN previous_known:=e.occurred_at; ELSE unknowns:=true; END IF;
  IF e.kind='start' AND current_state='off_shift' THEN current_state:='inside';opened:=e.occurred_at;
  ELSIF e.kind='temporary_exit' AND current_state='inside' THEN current_state:='away';
  ELSIF e.kind='return' AND current_state='away' THEN current_state:='inside';
  ELSIF e.kind='end' AND current_state IN('inside','away') THEN current_state:='ended';
  ELSE RAISE EXCEPTION 'Correction creates an invalid staff action sequence'; END IF;
  last_actual:=e.occurred_at;last_recorded:=e.recorded_at;n:=n+1;
 END LOOP;
 IF n=0 THEN current_state:='ended';unknowns:=true; END IF;
 INSERT INTO people_private.staff_projections(session_id,state,effective_opened_at,effective_last_event_at,last_recorded_at,has_unknown_times,voided,event_count)
 VALUES(s,current_state,opened,last_actual,last_recorded,unknowns,n=0,n)
 ON CONFLICT(session_id) DO UPDATE SET state=EXCLUDED.state,effective_opened_at=EXCLUDED.effective_opened_at,
 effective_last_event_at=EXCLUDED.effective_last_event_at,last_recorded_at=EXCLUDED.last_recorded_at,
 has_unknown_times=EXCLUDED.has_unknown_times,voided=EXCLUDED.voided,event_count=EXCLUDED.event_count,revised_at=people_private.clock_now();
 UPDATE people_private.sessions SET state=CASE WHEN state='incomplete' AND current_state IN('inside','away') THEN 'incomplete' ELSE current_state END,last_event_at=last_recorded WHERE id=s;
END $function$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('public.cms_staff_board(uuid)'))) IS DISTINCT FROM 'b647cf7414539086131357ba95b9e6d2' THEN RAISE EXCEPTION 'HR baseline drift: cms_staff_board'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'public.cms_staff_board(uuid)',pg_get_functiondef(to_regprocedure('public.cms_staff_board(uuid)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_board(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE d date:=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date; out_json jsonb;
BEGIN
 PERFORM people_private.authorize(p_casino,'presence');
 SELECT jsonb_build_object('timezone','Africa/Dar_es_Salaam','date',d,'observed_at',clock_timestamp(),
 'plans',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.starts_at,p.full_name)
 FROM (SELECT * FROM people_private.plans(p_casino,d)
       UNION ALL SELECT * FROM people_private.plans(p_casino,d-1) WHERE ends_at>d::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam') p),'[]'::jsonb),
 'presence',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'employee_id',s.employee_id,'full_name',e.full_name,'department',e.department,
  'session_id',s.id,'state',s.state,'last_event_at',s.last_event_at,'opened_at',s.opened_at,
  'review_required',s.opened_at<clock_timestamp()-interval '24 hours',
  'planned',s.plan_snapshot IS NOT NULL,'verification','unverified') ORDER BY e.full_name)
 FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id
 WHERE s.casino_id=p_casino AND s.state IN('inside','away')),'[]'::jsonb)) INTO out_json;
 RETURN out_json;
END $function$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('public.cms_staff_shift_decide(uuid,uuid,text,date,timestamp with time zone,timestamp with time zone,text,text,uuid,uuid)'))) IS DISTINCT FROM '1d00732ff5e8c377c56c31b9eb39c789' THEN RAISE EXCEPTION 'HR baseline drift: cms_staff_shift_decide'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'public.cms_staff_shift_decide(uuid,uuid,text,date,timestamp with time zone,timestamp with time zone,text,text,uuid,uuid)',pg_get_functiondef(to_regprocedure('public.cms_staff_shift_decide(uuid,uuid,text,date,timestamp with time zone,timestamp with time zone,text,text,uuid,uuid)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_shift_decide(p_casino uuid, p_employee uuid, p_plan_key text, p_plan_date date, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_decision text, p_reason text, p_request uuid, p_previous uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := people_private.authorize(p_casino,'presence');
  observed timestamptz;
  business_day date;
  day_start timestamptz;
  replay jsonb;
  previous people_private.staff_shift_decisions;
  current_plan record;
  plan_name text;
  plan_department text;
  plan_code text;
  decision_id uuid;
  reason text := btrim(p_reason);
BEGIN
  IF NOT people_private.hr_operator(actor) THEN
    RAISE EXCEPTION 'Shift decision permission required' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('absent','cancelled','withdrawn')
     OR reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500
     OR p_employee IS NULL OR p_plan_date IS NULL OR p_starts_at IS NULL OR p_ends_at IS NULL
     OR p_plan_key IS NULL OR p_plan_key !~ '^(staff|pit):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'A planned shift, a valid decision and a reason are required';
  END IF;
  replay := people_private.op_begin(actor,p_request,'staff_shift_decision',jsonb_build_array(
    p_casino,p_employee,p_plan_key,p_plan_date,p_starts_at,p_ends_at,p_decision,reason,p_previous));
  IF replay IS NOT NULL THEN RETURN replay; END IF;
  -- Use the same employee lock as terminal intake, manual check-in and approved corrections.
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
  observed := people_private.clock_now();
  business_day := ((observed AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours')::date;
  day_start := (business_day + time '07:00') AT TIME ZONE 'Africa/Dar_es_Salaam';
  SELECT d.* INTO previous FROM people_private.staff_shift_decisions d
    WHERE d.casino_id = p_casino AND d.employee_id = p_employee AND d.plan_key = p_plan_key
      AND d.starts_at = p_starts_at AND d.ends_at = p_ends_at
    ORDER BY d.sequence DESC LIMIT 1;
  IF p_decision = 'withdrawn' THEN
    IF previous.id IS NULL OR previous.id IS DISTINCT FROM p_previous
       OR previous.decision = 'withdrawn' OR previous.plan_date <> p_plan_date THEN
      RAISE EXCEPTION 'The shift decision changed. Refresh Check-in and try again.';
    END IF;
    plan_name := previous.full_name;
    plan_department := previous.department;
    plan_code := previous.shift_code;
  ELSE
    IF p_previous IS NOT NULL OR (previous.id IS NOT NULL AND previous.decision <> 'withdrawn') THEN
      RAISE EXCEPTION 'A decision is already recorded for this shift. Refresh Check-in.';
    END IF;
    IF split_part(p_plan_key,':',1) = 'staff' THEN
      PERFORM FROM public.staff_rota r
       WHERE r.id = split_part(p_plan_key,':',2)::uuid AND r.casino_id = p_casino AND r.employee_id = p_employee
       FOR SHARE;
    ELSE
      PERFORM FROM public.pit_rota r
       WHERE r.id = split_part(p_plan_key,':',2)::uuid AND r.casino_id = p_casino AND r.employee_id = p_employee
       FOR SHARE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'This planned shift is no longer available'; END IF;
    SELECT p.* INTO current_plan FROM people_private.plans(p_casino,p_plan_date) p
    WHERE p.plan_key = p_plan_key AND p.employee_id = p_employee;
    IF NOT FOUND OR current_plan.starts_at IS DISTINCT FROM p_starts_at OR current_plan.ends_at IS DISTINCT FROM p_ends_at
       OR p_starts_at > observed OR p_starts_at >= day_start + interval '1 day'
       OR (p_starts_at < day_start AND p_ends_at <= observed) THEN
      RAISE EXCEPTION 'This planned shift changed or is outside the current Check-in day';
    END IF;
    IF p_decision = 'cancelled' AND p_ends_at <= observed THEN
      RAISE EXCEPTION 'This shift already ended. Use Mark absent if the employee did not arrive.';
    END IF;
    IF people_private.shift_decision_check_in(p_casino,p_employee,p_plan_key,p_starts_at,p_ends_at)
       OR EXISTS (SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id
          WHERE s.casino_id=p_casino AND s.employee_id=p_employee AND s.state IN('inside','away')
            AND (p.effective_last_event_at>=p_starts_at
              OR coalesce((s.plan_snapshot->>'ends_at')::timestamptz,p_ends_at)>p_starts_at)) THEN
      RAISE EXCEPTION 'Attendance is already recorded. Refresh Check-in and review the actual marks.';
    END IF;
    plan_name := current_plan.full_name;
    plan_department := current_plan.department;
    plan_code := current_plan.shift_code;
  END IF;
  INSERT INTO people_private.staff_shift_decisions(
    casino_id,employee_id,plan_key,plan_date,business_date,starts_at,ends_at,full_name,department,
    shift_code,decision,reason,actor_id
  ) VALUES (
    p_casino,p_employee,p_plan_key,p_plan_date,business_day,p_starts_at,p_ends_at,plan_name,plan_department,
    plan_code,p_decision,reason,actor
  ) RETURNING id INTO decision_id;
  RETURN people_private.op_finish(actor,p_request,jsonb_build_object('id',decision_id,'decision',p_decision));
END
$function$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('public.cms_staff_manual_record(uuid,uuid,text,text,uuid,text,text)'))) IS DISTINCT FROM '7aa4076cc66a8431841fdc81f43afb41' THEN RAISE EXCEPTION 'HR baseline drift: cms_staff_manual_record'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'public.cms_staff_manual_record(uuid,uuid,text,text,uuid,text,text)',pg_get_functiondef(to_regprocedure('public.cms_staff_manual_record(uuid,uuid,text,text,uuid,text,text)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_manual_record(p_casino uuid, p_employee uuid, p_kind text, p_device text, p_request uuid, p_plan_key text DEFAULT NULL::text, p_unplanned_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid; replay jsonb; s people_private.sessions; plan jsonb; evt people_private.presence_events; next_state text;
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date; fp text;
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN('start','temporary_exit','return','end')
 OR nullif(trim(p_device),'') IS NULL OR length(p_device)>120 THEN RAISE EXCEPTION 'Invalid manual attendance request'; END IF;
 replay:=people_private.op_begin(u,p_request,'manual_presence',jsonb_build_array(p_casino,p_employee,p_kind,p_device,p_plan_key,p_unplanned_reason));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active') THEN RAISE EXCEPTION 'Active staff member unavailable'; END IF;
 SELECT * INTO s FROM people_private.sessions WHERE casino_id=p_casino AND employee_id=p_employee AND state IN('inside','away') FOR UPDATE;
 IF p_kind='start' THEN
  IF p_plan_key IS NOT NULL THEN
   SELECT to_jsonb(p) INTO plan FROM (SELECT * FROM people_private.plans(p_casino,d) UNION ALL SELECT * FROM people_private.plans(p_casino,d-1)) p WHERE p.plan_key=p_plan_key AND p.employee_id=p_employee;
   IF plan IS NULL THEN RAISE EXCEPTION 'Scheduled shift does not match this staff member'; END IF;
  ELSIF nullif(trim(p_unplanned_reason),'') IS NULL THEN RAISE EXCEPTION 'Reason required for an unplanned arrival'; END IF;
  PERFORM people_private.staff_prepare_start(p_casino,p_employee,people_private.clock_now(),plan,u,'New observed check-in on a later shift');
  INSERT INTO people_private.sessions(casino_id,employee_id,plan_snapshot,unplanned_reason,state)
  VALUES(p_casino,p_employee,plan,p_unplanned_reason,'inside') RETURNING * INTO s;
  next_state:='inside';
 ELSE
  IF s.id IS NULL THEN RAISE EXCEPTION 'No open shift'; END IF;
  IF p_kind='temporary_exit' AND s.state='inside' THEN next_state:='away';
  ELSIF p_kind='return' AND s.state='away' THEN next_state:='inside';
  ELSIF p_kind='end' THEN next_state:='ended';
  ELSE RAISE EXCEPTION 'Action conflicts with the last recorded state'; END IF;
 END IF;
 fp:=encode(sha256(convert_to(jsonb_build_array(p_employee,p_kind,p_device,p_plan_key,p_unplanned_reason)::text,'UTF8')),'hex');
 INSERT INTO people_private.presence_events(casino_id,employee_id,session_id,card_id,actor_id,kind,device_label,method,verification,request_id,request_fingerprint)
 VALUES(p_casino,p_employee,s.id,NULL,u,p_kind,p_device,'manual_observation','operator_confirmed',p_request,fp) RETURNING * INTO evt;
 UPDATE people_private.sessions SET state=next_state,last_event_at=evt.recorded_at WHERE id=s.id;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('event_id',evt.id,'session_id',s.id,'kind',evt.kind,'recorded_at',evt.recorded_at,'verification','operator_confirmed','method','manual_observation'));
END $function$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('public.cms_staff_presence_record(uuid,text,text,text,uuid,text,text)'))) IS DISTINCT FROM '5c9ba1b794ff6f72065bacdf0d589d7e' THEN RAISE EXCEPTION 'HR baseline drift: cms_staff_presence_record'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'public.cms_staff_presence_record(uuid,text,text,text,uuid,text,text)',pg_get_functiondef(to_regprocedure('public.cms_staff_presence_record(uuid,text,text,text,uuid,text,text)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_presence_record(p_casino uuid, p_uid text, p_kind text, p_device text, p_request uuid, p_plan_key text DEFAULT NULL::text, p_unplanned_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid; fp text; old_event people_private.presence_events; card people_private.cards;
 s people_private.sessions; plan jsonb; evt people_private.presence_events; next_state text;
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 IF p_request IS NULL OR p_kind NOT IN ('start','temporary_exit','return','end') OR p_kind IS NULL
  OR nullif(trim(p_device),'') IS NULL OR length(p_device)>120
  OR nullif(trim(p_uid),'') IS NULL OR length(p_uid)>128 THEN RAISE EXCEPTION 'Invalid presence request'; END IF;
 fp:=encode(sha256(convert_to(jsonb_build_array(trim(p_uid),p_kind,p_device,p_plan_key,p_unplanned_reason)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('request:'||p_casino::text||u::text||p_request::text,0));
 SELECT * INTO old_event FROM people_private.presence_events WHERE casino_id=p_casino AND actor_id=u AND request_id=p_request;
 IF FOUND THEN
  IF old_event.request_fingerprint<>fp THEN RAISE EXCEPTION 'Idempotency key payload mismatch'; END IF;
  RETURN jsonb_build_object('event_id',old_event.id,'session_id',old_event.session_id,'kind',old_event.kind,'recorded_at',old_event.recorded_at,'verification','unverified','replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM public.player_cards WHERE rfid_uid=trim(p_uid)) THEN RAISE EXCEPTION 'Card identifier conflicts with guest registry'; END IF;
 SELECT c.* INTO card FROM people_private.cards c JOIN public.employees e ON e.id=c.employee_id AND e.casino_id=c.casino_id
 WHERE c.casino_id=p_casino AND c.uid_digest=encode(sha256(convert_to(p_casino::text||':'||trim(p_uid),'UTF8')),'hex')
  AND c.revoked_at IS NULL AND e.deleted_at IS NULL AND e.payroll_status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Active staff card not recognized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||card.employee_id::text,0));
 SELECT c.* INTO card FROM people_private.cards c JOIN public.employees e ON e.id=c.employee_id AND e.casino_id=c.casino_id WHERE c.id=card.id AND c.revoked_at IS NULL AND e.deleted_at IS NULL AND e.payroll_status='active' FOR SHARE OF c,e;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active staff card not recognized'; END IF;
 SELECT * INTO s FROM people_private.sessions WHERE casino_id=p_casino AND employee_id=card.employee_id AND state IN('inside','away') FOR UPDATE;
 IF p_kind='start' THEN
  IF p_plan_key IS NOT NULL THEN
   SELECT to_jsonb(p) INTO plan FROM (
    SELECT * FROM people_private.plans(p_casino,d) UNION ALL SELECT * FROM people_private.plans(p_casino,d-1)
   ) p WHERE p.plan_key=p_plan_key AND p.employee_id=card.employee_id;
   IF plan IS NULL THEN RAISE EXCEPTION 'Plan does not match staff card'; END IF;
  ELSIF nullif(trim(p_unplanned_reason),'') IS NULL THEN RAISE EXCEPTION 'Unplanned start reason required'; END IF;
  PERFORM people_private.staff_prepare_start(p_casino,card.employee_id,people_private.clock_now(),plan,u,'New observed check-in on a later shift');
  INSERT INTO people_private.sessions(casino_id,employee_id,plan_snapshot,unplanned_reason,state)
  VALUES(p_casino,card.employee_id,plan,p_unplanned_reason,'inside') RETURNING * INTO s;
  next_state:='inside';
 ELSE
  IF s.id IS NULL THEN RAISE EXCEPTION 'No open shift'; END IF;
  IF p_kind='temporary_exit' AND s.state='inside' THEN next_state:='away';
  ELSIF p_kind='return' AND s.state='away' THEN next_state:='inside';
  ELSIF p_kind='end' THEN next_state:='ended';
  ELSE RAISE EXCEPTION 'Action conflicts with last recorded state'; END IF;
 END IF;
 INSERT INTO people_private.presence_events(casino_id,employee_id,session_id,card_id,actor_id,kind,device_label,request_id,request_fingerprint)
 VALUES(p_casino,card.employee_id,s.id,card.id,u,p_kind,p_device,p_request,fp) RETURNING * INTO evt;
 UPDATE people_private.sessions SET state=next_state,last_event_at=evt.recorded_at WHERE id=s.id;
 RETURN jsonb_build_object('event_id',evt.id,'session_id',s.id,'kind',evt.kind,'recorded_at',evt.recorded_at,'verification','unverified','replayed',false);
END $function$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('people_private.aru_hikvision_record(people_private.aru_hikvision_source,jsonb,timestamp with time zone)'))) IS DISTINCT FROM '4da0b528d0f01c64cf28c5d7354ae69b' THEN RAISE EXCEPTION 'HR baseline drift: aru_hikvision_record'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'people_private.aru_hikvision_record(people_private.aru_hikvision_source,jsonb,timestamp with time zone)',pg_get_functiondef(to_regprocedure('people_private.aru_hikvision_record(people_private.aru_hikvision_source,jsonb,timestamp with time zone)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.aru_hikvision_record(source people_private.aru_hikvision_source, p_event jsonb, p_cutover timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    last_fact people_private.aru_hikvision_facts;
    shift people_private.sessions;
    emp uuid;
    number text;
    action text;
    mark timestamptz;
    local_day date;
    plan jsonb;
    slots int;
    extra_shift boolean;
    source_event text;
    replaced_start uuid;
    zone constant text := 'Africa/Dar_es_Salaam';
BEGIN
    IF p_cutover IS DISTINCT FROM source.first_live_at THEN
        RETURN '{"status":"cutover_changed"}'::jsonb;
    END IF;
    IF NOT source.enabled THEN
        RETURN '{"status":"disabled"}'::jsonb;
    END IF;

    IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    IF NOT (p_event ?& ARRAY['source_event_id','employee_id','occurred_at','action'])
        OR p_event - ARRAY['source_event_id','employee_id','occurred_at','action'] <> '{}'::jsonb
        OR EXISTS (SELECT FROM jsonb_each(p_event) WHERE jsonb_typeof(value) <> 'string')
    THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    number := p_event->>'employee_id';
    source_event := p_event->>'source_event_id';
    action := p_event->>'action';
    IF number = source.pilot_employee_id THEN
        RETURN '{"status":"pilot"}'::jsonb;
    END IF;
    IF number !~ '^[A-Z0-9]{1,24}$' OR source_event !~ '^[0-9]{1,20}$'
        OR action NOT IN ('start','temporary_exit','return','end')
    THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    IF p_event->>'occurred_at' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+]03:00$' THEN
        RETURN '{"status":"review_time"}'::jsonb;
    END IF;
    BEGIN
        mark := (p_event->>'occurred_at')::timestamptz;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
        RETURN '{"status":"review_time"}'::jsonb;
    END;
    IF to_char(mark AT TIME ZONE zone, 'YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' <> p_event->>'occurred_at'
        OR mark > people_private.clock_now()
    THEN
        RETURN '{"status":"review_time"}'::jsonb;
    END IF;
    IF mark < source.first_live_at THEN
        RETURN '{"status":"before_cutover"}'::jsonb;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('aru-hik:' || source.terminal_serial, 0));
    SELECT * INTO last_fact FROM people_private.aru_hikvision_facts
    WHERE source_id = source.source_id AND source_event_id = source_event;
    IF FOUND THEN
        RETURN jsonb_build_object('status', CASE
            WHEN last_fact.employee_no = number AND last_fact.kind = action AND last_fact.occurred_at = mark
            THEN 'duplicate' ELSE 'conflict' END);
    END IF;

    BEGIN
        SELECT e.id INTO STRICT emp FROM people_private.hr_numbers n
        JOIN public.employees e ON e.id = n.employee_id AND e.casino_id = n.casino_id
        WHERE n.casino_id = source.casino_id AND n.employee_no = number
          AND e.deleted_at IS NULL AND e.moved_out_at IS NULL AND e.payroll_status = 'active'
          AND (e.termination_date IS NULL OR e.termination_date >= (mark AT TIME ZONE zone)::date)
        FOR SHARE OF e, n;
    EXCEPTION WHEN no_data_found OR too_many_rows THEN
        RETURN '{"status":"review_mapping"}'::jsonb;
    END;

    PERFORM pg_advisory_xact_lock(hashtextextended('staff:' || source.casino_id::text || emp::text, 0));
    SELECT * INTO shift FROM people_private.sessions
    WHERE casino_id=source.casino_id AND employee_id=emp AND state IN('inside','away') FOR UPDATE;
    IF action='start' AND EXISTS(
        SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id
        WHERE s.casino_id=source.casino_id AND s.employee_id=emp AND NOT p.voided
          AND s.id IS DISTINCT FROM shift.id AND p.effective_last_event_at>=mark
    ) THEN RETURN '{"status":"review_order"}'::jsonb; END IF;
    local_day := (mark AT TIME ZONE zone)::date;
    IF action = 'start' THEN
        SELECT count(*), (jsonb_agg(to_jsonb(p))->0) INTO slots, plan
        FROM (SELECT * FROM people_private.plans(source.casino_id, local_day)
              UNION ALL SELECT * FROM people_private.plans(source.casino_id, local_day-1)) p
        WHERE p.employee_id = emp AND mark >= p.starts_at AND mark < p.ends_at;
        IF slots = 0 THEN
            -- Keep the actual mark. Use an upcoming shift only when the eligible plan is unique.
            SELECT count(*), (jsonb_agg(to_jsonb(p))->0) INTO slots, plan
            FROM (SELECT * FROM people_private.plans(source.casino_id, local_day)
                  UNION ALL SELECT * FROM people_private.plans(source.casino_id, local_day+1)) p
            WHERE p.employee_id = emp
              AND p.starts_at > mark AND p.starts_at <= mark + interval '1 hour';
        END IF;
        IF slots > 1 THEN
            RETURN '{"status":"review_plan"}'::jsonb;
        END IF;
        IF slots = 0 THEN
            plan := jsonb_build_object('work_kind', 'extra', 'shift_code', 'E');
        ELSIF EXISTS (
            SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id = s.id
            WHERE s.casino_id = source.casino_id AND s.employee_id = emp AND NOT p.voided
              AND s.id IS DISTINCT FROM shift.id AND s.plan_snapshot->>'plan_key' = plan->>'plan_key'
        ) THEN
            RETURN '{"status":"review_plan"}'::jsonb;
        END IF;
        IF shift.id IS NOT NULL AND (shift.plan_snapshot->>'plan_key' IS NULL OR shift.plan_snapshot->>'plan_key' IS DISTINCT FROM plan->>'plan_key') THEN
            BEGIN
                PERFORM people_private.staff_prepare_start(source.casino_id,emp,mark,plan,NULL,'Terminal check-in on a later shift');
            EXCEPTION WHEN raise_exception THEN RETURN '{"status":"review_order"}'::jsonb; END;
            shift := NULL;
        END IF;
        IF shift.id IS NULL THEN
            INSERT INTO people_private.sessions (casino_id, employee_id, plan_snapshot, state)
            VALUES (source.casino_id, emp, plan, 'inside') RETURNING * INTO shift;
        ELSE
            -- Substitute the one uncorrected Reception start for this planned shift in the projection.
            SELECT e.event_id INTO replaced_start
            FROM people_private.staff_projections p
            CROSS JOIN LATERAL people_private.staff_effective(p.session_id) e
            WHERE p.session_id=shift.id AND p.state='inside' AND p.event_count=1
              AND e.kind='start' AND e.method='manual_observation' AND NOT e.corrected
              AND e.occurred_at >= source.first_live_at
              AND e.occurred_at >= (plan->>'starts_at')::timestamptz - interval '1 hour'
              AND e.occurred_at < (plan->>'ends_at')::timestamptz
              AND NOT EXISTS (
                  SELECT FROM people_private.staff_corrections c
                  WHERE c.session_id=shift.id
                  AND NOT EXISTS (SELECT FROM people_private.staff_correction_reviews r WHERE r.proposal_id=c.id)
              );
            IF replaced_start IS NULL THEN
                RETURN '{"status":"review_order"}'::jsonb;
            END IF;
        END IF;
    ELSE
        SELECT s.* INTO shift FROM people_private.sessions s
        JOIN people_private.staff_projections p ON p.session_id=s.id
        WHERE s.casino_id=source.casino_id AND s.employee_id=emp
          AND s.state IN('inside','away','incomplete') AND NOT p.voided
          AND p.effective_opened_at<=mark
          AND NOT EXISTS(SELECT FROM people_private.sessions next_s JOIN people_private.staff_projections np ON np.session_id=next_s.id
            WHERE next_s.casino_id=s.casino_id AND next_s.employee_id=s.employee_id AND NOT np.voided
             AND np.effective_opened_at>p.effective_opened_at AND np.effective_opened_at<=mark)
        ORDER BY p.effective_opened_at DESC LIMIT 1 FOR UPDATE OF s;
        IF shift.id IS NULL THEN RETURN '{"status":"review_order"}'::jsonb; END IF;
        IF EXISTS(SELECT FROM people_private.staff_projections p WHERE p.session_id=shift.id
          AND (p.effective_last_event_at>=mark OR p.has_unknown_times)) THEN RETURN '{"status":"review_order"}'::jsonb; END IF;
        IF (action='return' AND (SELECT state FROM people_private.staff_projections WHERE session_id=shift.id)<>'away')
          OR (action='temporary_exit' AND (SELECT state FROM people_private.staff_projections WHERE session_id=shift.id)<>'inside')
        THEN RETURN '{"status":"review_order"}'::jsonb; END IF;
        IF shift.plan_snapshot->>'ends_at' IS NULL THEN
            IF mark>(SELECT effective_opened_at FROM people_private.staff_projections WHERE session_id=shift.id)+interval '24 hours'
              THEN RETURN '{"status":"review_plan"}'::jsonb; END IF;
        ELSIF (mark AT TIME ZONE zone)::date>((shift.plan_snapshot->>'ends_at')::timestamptz AT TIME ZONE zone)::date
          OR EXISTS(SELECT FROM (SELECT * FROM people_private.plans(source.casino_id,local_day)
                 UNION ALL SELECT * FROM people_private.plans(source.casino_id,local_day-1)) p
             WHERE p.employee_id=emp AND mark>=p.starts_at AND mark<p.ends_at
               AND p.plan_key IS DISTINCT FROM shift.plan_snapshot->>'plan_key')
        THEN RETURN '{"status":"review_plan"}'::jsonb; END IF;
    END IF;

    INSERT INTO people_private.aru_hikvision_facts (
        source_id, source_event_id, employee_no, employee_id, session_id, kind, occurred_at, replaces_manual_start_id
    ) VALUES (source.source_id, source_event, number, emp, shift.id, action, mark, replaced_start);
    PERFORM people_private.staff_reproject(shift.id);
    RETURN '{"status":"accepted"}'::jsonb;
END;
$function$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('public.cms_staff_correction_context(uuid,uuid)'))) IS DISTINCT FROM 'eb6a4fba5a0995cfacb924cf7f4c3a7f' THEN RAISE EXCEPTION 'HR baseline drift: cms_staff_correction_context'; END IF; END $$;
--> statement-breakpoint
INSERT INTO hr_shift_flow_recovery_0130.functions SELECT 'public.cms_staff_correction_context(uuid,uuid)',pg_get_functiondef(to_regprocedure('public.cms_staff_correction_context(uuid,uuid)'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_correction_context(p_casino uuid, p_session uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
 u uuid:=auth.uid();
 finance_only boolean:=false;
 events jsonb;
BEGIN
 IF finance_only THEN
  PERFORM people_private.authorize(p_casino,'corrections');
 ELSE
  PERFORM people_private.authorize(p_casino,'presence');
 END IF;
 IF p_session IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino) THEN RAISE EXCEPTION 'Staff session unavailable'; END IF;
  -- Finance can inspect evidence for a correction, not unrelated session histories.
  IF finance_only AND NOT EXISTS(
   SELECT FROM people_private.staff_corrections p
   WHERE p.casino_id=p_casino AND p.session_id=p_session
  ) THEN RAISE insufficient_privilege; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY ledger_order),'[]'::jsonb) INTO events FROM people_private.staff_effective(p_session) e;
 END IF;
 RETURN jsonb_build_object('actor_id',u,'can_save_direct',people_private.hr_operator(u),'fingerprint',CASE WHEN p_session IS NOT NULL THEN people_private.staff_fingerprint(p_session) END,'can_review',people_private.hr_operator(u),
 'can_review_own',true,
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'label',e.full_name||' · '||e.department,'has_card',NOT finance_only AND EXISTS(SELECT 1 FROM people_private.cards k WHERE k.casino_id=p_casino AND k.employee_id=e.id AND k.revoked_at IS NULL)) ORDER BY e.full_name) FROM public.employees e WHERE e.casino_id=p_casino AND (
   (NOT finance_only AND e.deleted_at IS NULL AND e.payroll_status='active') OR
   (finance_only AND EXISTS(SELECT FROM people_private.staff_corrections p
    WHERE p.casino_id=p_casino AND p.employee_id=e.id))
  )),'[]'::jsonb),
 'sessions',coalesce((SELECT jsonb_agg(sj ORDER BY event_time DESC) FROM(
  SELECT to_jsonb(s)||jsonb_build_object('full_name',e.full_name,'projection',to_jsonb(p),'rollover',CASE WHEN people_private.hr_operator(u) THEN (SELECT jsonb_build_object('recorded_at',r.recorded_at,'occurred_at',r.occurred_at,'previous_state',r.previous_state,'actor_id',r.actor_id,'actor_name',coalesce((SELECT display_name FROM public.profiles WHERE user_id=r.actor_id),r.actor_id::text,'System'),'reason',r.reason) FROM people_private.staff_session_rollovers r WHERE r.session_id=s.id) END) AS sj,s.last_event_at AS event_time
  FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id LEFT JOIN people_private.staff_projections p ON p.session_id=s.id
  WHERE NOT finance_only AND s.casino_id=p_casino ORDER BY s.last_event_at DESC LIMIT 200) limited),'[]'::jsonb),
 'events',coalesce(events,'[]'::jsonb),
 'proposals',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('review',to_jsonb(r),'actor_name',coalesce((SELECT display_name FROM public.profiles WHERE user_id=p.actor_id),p.actor_id::text)) ORDER BY p.recorded_at DESC)
  FROM people_private.staff_corrections p LEFT JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id WHERE p.casino_id=p_casino),'[]'::jsonb));
END $function$;
--> statement-breakpoint
-- TEST candidate. Execute only with the lifecycle candidate in one migration transaction.
CREATE TABLE people_private.staff_plan_changes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL,employee_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 plan_key text NOT NULL,before_plan jsonb NOT NULL,after_plan jsonb NOT NULL,reason text NOT NULL
);
--> statement-breakpoint
ALTER TABLE people_private.staff_plan_changes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.staff_plan_changes FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.staff_plan_changes FOR EACH ROW EXECUTE FUNCTION people_private.immutable();
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_plan_options(p_casino uuid,p_employee uuid,p_plan_key text,p_plan_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'presence'); plan record; member public.employees; result jsonb; editable boolean;
BEGIN
 IF NOT people_private.hr_operator(actor) THEN RAISE EXCEPTION 'HR action permission required' USING ERRCODE='42501'; END IF;
 SELECT * INTO plan FROM people_private.plans(p_casino,p_plan_date) p WHERE p.plan_key=p_plan_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'Planned shift no longer available'; END IF;
 SELECT * INTO member FROM public.employees WHERE casino_id=p_casino AND id=p_employee AND deleted_at IS NULL AND payroll_status='active';
 IF NOT FOUND OR member.department<>plan.department THEN RAISE EXCEPTION 'Eligible employee required'; END IF;
 editable:=people_private.role_is(actor,ARRAY['super_admin']) OR EXISTS(SELECT FROM public.effective_module_perms(actor) m
  WHERE m.module_key=CASE WHEN p_plan_key LIKE 'pit:%' THEN 'pit_rota' ELSE 'staff_rota' END AND m.can_write);
 SELECT jsonb_build_object('can_change',editable,'shifts',coalesce(jsonb_agg(jsonb_build_object('code',sc.code,'start',sc.start_time,'end',sc.end_time) ORDER BY sc.code),'[]')) INTO result
 FROM (SELECT DISTINCT ON(s.code) s.* FROM public.shift_codes s
  WHERE s.casino_id=p_casino AND s.is_working AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL
    AND s.department=CASE member.department WHEN 'Pit' THEN 'pit' WHEN 'Floor' THEN 'floor' WHEN 'Security' THEN 'security' WHEN 'Office' THEN 'office' ELSE 'management' END
    AND (s.unit IS NULL OR s.unit=public.employee_unit_key(member.department,member.position,member.is_pit_boss))
  ORDER BY s.code,(s.unit IS NOT NULL) DESC) sc;
 RETURN result;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_missing_action(p_casino uuid,p_employee uuid,p_plan_key text,p_plan_date date,
 p_starts_at timestamptz,p_ends_at timestamptz,p_action text,p_reason text,p_request uuid,
 p_time timestamptz DEFAULT NULL,p_replacement uuid DEFAULT NULL,p_shift text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'presence'); plan record; updated_plan record; options jsonb;
 reason text:=btrim(p_reason); replay jsonb; result jsonb; target uuid:=coalesce(p_replacement,p_employee);
 child uuid:=md5(p_request::text||':staff-action')::uuid; rota_scope text; row_id uuid; now_at timestamptz:=people_private.clock_now();
BEGIN
 IF NOT people_private.hr_operator(actor) THEN RAISE EXCEPTION 'HR action permission required' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN('manual','change','cancelled','absent') OR reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500
   OR p_request IS NULL OR p_plan_key IS NULL OR p_plan_key !~ '^(staff|pit):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   OR p_plan_date IS NULL OR p_starts_at IS NULL OR p_ends_at IS NULL THEN RAISE EXCEPTION 'A planned shift, action and reason are required'; END IF;
 replay:=people_private.op_begin(actor,p_request,'staff_missing_action',jsonb_build_array(p_casino,p_employee,p_plan_key,p_plan_date,p_starts_at,p_ends_at,p_action,reason,p_time,target,p_shift));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 -- Serialize both participants in immutable UUID order, and share terminal/correction locks.
 IF p_employee::text<=target::text THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||target::text,0));
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||target::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 END IF;
 row_id:=split_part(p_plan_key,':',2)::uuid;
 IF p_plan_key LIKE 'pit:%' THEN PERFORM FROM public.pit_rota WHERE id=row_id AND casino_id=p_casino FOR UPDATE;
 ELSE PERFORM FROM public.staff_rota WHERE id=row_id AND casino_id=p_casino FOR UPDATE; END IF;
 SELECT * INTO plan FROM people_private.plans(p_casino,p_plan_date) p WHERE p.plan_key=p_plan_key AND p.employee_id=p_employee;
 IF NOT FOUND OR plan.starts_at IS DISTINCT FROM p_starts_at OR plan.ends_at IS DISTINCT FROM p_ends_at
   THEN RAISE EXCEPTION 'This planned shift changed. Refresh before saving.'; END IF;
 IF p_action IN('cancelled','absent') THEN
  result:=public.cms_staff_shift_decide(p_casino,p_employee,p_plan_key,p_plan_date,p_starts_at,p_ends_at,p_action,reason,child,NULL);
 ELSE
  IF p_plan_date NOT BETWEEN (now_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date-1 AND (now_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date
    THEN RAISE EXCEPTION 'Use the historical correction workflow for this date'; END IF;
  IF people_private.shift_decision_check_in(p_casino,p_employee,p_plan_key,p_starts_at,p_ends_at)
    THEN RAISE EXCEPTION 'Attendance is already recorded for this shift'; END IF;
  IF p_action='manual' THEN
   IF p_time IS NULL OR p_time>now_at OR p_time<p_starts_at-interval '1 hour' OR p_time>=p_ends_at
     THEN RAISE EXCEPTION 'Enter the actual arrival within this shift, not a future time'; END IF;
   PERFORM people_private.staff_prepare_start(p_casino,p_employee,p_time,to_jsonb(plan),actor,'New HR-confirmed arrival: '||reason);
   result:=public.cms_staff_correction_save(p_casino,p_employee,NULL,jsonb_build_array(jsonb_build_object('operation','append_manual','event_kind','start','occurred_at',p_time)),reason,'HR-confirmed actual arrival',child,NULL);
   UPDATE people_private.sessions SET plan_snapshot=to_jsonb(plan) WHERE id=(result->>'session_id')::uuid;
   IF p_ends_at<=now_at THEN
    INSERT INTO people_private.staff_session_rollovers(session_id,casino_id,employee_id,previous_state,next_plan,occurred_at,actor_id,reason,original_fingerprint)
      VALUES((result->>'session_id')::uuid,p_casino,p_employee,'inside',NULL,p_time,actor,'Past actual arrival without a recorded exit: '||reason,people_private.staff_fingerprint((result->>'session_id')::uuid));
    UPDATE people_private.sessions SET state='incomplete' WHERE id=(result->>'session_id')::uuid;
   END IF;
  ELSE
   options:=public.cms_staff_plan_options(p_casino,target,p_plan_key,p_plan_date);
   IF (options->>'can_change')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Rota write permission required' USING ERRCODE='42501'; END IF;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(options->'shifts') s WHERE s->>'code'=p_shift) THEN RAISE EXCEPTION 'Choose a configured working shift'; END IF;
   IF EXISTS(SELECT FROM people_private.staff_shift_decisions d WHERE d.casino_id=p_casino AND d.plan_key=p_plan_key AND d.decision<>'withdrawn'
      AND NOT EXISTS(SELECT FROM people_private.staff_shift_decisions newer WHERE newer.casino_id=d.casino_id AND newer.plan_key=d.plan_key AND newer.sequence>d.sequence)) THEN
      RAISE EXCEPTION 'Withdraw the existing shift decision before changing this shift'; END IF;
   rota_scope:=CASE WHEN p_plan_key LIKE 'pit:%' THEN 'pit' ELSE coalesce(public.staff_rota_scope(p_employee),'floor') END;
   -- Freeze is a separate system safeguard. This operational dialog never disables it.
   IF EXISTS(SELECT FROM public.rota_locks l WHERE l.casino_id=p_casino AND l.scope=rota_scope AND l.month=date_trunc('month',p_plan_date)::date)
      THEN RAISE EXCEPTION 'Rota is locked. Use the authorised Rota correction workflow.'; END IF;
   IF target<>p_employee AND (EXISTS(SELECT FROM public.staff_rota WHERE casino_id=p_casino AND employee_id=target AND date=p_plan_date)
     OR EXISTS(SELECT FROM public.pit_rota WHERE casino_id=p_casino AND employee_id=target AND date=p_plan_date)) THEN RAISE EXCEPTION 'Replacement already has an assignment on this date'; END IF;
   IF EXISTS(SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id
      WHERE s.casino_id=p_casino AND s.employee_id IN(p_employee,target) AND NOT p.voided
       AND (p.effective_opened_at<p_ends_at AND coalesce(p.effective_last_event_at,p_ends_at)>=p_starts_at OR (s.state IN('inside','away') AND coalesce((s.plan_snapshot->>'ends_at')::timestamptz,p_ends_at)>p_starts_at)))
      THEN RAISE EXCEPTION 'Review existing attendance before changing this shift'; END IF;
   IF p_plan_key LIKE 'pit:%' THEN UPDATE public.pit_rota SET employee_id=target,shift=p_shift::public.shift_type WHERE id=row_id AND casino_id=p_casino;
   ELSE UPDATE public.staff_rota SET employee_id=target,shift=p_shift WHERE id=row_id AND casino_id=p_casino; END IF;
   SELECT * INTO updated_plan FROM people_private.plans(p_casino,p_plan_date) p WHERE p.plan_key=p_plan_key AND p.employee_id=target;
   IF NOT FOUND OR updated_plan.starts_at IS NULL OR updated_plan.ends_at IS NULL THEN RAISE EXCEPTION 'Replacement has no valid shift hours'; END IF;
   IF EXISTS(SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id
      WHERE s.casino_id=p_casino AND s.employee_id=target AND NOT p.voided
       AND coalesce(p.effective_opened_at,(s.plan_snapshot->>'starts_at')::timestamptz,updated_plan.starts_at)<updated_plan.ends_at
       AND (p.effective_last_event_at>updated_plan.starts_at OR (p.has_unknown_times OR s.state IN('inside','away'))
         AND coalesce((s.plan_snapshot->>'ends_at')::timestamptz,updated_plan.ends_at)>updated_plan.starts_at))
     THEN RAISE EXCEPTION 'Replacement shift overlaps recorded attendance'; END IF;

   IF EXISTS(SELECT FROM (SELECT * FROM people_private.plans(p_casino,p_plan_date-1) UNION ALL SELECT * FROM people_private.plans(p_casino,p_plan_date) UNION ALL SELECT * FROM people_private.plans(p_casino,p_plan_date+1)) p
      WHERE p.employee_id=target AND p.plan_key<>p_plan_key AND p.starts_at<updated_plan.ends_at AND p.ends_at>updated_plan.starts_at) THEN RAISE EXCEPTION 'Replacement shift overlaps another assignment'; END IF;
   INSERT INTO people_private.staff_plan_changes(casino_id,employee_id,actor_id,plan_key,before_plan,after_plan,reason)
    VALUES(p_casino,p_employee,actor,p_plan_key,to_jsonb(plan),to_jsonb(updated_plan),reason) RETURNING jsonb_build_object('id',id,'action','change') INTO result;
  END IF;
 END IF;
 RETURN people_private.op_finish(actor,p_request,result);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_plan_options(uuid,uuid,text,date),public.cms_staff_missing_action(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,timestamptz,uuid,text) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_plan_options(uuid,uuid,text,date),public.cms_staff_missing_action(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,timestamptz,uuid,text) TO authenticated;
--> statement-breakpoint
-- Compare the release definitions from 0126 and 0076 before replacing them.
-- Capture both for the existing transactional before-use recovery script.
DO $guard$
DECLARE consumer record; original text;
BEGIN
 FOR consumer IN SELECT * FROM (VALUES
  ('people_private.cms_staff_actual_month_before_0126(uuid,date)','eeaf588511d977cccdd241aab32e7456'),
  ('public.cms_cctv_options(uuid,timestamp without time zone)','3b4ff29fcbc0921ba97eae1452dfcc32')
 ) expected(signature, fingerprint) LOOP
  original:=pg_get_functiondef(to_regprocedure(consumer.signature));
  IF md5(original) IS DISTINCT FROM consumer.fingerprint THEN
   RAISE EXCEPTION 'HR consumer definition drift: %',consumer.signature;
  END IF;
  INSERT INTO hr_shift_flow_recovery_0130.functions VALUES (consumer.signature,original);
 END LOOP;
END $guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.cms_staff_actual_month_before_0126(p_casino uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid; horizon text; today_eat date; lower_day date; upper_day date; result jsonb;
BEGIN
 u:=people_private.authorize(p_casino,'cards');
 IF NOT EXISTS(SELECT FROM people_private.staff_actual_sites a WHERE a.casino_id=p_casino AND a.enabled)
 THEN RAISE EXCEPTION 'Staff actuals unavailable' USING ERRCODE='42501'; END IF;
 IF p_month IS NULL OR extract(day FROM p_month)<>1 THEN RAISE EXCEPTION 'Month start required'; END IF;
 IF people_private.role_is(u,ARRAY['super_admin']) THEN horizon:='all';
 ELSE
  SELECT m.day_horizon::text INTO horizon FROM public.effective_module_perms(u) m
   WHERE m.module_key='staff_master' AND m.can_view;
 END IF;
 IF horizon IS NULL THEN RAISE EXCEPTION 'Monthly attendance unavailable' USING ERRCODE='42501'; END IF;
 today_eat:=(people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
 lower_day:=greatest(p_month,CASE horizon WHEN 'all' THEN p_month WHEN '30d' THEN today_eat-29 WHEN '7d' THEN today_eat-6 ELSE today_eat END);
 upper_day:=least((p_month+interval '1 month')::date,today_eat+1);
 WITH ledger AS (
  SELECT s.id,s.employee_id,e.full_name,e.department,s.state,s.plan_snapshot->>'shift_code' AS shift,
   (s.plan_snapshot->>'starts_at')::timestamptz AS planned_start,
   p.effective_opened_at,p.effective_last_event_at,p.event_count,p.state AS projected,
   p.last_recorded_at,r.occurred_at AS retired_at,f.*
  FROM people_private.sessions s
  JOIN public.employees e ON e.id=s.employee_id AND e.casino_id=s.casino_id
  JOIN people_private.staff_projections p ON p.session_id=s.id AND NOT p.voided
  LEFT JOIN people_private.staff_session_rollovers r
    ON s.state='incomplete' AND r.session_id=s.id AND r.casino_id=s.casino_id AND r.employee_id=s.employee_id
  CROSS JOIN LATERAL (
   SELECT (array_agg(kind ORDER BY ledger_order))[1] first_kind,
    (array_agg(method ORDER BY ledger_order))[1] first_method,
    (array_agg(kind ORDER BY ledger_order DESC))[1] last_kind,
    (array_agg(occurred_at ORDER BY ledger_order))[1] entered,
    (array_agg(occurred_at ORDER BY ledger_order DESC))[1] last_at,
    count(*) n, count(DISTINCT event_id) distinct_n,
    bool_and(CASE WHEN prev IS NULL THEN kind='start'
     WHEN prev IN ('start','return') THEN kind IN ('temporary_exit','end')
     WHEN prev='temporary_exit' THEN kind IN ('return','end') ELSE false END
     AND occurred_at IS NOT NULL AND occurred_at<=people_private.clock_now()
     AND (prev_time IS NULL OR prev_time<=occurred_at)) consistent,
    jsonb_agg(jsonb_build_object('kind',kind,'time',occurred_at,'method',method,'corrected',corrected)
      ORDER BY ledger_order) AS events
   FROM (SELECT t.*,lag(kind) OVER w prev,lag(occurred_at) OVER w prev_time
     FROM people_private.staff_effective(s.id) t WINDOW w AS (ORDER BY ledger_order)) x
  ) f
  WHERE s.casino_id=p_casino AND f.n>0
   AND (p.effective_opened_at IS NULL OR p.effective_opened_at < upper_day::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam' OR EXISTS(SELECT 1 FROM people_private.staff_projections prev JOIN people_private.sessions ps ON ps.id=prev.session_id WHERE ps.employee_id=s.employee_id AND ps.casino_id=p_casino AND NOT prev.voided AND prev.effective_opened_at < upper_day::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam' AND prev.effective_last_event_at>p.effective_opened_at))
   AND (s.state<>'ended' OR p.effective_last_event_at IS NULL OR p.effective_last_event_at >= lower_day::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam')
 ), spans AS (
  SELECT *,
    (CASE WHEN first_method='hikvision' AND entered<planned_start THEN planned_start
          ELSE coalesce(entered,last_at,last_recorded_at) END AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS work_day,
    -- A handover bounds overlap only. Never count it as a checkout.
    max(CASE WHEN last_kind='end' THEN last_at
             WHEN retired_at>=last_at THEN retired_at
             ELSE 'infinity'::timestamptz END)
      OVER (PARTITION BY employee_id ORDER BY entered,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) prior_end,
    lead(entered) OVER (PARTITION BY employee_id ORDER BY entered,id) next_start
   FROM ledger
 ), checked AS (
  SELECT *,CASE
    WHEN state='incomplete' THEN 'review'
    WHEN NOT consistent OR distinct_n<>n OR first_kind<>'start' OR n<>event_count OR projected<>state
      OR effective_opened_at IS DISTINCT FROM entered OR effective_last_event_at IS DISTINCT FROM last_at
      OR state<>CASE last_kind WHEN 'end' THEN 'ended' WHEN 'temporary_exit' THEN 'away' ELSE 'inside' END
      OR entered<prior_end OR (last_kind='end' AND (last_at>next_start OR last_at<=entered)) THEN 'review'
    WHEN last_kind<>'end' THEN 'open'
    ELSE 'closed' END AS status
  FROM spans WHERE work_day>=lower_day AND work_day<upper_day
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',id,'employee_id',employee_id,'name',full_name,'department',department,'day',work_day,
  'shift',shift,'start_at',entered,'end_at',CASE WHEN last_kind='end' THEN last_at END,
  'status',status,'seconds',CASE WHEN status='closed' THEN extract(epoch FROM last_at-entered) END,
  'events',events) ORDER BY work_day DESC,department,full_name,entered,id),'[]'::jsonb)
 INTO result FROM checked;
 RETURN result;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_cctv_options(p_casino uuid,p_at timestamp)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,false); t timestamptz:=p_at AT TIME ZONE 'Africa/Dar_es_Salaam'; plans_json jsonb;
 can_see_presence boolean:=coalesce((public.cms_people_capabilities(p_casino)->>'presence')::boolean,false)
   AND (people_private.role_is(u,ARRAY['super_admin']) OR EXISTS(SELECT FROM public.effective_module_perms(u) m WHERE m.module_key='staff_presence' AND m.can_view AND m.day_horizon::text='all'));
 numbers jsonb:='{}';
BEGIN
 IF p_at IS NULL OR NOT isfinite(p_at) THEN RAISE EXCEPTION 'Local time required'; END IF;
 IF people_private.role_is(u,ARRAY['manager','super_admin']) THEN
  BEGIN numbers:=public.cms_hr_number(p_casino);
  EXCEPTION WHEN raise_exception OR insufficient_privilege THEN numbers:='{}'; END;
 END IF;
 WITH plans AS MATERIALIZED (SELECT p.* FROM (VALUES(p_at::date-1),(p_at::date)) d(day)
 CROSS JOIN LATERAL people_private.plans(p_casino,d.day) p WHERE p.starts_at<=t AND p.ends_at>t),
 present AS MATERIALIZED (SELECT DISTINCT s.employee_id FROM people_private.sessions s
 JOIN people_private.staff_projections v ON v.session_id=s.id AND NOT v.voided AND NOT v.has_unknown_times
 CROSS JOIN LATERAL (SELECT a.kind FROM people_private.staff_effective(s.id) a WHERE a.occurred_at<=t ORDER BY a.ledger_order DESC LIMIT 1) last_mark
 WHERE can_see_presence AND s.casino_id=p_casino AND v.effective_opened_at<=t AND (s.state<>'ended' OR v.effective_last_event_at>=t)
   AND last_mark.kind IN ('start','return')
   -- Keep historical presence until the actual handover. A later real end
   -- changes the session to ended and the original source-time rule applies.
   AND NOT EXISTS (SELECT FROM people_private.staff_session_rollovers r
     WHERE s.state='incomplete' AND r.session_id=s.id AND r.casino_id=s.casino_id
       AND r.employee_id=s.employee_id AND r.occurred_at<=t))
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.full_name,'department',e.department,'position',e.position,
 'number',numbers->>e.id::text,'present',CASE WHEN can_see_presence THEN seen.employee_id IS NOT NULL END,'plans',coalesce((SELECT jsonb_agg(jsonb_build_object('key',p.plan_key,'code',p.shift_code,'start',to_char(p.starts_at AT TIME ZONE 'Africa/Dar_es_Salaam','DD Mon HH24:MI')) ORDER BY p.starts_at,p.plan_key)
 FROM plans p WHERE p.employee_id=e.id),'[]')) ORDER BY e.full_name,e.id),'[]') INTO plans_json
 FROM public.employees e LEFT JOIN present seen ON seen.employee_id=e.id WHERE e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active';
 RETURN jsonb_build_object('staff',plans_json,'managers',public.cms_case_link_options(p_casino)->'managers',
 'observer',(SELECT display_name FROM public.profiles WHERE user_id=u LIMIT 1),
 'types',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'area',area,'label',label,'active',active) ORDER BY area,label),'[]')
 FROM people_private.cctv_types WHERE casino_id=p_casino),
 'tables',(SELECT coalesce(jsonb_agg(name ORDER BY name),'[]') FROM public.gaming_tables WHERE casino_id=p_casino AND NOT coalesce(is_archived,false)));
END $$;
