-- Separate observations from incidents. Keep the existing incident and HR decision workflow.
CREATE TABLE people_private.observations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 casino_id uuid NOT NULL REFERENCES public.casinos,
 author uuid NOT NULL REFERENCES auth.users,
 submitted_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 payload jsonb NOT NULL,
 decision text CHECK (decision IN ('report_only','incident')),
 reviewer uuid REFERENCES auth.users, reviewed_at timestamptz,
 incident_id uuid UNIQUE REFERENCES public.incidents,
 CHECK ((decision IS NULL)=(reviewer IS NULL) AND (decision IS NULL)=(reviewed_at IS NULL)),
 CHECK ((incident_id IS NOT NULL)=(decision IS NOT DISTINCT FROM 'incident'))
);
CREATE INDEX observations_queue ON people_private.observations(casino_id,submitted_at DESC);
ALTER TABLE people_private.observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.observations FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_observation_submit(p_casino uuid,p_data jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,true); prior jsonb; rid uuid; jpeg bytea; at_local timestamp:=(p_data->>'at')::timestamp;
BEGIN
 IF NOT coalesce(people_private.aru_incident_flow_enabled(p_casino) AND people_private.role_is(u,ARRAY['surveillance','super_admin']),false)
 THEN RAISE insufficient_privilege; END IF;
 prior:=people_private.op_begin(u,p_request,'observation',jsonb_build_array(p_casino,p_data));
 IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF at_local IS NULL OR NOT isfinite(at_local) OR at_local AT TIME ZONE 'Africa/Dar_es_Salaam'>people_private.clock_now()
   OR coalesce(length(btrim(p_data->>'description')),0) NOT BETWEEN 1 AND 4000
   OR coalesce(length(btrim(p_data->>'manager_label')),0) NOT BETWEEN 1 AND 120
   OR octet_length(p_data::text)>2050000 OR length(p_data->>'image')>2000000
   OR jsonb_typeof(p_data->'people') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'people') NOT BETWEEN 1 AND 16
   OR NOT EXISTS(SELECT FROM people_private.cctv_types WHERE casino_id=p_casino AND id=(p_data->>'type')::uuid AND area=p_data->>'area' AND active)
   OR EXISTS(SELECT FROM jsonb_array_elements(p_data->'people') a WHERE NOT EXISTS(
     SELECT FROM public.employees e WHERE e.casino_id=p_casino AND e.id=(a->>'id')::uuid AND e.deleted_at IS NULL AND e.payroll_status='active'
       AND (p_data->>'area'<>'game' OR e.department='Pit') AND (p_data->>'area'<>'floor' OR e.department='Floor')
       AND (p_data->>'area'='game' OR a->>'duty'='Employee')))
   OR (SELECT count(DISTINCT (a->>'id')::uuid) FROM jsonb_array_elements(p_data->'people') a)<>jsonb_array_length(p_data->'people')
 THEN RAISE EXCEPTION 'Check report time, facts, type and staff'; END IF;
 IF nullif(p_data->>'image','') IS NOT NULL THEN
   jpeg:=decode(p_data->>'image','base64');
   IF octet_length(jpeg) NOT BETWEEN 8 AND 1500000 OR substring(jpeg,1,3)<>decode('ffd8ff','hex')
    OR substring(jpeg,octet_length(jpeg)-1,2)<>decode('ffd9','hex') THEN RAISE EXCEPTION 'Invalid JPEG'; END IF;
 END IF;
 INSERT INTO people_private.observations(casino_id,author,payload) VALUES(p_casino,u,p_data) RETURNING id INTO rid;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('id',rid));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.cms_observations(p_casino uuid,p_pending boolean,p_from date,p_until date,p_image uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,false); mgr boolean:=people_private.report_allowed(p_casino,u,'manager');
