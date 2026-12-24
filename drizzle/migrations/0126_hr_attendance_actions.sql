SET LOCAL lock_timeout='3s';
--> statement-breakpoint
SET LOCAL statement_timeout='60s';
--> statement-breakpoint
CREATE SCHEMA hr_actions_recovery_0126;
--> statement-breakpoint
REVOKE ALL ON SCHEMA hr_actions_recovery_0126 FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TABLE hr_actions_recovery_0126.functions(signature text PRIMARY KEY,definition text NOT NULL);
--> statement-breakpoint
CREATE TABLE hr_actions_recovery_0126.permissions AS SELECT * FROM public.role_module_defaults WHERE false;
--> statement-breakpoint
DO $preflight$ DECLARE item record; actual text; BEGIN
 FOR item IN SELECT * FROM (VALUES
('people_private.archive_staff_access(uuid,boolean)','419313193c8bb95f1a0391c6a212faac'),('people_private.authorize(uuid,text)','d789173b2a02c61d1fd8ef0254e839b6'),('cms_people_capabilities(uuid)','c6c2e9b633052890083cefaeaf5a00ca'),('cms_staff_actual_desk(uuid)','405377ad3d7ef6fcae7a9bb4c948c38b'),('cms_staff_actual_month(uuid,date)','022ded31ec60a869562ca2af3a910f1c'),('cms_staff_correction_context(uuid,uuid)','fd73164125268cb83cdb31bfd262e81f'),('cms_staff_shift_decide(uuid,uuid,text,date,timestamp with time zone,timestamp with time zone,text,text,uuid,uuid)','ae102d7f0c84df1717c557d30153b98e'),('cms_staff_shift_decisions(uuid)','de2cd01fe9b70105a325c8381d05db4f'),('people_private.cctv_access(uuid,boolean,boolean)','f7ad7c879a2fc3e7b75fb130be2a275d'),('people_private.matter_authorize(uuid,boolean)','aa5e3b7ea7b5be72f0661724a1524979'),('hr_department_save(uuid,uuid,text,text)','a80ffd74ddc8eca5891b8b7884ab4313'),('hr_employee_department_set(uuid,uuid)','5400837aa59686fe29e5e55078ebe9cb')) expected(signature,hash) LOOP
  actual:=pg_get_functiondef(to_regprocedure(item.signature));
  IF actual IS NULL OR md5(actual)<>item.hash THEN RAISE EXCEPTION 'HR function changed: %',item.signature; END IF;
  INSERT INTO hr_actions_recovery_0126.functions VALUES(item.signature,actual);
 END LOOP;
 INSERT INTO hr_actions_recovery_0126.permissions SELECT * FROM public.role_module_defaults;
