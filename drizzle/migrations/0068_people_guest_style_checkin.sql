-- Existing role/location-authorized board, enriched with profile photos and today's immutable attendance facts.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
CREATE FUNCTION public.cms_staff_checkin_desk(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b jsonb; attendance_json jsonb; people_json jsonb; lower_at timestamptz; upper_at timestamptz;
BEGIN
 b:=public.cms_staff_board_v2(p_casino);
 lower_at:=(b->>'date')::date::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
 upper_at:=lower_at+interval '1 day';
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'label',e.full_name||' · '||e.department,
 'full_name',e.full_name,'department',e.department,'position',e.position,'photo_url',CASE WHEN e.photo_url LIKE e.id::text||'/%'
 OR e.photo_url ~ ('^https?://[^/]+/storage/v1/(object|render/image)/(public|sign|authenticated)/employee-photos/'||e.id::text||'/')
 THEN split_part(split_part(e.photo_url,'?',1),'#',1) ELSE NULL END,'active',true) ORDER BY e.full_name),'[]'::jsonb)
 INTO people_json FROM public.employees e WHERE e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active';
 SELECT coalesce(jsonb_agg(jsonb_build_object('session_id',s.id,'employee_id',s.employee_id,'state',s.state,
 'recorded_opened_at',s.opened_at,'check_in_at',f.first_actual,'check_out_at',CASE WHEN s.state='ended' THEN f.last_actual END,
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
 WHERE s.casino_id=p_casino AND (s.state<>'ended'
  OR (p.effective_last_event_at>=lower_at AND p.effective_last_event_at<upper_at)
  OR (p.effective_last_event_at IS NULL AND p.has_unknown_times AND p.last_recorded_at>=lower_at AND p.last_recorded_at<upper_at));
 RETURN b||jsonb_build_object('desk_version',2,'people',people_json,'attendance',attendance_json);
END $$;
REVOKE ALL ON FUNCTION public.cms_staff_checkin_desk(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_checkin_desk(uuid) TO authenticated;
