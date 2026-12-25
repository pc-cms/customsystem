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
CREATE FUNCTION public.cms_incident_lane(p_casino uuid,p_lane text,p_from date,p_until date,p_pending_only boolean DEFAULT false)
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
        'hrReviewed',sent.review_time,'decidedAt',d.recorded_at,'closedAt',m.closed_at,
        'state',m.state,'outcome',CASE WHEN m.state='cancelled' AND t.action='No Action'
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
          AND i.incident_date>=p_from AND i.incident_date<p_until))
      AND (p_lane='cctv' OR progress.items IS NOT NULL)
  ),'[]'::jsonb)));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_incident_lane(uuid,text,date,date,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_incident_lane(uuid,text,date,date,boolean) TO authenticated;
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

--> statement-breakpoint
CREATE FUNCTION people_private.aru_incident_flow_enabled(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM people_private.report_rules r JOIN public.casinos site ON site.id=r.casino_id
  WHERE site.id=c AND site.code='ARU' AND r.enabled AND r.shared_city)
$$;
REVOKE ALL ON FUNCTION people_private.aru_incident_flow_enabled(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION people_private.aru_incident_flow_enabled(uuid) TO authenticated;

--> statement-breakpoint
CREATE POLICY incidents_aru_use_intake ON public.incidents AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (NOT people_private.aru_incident_flow_enabled(casino_id));

--> statement-breakpoint
CREATE FUNCTION people_private.guard_aru_incident_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF TG_TABLE_NAME='cctv_reports' THEN
  IF people_private.aru_incident_flow_enabled(NEW.casino_id)
     AND NOT coalesce(people_private.role_is(actor,ARRAY['surveillance','super_admin']),false)
  THEN RAISE insufficient_privilege; END IF;
  RETURN NEW;
 END IF;
 IF NOT people_private.aru_incident_flow_enabled(OLD.casino_id)
    AND NOT people_private.aru_incident_flow_enabled(NEW.casino_id) THEN RETURN NEW; END IF;
 IF (to_jsonb(NEW)-'comments') IS DISTINCT FROM (to_jsonb(OLD)-'comments')
    OR NOT coalesce(people_private.role_is(actor,ARRAY['surveillance','super_admin'])
      AND (actor=OLD.created_by OR people_private.role_is(actor,ARRAY['super_admin'])),false)
    OR EXISTS(SELECT FROM people_private.cctv_reports r WHERE r.incident_id=OLD.id AND r.casino_id=OLD.casino_id)
 THEN RAISE insufficient_privilege; END IF;
 PERFORM people_private.cctv_access(OLD.casino_id,true);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION people_private.guard_aru_incident_source() FROM PUBLIC,anon,authenticated;

--> statement-breakpoint
CREATE TRIGGER guard_aru_incident_source BEFORE UPDATE ON public.incidents
FOR EACH ROW EXECUTE FUNCTION people_private.guard_aru_incident_source();

--> statement-breakpoint
CREATE TRIGGER guard_aru_cctv_author BEFORE INSERT ON people_private.cctv_reports
FOR EACH ROW EXECUTE FUNCTION people_private.guard_aru_incident_source();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.cctv_guard_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE source people_private.cctv_reports; u uuid; prior text;
BEGIN
 IF people_private.aru_incident_flow_enabled(NEW.casino_id) OR EXISTS(SELECT FROM people_private.report_tasks t WHERE t.incident_id=NEW.incident_id AND t.employee_id=NEW.employee_id) THEN
  IF NOT EXISTS(SELECT FROM people_private.report_tasks t WHERE t.incident_id=NEW.incident_id AND t.employee_id=NEW.employee_id
   AND t.casino_id=NEW.casino_id AND t.link_request=NEW.request_id AND t.stage='HR' AND t.manager_id=NEW.manager_id
   AND NEW.hr_id=auth.uid() AND NEW.manager_id<>NEW.hr_id AND people_private.report_allowed(t.casino_id,auth.uid(),'hr'))
   THEN RAISE EXCEPTION 'Use the HR Inbox'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO source FROM people_private.cctv_reports WHERE casino_id=NEW.casino_id AND incident_id=NEW.incident_id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 u:=people_private.cctv_access(NEW.casino_id,true);
 SELECT l.action INTO prior FROM people_private.cctv_log l WHERE l.casino_id=NEW.casino_id AND l.incident_id=NEW.incident_id
  AND l.employee_id=NEW.employee_id ORDER BY l.seq DESC LIMIT 1;
 IF prior IS NULL OR prior NOT IN ('Logged','To review','Clarified') OR
  NOT (people_private.role_is(u,ARRAY['super_admin']) OR (people_private.role_is(u,ARRAY['manager']) AND (source.manager_id IS NULL OR source.manager_id=u)))
  OR (source.manager_id IS NOT NULL AND NEW.manager_id<>source.manager_id) THEN
  RAISE EXCEPTION 'Select an open participant and the assigned manager in Staff reports';
 END IF;
 RETURN NEW;
END $$;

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
 IF area='cases' AND people_private.aru_incident_flow_enabled(c)
    AND NOT people_private.role_is(u,ARRAY['super_admin'])
    AND NOT EXISTS(SELECT FROM public.effective_module_perms(u) WHERE module_key='disciplinary_cases' AND can_view)
 THEN RAISE insufficient_privilege; END IF;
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
 IF NOT (NOT write_access AND NOT people_private.aru_incident_flow_enabled(x.casino_id) AND people_private.hr_operator(u)) AND u<>x.manager_id AND u<>x.hr_id AND NOT people_private.role_is(u,ARRAY['hr','super_admin'])
 AND NOT EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m AND chair_id=u) THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501';
 END IF;
 IF write_access AND people_private.aru_incident_flow_enabled(x.casino_id)
    AND NOT people_private.role_is(u,ARRAY['super_admin'])
    AND NOT EXISTS(SELECT FROM public.effective_module_perms(u) WHERE module_key='disciplinary_cases' AND can_view AND can_write)
 THEN RAISE insufficient_privilege; END IF;
 IF write_access AND EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m) THEN
  RAISE EXCEPTION 'ELRA 37(6): referred matter cannot commence or continue';
 END IF;
 RETURN u;