END $preflight$;
--> statement-breakpoint
CREATE FUNCTION people_private.hr_operator(u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.role_is(u,ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr']);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.hr_operator(uuid) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.authorize(c uuid, area text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=auth.uid(); enabled boolean; allowed boolean;
BEGIN
 SELECT CASE WHEN area IN ('presence','cards','corrections') THEN reception_staff ELSE disciplinary_cases END INTO enabled
 FROM people_private.flags WHERE casino_id=c;
 allowed:=people_private.local_scope(u,c) AND (people_private.hr_operator(u) OR people_private.role_is(u,CASE area WHEN 'presence' THEN ARRAY['reception'] WHEN 'intake' THEN ARRAY['surveillance'] ELSE ARRAY[]::text[] END));
 IF enabled IS DISTINCT FROM true OR allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'People module unavailable for this location or role' USING ERRCODE='42501'; END IF;
 RETURN u;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_people_capabilities(p_casino uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT jsonb_build_object(
  'presence',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin','shift_manager','general_manager','boss','finance_manager']),
  'staff_actual',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin','shift_manager','general_manager','boss','finance_manager'])
   AND EXISTS(SELECT 1 FROM people_private.staff_actual_sites a WHERE a.casino_id=p_casino AND a.enabled),
  'staff_corrections',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
    AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin','finance_manager','shift_manager','general_manager','boss','finance_manager']),
  'intake',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino) AND people_private.role_is(auth.uid(),ARRAY['surveillance','manager','hr','super_admin','shift_manager','general_manager','boss','finance_manager']),
 'cases',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin','shift_manager','general_manager','boss','finance_manager']))
 FROM (SELECT 1) s LEFT JOIN people_private.flags f ON f.casino_id=p_casino;
$function$
;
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
  SELECT to_jsonb(s)||jsonb_build_object('full_name',e.full_name,'projection',to_jsonb(p)) AS sj,s.last_event_at AS event_time
  FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id LEFT JOIN people_private.staff_projections p ON p.session_id=s.id
  WHERE NOT finance_only AND s.casino_id=p_casino ORDER BY s.last_event_at DESC LIMIT 200) limited),'[]'::jsonb),
 'events',coalesce(events,'[]'::jsonb),
 'proposals',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('review',to_jsonb(r),'actor_name',coalesce((SELECT display_name FROM public.profiles WHERE user_id=p.actor_id),p.actor_id::text)) ORDER BY p.recorded_at DESC)
  FROM people_private.staff_corrections p LEFT JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id WHERE p.casino_id=p_casino),'[]'::jsonb));
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_shift_decisions(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := people_private.authorize(p_casino,'presence');
  can_decide boolean := people_private.hr_operator(actor);
  observed timestamptz := people_private.clock_now();
  business_day date := ((observed AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours')::date;
  records jsonb;
BEGIN
  WITH latest AS (
    SELECT DISTINCT ON (d.employee_id,d.plan_key,d.starts_at,d.ends_at) d.*
    FROM people_private.staff_shift_decisions d
    WHERE d.casino_id = p_casino
    ORDER BY d.employee_id,d.plan_key,d.starts_at,d.ends_at,d.sequence DESC
  ), statuses AS (
    SELECT d.*, CASE
      WHEN d.decision <> 'withdrawn' AND people_private.shift_decision_check_in(
        d.casino_id,d.employee_id,d.plan_key,d.starts_at,d.ends_at)
      THEN 'review' ELSE d.decision END AS status
    FROM latest d
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'employee_id', d.employee_id, 'plan_key', d.plan_key,
    'plan_date', d.plan_date, 'business_date', d.business_date,
    'starts_at', d.starts_at, 'ends_at', d.ends_at, 'full_name', d.full_name,
    'department', d.department, 'shift_code', d.shift_code, 'decision', d.decision,
    'status', d.status, 'recorded_at', d.recorded_at,
    'reason', CASE WHEN can_decide THEN d.reason END
  ) ORDER BY (d.status='review') DESC, d.recorded_at DESC, d.sequence DESC),'[]'::jsonb)
  INTO records FROM statuses d
  WHERE d.business_date = business_day OR d.status = 'review'
     OR (d.decision <> 'withdrawn' AND d.ends_at > observed);
  RETURN jsonb_build_object('can_decide',can_decide,'rows',records);
END
$function$
;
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
       OR EXISTS (SELECT FROM people_private.sessions s
          WHERE s.casino_id = p_casino AND s.employee_id = p_employee AND s.state <> 'ended') THEN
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
$function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.hr_department_save(_casino uuid, _id uuid, _name text, _rota_group text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE result uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT people_private.local_scope(auth.uid(),_casino) OR NOT people_private.hr_operator(auth.uid())
 THEN RAISE EXCEPTION 'Local HR required'; END IF;
 IF _name IS NULL OR length(trim(_name)) NOT BETWEEN 1 AND 80 OR _name ~ '[[:cntrl:]]'
 OR _rota_group IS NULL OR _rota_group NOT IN('Pit','Floor','Security','Office','Unassigned') THEN RAISE EXCEPTION 'Valid department name and Rota group required'; END IF;
 IF _id IS NULL THEN
  INSERT INTO public.hr_departments(casino_id,name,rota_group) VALUES(_casino,trim(_name),_rota_group) RETURNING id INTO result;
 ELSE
  PERFORM 1 FROM public.hr_departments WHERE id=_id AND casino_id=_casino FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Local department required'; END IF;
  IF EXISTS(SELECT FROM public.employees WHERE hr_department_id=_id) AND EXISTS(SELECT FROM public.hr_departments WHERE id=_id AND rota_group<>_rota_group)
  OR EXISTS(SELECT FROM public.hr_departments WHERE id=_id AND is_default AND rota_group<>_rota_group)
  THEN RAISE EXCEPTION 'An assigned or default department must retain its Rota group'; END IF;
  UPDATE public.hr_departments SET name=trim(_name),rota_group=_rota_group,updated_at=now() WHERE id=_id AND casino_id=_casino RETURNING id INTO result;
 END IF;
 INSERT INTO public.payroll_audit_log(casino_id,action,actor_id,details) VALUES(_casino,'hr_department_saved',auth.uid(),jsonb_build_object('department_id',result));
 RETURN result;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.hr_employee_department_set(_employee uuid, _department uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE e public.employees; d public.hr_departments;
BEGIN
 SELECT * INTO e FROM public.employees WHERE id=_employee FOR UPDATE;
 IF NOT FOUND OR e.deleted_at IS NOT NULL OR auth.uid() IS NULL OR NOT people_private.local_scope(auth.uid(),e.casino_id) OR NOT people_private.hr_operator(auth.uid())
 THEN RAISE EXCEPTION 'Active local employee and HR required'; END IF;
 SELECT * INTO d FROM public.hr_departments WHERE id=_department AND casino_id=e.casino_id FOR SHARE;
 IF NOT FOUND OR d.rota_group IS DISTINCT FROM e.department THEN RAISE EXCEPTION 'Department must match the employee Rota group'; END IF;
 UPDATE public.employees SET hr_department_id=d.id WHERE id=e.id;
 INSERT INTO public.payroll_audit_log(casino_id,action,actor_id,details) VALUES(e.casino_id,'employee_department_set',auth.uid(),jsonb_build_object('employee_id',e.id,'old_department_id',e.hr_department_id,'department_id',d.id));
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.archive_staff_access(c uuid, editing boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=people_private.cctv_access(c,false,true);
BEGIN
 IF u IS NULL OR NOT EXISTS (SELECT FROM public.casinos WHERE id=c AND code='ARU') THEN RAISE EXCEPTION 'Scope unavailable'; END IF;
 IF (people_private.role_is(u,ARRAY['super_admin']) OR (NOT editing AND people_private.hr_operator(u))) THEN RETURN u; END IF;
 IF NOT people_private.role_is(u,ARRAY['hr']) OR
   (SELECT count(DISTINCT m.module_key) FROM public.effective_module_perms(u) m
    WHERE m.module_key IN ('staff_master','incidents','disciplinary_cases') AND m.can_view AND m.day_horizon::text='all'
    AND (NOT editing OR m.module_key<>'disciplinary_cases' OR m.can_write))<>3
 THEN RAISE EXCEPTION 'Archive access restricted'; END IF;
 RETURN u;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.cctv_access(c uuid, editing boolean, profile boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=people_private.authorize(c,'intake');
BEGIN
 IF NOT EXISTS(SELECT FROM people_private.cctv_sites WHERE casino_id=c AND enabled) THEN RAISE EXCEPTION 'CCTV workspace disabled'; END IF;
 IF (people_private.role_is(u,ARRAY['super_admin']) OR (NOT editing AND people_private.hr_operator(u))) THEN RETURN u; END IF;
 IF profile THEN
  IF NOT editing AND people_private.role_is(u,ARRAY['manager','surveillance']) AND
     (SELECT count(DISTINCT m.module_key) FROM public.effective_module_perms(u) m WHERE m.module_key IN ('employee_playlist','incidents') AND m.can_view AND m.day_horizon::text='all')=2 THEN RETURN u; END IF;
  IF editing OR NOT people_private.role_is(u,ARRAY['hr']) OR (SELECT count(DISTINCT m.module_key) FROM public.effective_module_perms(u) m
    WHERE m.module_key IN ('staff_master','disciplinary_cases') AND m.can_view AND m.day_horizon::text='all')<>2 THEN RAISE EXCEPTION 'HR history restricted'; END IF;
 ELSIF NOT people_private.role_is(u,ARRAY['manager','surveillance']) OR NOT EXISTS(SELECT FROM public.effective_module_perms(u) m
   WHERE m.module_key='incidents' AND m.can_view AND (NOT editing OR m.can_write) AND m.day_horizon::text='all') THEN
  RAISE EXCEPTION 'CCTV workspace restricted';
 END IF;
 RETURN u;
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.matter_authorize(m uuid, write_access boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid; x people_private.matters;
BEGIN
 SELECT * INTO x FROM people_private.matters WHERE id=m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.authorize(x.casino_id,'cases');
 IF NOT (NOT write_access AND people_private.hr_operator(u)) AND u<>x.manager_id AND u<>x.hr_id AND NOT people_private.role_is(u,ARRAY['hr','super_admin'])
 AND NOT EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m AND chair_id=u) THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501';
 END IF;
 IF write_access AND EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m) THEN
  RAISE EXCEPTION 'ELRA 37(6): referred matter cannot commence or continue';
 END IF;
 RETURN u;
END $function$
;
--> statement-breakpoint
INSERT INTO public.role_module_defaults(role,module_key,can_view,can_write,day_horizon)
SELECT r::public.app_role,m,true,m IN ('staff_master','staff_presence'), 'all'::public.day_horizon
FROM unnest(ARRAY['manager','shift_manager','finance_manager','general_manager','boss','super_admin','hr']) r CROSS JOIN unnest(ARRAY['staff_master','staff_presence','staff_rota','staff_attendance','pit_rota','pit_attendance','staff_employees','employee_playlist','payroll','hr_warnings','incidents','disciplinary_cases']) m
ON CONFLICT(role,module_key) DO UPDATE SET can_view=true,
 can_write=public.role_module_defaults.can_write OR EXCLUDED.can_write,day_horizon='all';
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_correction_save(
 p_casino uuid,p_employee uuid,p_session uuid,p_changes jsonb,p_reason text,p_source_reference text,p_request uuid,p_fingerprint text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'corrections'); replay jsonb; proposal jsonb; result jsonb; audited_changes jsonb;
BEGIN
 IF NOT people_private.hr_operator(actor) THEN RAISE insufficient_privilege; END IF;
 replay:=people_private.op_begin(actor,p_request,'staff_save',jsonb_build_array(p_casino,p_employee,p_session,p_changes,p_reason,p_source_reference,p_fingerprint));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 IF p_session IS NOT NULL AND (p_fingerprint IS NULL OR p_fingerprint IS DISTINCT FROM people_private.staff_fingerprint(p_session)) THEN
  RAISE EXCEPTION 'Attendance changed. Reopen the employee before saving.'; END IF;
 SELECT jsonb_agg(item || CASE WHEN item->>'target_event_id' IS NOT NULL THEN
  jsonb_build_object('old_occurred_at',e.occurred_at,'old_kind',e.kind) ELSE '{}'::jsonb END ORDER BY ord)
 INTO audited_changes FROM jsonb_array_elements(p_changes) WITH ORDINALITY c(item,ord)
 LEFT JOIN people_private.staff_effective(p_session) e ON e.event_id::text=item->>'target_event_id';
 proposal:=public.cms_staff_correction_propose(p_casino,p_employee,p_session,audited_changes,p_reason,p_source_reference,gen_random_uuid());
 result:=public.cms_staff_correction_review((proposal->>'proposal_id')::uuid,true,true,p_reason,gen_random_uuid());
 RETURN people_private.op_finish(actor,p_request,result||jsonb_build_object('status','saved'));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_correction_save(uuid,uuid,uuid,jsonb,text,text,uuid,text) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_correction_save(uuid,uuid,uuid,jsonb,text,text,uuid,text) TO authenticated;
--> statement-breakpoint
CREATE TABLE people_private.staff_session_notes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sequence bigint GENERATED ALWAYS AS IDENTITY,
 session_id uuid NOT NULL REFERENCES people_private.sessions(id),
 category text NOT NULL CHECK(category IN ('work','visit')),
 departure_reason text CHECK(departure_reason IN ('illness','authorised','personal','other')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now()
);
--> statement-breakpoint
CREATE INDEX staff_session_notes_latest ON people_private.staff_session_notes(session_id,sequence DESC);
--> statement-breakpoint
ALTER TABLE people_private.staff_session_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.staff_session_notes FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TRIGGER staff_session_notes_immutable BEFORE UPDATE OR DELETE ON people_private.staff_session_notes
 FOR EACH ROW EXECUTE FUNCTION people_private.immutable();
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_session_note(p_casino uuid,p_session uuid,p_category text,p_departure_reason text,p_reason text,p_previous uuid,p_request uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'corrections'); shift people_private.sessions;
 previous uuid; result uuid; replay jsonb;
BEGIN
 IF NOT people_private.hr_operator(actor) THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO shift FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino;
 IF NOT FOUND THEN RAISE EXCEPTION 'Staff session unavailable'; END IF;
 replay:=people_private.op_begin(actor,p_request,'staff_note',jsonb_build_array(p_casino,p_session,p_category,p_departure_reason,p_reason,p_previous));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||shift.employee_id::text,0));
 SELECT id INTO previous FROM people_private.staff_session_notes WHERE session_id=p_session ORDER BY sequence DESC LIMIT 1;
 IF previous IS DISTINCT FROM p_previous THEN RAISE EXCEPTION 'Attendance note changed. Reload before saving.'; END IF;
 INSERT INTO people_private.staff_session_notes(session_id,category,departure_reason,reason,actor_id)
 VALUES(p_session,p_category,p_departure_reason,p_reason,actor) RETURNING id INTO result;
 RETURN people_private.op_finish(actor,p_request,jsonb_build_object('id',result));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_session_notes(p_casino uuid,p_session uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'corrections'); result jsonb;
BEGIN
 IF NOT people_private.hr_operator(actor) OR NOT EXISTS(SELECT FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino) THEN RAISE insufficient_privilege; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(n)||jsonb_build_object('actor_name',coalesce(p.display_name,n.actor_id::text)) ORDER BY n.sequence DESC),'[]') INTO result
 FROM people_private.staff_session_notes n LEFT JOIN public.profiles p ON p.user_id=n.actor_id WHERE n.session_id=p_session;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_session_note(uuid,uuid,text,text,text,uuid,uuid),public.cms_staff_session_notes(uuid,uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_session_note(uuid,uuid,text,text,text,uuid,uuid),public.cms_staff_session_notes(uuid,uuid) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.cms_staff_actual_desk_before_0126(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE b jsonb; attendance_json jsonb; people_json jsonb; lower_at timestamptz; upper_at timestamptz;
BEGIN
 b:=public.cms_staff_board_v2(p_casino);
 IF NOT EXISTS(SELECT FROM people_private.staff_actual_sites a WHERE a.casino_id=p_casino AND a.enabled)
 THEN RAISE EXCEPTION 'Staff actuals unavailable' USING ERRCODE='42501'; END IF;
 lower_at:=(b->>'date')::date::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
 upper_at:=lower_at+interval '1 day';
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'label',e.full_name||' · '||e.department,
 'full_name',e.full_name,'department',e.department,'position',e.position,'photo_url',CASE WHEN e.photo_url LIKE e.id::text||'/%'
 OR e.photo_url ~ ('^https?://[^/]+/storage/v1/(object|render/image)/(public|sign|authenticated)/employee-photos/'||e.id::text||'/')
 THEN split_part(split_part(e.photo_url,'?',1),'#',1) ELSE NULL END,'active',true) ORDER BY e.full_name),'[]'::jsonb)
 INTO people_json FROM public.employees e WHERE e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active';
 SELECT coalesce(jsonb_agg(jsonb_build_object('session_id',s.id,'employee_id',s.employee_id,'state',s.state,
 'plan_key',s.plan_snapshot->>'plan_key','recorded_opened_at',s.opened_at,'check_in_at',f.first_actual,'check_out_at',CASE WHEN s.state='ended' THEN f.last_actual END,
 'last_event_at',f.last_actual,'last_recorded_at',p.last_recorded_at,'has_unknown_times',coalesce(p.has_unknown_times,true),
 'planned',s.plan_snapshot IS NOT NULL,'events',f.events) ORDER BY s.opened_at,s.id),'[]'::jsonb)
 INTO attendance_json FROM people_private.sessions s
 JOIN people_private.staff_projections p ON p.session_id=s.id
 CROSS JOIN LATERAL (
  SELECT (array_agg(e.occurred_at ORDER BY e.ledger_order))[1] AS first_actual,
   (array_agg(e.occurred_at ORDER BY e.ledger_order DESC))[1] AS last_actual,
   coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'occurred_at',e.occurred_at,'recorded_at',e.recorded_at,
    'method',e.method,'corrected',e.corrected) ORDER BY e.ledger_order),'[]'::jsonb) AS events
  FROM people_private.staff_effective(s.id) e
 ) f
 WHERE s.casino_id=p_casino AND NOT p.voided AND (s.state<>'ended'
  OR (p.effective_last_event_at>=lower_at AND p.effective_last_event_at<upper_at)
  OR (p.effective_last_event_at IS NULL AND p.has_unknown_times AND p.last_recorded_at>=lower_at AND p.last_recorded_at<upper_at));
 RETURN b||jsonb_build_object('desk_version',2,'people',people_json,'attendance',attendance_json);
