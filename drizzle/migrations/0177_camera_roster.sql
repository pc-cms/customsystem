CREATE OR REPLACE FUNCTION public.cms_hr_cctv_directory(p_casino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR NOT coalesce(people_private.local_scope(actor,p_casino)
 AND people_private.role_is(actor,ARRAY['surveillance']) AND people_private.report_allowed(p_casino,actor,'view')
 AND EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU')
 AND EXISTS(SELECT FROM public.effective_module_perms(actor) WHERE module_key='employee_playlist' AND can_view AND day_horizon::text IN ('today','all')),false)
 THEN RAISE insufficient_privilege; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name,'department',department,'position',e.position,
   'photo',(SELECT o.name FROM storage.objects o WHERE o.bucket_id='employee-photos'
    AND split_part(o.name,'/',1)=e.id::text AND o.name !~ '(^|/)\.{1,2}(/|$)'
    AND o.name=regexp_replace(split_part(e.photo_url,'?',1),'^https://[^/]+/storage/v1/object/(public|sign|authenticated)/employee-photos/','')),
   'dealer_category',e.dealer_category,'is_pit_boss',e.is_pit_boss) ORDER BY full_name),'[]')
 FROM public.employees e WHERE casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active' AND moved_out_at IS NULL);
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_cctv_options(p_casino uuid, p_at timestamp without time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
 -- Expose a current-business-day presence bit only. No visit times or past days.
 IF NOT can_see_presence AND people_private.local_scope(u,p_casino)
    AND people_private.role_is(u,ARRAY['surveillance'])
    AND EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU')
    AND people_private.report_allowed(p_casino,u,'view')
    AND EXISTS(SELECT FROM public.effective_module_perms(u) WHERE module_key='employee_playlist' AND can_view AND day_horizon::text IN ('today','all'))
    AND t<=now() AND (p_at-interval '7 hours')::date=public.cms_today_eat()
 THEN can_see_presence:=true; END IF;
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
 'breakRole',slot.role,'breakTable',slot.table_name,'number',numbers->>e.id::text,'present',CASE WHEN can_see_presence THEN seen.employee_id IS NOT NULL END,'plans',coalesce((SELECT jsonb_agg(jsonb_build_object('key',p.plan_key,'code',p.shift_code,'start',to_char(p.starts_at AT TIME ZONE 'Africa/Dar_es_Salaam','DD Mon HH24:MI')) ORDER BY p.starts_at,p.plan_key)
 FROM plans p WHERE p.employee_id=e.id),'[]')) ORDER BY e.full_name,e.id),'[]') INTO plans_json
 FROM public.employees e LEFT JOIN present seen ON seen.employee_id=e.id
 LEFT JOIN LATERAL (SELECT b.role::text role,g.name table_name FROM public.breaklist b LEFT JOIN public.gaming_tables g ON g.id=b.table_id AND g.casino_id=b.casino_id
   WHERE b.casino_id=p_casino AND b.employee_id=e.id
     AND b.date=(p_at-interval '7 hours')::date
     AND b.time_slot=to_char(date_trunc('hour',p_at)+floor(extract(minute from p_at)/20)*interval '20 minutes','HH24:MI')
     AND b.role::text NOT IN ('CLR','CLS','S','LT','SRT')
     AND t<=now() AND EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU')
     AND (people_private.role_is(u,ARRAY['super_admin']) OR EXISTS(SELECT FROM public.effective_module_perms(u) m
       WHERE m.module_key='pit_breaklist' AND m.can_view AND (m.day_horizon::text='all' OR b.date=public.cms_today_eat())))
   ORDER BY b.updated_at DESC,b.id LIMIT 1) slot ON true WHERE e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active';
 RETURN jsonb_build_object('staff',plans_json,'managers',public.cms_case_link_options(p_casino)->'managers',
 'observer',(SELECT display_name FROM public.profiles WHERE user_id=u LIMIT 1),
 'types',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'area',area,'label',label,'active',active) ORDER BY area,label),'[]')
 FROM people_private.cctv_types WHERE casino_id=p_casino),
 'tables',(SELECT coalesce(jsonb_agg(name ORDER BY name),'[]') FROM public.gaming_tables WHERE casino_id=p_casino AND NOT coalesce(is_archived,false)));