BEGIN
 IF NOT coalesce(people_private.aru_incident_flow_enabled(p_casino) AND (mgr OR
   (people_private.role_is(u,ARRAY['surveillance']) AND people_private.report_allowed(p_casino,u,'view'))),false)
 THEN RAISE insufficient_privilege; END IF;
 IF p_pending IS NULL OR p_from IS NULL OR p_until IS NULL OR p_until<=p_from OR p_until>p_from+93 THEN RAISE EXCEPTION 'Invalid report period'; END IF;
 IF p_image IS NOT NULL THEN
   RETURN (SELECT payload->'image' FROM people_private.observations WHERE casino_id=p_casino AND id=p_image AND (mgr OR author=u));
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'at',o.payload->>'at','facts',o.payload->>'description',
   'area',o.payload->>'area','table',o.payload->>'table','manager',o.payload->>'manager_label','author',pr.display_name,
   'type',ct.label,'photo',nullif(o.payload->>'image','') IS NOT NULL,
   'staff',(SELECT string_agg(e.full_name,', ') FROM jsonb_array_elements(o.payload->'people') a
     JOIN public.employees e ON e.id=(a->>'id')::uuid AND e.casino_id=p_casino),
   'decision',o.decision,'incident',o.incident_id,'canDecide',mgr AND o.author<>u AND o.decision IS NULL)
   ORDER BY o.submitted_at DESC),'[]'::jsonb)
 FROM people_private.observations o LEFT JOIN public.profiles pr ON pr.user_id=o.author
 LEFT JOIN people_private.cctv_types ct ON ct.id=(o.payload->>'type')::uuid AND ct.casino_id=p_casino
 WHERE o.casino_id=p_casino AND (mgr OR o.author=u) AND
   (CASE WHEN p_pending THEN o.decision IS NULL ELSE (o.payload->>'at')::date>=p_from AND (o.payload->>'at')::date<p_until END));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.cms_observation_decide(p_casino uuid,p_report uuid,p_choice text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,true); prior jsonb; item people_private.observations; linked uuid;
BEGIN
 IF NOT coalesce(people_private.aru_incident_flow_enabled(p_casino) AND people_private.report_allowed(p_casino,u,'manager'),false)
 THEN RAISE insufficient_privilege; END IF;
 IF p_choice IS NULL OR p_choice NOT IN ('incident','report_only') THEN RAISE EXCEPTION 'Invalid decision'; END IF;
 prior:=people_private.op_begin(u,p_request,'observation_decision',jsonb_build_array(p_casino,p_report,p_choice));
 IF prior IS NOT NULL THEN RETURN prior; END IF;
 SELECT * INTO item FROM people_private.observations WHERE id=p_report AND casino_id=p_casino FOR UPDATE;
 IF NOT FOUND OR item.author=u OR item.decision IS NOT NULL THEN RAISE EXCEPTION 'Report unavailable or already reviewed'; END IF;
 IF p_choice='incident' THEN
   linked:=(public.cms_report_submit(p_casino,item.payload,gen_random_uuid())->>'id')::uuid;
 END IF;
 UPDATE people_private.observations SET reviewer=u,reviewed_at=people_private.clock_now(),decision=p_choice,incident_id=linked WHERE id=p_report;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('id',p_report,'incident',linked));
END $$;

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
    AND NOT coalesce(CASE WHEN people_private.aru_incident_flow_enabled(p_casino) THEN people_private.report_allowed(p_casino,u,'manager') ELSE people_private.role_is(u,ARRAY['surveillance','super_admin']) END,false)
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
CREATE OR REPLACE FUNCTION people_private.guard_aru_incident_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF TG_TABLE_NAME='cctv_reports' THEN
  IF people_private.aru_incident_flow_enabled(NEW.casino_id)
     AND NOT coalesce(people_private.report_allowed(NEW.casino_id,actor,'manager'),false)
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
 'incident_ids',coalesce((SELECT jsonb_agg(incident_id ORDER BY created_at,id) FROM people_private.cases WHERE matter_id=m.id),'[]'::jsonb),
 'referred',EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m.id)) ORDER BY m.created_at)
 FROM people_private.matters m WHERE m.casino_id=p_casino AND (m.manager_id=u OR m.hr_id=u OR people_private.role_is(u,ARRAY['hr','super_admin'])
 OR (NOT people_private.aru_incident_flow_enabled(p_casino) AND people_private.hr_operator(u))
 OR EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m.id AND chair_id=u))),'[]'::jsonb);