END $function$
;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.cms_staff_actual_desk_before_0126(uuid) FROM PUBLIC,anon,authenticated;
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
   p.last_recorded_at,f.*
  FROM people_private.sessions s
  JOIN public.employees e ON e.id=s.employee_id AND e.casino_id=s.casino_id
  JOIN people_private.staff_projections p ON p.session_id=s.id AND NOT p.voided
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
    max(CASE WHEN last_kind='end' THEN last_at ELSE 'infinity'::timestamptz END)
      OVER (PARTITION BY employee_id ORDER BY entered,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) prior_end,
    lead(entered) OVER (PARTITION BY employee_id ORDER BY entered,id) next_start
   FROM ledger
 ), checked AS (
  SELECT *,CASE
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
REVOKE ALL ON FUNCTION people_private.cms_staff_actual_month_before_0126(uuid,date) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_actual_month(p_casino uuid,p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(x.item || jsonb_build_object('classification',coalesce(n.category,'work'),'departure_reason',n.departure_reason,'departure_note',n.reason)
 || CASE WHEN n.category='visit' THEN jsonb_build_object('status','visit','seconds',0) ELSE '{}'::jsonb END ORDER BY x.ord),'[]') INTO result
 FROM jsonb_array_elements(people_private.cms_staff_actual_month_before_0126(p_casino,p_month)) WITH ORDINALITY x(item,ord)
 LEFT JOIN LATERAL (SELECT * FROM people_private.staff_session_notes n WHERE n.session_id=(x.item->>'id')::uuid ORDER BY sequence DESC LIMIT 1) n ON true;
 RETURN result;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_actual_desk(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb:=people_private.cms_staff_actual_desk_before_0126(p_casino); attendance jsonb;
BEGIN
 SELECT coalesce(jsonb_agg(x.item || jsonb_build_object('classification',coalesce(n.category,'work'),'departure_reason',n.departure_reason,'departure_note',n.reason,'note_id',n.id) ORDER BY x.ord),'[]') INTO attendance
 FROM jsonb_array_elements(result->'attendance') WITH ORDINALITY x(item,ord)
 LEFT JOIN LATERAL (SELECT * FROM people_private.staff_session_notes n WHERE n.session_id=(x.item->>'session_id')::uuid ORDER BY sequence DESC LIMIT 1) n ON true;
 RETURN result||jsonb_build_object('attendance',attendance);
END $$;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('cms_case_inbox_v2(uuid)'))) IS DISTINCT FROM 'b85804d4f18f780ccc14e689f8cd594a' THEN RAISE EXCEPTION 'Case inbox definition changed'; END IF; INSERT INTO hr_actions_recovery_0126.functions VALUES('cms_case_inbox_v2(uuid)',pg_get_functiondef(to_regprocedure('cms_case_inbox_v2(uuid)'))); END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_case_inbox_v2(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'full_name',m.subject_snapshot->>'full_name','department',m.subject_snapshot->>'department',
 'employee_id',m.employee_id,'state',m.state,'version',m.version,'action_due_at',m.action_due_at,'manager_id',m.manager_id,'hr_id',m.hr_id,'created_at',m.created_at,
 'incident_ids',(SELECT jsonb_agg(incident_id ORDER BY created_at,id) FROM people_private.cases WHERE matter_id=m.id),
 'referred',EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m.id)) ORDER BY m.created_at)
 FROM people_private.matters m WHERE m.casino_id=p_casino AND (m.manager_id=u OR m.hr_id=u OR people_private.hr_operator(u)
 OR EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m.id AND chair_id=u))),'[]'::jsonb);