END $function$
;
--> statement-breakpoint
-- Existing permissive policies include cross-site access. Limit camera-only accounts.
CREATE FUNCTION public.cms_camera_photo_allowed(object_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (SELECT FROM public.employees e
 WHERE e.id::text=split_part(object_name,'/',1)
 AND e.deleted_at IS NULL AND e.moved_out_at IS NULL AND e.payroll_status='active'
 AND people_private.local_scope(auth.uid(),e.casino_id)
 AND object_name=regexp_replace(split_part(e.photo_url,'?',1),'^https://[^/]+/storage/v1/object/(public|sign|authenticated)/employee-photos/','')
 AND EXISTS(SELECT FROM public.effective_module_perms(auth.uid()) p WHERE p.module_key='employee_playlist' AND p.can_view))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_camera_photo_allowed(text) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_camera_photo_allowed(text) TO authenticated;
--> statement-breakpoint
CREATE POLICY camera_photo_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING (bucket_id<>'employee-photos' OR NOT public.has_role(auth.uid(),'surveillance')
 OR public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'hr') OR public.has_role(auth.uid(),'manager')
 OR public.has_role(auth.uid(),'finance_manager') OR public.cms_camera_photo_allowed(name));
--> statement-breakpoint
CREATE FUNCTION public.cms_camera_ace_status(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT coalesce(people_private.local_scope(auth.uid(),p_casino) AND (
   (public.has_role(auth.uid(),'surveillance') AND EXISTS(
     SELECT FROM public.effective_module_perms(auth.uid()) p WHERE p.module_key='cctv_dashboard' AND p.can_view))
   OR (public.has_role(auth.uid(),'manager') AND EXISTS(
     SELECT FROM public.effective_module_perms(auth.uid()) p WHERE p.module_key='dashboard' AND p.can_view))
 )
 AND EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU'),false)
 THEN RAISE insufficient_privilege; END IF;
 RETURN (SELECT jsonb_build_object('observed',max(observed_at),'machines',count(*) FILTER(WHERE observed_at>=now()-interval '5 minutes'),
 'operational',count(*) FILTER(WHERE state='Operational Mode' AND observed_at>=now()-interval '5 minutes'))
 FROM public.ace_egm_current WHERE casino_id=p_casino AND observed_at<=now()
 AND observed_at>=((public.cms_today_eat()+time '07:00') AT TIME ZONE 'Africa/Dar_es_Salaam'));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_camera_ace_status(uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_camera_ace_status(uuid) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_cctv_feed(p_casino uuid, p_from date, p_until date, p_employee uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=people_private.cctv_access(p_casino,false,p_employee IS NOT NULL);
 admin boolean:=people_private.role_is(u,ARRAY['super_admin']);
 is_manager boolean:=people_private.role_is(u,ARRAY['manager']);
BEGIN
 IF p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until) OR p_until<=p_from OR p_until>p_from+93 THEN RAISE EXCEPTION 'Choose up to 93 days'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',r.incident_id,'area',r.area,'type',r.label,'kind',r.kind,'at',i.incident_date+i.incident_time,
   'place',i.table_name,'employee',p.employee_id,'name',e.full_name,'duty',p.duty,'department',p.department,'shift',p.shift_code,
   'state',CASE WHEN linked.id IS NOT NULL THEN CASE WHEN admin OR is_manager OR people_private.role_is(u,ARRAY['hr']) THEN 'Case linked' ELSE 'Reviewed' END
    WHEN task.id IS NOT NULL THEN 'Inbox' WHEN x.action IN ('No violation','Coaching') AND NOT (admin OR is_manager OR people_private.role_is(u,ARRAY['hr'])) THEN 'Reviewed' ELSE x.action END,'version',x.seq::text,
   'manager',coalesce(task.manager_id,r.manager_id),'managerName',coalesce(owner.display_name,i.manager),'mine',coalesce(task.manager_id,r.manager_id)=u,'author',r.created_by=u,
   'privatePhoto',p_employee IS NULL AND EXISTS(SELECT FROM people_private.report_evidence ev WHERE ev.incident_id=r.incident_id AND ev.casino_id=p_casino),
   'canReview',task.id IS NULL AND p_employee IS NULL AND (admin OR is_manager AND (r.manager_id=u OR r.manager_id IS NULL)),
   'matter',CASE WHEN admin OR linked.manager_id=u OR linked.hr_id=u OR (p_employee IS NOT NULL AND people_private.role_is(u,ARRAY['hr'])) THEN linked.matter_id END,
   'facts',CASE WHEN p_employee IS NULL THEN i.incident END,
   'photo',CASE WHEN p_employee IS NULL THEN i.photo_url END,
   'history',CASE WHEN p_employee IS NULL AND (admin OR r.manager_id=u OR r.created_by=u) THEN
      (SELECT jsonb_agg(jsonb_build_object('at',l.at_time,'action',CASE WHEN NOT admin AND r.manager_id IS DISTINCT FROM u AND l.action IN ('No violation','Coaching') THEN 'Reviewed' ELSE l.action END,'reason',
       CASE WHEN admin OR r.manager_id=u OR l.action IN ('Clarified','Clarification requested') THEN l.reason END) ORDER BY l.seq)
       FROM people_private.cctv_log l WHERE l.casino_id=p_casino AND l.incident_id=p.incident_id AND l.employee_id=p.employee_id) END
  ) ORDER BY i.incident_date DESC,i.incident_time DESC,r.incident_id,p.employee_id)
 FROM people_private.cctv_reports r JOIN public.incidents i ON i.id=r.incident_id AND i.casino_id=r.casino_id
 JOIN people_private.cctv_participants p ON p.incident_id=r.incident_id AND p.casino_id=r.casino_id
 JOIN public.employees e ON e.id=p.employee_id AND e.casino_id=p.casino_id
 JOIN LATERAL (SELECT seq,action FROM people_private.cctv_log l WHERE l.casino_id=p_casino AND l.incident_id=p.incident_id AND l.employee_id=p.employee_id ORDER BY seq DESC LIMIT 1) x ON true
 LEFT JOIN people_private.report_tasks task ON task.incident_id=p.incident_id AND task.employee_id=p.employee_id AND task.casino_id=p_casino
 LEFT JOIN public.profiles owner ON owner.user_id=task.manager_id
 LEFT JOIN people_private.cases linked ON linked.casino_id=r.casino_id AND linked.incident_id=p.incident_id AND linked.employee_id=p.employee_id
 WHERE r.casino_id=p_casino AND (p_employee IS NULL OR p.employee_id=p_employee)
 AND (i.incident_date+i.incident_time)>=p_from::timestamp+CASE WHEN p_employee IS NULL THEN interval '7 hours' ELSE interval '0' END
 AND (i.incident_date+i.incident_time)<p_until::timestamp+CASE WHEN p_employee IS NULL THEN interval '7 hours' ELSE interval '0' END),'[]'::jsonb);
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_incident_lane(p_casino uuid, p_lane text, p_from date, p_until date, p_pending_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid:=auth.uid();
  admin boolean:=people_private.role_is(actor,ARRAY['super_admin']);
  can_act boolean;
BEGIN
  IF actor IS NULL OR NOT coalesce((people_private.local_scope(actor,p_casino) OR (p_lane IN ('hr','cctv') AND people_private.hr_site(actor,p_casino)))
      AND EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU')
      AND EXISTS(SELECT FROM people_private.cctv_sites WHERE casino_id=p_casino AND enabled)
      AND (admin OR (people_private.role_is(actor,ARRAY['surveillance','manager','hr'])
           AND EXISTS(SELECT FROM public.effective_module_perms(actor)
                      WHERE can_view AND day_horizon::text='all'
                        AND (module_key='incidents' OR (module_key='disciplinary_cases'
                          AND people_private.role_is(actor,ARRAY['hr'])))))),false)
  THEN RAISE insufficient_privilege; END IF;
  IF p_lane IS NULL OR p_lane NOT IN ('cctv','manager','hr') OR p_from IS NULL OR p_until IS NULL
     OR NOT isfinite(p_from) OR NOT isfinite(p_until) OR p_until<=p_from OR p_until>p_from+93
  THEN RAISE EXCEPTION 'Choose an incident view and up to 93 days'; END IF;

  can_act:=p_lane IN ('manager','hr') AND people_private.report_allowed(p_casino,actor,p_lane);
  RETURN (WITH pending_tasks AS (
    SELECT t.id FROM people_private.report_tasks t
    JOIN people_private.report_rules cfg ON cfg.casino_id=t.casino_id AND cfg.enabled
    LEFT JOIN people_private.matters m ON m.id=t.matter_id AND m.casino_id=t.casino_id
    WHERE t.casino_id=p_casino AND t.release_at<=people_private.clock_now()
      AND (m.id IS NULL OR m.state NOT IN ('closed','cancelled'))
      AND NOT EXISTS(SELECT FROM people_private.matter_referrals h WHERE h.matter_id=m.id)
      AND CASE p_lane WHEN 'manager' THEN t.stage IN ('Manager','Next Action')
                      WHEN 'hr' THEN t.stage IN ('HR','Suspension') ELSE false END
  )
  SELECT jsonb_build_object('canAct',coalesce(can_act,false),'pending',(SELECT count(*) FROM pending_tasks),'rows',coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id',i.id,'at',i.incident_date+i.incident_time,'staff',nullif(concat_ws(', ',
         nullif(btrim(i.dealer_name),''),nullif(btrim(i.inspector_name),''),nullif(btrim(i.employees),'')),''),
      'manager',i.manager,'area',CASE lower(btrim(i.department))
          WHEN 'game' THEN 'Live Game' WHEN 'pit' THEN 'Live Game' WHEN 'floor' THEN 'Floor'
          ELSE coalesce(nullif(btrim(i.department),''),'Other') END,
      'type',i.violation_type,'table',i.table_name,'facts',i.incident,'comment',i.comments,
      'outcome',i.outcome,'structured',r.incident_id IS NOT NULL,
      'editable',admin OR i.created_by=actor,
      'photo',CASE WHEN people_private.city_incident_scope(p_casino,actor) THEN i.photo_url END,
      'privatePhoto',people_private.city_incident_scope(p_casino,actor) AND EXISTS(
          SELECT FROM people_private.report_evidence e WHERE e.casino_id=p_casino AND e.incident_id=i.id),
      'tasks',coalesce(progress.items,'[]'::jsonb)
    ) ORDER BY i.incident_date DESC,i.incident_time DESC,i.id)
    FROM public.incidents i
    LEFT JOIN people_private.cctv_reports r ON r.incident_id=i.id AND r.casino_id=i.casino_id
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'id',t.id,'employee',t.employee_id,'name',e.full_name,'stage',t.stage,'proposal',t.action,
        'sentToManager',coalesce(sent.at_time,t.release_at),'sentToHr',sent.hr_time,
        'hrReviewed',sent.review_time,'decidedAt',d.recorded_at,'closedAt',CASE WHEN t.stage='Closed' THEN sent.review_time ELSE m.closed_at END,
        'state',m.state,'outcome',CASE WHEN t.stage='Closed' THEN 'no_action' WHEN m.state='cancelled' AND t.action='No Action'
          AND EXISTS(SELECT FROM people_private.report_events v WHERE v.task=t.id AND v.event='Review' AND v.data->>'action'='No Action')
          THEN 'no_action' WHEN m.state<>'cancelled' THEN d.outcome END,
        'number',CASE WHEN n.number IS NOT NULL THEN 'CASE-'||lpad(n.number::text,greatest(6,length(n.number::text)),'0') END,
        'matter',CASE WHEN admin OR m.manager_id=actor OR m.hr_id=actor OR people_private.report_allowed(p_casino,actor,'hr') THEN m.id END,
        'pending',pending.id IS NOT NULL,
        'actionable',coalesce(can_act,false) AND pending.id IS NOT NULL
          AND CASE WHEN p_lane='manager' THEN t.stage IN ('Manager','Next Action') AND (cfg.shared_city OR t.manager_id=actor)
                   WHEN p_lane='hr' THEN t.manager_id IS DISTINCT FROM actor
                     AND (t.stage='HR' OR (t.stage='Suspension' AND m.hr_id=actor)) ELSE false END
      ) ORDER BY e.full_name,t.id) items, count(pending.id) AS pending_count
      FROM people_private.report_tasks t
      JOIN people_private.report_rules cfg ON cfg.casino_id=t.casino_id AND cfg.enabled
      JOIN public.employees e ON e.id=t.employee_id
      LEFT JOIN pending_tasks pending ON pending.id=t.id
      LEFT JOIN people_private.matters m ON m.id=t.matter_id AND m.casino_id=t.casino_id
      LEFT JOIN people_private.case_numbers n ON n.matter_id=m.id
      LEFT JOIN people_private.decisions d ON d.id=m.accepted_decision_id AND d.matter_id=m.id
      LEFT JOIN LATERAL (
        SELECT min(v.recorded_at) FILTER(WHERE v.event='Submitted') AS at_time,
               min(v.recorded_at) FILTER(WHERE v.event='Make Action') AS hr_time,
               min(v.recorded_at) FILTER(WHERE v.event='Review') AS review_time
        FROM people_private.report_events v WHERE v.task=t.id
      ) sent ON true
      WHERE t.casino_id=p_casino AND t.incident_id=i.id AND (p_lane<>'hr' OR sent.hr_time IS NOT NULL)
    ) progress ON true
    WHERE i.casino_id=p_casino
      AND ((coalesce(p_pending_only,false) AND p_lane<>'cctv' AND progress.pending_count>0)
        OR ((NOT coalesce(p_pending_only,false) OR p_lane='cctv')
          AND i.incident_date+i.incident_time>=p_from+time '07:00' AND i.incident_date+i.incident_time<p_until+time '07:00'))
      AND (p_lane='cctv' OR progress.items IS NOT NULL)
  ),'[]'::jsonb)));
