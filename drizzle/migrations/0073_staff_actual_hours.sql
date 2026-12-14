-- No site opts in during install. Prior desk, attendance facts and payroll remain unchanged.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
CREATE TABLE IF NOT EXISTS people_private.staff_actual_sites (
 casino_id uuid PRIMARY KEY REFERENCES public.casinos(id) ON DELETE RESTRICT,
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE people_private.staff_actual_sites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.staff_actual_sites FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_people_capabilities(p_casino uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'presence',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin']),
  'staff_actual',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin'])
   AND EXISTS(SELECT 1 FROM people_private.staff_actual_sites a WHERE a.casino_id=p_casino AND a.enabled),
  'intake',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino) AND people_private.role_is(auth.uid(),ARRAY['surveillance','manager','hr','super_admin']),
 'cases',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin']))
 FROM (SELECT 1) s LEFT JOIN people_private.flags f ON f.casino_id=p_casino;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_actual_desk(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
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
END $$;
REVOKE ALL ON FUNCTION public.cms_staff_actual_desk(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_actual_desk(uuid) TO authenticated;

--> statement-breakpoint
-- A read-only, independent measure of elapsed time. No rota, day-close or payroll writes.
CREATE OR REPLACE FUNCTION public.cms_staff_actual_month(p_casino uuid,p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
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
   p.effective_opened_at,p.effective_last_event_at,p.event_count,p.state AS projected,
   p.last_recorded_at,f.*
  FROM people_private.sessions s
  JOIN public.employees e ON e.id=s.employee_id AND e.casino_id=s.casino_id
  JOIN people_private.staff_projections p ON p.session_id=s.id AND NOT p.voided
  CROSS JOIN LATERAL (
   SELECT (array_agg(kind ORDER BY ledger_order))[1] first_kind,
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
    (coalesce(entered,last_at,last_recorded_at) AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS work_day,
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
END $$;
REVOKE ALL ON FUNCTION public.cms_staff_actual_month(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_actual_month(uuid,date) TO authenticated;