END $function$
;
--> statement-breakpoint
CREATE FUNCTION public.cms_case_direct(p_casino uuid,p_employee uuid,p_manager uuid,p_hr uuid,p_facts text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.authorize(p_casino,'cases'); prior jsonb; subject jsonb; item people_private.matters;
BEGIN
 IF NOT coalesce((people_private.role_is(u,ARRAY['super_admin']) OR
   ((people_private.role_is(u,ARRAY['manager']) AND u=p_manager OR people_private.role_is(u,ARRAY['hr']) AND u=p_hr)
    AND EXISTS(SELECT FROM public.effective_module_perms(u) WHERE module_key='disciplinary_cases' AND can_view AND can_write AND day_horizon::text='all'))),false)
 THEN RAISE insufficient_privilege; END IF;
 prior:=people_private.op_begin(u,p_request,'direct_case',jsonb_build_array(p_casino,p_employee,p_manager,p_hr,p_facts));
 IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF coalesce(length(btrim(p_facts)),0) NOT BETWEEN 1 AND 4000 OR p_manager=p_hr OR
  NOT EXISTS(SELECT FROM public.profiles WHERE user_id=p_manager AND disabled_at IS NULL AND people_private.local_scope(p_manager,p_casino)
      AND people_private.role_is(p_manager,ARRAY['manager','super_admin'])) OR
  NOT EXISTS(SELECT FROM public.profiles WHERE user_id=p_hr AND disabled_at IS NULL AND people_private.local_scope(p_hr,p_casino)
      AND people_private.role_is(p_hr,ARRAY['hr','super_admin'])) THEN RAISE EXCEPTION 'Enter facts and choose separate local Manager and HR'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('people-subject:'||p_casino::text||p_employee::text,0));
 SELECT jsonb_build_object('employee_id',e.id,'full_name',e.full_name,'department',e.department,'position',e.position) INTO subject
 FROM public.employees e WHERE e.id=p_employee AND e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active' FOR SHARE;
 IF subject IS NULL THEN RAISE EXCEPTION 'Select an active employee at this site'; END IF;
 IF EXISTS(SELECT FROM people_private.matters m WHERE m.casino_id=p_casino AND m.employee_id=p_employee
   AND (m.state NOT IN ('closed','cancelled') OR EXISTS(SELECT FROM people_private.matter_referrals WHERE matter_id=m.id)))
 THEN RAISE EXCEPTION 'Existing or referred case. Review it with HR first.'; END IF;
 INSERT INTO people_private.matters(casino_id,employee_id,manager_id,hr_id,subject_snapshot,created_by)
 VALUES(p_casino,p_employee,p_manager,p_hr,subject,u) RETURNING * INTO item;
 INSERT INTO people_private.case_numbers(matter_id) VALUES(item.id) ON CONFLICT(matter_id) DO NOTHING;
 INSERT INTO people_private.workflow_events(matter_id,kind,actor_id,data,after_projection,version,request_id)
 VALUES(item.id,'case_opened',u,jsonb_build_object('facts',btrim(p_facts)),to_jsonb(item),item.version,p_request);
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('matter_id',item.id));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_case_direct(uuid,uuid,uuid,uuid,text,uuid),public.cms_observation_submit(uuid,jsonb,uuid),public.cms_observations(uuid,boolean,date,date,uuid),public.cms_observation_decide(uuid,uuid,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_case_direct(uuid,uuid,uuid,uuid,text,uuid),public.cms_observation_submit(uuid,jsonb,uuid),public.cms_observations(uuid,boolean,date,date,uuid),public.cms_observation_decide(uuid,uuid,text,uuid) TO authenticated;
--> statement-breakpoint
ALTER TABLE people_private.report_tasks
 DROP CONSTRAINT report_tasks_stage_check,
 ADD CONSTRAINT report_tasks_stage_check CHECK(stage IN ('Manager','HR','Case','Suspension','Next Action')
 OR (stage='Closed' AND action IS NOT DISTINCT FROM 'No Action' AND matter_id IS NULL));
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
  IF t.matter_id IS NULL AND t.action='No Action' AND people_private.aru_incident_flow_enabled(p_casino) THEN
   t.stage:='Closed'; t.due_at:=NULL;
  ELSE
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
  END IF;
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_incident_lane(p_casino uuid,p_lane text,p_from date,p_until date,p_pending_only boolean DEFAULT false)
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
          AND i.incident_date>=p_from AND i.incident_date<p_until))
      AND (p_lane='cctv' OR progress.items IS NOT NULL)
  ),'[]'::jsonb)));
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_report_board(p_casino uuid,p_box text DEFAULT 'options',p_page int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); hr boolean:=people_private.report_allowed(p_casino,u,'hr');
 mgr boolean:=people_private.report_allowed(p_casino,u,'manager'); stamp timestamptz:=people_private.clock_now();
 edition text; payload jsonb; shared boolean;