END $function$
;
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
 FROM people_private.matters m WHERE m.casino_id=p_casino AND (m.manager_id=u OR m.hr_id=u OR people_private.role_is(u,ARRAY['hr','super_admin'])
 OR (NOT people_private.aru_incident_flow_enabled(p_casino) AND people_private.hr_operator(u))
 OR EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m.id AND chair_id=u))),'[]'::jsonb);
END $function$
;
--> statement-breakpoint
ALTER TABLE people_private.report_tasks DROP CONSTRAINT report_tasks_action_check;
ALTER TABLE people_private.report_tasks ADD CONSTRAINT report_tasks_action_check CHECK(action IN
 ('Verbal Warning','Request Written Explanation','Written Warning (Notification)','Schedule Hearing','Suspend','No Action'));

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_report_step(p_casino uuid,p_task uuid,p_version int,p_step text,p_data jsonb,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); hr boolean:=people_private.report_allowed(p_casino,u,'hr'); t people_private.report_tasks;
 rules people_private.report_rules; stamp timestamptz:=people_private.clock_now(); replay jsonb; result jsonb; notes jsonb;
 reason text:=nullif(trim(p_data->>'reason'),''); start_time timestamptz; stop_time timestamptz; evidence uuid;
BEGIN
 IF NOT (hr OR people_private.report_allowed(p_casino,u,'manager')) THEN RAISE insufficient_privilege; END IF;
 replay:=people_private.op_begin(u,p_request,'report_step',jsonb_build_array(p_casino,p_task,p_version,p_step,p_data));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 SELECT * INTO STRICT rules FROM people_private.report_rules WHERE casino_id=p_casino AND enabled;
 SELECT * INTO t FROM people_private.report_tasks WHERE id=p_task AND casino_id=p_casino AND release_at<=stamp FOR UPDATE;
 IF NOT FOUND OR (NOT hr AND t.manager_id IS DISTINCT FROM u AND NOT (rules.shared_city AND t.stage IN ('Manager','Next Action'))) THEN RAISE insufficient_privilege; END IF;
 IF t.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Changed by another reviewer. Refresh the inbox'; END IF;
 IF reason IS NULL OR length(reason)>2000 THEN RAISE EXCEPTION 'Record the grounds'; END IF;
 IF t.matter_id IS NOT NULL THEN
  PERFORM 1 FROM people_private.matters WHERE id=t.matter_id AND state NOT IN ('cancelled','closed') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matter already complete'; END IF;
  IF rules.shared_city AND t.stage='Next Action' AND p_step='Make Action' THEN
   -- Follow-up is a report proposal only. Never transfer case ownership or reveal case attachments.
   IF EXISTS(SELECT FROM people_private.matter_referrals WHERE matter_id=t.matter_id)
     OR EXISTS(SELECT FROM people_private.matters WHERE id=t.matter_id AND hr_id=u)
     THEN RAISE insufficient_privilege; END IF;
  ELSE
   PERFORM people_private.matter_authorize(t.matter_id,true);
  END IF;
  IF p_step='Review' AND NOT EXISTS(SELECT FROM people_private.matters WHERE id=t.matter_id AND hr_id=u) THEN RAISE insufficient_privilege; END IF;
 END IF;
 notes:=jsonb_build_object('reason',reason);
 CASE p_step
 WHEN 'Assign' THEN
  IF rules.shared_city OR NOT hr OR t.stage NOT IN ('Manager','Next Action','HR') OR t.matter_id IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  t.manager_id:=(p_data->>'manager')::uuid;
  IF t.manager_id IS NULL OR u=t.manager_id OR NOT people_private.report_allowed(p_casino,t.manager_id,'manager') THEN RAISE insufficient_privilege; END IF;
  -- Keep the original clock on reassignment.
 WHEN 'Make Action' THEN
  IF (NOT rules.shared_city AND t.manager_id IS DISTINCT FROM u) OR NOT people_private.report_allowed(p_casino,u,'manager')
    OR t.stage NOT IN ('Manager','Next Action') THEN RAISE insufficient_privilege; END IF;
  IF rules.shared_city THEN t.manager_id:=u; END IF;
  t.action:=p_data->>'action';
  IF t.action IS NULL THEN RAISE EXCEPTION 'Choose one action'; END IF;
  IF t.action='No Action' AND (NOT rules.shared_city OR t.matter_id IS NOT NULL)
  THEN RAISE EXCEPTION 'No further action is available for a new Arusha incident'; END IF;
  IF t.action='Verbal Warning' THEN
   start_time:=(p_data->>'spoken')::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
   IF start_time IS NULL OR NOT isfinite(start_time) OR start_time>stamp OR start_time<
    (SELECT (incident_date+incident_time) AT TIME ZONE 'Africa/Dar_es_Salaam' FROM public.incidents WHERE id=t.incident_id)
    THEN RAISE EXCEPTION 'Record the actual conversation time'; END IF;
   notes:=notes||jsonb_build_object('spoken',start_time);
  END IF;
  t.stage:='HR'; t.due_at:=CASE WHEN NOT rules.shared_city THEN stamp+rules.hr_window END;
 WHEN 'Review' THEN
  IF NOT hr OR u=t.manager_id OR t.stage<>'HR' THEN RAISE insufficient_privilege; END IF;
  IF NOT people_private.report_allowed(p_casino,t.manager_id,'manager') THEN RAISE EXCEPTION 'Assign an active manager'; END IF;
  IF t.matter_id IS NULL THEN
   t.link_request:=gen_random_uuid();
   UPDATE people_private.report_tasks SET link_request=t.link_request WHERE id=t.id;
   result:=public.cms_case_open_v2(p_casino,t.incident_id,t.employee_id,t.manager_id,u,t.link_request,NULL,nullif(trim(p_data->>'unrelated'),''));
   t.matter_id:=(result->>'matter_id')::uuid;
   IF t.action='No Action' THEN
    PERFORM public.cms_case_workflow(t.matter_id,'cancel',jsonb_build_object('reason',reason),
       (result->>'version')::int,gen_random_uuid());
   END IF;
  END IF;
  t.stage:=CASE WHEN t.action='Suspend' THEN 'Suspension' ELSE 'Case' END;
 WHEN 'Record suspension' THEN
  IF NOT hr OR u=t.manager_id OR t.stage<>'Suspension' OR t.matter_id IS NULL THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS(SELECT FROM people_private.matters WHERE id=t.matter_id AND hr_id=u) THEN RAISE insufficient_privilege; END IF;
  start_time:=(p_data->>'start')::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
  stop_time:=(p_data->>'end')::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
  evidence:=nullif(p_data->>'file','')::uuid;
  IF start_time IS NULL OR stop_time IS NULL OR start_time<(SELECT (incident_date+incident_time) AT TIME ZONE 'Africa/Dar_es_Salaam' FROM public.incidents WHERE id=t.incident_id) OR NOT isfinite(start_time) OR NOT isfinite(stop_time) OR stop_time<=start_time
   THEN RAISE EXCEPTION 'Check suspension dates'; END IF;
  IF rules.require_suspension_file OR evidence IS NOT NULL THEN PERFORM people_private.file_check(t.matter_id,evidence,'incident_evidence'); END IF;
  notes:=notes||jsonb_build_object('start',start_time,'end',stop_time,'file',evidence);
  t.stage:='Next Action'; t.release_at:=stop_time; t.due_at:=CASE WHEN rules.shared_city THEN people_private.report_business_end(NULL,stop_time) ELSE stop_time+rules.manager_window END;
 ELSE RAISE EXCEPTION 'Unknown action';
 END CASE;
 UPDATE people_private.report_tasks SET stage=t.stage,manager_id=t.manager_id,release_at=t.release_at,
  due_at=t.due_at,action=t.action,matter_id=t.matter_id,version=version+1,link_request=NULL WHERE id=t.id;
 INSERT INTO people_private.report_events(task,version,actor,event,data)
 VALUES(t.id,t.version+1,u,p_step,notes||jsonb_build_object('action',t.action,'owner',t.manager_id,'matter',t.matter_id,'due',t.due_at));
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('version',t.version+1,'matter',t.matter_id));
END $$;
