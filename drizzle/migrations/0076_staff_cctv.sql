-- Additive. No site is activated and no historical incident is changed.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
CREATE TABLE IF NOT EXISTS people_private.cctv_sites(
 casino_id uuid PRIMARY KEY REFERENCES public.casinos(id), enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS people_private.cctv_types(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL REFERENCES public.casinos(id),
 area text NOT NULL CHECK(area IN ('game','floor','other')), label text NOT NULL CHECK(length(trim(label)) BETWEEN 2 AND 70),
 active boolean NOT NULL DEFAULT true, UNIQUE(casino_id,area,label)
);
CREATE UNIQUE INDEX IF NOT EXISTS cctv_type_label_unique ON people_private.cctv_types(casino_id,area,lower(label));
CREATE TABLE IF NOT EXISTS people_private.cctv_reports(
 incident_id uuid PRIMARY KEY REFERENCES public.incidents(id), casino_id uuid NOT NULL REFERENCES public.casinos(id),
 kind text NOT NULL CHECK(kind IN ('Observation','Incident')), area text NOT NULL,
 type_id uuid NOT NULL REFERENCES people_private.cctv_types(id), label text NOT NULL,
 manager_id uuid REFERENCES auth.users(id), created_by uuid NOT NULL REFERENCES auth.users(id),
 recorded_at timestamptz NOT NULL DEFAULT now(), UNIQUE(casino_id,incident_id)
);
CREATE TABLE IF NOT EXISTS people_private.cctv_participants(
 casino_id uuid NOT NULL,incident_id uuid NOT NULL,employee_id uuid NOT NULL REFERENCES public.employees(id),
 duty text NOT NULL CHECK(duty IN ('Dealer','Inspector','Pit boss','Employee')),shift_code text, plan_key text, department text NOT NULL,
 PRIMARY KEY(incident_id,employee_id), FOREIGN KEY(casino_id,incident_id) REFERENCES people_private.cctv_reports(casino_id,incident_id)
);
CREATE TABLE IF NOT EXISTS people_private.cctv_log(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, casino_id uuid NOT NULL REFERENCES public.casinos(id),
 incident_id uuid,employee_id uuid,type_id uuid REFERENCES people_private.cctv_types(id),
 action text NOT NULL,reason text, actor uuid NOT NULL REFERENCES auth.users(id),at_time timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(incident_id,employee_id) REFERENCES people_private.cctv_participants(incident_id,employee_id)
);
CREATE INDEX IF NOT EXISTS cctv_history ON people_private.cctv_log(casino_id,incident_id,employee_id,seq DESC);
CREATE INDEX IF NOT EXISTS cctv_employee ON people_private.cctv_participants(casino_id,employee_id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['cctv_sites','cctv_types','cctv_reports','cctv_participants','cctv_log'] LOOP
  EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON people_private.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $$;
INSERT INTO people_private.cctv_types(casino_id,area,label)
 SELECT c.id,x.area,x.label FROM public.casinos c CROSS JOIN (VALUES
 ('game','Wrong payout'),('game','Wrong collection'),('game','Incorrect game procedure'),('game','Missed bet'),
 ('game','Chip handling'),('game','Dealer mistake'),('game','Inspector oversight'),('game','Incorrect float'),
 ('game','Table security'),('game','Equipment issue'),('game','Other observation'),
 ('floor','Guest complaint'),('floor','Service delay'),('floor','Leaving assigned area'),('floor','Mobile phone usage'),
 ('floor','Uniform issue'),('floor','Sleeping on duty'),('floor','Unauthorised break'),('floor','Inappropriate behaviour'),
 ('floor','Cash handling'),('floor','Other observation'),
 ('other','Procedure'),('other','Equipment issue'),('other','Cash handling'),('other','Other observation')
 ) x(area,label) WHERE c.code IN ('ARU','DOD','MWZ','MBY') ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.cctv_access(c uuid,editing boolean,profile boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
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
END $$;
REVOKE ALL ON FUNCTION people_private.cctv_access(uuid,boolean,boolean) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
-- Offer roster matches for the real local time, including the previous night's plan.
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
 WHERE can_see_presence AND s.casino_id=p_casino AND v.effective_opened_at<=t AND (s.state<>'ended' OR v.effective_last_event_at>=t) AND last_mark.kind IN ('start','return'))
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
REVOKE ALL ON FUNCTION public.cms_cctv_options(uuid,timestamp) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_cctv_options(uuid,timestamp) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_cctv_write(p_casino uuid,p_action text,p_data jsonb,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,true); replay jsonb; result_id uuid;
 area_key text:=p_data->>'area'; type_row people_private.cctv_types; target people_private.cctv_reports;
 reason_text text:=nullif(trim(p_data->>'reason'),''); emp uuid; participant jsonb; who public.employees;
 mgr uuid; manager_name text; observer_name text; at_local timestamp; at_real timestamptz;
 event_kind text:=p_data->>'kind'; description text:=nullif(trim(p_data->>'description'),'');
 table_label text:=nullif(trim(p_data->>'table'),''); previous text; revision bigint; chosen_shift text;
 dealer text; inspector text; staff_names text; pic text:=nullif(p_data->>'photo','');
BEGIN
 replay:=people_private.op_begin(u,p_request,'cctv_v1',jsonb_build_array(p_casino,p_action,p_data));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 IF p_action IS NULL THEN RAISE EXCEPTION 'Action required'; END IF;
 IF p_action IN ('Add type','Archive','Restore') THEN
  IF NOT people_private.role_is(u,ARRAY['super_admin']) THEN RAISE EXCEPTION 'Super Admin required'; END IF;
  IF p_action='Add type' THEN
   INSERT INTO people_private.cctv_types(casino_id,area,label) VALUES(p_casino,area_key,trim(p_data->>'label')) RETURNING id INTO result_id;
  ELSE
   UPDATE people_private.cctv_types SET active=p_action='Restore' WHERE casino_id=p_casino AND id=(p_data->>'id')::uuid
    AND active IS DISTINCT FROM (p_action='Restore') RETURNING id INTO result_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Refresh the catalogue'; END IF;
  END IF;
  INSERT INTO people_private.cctv_log(casino_id,type_id,action,actor) VALUES(p_casino,result_id,p_action,u);
 ELSIF p_action='Record' THEN
  SELECT * INTO type_row FROM people_private.cctv_types WHERE id=(p_data->>'type')::uuid AND casino_id=p_casino AND area=area_key AND active FOR SHARE;
  IF NOT FOUND OR description IS NULL OR length(description)>4000 OR coalesce(event_kind,'') NOT IN ('Incident','Observation') THEN RAISE EXCEPTION 'Choose a current type and record the facts'; END IF;
  at_local:=(p_data->>'at')::timestamp; at_real:=at_local AT TIME ZONE 'Africa/Dar_es_Salaam';
  IF at_local IS NULL OR NOT isfinite(at_local) OR at_real>people_private.clock_now() THEN RAISE EXCEPTION 'Check the event time in EAT'; END IF;
  IF pic IS NOT NULL AND (pic !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9]+[.]jpg$' OR NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='incident-photos' AND o.name=pic AND o.owner_id=u::text)) THEN RAISE EXCEPTION 'Use the incident photo uploader'; END IF;
  IF table_label IS NOT NULL AND (area_key<>'game' OR NOT EXISTS(SELECT FROM public.gaming_tables WHERE casino_id=p_casino AND name=table_label AND NOT coalesce(is_archived,false))) THEN RAISE EXCEPTION 'Invalid table'; END IF;
  mgr:=nullif(p_data->>'manager','')::uuid;
  IF mgr IS NOT NULL THEN
    SELECT display_name INTO manager_name FROM public.profiles WHERE user_id=mgr AND disabled_at IS NULL AND people_private.local_scope(mgr,p_casino)
    AND people_private.role_is(mgr,ARRAY['manager','super_admin']);
    IF NOT FOUND THEN RAISE EXCEPTION 'Local manager required'; END IF;
  END IF;
  IF (event_kind='Incident' AND mgr IS NULL) OR jsonb_typeof(p_data->'people') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_data->'people') NOT BETWEEN 1 AND 16 THEN RAISE EXCEPTION 'Select participants and assign an incident manager'; END IF;
  SELECT display_name INTO STRICT observer_name FROM public.profiles WHERE user_id=u AND disabled_at IS NULL;
  -- Derive all names from the site's staff records. Never resolve an identity by name.
  FOR participant IN SELECT value FROM jsonb_array_elements(p_data->'people') LOOP
    SELECT * INTO who FROM public.employees WHERE id=(participant->>'id')::uuid AND casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active' FOR SHARE;
    IF NOT FOUND OR (area_key='game' AND who.department<>'Pit') OR (area_key='floor' AND who.department<>'Floor')
      OR (area_key<>'game' AND participant->>'duty'<>'Employee') THEN RAISE EXCEPTION 'Check employee and department'; END IF;
    IF participant->>'duty'='Dealer' THEN dealer:=concat_ws(', ',dealer,who.full_name);
    ELSIF participant->>'duty'='Inspector' THEN inspector:=concat_ws(', ',inspector,who.full_name);
    ELSE staff_names:=concat_ws(', ',staff_names,who.full_name); END IF;
  END LOOP;
  INSERT INTO public.incidents(casino_id,incident_date,incident_time,cctv_observer,manager,department,employees,table_name,
    dealer_name,inspector_name,violation_type,incident,photo_url,created_by)
  VALUES(p_casino,at_local::date,at_local::time,observer_name,manager_name,area_key,staff_names,table_label,
    dealer,inspector,type_row.label,description,pic,u) RETURNING id INTO result_id;
  INSERT INTO people_private.cctv_reports(incident_id,casino_id,kind,area,type_id,label,manager_id,created_by)
   VALUES(result_id,p_casino,event_kind,area_key,type_row.id,type_row.label,mgr,u);
  FOR participant IN SELECT value FROM jsonb_array_elements(p_data->'people') LOOP
    emp:=(participant->>'id')::uuid; chosen_shift:=NULL;
    IF nullif(participant->>'plan','') IS NOT NULL THEN
      SELECT p.shift_code INTO STRICT chosen_shift FROM (VALUES(at_local::date-1),(at_local::date)) d(day)
      CROSS JOIN LATERAL people_private.plans(p_casino,d.day) p WHERE p.employee_id=emp AND p.plan_key=participant->>'plan' AND p.starts_at<=at_real AND p.ends_at>at_real;
    END IF;
    INSERT INTO people_private.cctv_participants(casino_id,incident_id,employee_id,duty,shift_code,plan_key,department)
     SELECT p_casino,result_id,emp,participant->>'duty',chosen_shift,nullif(participant->>'plan',''),e.department FROM public.employees e WHERE e.id=emp AND e.casino_id=p_casino;
    INSERT INTO people_private.cctv_log(casino_id,incident_id,employee_id,action,actor)
     VALUES(p_casino,result_id,emp,CASE WHEN event_kind='Incident' THEN 'To review' ELSE 'Logged' END,u);
  END LOOP;
 ELSE
  result_id:=(p_data->>'id')::uuid; emp:=(p_data->>'employee')::uuid;
  SELECT * INTO target FROM people_private.cctv_reports WHERE incident_id=result_id AND casino_id=p_casino FOR UPDATE;
  IF NOT FOUND OR reason_text IS NULL OR length(reason_text)>2000 THEN RAISE EXCEPTION 'Local report and reason required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('people-subject:'||p_casino::text||emp::text,0));
  SELECT action,seq INTO previous,revision FROM people_private.cctv_log WHERE incident_id=result_id AND employee_id=emp AND casino_id=p_casino ORDER BY seq DESC LIMIT 1;
  IF NOT FOUND OR revision IS DISTINCT FROM (p_data->>'version')::bigint OR EXISTS(SELECT FROM people_private.cases WHERE incident_id=result_id AND employee_id=emp AND casino_id=p_casino)
    THEN RAISE EXCEPTION 'Refresh this review or use the linked case'; END IF;
  IF p_action='Clarified' THEN
    IF target.created_by<>u OR previous<>'Clarification requested' THEN RAISE EXCEPTION 'Report author response required'; END IF;
  ELSIF NOT (people_private.role_is(u,ARRAY['super_admin']) OR (people_private.role_is(u,ARRAY['manager']) AND (target.manager_id=u OR target.manager_id IS NULL)))
     OR previous NOT IN ('Logged','To review','Clarified') OR p_action NOT IN ('No violation','Clarification requested','Coaching') THEN
    RAISE EXCEPTION 'Assigned manager and open review required';
  END IF;
  INSERT INTO people_private.cctv_log(casino_id,incident_id,employee_id,action,reason,actor) VALUES(p_casino,result_id,emp,p_action,reason_text,u);
 END IF;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('id',result_id));