END $function$
;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('people_private.recruit_allowed(uuid,uuid,boolean)'))) IS DISTINCT FROM 'd06e99f420646318ec72b9280b89d85f' THEN RAISE EXCEPTION 'HR reader changed'; END IF; INSERT INTO hr_actions_recovery_0126.functions VALUES('people_private.recruit_allowed(uuid,uuid,boolean)',pg_get_functiondef(to_regprocedure('people_private.recruit_allowed(uuid,uuid,boolean)'))); END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.recruit_allowed(c uuid, u uuid, w boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT coalesce(u IS NOT NULL AND people_private.primary_staff_site(c,u)
 AND ((NOT w AND people_private.hr_operator(u)) OR people_private.role_is(u,ARRAY['super_admin']) OR (people_private.role_is(u,ARRAY['hr']) AND EXISTS (
 SELECT FROM public.effective_module_perms(u) p WHERE module_key='staff_master' AND can_view AND (NOT w OR can_write)
 AND day_horizon::text='all'))) AND EXISTS(SELECT FROM people_private.recruit_sites WHERE casino_id=c AND enabled),false)
$function$
;
--> statement-breakpoint
DO $$ BEGIN IF md5(pg_get_functiondef(to_regprocedure('cms_former_staff(uuid)'))) IS DISTINCT FROM 'f10f2fa6d678f10ebcdcec2a8aa7c6e4' THEN RAISE EXCEPTION 'HR reader changed'; END IF; INSERT INTO hr_actions_recovery_0126.functions VALUES('cms_former_staff(uuid)',pg_get_functiondef(to_regprocedure('cms_former_staff(uuid)'))); END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_former_staff(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  is_admin boolean := people_private.role_is(actor,ARRAY['super_admin']);
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
  IF NOT coalesce(people_private.local_scope(actor,p_casino) AND
    (is_admin OR (people_private.hr_operator(actor) AND EXISTS (
      SELECT FROM public.effective_module_perms(actor)
      WHERE module_key='staff_master' AND can_view AND day_horizon::text='all'
    ))) AND EXISTS (SELECT FROM people_private.mobility_sites WHERE casino_id=p_casino AND former),false)
  THEN RAISE insufficient_privilege; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'profile',CASE WHEN people_private.local_scope(actor,e.casino_id) THEN e.id END,
      'name',e.full_name,'department',e.department,'position',e.position,
      'site',c.name,'number',n.employee_no,'left',e.termination_date
    ) ORDER BY e.termination_date DESC,e.full_name,e.id)
    FROM public.employees e
    JOIN public.casinos c ON c.id=e.casino_id
    JOIN people_private.mobility_sites f ON f.casino_id=e.casino_id AND f.former
    LEFT JOIN people_private.hr_numbers n ON n.employee_id=e.id AND n.casino_id=e.casino_id
    WHERE e.casino_id=p_casino AND e.termination_date<=today AND (e.deleted_at IS NOT NULL OR e.payroll_status='inactive')
      AND e.moved_out_at IS NULL
  ),'[]'::jsonb);