BEGIN
 IF NOT (hr OR mgr OR people_private.report_allowed(p_casino,u,'view')) THEN
  IF p_box='options' AND EXISTS(SELECT FROM people_private.report_rules WHERE casino_id=p_casino AND shared_city AND enabled)
   AND people_private.local_scope(u,p_casino) AND people_private.role_is(u,ARRAY['manager','surveillance','super_admin'])
  THEN RAISE insufficient_privilege; END IF;
  RETURN NULL;
 END IF;
 SELECT shared_city INTO STRICT shared FROM people_private.report_rules WHERE casino_id=p_casino AND enabled;
 IF shared AND people_private.city_incident_scope(p_casino,u) IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF p_box='options' THEN
  SELECT catalog INTO edition FROM people_private.report_rules WHERE casino_id=p_casino;
  RETURN jsonb_build_object('shared',shared,'hr',hr,'manager',mgr,'catalog',edition,'codes',coalesce((SELECT jsonb_agg(
   jsonb_build_object('code',code,'label',label,'explanation',explanation) ORDER BY code)
   FROM people_private.report_codes WHERE version=edition),'[]'));
 END IF;
 IF p_box IS NULL OR p_box NOT IN ('hr','manager','photos') OR (p_box='hr' AND NOT hr) OR (p_box='manager' AND NOT mgr)
 OR p_page IS NULL OR p_page<0 THEN RAISE insufficient_privilege; END IF;
 IF p_box='photos' THEN
  RETURN jsonb_build_object('rows',coalesce((SELECT jsonb_agg(q) FROM (
   SELECT e.incident_id AS id,e.incident_id AS incident,r.label AS label,i.incident_date+i.incident_time AS at,true AS photo
   FROM people_private.report_evidence e JOIN people_private.cctv_reports r USING(casino_id,incident_id)
   JOIN public.incidents i ON i.id=e.incident_id AND i.casino_id=e.casino_id WHERE e.casino_id=p_casino
   ORDER BY r.recorded_at DESC,e.incident_id LIMIT 50 OFFSET 50*p_page) q),'[]'));
 END IF;
 WITH jobs AS (
  SELECT t.*,m.state,m.hr_id,m.manager_id AS case_manager,EXISTS(SELECT FROM people_private.matter_referrals h WHERE h.matter_id=t.matter_id) AS hold,
   (m.state IN ('closed','cancelled')) IS TRUE OR t.stage='Closed' AS finished,
   (t.stage='Next Action' AND t.release_at>stamp) AS waiting
  FROM people_private.report_tasks t LEFT JOIN people_private.matters m ON m.id=t.matter_id
  WHERE t.casino_id=p_casino AND (t.release_at<=stamp OR (p_box='hr' AND t.stage='Next Action'))
  AND (p_box='hr' OR t.manager_id=u OR (shared AND t.stage IN ('Manager','Next Action')))
  ORDER BY finished, CASE WHEN p_box='manager' THEN t.stage IN ('Manager','Next Action') ELSE t.stage IN ('HR','Suspension') END DESC,
    t.due_at,t.id LIMIT 50 OFFSET 50*p_page)
 SELECT jsonb_agg(jsonb_build_object('id',j.id,'version',j.version,'incident',j.incident_id,'employee',j.employee_id,
  'name',coalesce(e.full_name,'Former staff'),'label',r.label,'facts',i.incident,'at',i.incident_date+i.incident_time,
  'photo',f.incident_id IS NOT NULL,'stage',j.stage,'waiting',j.waiting,'release',j.release_at,'boundary',j.boundary,
  'shared',shared,'reportedManager',i.manager,'owner',a.display_name,'mine',j.manager_id IS NOT DISTINCT FROM u,'manager',j.manager_id,
  'unassigned',NOT shared AND NOT people_private.report_allowed(p_casino,j.manager_id,'manager'),
  'action',j.action,'state',j.state,'matter',CASE WHEN p_box='hr' OR NOT shared OR j.case_manager=u THEN j.matter_id END,'hold',j.hold,'finished',j.finished,'controller',j.hr_id=u,
  'due',j.due_at,'late',j.due_at IS NOT NULL AND NOT j.finished AND NOT j.hold AND j.stage<>'Case' AND j.due_at<=stamp,
  'catalog',j.catalog,'code',j.code,'explanation',k.explanation,
  'files',CASE WHEN p_box='hr' AND j.stage='Suspension' AND j.hr_id=u THEN (SELECT jsonb_agg(jsonb_build_object('id',id,'name',filename))
   FROM people_private.files WHERE matter_id=j.matter_id AND category='incident_evidence') END,
  'history',CASE WHEN shared AND p_box='manager' AND (j.manager_id IS DISTINCT FROM u OR (j.matter_id IS NOT NULL AND j.case_manager IS DISTINCT FROM u)) THEN '[]'::jsonb ELSE (SELECT jsonb_agg(jsonb_build_object('event',v.event,'at',v.recorded_at,'by',actor.display_name,'data',v.data)
   ORDER BY v.version) FROM people_private.report_events v LEFT JOIN public.profiles actor ON actor.user_id=v.actor WHERE v.task=j.id) END
 ) ORDER BY j.finished, CASE WHEN p_box='manager' THEN j.stage IN ('Manager','Next Action') ELSE j.stage IN ('HR','Suspension') END DESC,j.due_at,j.id)
 INTO payload FROM jobs j JOIN people_private.cctv_reports r USING(incident_id,casino_id)
 JOIN public.incidents i ON i.id=j.incident_id AND i.casino_id=p_casino
 LEFT JOIN public.employees e ON e.id=j.employee_id AND e.casino_id=p_casino
 LEFT JOIN people_private.report_codes k ON k.version=j.catalog AND k.code=j.code
 LEFT JOIN people_private.report_evidence f ON f.incident_id=j.incident_id AND f.casino_id=p_casino
 LEFT JOIN public.profiles a ON a.user_id=j.manager_id;
 RETURN jsonb_build_object('rows',coalesce(payload,'[]'),'managers',CASE WHEN p_box='hr' AND NOT shared THEN
 (SELECT jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.display_name) ORDER BY p.display_name)
 FROM public.profiles p WHERE p.user_id<>u AND people_private.role_is(p.user_id,ARRAY['manager'])
 AND people_private.report_allowed(p_casino,p.user_id,'manager')) END);
END $$;