END $$;
REVOKE ALL ON FUNCTION public.cms_cctv_write(uuid,text,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_cctv_write(uuid,text,jsonb,uuid) TO authenticated;
--> statement-breakpoint
-- Group by report ID for statistics, preserve individual outcomes in the review queue.
CREATE OR REPLACE FUNCTION public.cms_cctv_feed(p_casino uuid,p_from date,p_until date,p_employee uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,false,p_employee IS NOT NULL);
 admin boolean:=people_private.role_is(u,ARRAY['super_admin']);
 is_manager boolean:=people_private.role_is(u,ARRAY['manager']);
BEGIN
 IF p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until) OR p_until<=p_from OR p_until>p_from+93 THEN RAISE EXCEPTION 'Choose up to 93 days'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',r.incident_id,'area',r.area,'type',r.label,'kind',r.kind,'at',i.incident_date+i.incident_time,
   'place',i.table_name,'employee',p.employee_id,'name',e.full_name,'duty',p.duty,'department',p.department,'shift',p.shift_code,
   'state',CASE WHEN linked.id IS NOT NULL THEN CASE WHEN admin OR is_manager OR people_private.role_is(u,ARRAY['hr']) THEN 'Case linked' ELSE 'Reviewed' END
    WHEN x.action IN ('No violation','Coaching') AND NOT (admin OR is_manager OR people_private.role_is(u,ARRAY['hr'])) THEN 'Reviewed' ELSE x.action END,'version',x.seq::text,
   'manager',r.manager_id,'managerName',i.manager,'mine',r.manager_id=u,'author',r.created_by=u,
   'canReview',p_employee IS NULL AND (admin OR is_manager AND (r.manager_id=u OR r.manager_id IS NULL)),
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
 LEFT JOIN people_private.cases linked ON linked.casino_id=r.casino_id AND linked.incident_id=p.incident_id AND linked.employee_id=p.employee_id
 WHERE r.casino_id=p_casino AND (p_employee IS NULL OR p.employee_id=p_employee)
 AND (i.incident_date+i.incident_time)>=p_from::timestamp+CASE WHEN p_employee IS NULL THEN interval '11 hours' ELSE interval '0' END
 AND (i.incident_date+i.incident_time)<p_until::timestamp+CASE WHEN p_employee IS NULL THEN interval '11 hours' ELSE interval '0' END),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.cms_cctv_feed(uuid,date,date,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_cctv_feed(uuid,date,date,uuid) TO authenticated;
--> statement-breakpoint
-- Even the legacy journal must respect participant choice and prior reviews
-- for new, structured reports only. Existing case links and old sources are untouched.
CREATE OR REPLACE FUNCTION people_private.cctv_guard_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE source people_private.cctv_reports; u uuid; prior text;
BEGIN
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
REVOKE ALL ON FUNCTION people_private.cctv_guard_link() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER cctv_guard_link BEFORE INSERT ON people_private.cases
 FOR EACH ROW EXECUTE FUNCTION people_private.cctv_guard_link();
