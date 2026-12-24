-- Read earlier incidents in place and enable the existing Arusha handoff.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
INSERT INTO people_private.report_rules(casino_id,enabled,shared_city,manager_window,hr_window)
SELECT c.id,true,true,NULL,NULL
FROM public.casinos c
JOIN people_private.cctv_sites s ON s.casino_id=c.id AND s.enabled
JOIN people_private.flags f ON f.casino_id=c.id AND f.disciplinary_cases
WHERE c.code='ARU'
ON CONFLICT(casino_id) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.report_allowed(c uuid,u uuid,mode text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.local_scope(u,c)
 AND EXISTS(SELECT FROM people_private.report_rules r JOIN people_private.cctv_sites s USING(casino_id)
 JOIN people_private.flags f USING(casino_id) WHERE casino_id=c AND r.enabled AND s.enabled AND f.disciplinary_cases)
 AND (people_private.role_is(u,ARRAY['super_admin']) OR (
 people_private.role_is(u,CASE mode WHEN 'hr' THEN ARRAY['hr'] WHEN 'manager' THEN ARRAY['manager']
 WHEN 'view' THEN ARRAY['pit','shift_manager','manager','surveillance','boss','general_manager'] ELSE ARRAY[]::text[] END)
 AND (mode<>'hr' OR EXISTS(SELECT FROM people_private.report_rules city
  WHERE city.casino_id=c AND city.enabled AND city.shared_city) OR EXISTS(SELECT FROM public.effective_module_perms(u) h WHERE h.module_key='incidents'
  AND h.can_view AND h.day_horizon::text='all'))
 AND EXISTS(SELECT FROM public.effective_module_perms(u) m WHERE m.module_key=CASE WHEN mode='hr' THEN 'disciplinary_cases' ELSE 'incidents' END
 AND m.can_view AND (mode='view' OR m.can_write) AND m.day_horizon::text='all')))
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.city_incident_scope(c uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.local_scope(u,c) AND (people_private.role_is(u,ARRAY['super_admin','boss']) OR public.can_finance(u)
     OR (public.has_casino_scope(u,c) AND (public.can_manage(u) OR people_private.role_is(u,ARRAY['pit','shift_manager'])))
     OR (people_private.role_is(u,ARRAY['surveillance']) AND public.user_has_casino_access(u,c))
     OR people_private.report_allowed(c,u,'hr'))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_report_submit(p_casino uuid,p_data jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,true); replay jsonb; result jsonb; rid uuid;
 edition text; selected text:=nullif(p_data->>'code',''); photo text:=nullif(p_data->>'image','');
BEGIN
 replay:=people_private.op_begin(u,p_request,'report',jsonb_build_array(p_casino,p_data));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 SELECT catalog INTO edition FROM people_private.report_rules WHERE casino_id=p_casino AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Inbox disabled'; END IF;
 IF EXISTS(SELECT FROM people_private.report_rules WHERE casino_id=p_casino AND enabled AND shared_city)
    AND NOT people_private.role_is(u,ARRAY['surveillance','super_admin'])
 THEN RAISE insufficient_privilege; END IF;
 IF selected IS NOT NULL AND (edition IS DISTINCT FROM p_data->>'catalog' OR edition IS NULL) THEN RAISE EXCEPTION 'Refresh the matrix'; END IF;
 result:=public.cms_cctv_write(p_casino,'Record',(p_data-'manager'-'image'-'photo')||'{"kind":"Observation"}',gen_random_uuid());
 rid:=(result->>'id')::uuid;
 IF photo IS NOT NULL THEN
  IF length(photo)>2000000 THEN RAISE EXCEPTION 'Use a smaller image'; END IF;
  INSERT INTO people_private.report_evidence VALUES(rid,p_casino,decode(photo,'base64'));
 END IF;
 IF selected IS NOT NULL THEN
  UPDATE people_private.report_tasks SET catalog=edition,code=selected WHERE casino_id=p_casino AND incident_id=rid;
 END IF;
 RETURN people_private.op_finish(u,p_request,result);
END $$;

--> statement-breakpoint
-- Share progress and accepted outcomes. Reasons, draft findings, documents and
-- private evidence remain behind the existing case and report permissions.
CREATE FUNCTION public.cms_incident_lane(p_casino uuid,p_lane text,p_from date,p_until date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  admin boolean:=people_private.role_is(actor,ARRAY['super_admin']);
  can_act boolean;
BEGIN
  IF actor IS NULL OR NOT coalesce(people_private.local_scope(actor,p_casino)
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
  RETURN jsonb_build_object('canAct',coalesce(can_act,false),'rows',coalesce((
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
        'hrReviewed',sent.review_time,'decidedAt',d.recorded_at,'closedAt',m.closed_at,
        'state',m.state,'outcome',CASE WHEN m.state<>'cancelled' THEN d.outcome END,
        'number',CASE WHEN n.number IS NOT NULL THEN 'CASE-'||lpad(n.number::text,greatest(6,length(n.number::text)),'0') END,
        'matter',CASE WHEN admin OR m.manager_id=actor OR m.hr_id=actor OR people_private.report_allowed(p_casino,actor,'hr') THEN m.id END,
        'actionable',coalesce(can_act,false) AND t.release_at<=people_private.clock_now()
          AND NOT EXISTS(SELECT FROM people_private.matter_referrals h WHERE h.matter_id=m.id)
          AND (m.id IS NULL OR m.state NOT IN ('closed','cancelled'))
          AND CASE WHEN p_lane='manager' THEN t.stage IN ('Manager','Next Action') AND (cfg.shared_city OR t.manager_id=actor)
                   WHEN p_lane='hr' THEN t.manager_id IS DISTINCT FROM actor
                     AND (t.stage='HR' OR (t.stage='Suspension' AND m.hr_id=actor)) ELSE false END
      ) ORDER BY e.full_name,t.id) items
      FROM people_private.report_tasks t
      JOIN people_private.report_rules cfg ON cfg.casino_id=t.casino_id AND cfg.enabled
      JOIN public.employees e ON e.id=t.employee_id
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
    WHERE i.casino_id=p_casino AND i.incident_date>=p_from AND i.incident_date<p_until
      AND (p_lane='cctv' OR progress.items IS NOT NULL)
  ),'[]'::jsonb));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_incident_lane(uuid,text,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_incident_lane(uuid,text,date,date) TO authenticated;
--> statement-breakpoint
-- Forward one existing entry after CCTV explicitly verifies its staff subject.
-- The incident id, original author, timestamp and evidence references are preserved.
CREATE FUNCTION public.cms_incident_send_existing(p_casino uuid,p_incident uuid,p_employee uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=people_private.cctv_access(p_casino,true);
  source public.incidents;
  subject public.employees;
  category people_private.cctv_types;
  area_key text;
  replay jsonb;
  task uuid;
  stamp timestamptz:=people_private.clock_now();
  cutoff timestamptz:=people_private.report_business_end(NULL,stamp);
BEGIN
  IF NOT people_private.role_is(actor,ARRAY['surveillance','super_admin']) OR NOT EXISTS(
    SELECT FROM people_private.report_rules r JOIN public.casinos c ON c.id=r.casino_id
    WHERE c.id=p_casino AND c.code='ARU' AND r.enabled AND r.shared_city)
  THEN RAISE insufficient_privilege; END IF;
  replay:=people_private.op_begin(actor,p_request,'incident_send_existing',jsonb_build_array(p_casino,p_incident,p_employee));
  IF replay IS NOT NULL THEN RETURN replay; END IF;
  SELECT * INTO source FROM public.incidents WHERE id=p_incident AND casino_id=p_casino FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF source.incident_date IS NULL OR source.incident_time IS NULL OR NOT isfinite(source.incident_date)
     OR (source.incident_date+source.incident_time) AT TIME ZONE 'Africa/Dar_es_Salaam'>stamp
  THEN RAISE EXCEPTION 'Check the incident date and time'; END IF;
  IF EXISTS(SELECT FROM people_private.cctv_reports WHERE incident_id=p_incident)
     OR EXISTS(SELECT FROM people_private.cases WHERE casino_id=p_casino AND incident_id=p_incident)
  THEN RAISE EXCEPTION 'Already in a workflow. Refresh the list'; END IF;
  SELECT * INTO subject FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select the employee from this casino'; END IF;

  area_key:=CASE lower(btrim(source.department)) WHEN 'game' THEN 'game' WHEN 'pit' THEN 'game'
             WHEN 'live game' THEN 'game' WHEN 'floor' THEN 'floor' ELSE 'other' END;
  SELECT * INTO STRICT category FROM people_private.cctv_types
    WHERE casino_id=p_casino AND area=area_key AND label='Other observation';
  INSERT INTO people_private.cctv_reports(incident_id,casino_id,kind,area,type_id,label,created_by)
  VALUES(p_incident,p_casino,'Observation',area_key,category.id,
    coalesce(nullif(btrim(source.violation_type),''),category.label),coalesce(source.created_by,actor));
  INSERT INTO people_private.cctv_participants(incident_id,casino_id,employee_id,duty,department)
  VALUES(p_incident,p_casino,p_employee,'Employee',subject.department);
  INSERT INTO people_private.cctv_log(casino_id,incident_id,employee_id,action,actor)
  VALUES(p_casino,p_incident,p_employee,'Submitted existing',actor);
  INSERT INTO people_private.report_tasks(casino_id,incident_id,employee_id,release_at,due_at,boundary)
  VALUES(p_casino,p_incident,p_employee,stamp,cutoff,'Business day') RETURNING id INTO task;
  INSERT INTO people_private.report_events(task,version,actor,event,data)
  VALUES(task,1,actor,'Submitted',jsonb_build_object('boundary','Business day','release',stamp,'due',cutoff,'existing',true));
  RETURN people_private.op_finish(actor,p_request,jsonb_build_object('id',p_incident));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_incident_send_existing(uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_incident_send_existing(uuid,uuid,uuid,uuid) TO authenticated;