END $function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_observations(p_casino uuid, p_pending boolean, p_from date, p_until date, p_image uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  can_review boolean := coalesce(people_private.report_allowed(p_casino,actor,'manager'),false);
BEGIN
  IF actor IS NULL OR NOT coalesce(
    people_private.aru_incident_flow_enabled(p_casino)
    AND people_private.hr_site(actor,p_casino)
    AND (
      people_private.role_is(actor,ARRAY['super_admin'])
      OR (people_private.role_is(actor,ARRAY['surveillance','manager','hr'])
          AND EXISTS (
            SELECT FROM public.effective_module_perms(actor)
            WHERE can_view AND day_horizon::text='all'
              AND (module_key='incidents' OR (module_key='disciplinary_cases' AND people_private.role_is(actor,ARRAY['hr'])))
          ))
    ),false)
  THEN RAISE insufficient_privilege; END IF;

  IF p_pending IS NULL OR p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until)
     OR p_until<=p_from OR p_until>p_from+93
  THEN RAISE EXCEPTION 'Invalid report period'; END IF;

  IF p_image IS NOT NULL THEN
    RETURN (SELECT payload->'image' FROM people_private.observations
            WHERE casino_id=p_casino AND id=p_image AND (can_review OR author=actor));
  END IF;

  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id,'at',o.payload->>'at',
    'facts',CASE WHEN can_review OR o.author=actor THEN o.payload->>'description' END,
    'area',o.payload->>'area','table',o.payload->>'table','manager',o.payload->>'manager_label',
    'author',pr.display_name,'type',ct.label,
    'photo',(can_review OR o.author=actor) AND nullif(o.payload->>'image','') IS NOT NULL,
    'staff',(SELECT string_agg(e.full_name,', ') FROM jsonb_array_elements(o.payload->'people') a
      JOIN public.employees e ON e.id=(a->>'id')::uuid AND e.casino_id=p_casino),
    'decision',o.decision,'incident',o.incident_id,'canDecide',can_review AND o.author<>actor AND o.decision IS NULL)
    ORDER BY (o.payload->>'at')::timestamp DESC,o.submitted_at DESC,o.id),'[]'::jsonb)
    FROM people_private.observations o LEFT JOIN public.profiles pr ON pr.user_id=o.author
    LEFT JOIN people_private.cctv_types ct ON ct.id=(o.payload->>'type')::uuid AND ct.casino_id=p_casino
    WHERE o.casino_id=p_casino AND
      (CASE WHEN p_pending THEN o.decision IS NULL ELSE (o.payload->>'at')::timestamp>=p_from+time '07:00' AND (o.payload->>'at')::timestamp<p_until+time '07:00' END));
END $function$
;
