-- Pre-release function definitions only. No production records.
CREATE OR REPLACE FUNCTION people_private.archive_staff_access(c uuid, editing boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=people_private.cctv_access(c,false,true);
BEGIN
 IF u IS NULL OR NOT EXISTS (SELECT FROM public.casinos WHERE id=c AND code='ARU') THEN RAISE EXCEPTION 'Scope unavailable'; END IF;
 IF people_private.role_is(u,ARRAY['super_admin']) THEN RETURN u; END IF;
 IF NOT people_private.role_is(u,ARRAY['hr']) OR
   (SELECT count(DISTINCT m.module_key) FROM public.effective_module_perms(u) m
    WHERE m.module_key IN ('staff_master','incidents','disciplinary_cases') AND m.can_view AND m.day_horizon::text='all'
    AND (NOT editing OR m.module_key<>'disciplinary_cases' OR m.can_write))<>3
 THEN RAISE EXCEPTION 'Archive access restricted'; END IF;
 RETURN u;
END $function$
;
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
 allowed:=people_private.local_scope(u,c) AND people_private.role_is(u,
  CASE area
   WHEN 'presence' THEN ARRAY['reception','manager','hr','super_admin']
   WHEN 'cards' THEN ARRAY['manager','hr','super_admin']
    WHEN 'corrections' THEN ARRAY['manager','hr','super_admin','finance_manager']
   WHEN 'intake' THEN ARRAY['surveillance','manager','hr','super_admin']
   ELSE ARRAY['manager','hr','super_admin'] END);
 IF enabled IS DISTINCT FROM true OR allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'People module unavailable for this location or role' USING ERRCODE='42501'; END IF;
 RETURN u;
END $function$
;
CREATE OR REPLACE FUNCTION people_private.hr_scope(c uuid, editing boolean DEFAULT false)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid; h text; d date:=(people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
 u:=people_private.authorize(c,'cards');
 IF NOT EXISTS(SELECT FROM people_private.staff_actual_sites WHERE casino_id=c AND enabled) THEN RAISE EXCEPTION 'HR pilot inactive'; END IF;
 IF people_private.role_is(u,ARRAY['super_admin']) THEN RETURN '-infinity'::date; END IF;
 SELECT day_horizon::text INTO h FROM public.effective_module_perms(u) WHERE module_key='staff_master' AND can_view AND (NOT editing OR can_write);
 IF h IS NULL THEN RAISE EXCEPTION 'Staff access required'; END IF;
 RETURN CASE h WHEN 'all' THEN '-infinity'::date WHEN '30d' THEN d-29 WHEN '7d' THEN d-6 ELSE d END;
END $function$
;
CREATE OR REPLACE FUNCTION public.cms_hr_month(p_casino uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE lo date:=greatest(people_private.hr_scope(p_casino),p_month); hi date:=(p_month+interval '1 month')::date;
BEGIN
 IF p_month IS NULL OR extract(day FROM p_month)<>1 OR lo>=hi THEN RAISE EXCEPTION 'Month outside allowed range'; END IF;
 RETURN jsonb_build_object('from_day',lo,'actual',coalesce((SELECT jsonb_agg(f.item||jsonb_build_object('plan_key',s.plan_snapshot->>'plan_key') ORDER BY f.ord)
 FROM jsonb_array_elements(public.cms_staff_actual_month(p_casino,p_month)) WITH ORDINALITY f(item,ord)
 JOIN people_private.sessions s ON s.id=(f.item->>'id')::uuid AND s.casino_id=p_casino),'[]'),
 'balances',coalesce((SELECT jsonb_object_agg(e.id,jsonb_build_object(
 'earned',coalesce(e.annual_leave_earned,0),'used',coalesce(e.annual_leave_used,0),'sold',coalesce(e.annual_leave_sold,0),
 'approved',coalesce((SELECT sum(r.days) FROM people_private.hr_leave r WHERE r.employee_id=e.id AND r.casino_id=p_casino AND r.kind='Annual'
 AND (SELECT action FROM people_private.hr_leave_log WHERE request_id=r.id ORDER BY step DESC LIMIT 1)='Approved'),0)))
 FROM public.employees e WHERE e.casino_id=p_casino AND e.deleted_at IS NULL),'{}'),
 'plans',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.plan_date,p.starts_at,p.plan_key)
 FROM generate_series(0,hi-lo-1) i CROSS JOIN LATERAL people_private.plans(p_casino,lo+i) p),'[]'),
 'leave',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('log',
  coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.step) FROM people_private.hr_leave_log a WHERE a.request_id=l.id),'[]')) ORDER BY l.requested_at DESC)
 FROM people_private.hr_leave l WHERE l.casino_id=p_casino AND l.first_day>=people_private.hr_scope(p_casino)
 AND l.first_day<hi AND l.last_day>=lo),'[]'));