END $function$
;
--> statement-breakpoint
CREATE FUNCTION public.cms_hr_read_access(p_casino uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.local_scope(auth.uid(),p_casino) AND people_private.hr_operator(auth.uid());
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_hr_read_access(uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_hr_read_access(uuid) TO authenticated;
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.payroll_periods FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.payroll_entries FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.employee_playlist_notes FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.monthly_tips_entries FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.weekly_bonus_entries FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.staff_advances FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.staff_loans FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.staff_warnings FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.staff_rota FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.pit_rota FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_read_0126 ON public.breaklist FOR SELECT TO authenticated USING(public.cms_hr_read_access(casino_id));
--> statement-breakpoint
CREATE POLICY hr_operator_history_read_0126 ON public.employee_role_history FOR SELECT TO authenticated USING(EXISTS(SELECT FROM public.employees e WHERE e.id=employee_id AND public.cms_hr_read_access(e.casino_id)));
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_departure_save(
 p_casino uuid,p_employee uuid,p_session uuid,p_time timestamptz,p_reason text,p_departure_reason text,
 p_fingerprint text,p_previous uuid,p_request uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'corrections'); replay jsonb; result jsonb; category text;
BEGIN
 IF NOT people_private.hr_operator(actor) THEN RAISE insufficient_privilege; END IF;
 replay:=people_private.op_begin(actor,p_request,'staff_departure',jsonb_build_array(p_casino,p_employee,p_session,p_time,p_reason,p_departure_reason,p_fingerprint,p_previous));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 IF p_session IS NULL OR p_departure_reason NOT IN ('illness','authorised','personal','other') OR p_departure_reason IS NULL THEN RAISE EXCEPTION 'An open shift and departure reason are required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 result:=public.cms_staff_correction_save(p_casino,p_employee,p_session,
  jsonb_build_array(jsonb_build_object('operation','append_manual','event_kind','end','occurred_at',coalesce(p_time,people_private.clock_now()))),
  p_reason,p_reason,gen_random_uuid(),p_fingerprint);
 SELECT n.category INTO category FROM people_private.staff_session_notes n WHERE n.session_id=p_session ORDER BY n.sequence DESC LIMIT 1;
 PERFORM public.cms_staff_session_note(p_casino,p_session,coalesce(category,'work'),p_departure_reason,p_reason,p_previous,gen_random_uuid());
 RETURN people_private.op_finish(actor,p_request,result);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_departure_save(uuid,uuid,uuid,timestamptz,text,text,text,uuid,uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_departure_save(uuid,uuid,uuid,timestamptz,text,text,text,uuid,uuid) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_staff_visit_save(p_casino uuid,p_employee uuid,p_reason text,p_request uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=people_private.authorize(p_casino,'corrections'); replay jsonb; result jsonb;
BEGIN
 IF NOT people_private.hr_operator(actor) THEN RAISE insufficient_privilege; END IF;
 replay:=people_private.op_begin(actor,p_request,'staff_visit',jsonb_build_array(p_casino,p_employee,p_reason));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 IF nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Reason for the observed visit is required'; END IF;
 result:=public.cms_staff_manual_record(p_casino,p_employee,'start','CMS observed visit',gen_random_uuid(),NULL,p_reason);
 PERFORM public.cms_staff_session_note(p_casino,(result->>'session_id')::uuid,'visit',NULL,p_reason,NULL,gen_random_uuid());
 RETURN people_private.op_finish(actor,p_request,result||jsonb_build_object('classification','visit'));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_visit_save(uuid,uuid,text,uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_visit_save(uuid,uuid,text,uuid) TO authenticated;