END $function$
;
CREATE OR REPLACE FUNCTION public.cms_people_capabilities(p_casino uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT jsonb_build_object(
  'presence',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin']),
  'staff_actual',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin'])
   AND EXISTS(SELECT 1 FROM people_private.staff_actual_sites a WHERE a.casino_id=p_casino AND a.enabled),
  'staff_corrections',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
    AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin','finance_manager']),
  'intake',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino) AND people_private.role_is(auth.uid(),ARRAY['surveillance','manager','hr','super_admin']),
 'cases',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin']))
 FROM (SELECT 1) s LEFT JOIN people_private.flags f ON f.casino_id=p_casino;
$function$
;
CREATE OR REPLACE FUNCTION public.cms_staff_actual_desk(p_casino uuid)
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
CREATE OR REPLACE FUNCTION public.cms_staff_actual_month(p_casino uuid, p_month date)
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
CREATE OR REPLACE FUNCTION public.cms_staff_correction_context(p_casino uuid, p_session uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
 u uuid:=auth.uid();
 finance_only boolean:=people_private.role_is(u,ARRAY['finance_manager']) AND NOT people_private.role_is(u,ARRAY['reception','manager','hr','super_admin']);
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
 RETURN jsonb_build_object('actor_id',u,'can_review',people_private.role_is(u,ARRAY['manager','hr','super_admin','finance_manager']),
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
 'proposals',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('review',to_jsonb(r)) ORDER BY p.recorded_at DESC)
  FROM people_private.staff_corrections p LEFT JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id WHERE p.casino_id=p_casino),'[]'::jsonb));
END $function$
;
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
  IF NOT people_private.role_is(actor,ARRAY['manager','hr','super_admin']) THEN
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
CREATE OR REPLACE FUNCTION public.cms_staff_shift_decisions(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := people_private.authorize(p_casino,'presence');
  can_decide boolean := people_private.role_is(actor, ARRAY['manager','hr','super_admin']);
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
CREATE OR REPLACE FUNCTION people_private.cctv_access(c uuid, editing boolean, profile boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=people_private.authorize(c,'intake');
BEGIN
 IF NOT EXISTS(SELECT FROM people_private.cctv_sites WHERE casino_id=c AND enabled) THEN RAISE EXCEPTION 'CCTV workspace disabled'; END IF;
 IF people_private.role_is(u,ARRAY['super_admin']) THEN RETURN u; END IF;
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
 IF u<>x.manager_id AND u<>x.hr_id AND NOT people_private.role_is(u,ARRAY['hr','super_admin'])
 AND NOT EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m AND chair_id=u) THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501';
 END IF;
 IF write_access AND EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m) THEN
  RAISE EXCEPTION 'ELRA 37(6): referred matter cannot commence or continue';
 END IF;
 RETURN u;
END $function$
;
CREATE OR REPLACE FUNCTION public.hr_department_save(_casino uuid, _id uuid, _name text, _rota_group text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE result uuid;
BEGIN
 IF auth.uid() IS NULL OR _casino IS DISTINCT FROM public.get_user_casino_id(auth.uid()) OR NOT public.has_role(auth.uid(),'hr'::public.app_role)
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
CREATE OR REPLACE FUNCTION public.hr_employee_department_set(_employee uuid, _department uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE e public.employees; d public.hr_departments;
BEGIN
 SELECT * INTO e FROM public.employees WHERE id=_employee FOR UPDATE;
 IF NOT FOUND OR e.deleted_at IS NOT NULL OR auth.uid() IS NULL OR e.casino_id IS DISTINCT FROM public.get_user_casino_id(auth.uid()) OR NOT public.has_role(auth.uid(),'hr'::public.app_role)
 THEN RAISE EXCEPTION 'Active local employee and HR required'; END IF;
 SELECT * INTO d FROM public.hr_departments WHERE id=_department AND casino_id=e.casino_id FOR SHARE;
 IF NOT FOUND OR d.rota_group IS DISTINCT FROM e.department THEN RAISE EXCEPTION 'Department must match the employee Rota group'; END IF;
 UPDATE public.employees SET hr_department_id=d.id WHERE id=e.id;
 INSERT INTO public.payroll_audit_log(casino_id,action,actor_id,details) VALUES(e.casino_id,'employee_department_set',auth.uid(),jsonb_build_object('employee_id',e.id,'department_id',d.id));
END $function$
;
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
 FROM people_private.matters m WHERE m.casino_id=p_casino AND (m.manager_id=u OR m.hr_id=u OR people_private.role_is(u,ARRAY['hr','super_admin'])
 OR EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m.id AND chair_id=u))),'[]'::jsonb);
END $function$
;
CREATE OR REPLACE FUNCTION people_private.recruit_allowed(c uuid, u uuid, w boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT coalesce(u IS NOT NULL AND people_private.primary_staff_site(c,u)
 AND (people_private.role_is(u,ARRAY['super_admin']) OR (people_private.role_is(u,ARRAY['hr']) AND EXISTS (
 SELECT FROM public.effective_module_perms(u) p WHERE module_key='staff_master' AND can_view AND (NOT w OR can_write)
 AND day_horizon::text='all'))) AND EXISTS(SELECT FROM people_private.recruit_sites WHERE casino_id=c AND enabled),false)
$function$
;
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
    (is_admin OR (people_private.role_is(actor,ARRAY['hr']) AND EXISTS (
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
    WHERE e.termination_date<=today AND (e.deleted_at IS NOT NULL OR e.payroll_status='inactive')
      AND e.moved_out_at IS NULL
  ),'[]'::jsonb);
END $function$
;
