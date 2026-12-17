-- Additive, off on every site. No historical backfill or scheduler credentials.
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS people_private.report_catalog (
 version text PRIMARY KEY CHECK (btrim(version)<>''), source text NOT NULL CHECK(btrim(source)<>''),
 registered_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS people_private.report_codes (
 version text REFERENCES people_private.report_catalog, code text CHECK(btrim(code)<>''),
 label text NOT NULL CHECK(btrim(label)<>''), explanation text NOT NULL CHECK(btrim(explanation)<>''),
 PRIMARY KEY(version,code)
);
CREATE TABLE IF NOT EXISTS people_private.report_rules (
 casino_id uuid PRIMARY KEY REFERENCES public.casinos, enabled boolean NOT NULL DEFAULT false,
 manager_window interval NOT NULL CHECK(manager_window>interval '0'),
 hr_window interval NOT NULL CHECK(hr_window>interval '0'),
 catalog text REFERENCES people_private.report_catalog,
 require_suspension_file boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS people_private.report_rota_users (
 casino_id uuid REFERENCES public.casinos, person_id uuid REFERENCES public.management_people,
 manager_id uuid NOT NULL REFERENCES auth.users, PRIMARY KEY(casino_id,person_id), UNIQUE(casino_id,manager_id)
);
CREATE TABLE IF NOT EXISTS people_private.report_evidence (
 incident_id uuid PRIMARY KEY REFERENCES people_private.cctv_reports, casino_id uuid NOT NULL REFERENCES public.casinos,
 jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 8 AND 1500000 AND substring(jpeg,1,3)=decode('ffd8ff','hex')
 AND substring(jpeg,octet_length(jpeg)-1,2)=decode('ffd9','hex'))
);
CREATE TABLE IF NOT EXISTS people_private.report_reads (
 incident_id uuid NOT NULL REFERENCES people_private.report_evidence, viewer uuid NOT NULL REFERENCES auth.users,
 viewed_at timestamptz NOT NULL DEFAULT people_private.clock_now()
);
CREATE TABLE IF NOT EXISTS people_private.report_tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL REFERENCES public.casinos,
 incident_id uuid NOT NULL, employee_id uuid NOT NULL, UNIQUE(incident_id,employee_id),
 FOREIGN KEY(incident_id,employee_id) REFERENCES people_private.cctv_participants,
 manager_id uuid REFERENCES auth.users, release_at timestamptz NOT NULL, due_at timestamptz NOT NULL,
 boundary text NOT NULL, stage text NOT NULL DEFAULT 'Manager' CHECK(stage IN ('Manager','HR','Case','Suspension','Next Action')),
 action text CHECK(action IN ('Verbal Warning','Request Written Explanation','Written Warning (Notification)','Schedule Hearing','Suspend')),
 version int NOT NULL DEFAULT 1, catalog text, code text, FOREIGN KEY(catalog,code) REFERENCES people_private.report_codes,
 matter_id uuid UNIQUE REFERENCES people_private.matters, link_request uuid
);
CREATE INDEX IF NOT EXISTS report_due ON people_private.report_tasks(casino_id,release_at,manager_id);
CREATE TABLE IF NOT EXISTS people_private.report_events (
 task uuid REFERENCES people_private.report_tasks, version int, actor uuid NOT NULL REFERENCES auth.users,
 recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(), event text NOT NULL, data jsonb NOT NULL,
 PRIMARY KEY(task,version)
);
DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['report_catalog','report_codes','report_rules','report_rota_users','report_tasks','report_evidence','report_reads','report_events'] LOOP
  EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON people_private.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $$;

-- Only an operator with database migration rights can register a reviewed edition.
CREATE OR REPLACE FUNCTION people_private.register_report_matrix(v text,src text,rows_json jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF coalesce(jsonb_array_length(rows_json),0)=0 THEN RAISE EXCEPTION 'Empty edition'; END IF;
 INSERT INTO people_private.report_catalog(version,source) VALUES(v,src);
 INSERT INTO people_private.report_codes SELECT v,btrim(code),btrim(label),btrim(explanation)
 FROM jsonb_to_recordset(rows_json) x(code text,label text,explanation text);
END $$;

CREATE OR REPLACE FUNCTION people_private.report_allowed(c uuid,u uuid,mode text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.local_scope(u,c)
 AND EXISTS(SELECT FROM people_private.report_rules r JOIN people_private.cctv_sites s USING(casino_id)
 JOIN people_private.flags f USING(casino_id) WHERE casino_id=c AND r.enabled AND s.enabled AND f.disciplinary_cases)
 AND (people_private.role_is(u,ARRAY['super_admin']) OR (
 people_private.role_is(u,CASE mode WHEN 'hr' THEN ARRAY['hr'] WHEN 'manager' THEN ARRAY['manager']
 WHEN 'view' THEN ARRAY['pit','shift_manager','manager','surveillance','boss','general_manager'] ELSE ARRAY[]::text[] END)
 AND (mode<>'hr' OR EXISTS(SELECT FROM public.effective_module_perms(u) h WHERE h.module_key='incidents'
  AND h.can_view AND h.day_horizon::text='all'))
 AND EXISTS(SELECT FROM public.effective_module_perms(u) m WHERE m.module_key=CASE WHEN mode='hr' THEN 'disciplinary_cases' ELSE 'incidents' END
 AND m.can_view AND (mode='view' OR m.can_write) AND m.day_horizon::text='all')))
$$;

-- Same latest-start rule as use-duty-managers. Missing mapping, absence or tie never guesses a user.
CREATE OR REPLACE FUNCTION people_private.report_duty(c uuid,t timestamp) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH slots AS (
 SELECT DISTINCT p.id, m.manager_id, r.date+k.start_time AS starts
 FROM public.management_rota r JOIN public.management_slots s ON s.id=r.slot_id
 JOIN public.management_people p ON p.id=s.person_id
 JOIN public.shift_codes k ON k.casino_id=c AND k.department='management' AND k.unit IS NULL AND k.code=r.shift AND k.is_working
 LEFT JOIN people_private.report_rota_users m ON m.casino_id=c AND m.person_id=p.id
 WHERE r.date BETWEEN t::date-1 AND t::date AND s.block='casino' AND s.casino_id=c AND p.kind='manager' AND p.is_active
 AND t>=r.date+k.start_time AND t<r.date+k.end_time+CASE WHEN k.end_time<=k.start_time THEN interval '1 day' ELSE interval '0' END
 AND NOT EXISTS(SELECT FROM public.management_attendance a WHERE a.slot_id=s.id AND a.date=r.date AND a.value IN ('A','S','L')))
 SELECT CASE WHEN count(*)=1 THEN (array_agg(manager_id))[1] END FROM slots
 WHERE starts=(SELECT max(starts) FROM slots)
$$;

-- Persist delivery once on intake. The database clock releases it even if no browser is open.
CREATE OR REPLACE FUNCTION people_private.route_report() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c uuid:=NEW.casino_id; t timestamp; cut timestamptz; who uuid; basis text; job uuid; rules people_private.report_rules;
BEGIN
 IF NEW.incident_id IS NULL THEN RETURN NEW; END IF;
 IF EXISTS(SELECT FROM people_private.report_tasks WHERE incident_id=NEW.incident_id AND employee_id=NEW.employee_id) THEN
  RAISE EXCEPTION 'Use the report inbox';
 END IF;
 SELECT * INTO rules FROM people_private.report_rules WHERE casino_id=c AND enabled;
 IF NOT FOUND OR NEW.action NOT IN ('Logged','To review') OR EXISTS(SELECT FROM people_private.cctv_log WHERE incident_id=NEW.incident_id AND employee_id=NEW.employee_id) THEN RETURN NEW; END IF;
 SELECT i.incident_date+i.incident_time INTO STRICT t FROM public.incidents i
 WHERE i.id=NEW.incident_id AND i.casino_id=c AND i.photo_url IS NULL;
 who:=people_private.report_duty(c,t);
 IF NOT people_private.report_allowed(c,who,'manager') THEN who:=NULL; END IF;
 SELECT p.ends_at INTO cut FROM people_private.cctv_participants a
 CROSS JOIN LATERAL (VALUES(t::date),(t::date-1)) d(day)
 CROSS JOIN LATERAL people_private.plans(c,d.day) p
 WHERE a.incident_id=NEW.incident_id AND a.employee_id=NEW.employee_id AND a.casino_id=c
 AND p.employee_id=a.employee_id AND p.plan_key=a.plan_key AND p.starts_at<=t AT TIME ZONE 'Africa/Dar_es_Salaam'
 AND p.ends_at>t AT TIME ZONE 'Africa/Dar_es_Salaam';
 basis:='Staff rota';
 IF cut IS NULL THEN
  SELECT (r.date+1+time '06:00') AT TIME ZONE 'Africa/Dar_es_Salaam' INTO cut
  FROM public.management_rota r JOIN public.management_slots s ON s.id=r.slot_id
  WHERE s.block='cctv' AND r.city_casino_id=c AND r.date BETWEEN t::date-1 AND t::date
  AND t>=r.date+time '18:00' AND t<r.date+1+time '06:00'
  AND NOT EXISTS(SELECT FROM public.management_attendance a WHERE a.slot_id=s.id AND a.date=r.date AND a.value IN ('A','S','L'));
  basis:='CCTV rota';
 END IF;
 IF cut IS NULL THEN
  cut:=((t-interval '11 hours')::date+1+time '11:00') AT TIME ZONE 'Africa/Dar_es_Salaam';
  basis:='Operating day';
 END IF;
 INSERT INTO people_private.report_tasks(casino_id,incident_id,employee_id,manager_id,release_at,due_at,boundary)
 VALUES(c,NEW.incident_id,NEW.employee_id,who,cut,cut+rules.manager_window,basis) RETURNING id INTO job;
 INSERT INTO people_private.report_events(task,version,actor,event,data)
 VALUES(job,1,NEW.actor,'Submitted',jsonb_build_object('owner',who,'boundary',basis,'release',cut,'due',cut+rules.manager_window));
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER route_report BEFORE INSERT ON people_private.cctv_log
 FOR EACH ROW EXECUTE FUNCTION people_private.route_report();

CREATE OR REPLACE FUNCTION public.cms_report_submit(p_casino uuid,p_data jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(p_casino,true); replay jsonb; result jsonb; rid uuid;
 edition text; selected text:=nullif(p_data->>'code',''); photo text:=nullif(p_data->>'image','');
BEGIN
 replay:=people_private.op_begin(u,p_request,'report',jsonb_build_array(p_casino,p_data));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 SELECT catalog INTO edition FROM people_private.report_rules WHERE casino_id=p_casino AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Inbox disabled'; END IF;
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

CREATE OR REPLACE FUNCTION people_private.cctv_guard_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE source people_private.cctv_reports; u uuid; prior text;
BEGIN
 SELECT * INTO source FROM people_private.cctv_reports WHERE casino_id=NEW.casino_id AND incident_id=NEW.incident_id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF EXISTS(SELECT FROM people_private.report_tasks t WHERE t.incident_id=NEW.incident_id AND t.employee_id=NEW.employee_id) THEN
  IF NOT EXISTS(SELECT FROM people_private.report_tasks t WHERE t.incident_id=NEW.incident_id AND t.employee_id=NEW.employee_id
   AND t.casino_id=NEW.casino_id AND t.link_request=NEW.request_id AND t.stage='HR' AND t.manager_id=NEW.manager_id
   AND NEW.hr_id=auth.uid() AND NEW.manager_id<>NEW.hr_id AND people_private.report_allowed(t.casino_id,auth.uid(),'hr'))
   THEN RAISE EXCEPTION 'Use the HR Inbox'; END IF;
  RETURN NEW;
 END IF;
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
 IF NOT FOUND OR (NOT hr AND t.manager_id IS DISTINCT FROM u) THEN RAISE insufficient_privilege; END IF;
 IF t.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Changed by another reviewer. Refresh the inbox'; END IF;
 IF reason IS NULL OR length(reason)>2000 THEN RAISE EXCEPTION 'Record the grounds'; END IF;
 IF t.matter_id IS NOT NULL THEN
  PERFORM 1 FROM people_private.matters WHERE id=t.matter_id AND state NOT IN ('cancelled','closed') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matter already complete'; END IF;
  PERFORM people_private.matter_authorize(t.matter_id,true);
  IF p_step='Review' AND NOT EXISTS(SELECT FROM people_private.matters WHERE id=t.matter_id AND hr_id=u) THEN RAISE insufficient_privilege; END IF;
 END IF;
 notes:=jsonb_build_object('reason',reason);
 CASE p_step
 WHEN 'Assign' THEN
  IF NOT hr OR t.stage NOT IN ('Manager','Next Action','HR') OR t.matter_id IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  t.manager_id:=(p_data->>'manager')::uuid;
  IF t.manager_id IS NULL OR u=t.manager_id OR NOT people_private.report_allowed(p_casino,t.manager_id,'manager') THEN RAISE insufficient_privilege; END IF;
  -- Keep the original clock on reassignment.
 WHEN 'Make Action' THEN
  IF t.manager_id IS DISTINCT FROM u OR NOT people_private.report_allowed(p_casino,u,'manager')
    OR t.stage NOT IN ('Manager','Next Action') THEN RAISE insufficient_privilege; END IF;
  t.action:=p_data->>'action';
  IF t.action IS NULL THEN RAISE EXCEPTION 'Choose one action'; END IF;
  IF t.action='Verbal Warning' THEN
   start_time:=(p_data->>'spoken')::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
   IF start_time IS NULL OR NOT isfinite(start_time) OR start_time>stamp OR start_time<
    (SELECT (incident_date+incident_time) AT TIME ZONE 'Africa/Dar_es_Salaam' FROM public.incidents WHERE id=t.incident_id)
    THEN RAISE EXCEPTION 'Record the actual conversation time'; END IF;
   notes:=notes||jsonb_build_object('spoken',start_time);
  END IF;
  t.stage:='HR'; t.due_at:=stamp+rules.hr_window;
 WHEN 'Review' THEN
  IF NOT hr OR u=t.manager_id OR t.stage<>'HR' THEN RAISE insufficient_privilege; END IF;
  IF NOT people_private.report_allowed(p_casino,t.manager_id,'manager') THEN RAISE EXCEPTION 'Assign an active manager'; END IF;
  IF t.matter_id IS NULL THEN
   t.link_request:=gen_random_uuid();
   UPDATE people_private.report_tasks SET link_request=t.link_request WHERE id=t.id;
   result:=public.cms_case_open_v2(p_casino,t.incident_id,t.employee_id,t.manager_id,u,t.link_request,NULL,nullif(trim(p_data->>'unrelated'),''));
   t.matter_id:=(result->>'matter_id')::uuid;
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
  t.stage:='Next Action'; t.release_at:=stop_time; t.due_at:=stop_time+rules.manager_window;
 ELSE RAISE EXCEPTION 'Unknown action';
 END CASE;
 UPDATE people_private.report_tasks SET stage=t.stage,manager_id=t.manager_id,release_at=t.release_at,
  due_at=t.due_at,action=t.action,matter_id=t.matter_id,version=version+1,link_request=NULL WHERE id=t.id;
 INSERT INTO people_private.report_events(task,version,actor,event,data)
 VALUES(t.id,t.version+1,u,p_step,notes||jsonb_build_object('action',t.action,'owner',t.manager_id,'matter',t.matter_id,'due',t.due_at));
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('version',t.version+1,'matter',t.matter_id));
END $$;

CREATE OR REPLACE FUNCTION public.cms_report_context(p_casino uuid,p_matter uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.matter_authorize(p_matter,false);
BEGIN
 IF NOT (people_private.report_allowed(p_casino,u,'hr') OR people_private.report_allowed(p_casino,u,'manager'))
 THEN RETURN NULL; END IF;
 RETURN (SELECT jsonb_build_object('id',t.incident_id,'action',t.action,'reason',v.data->>'reason','at',v.recorded_at,
  'by',p.display_name,'code',t.code,'catalog',t.catalog,'explanation',k.explanation,'photo',f.incident_id IS NOT NULL)
 FROM people_private.report_tasks t JOIN LATERAL
  (SELECT * FROM people_private.report_events e WHERE e.task=t.id AND e.event='Make Action' ORDER BY version DESC LIMIT 1) v ON true
 LEFT JOIN public.profiles p ON p.user_id=v.actor
 LEFT JOIN people_private.report_codes k ON k.version=t.catalog AND k.code=t.code
 LEFT JOIN people_private.report_evidence f ON f.incident_id=t.incident_id AND f.casino_id=t.casino_id
 WHERE t.casino_id=p_casino AND t.matter_id=p_matter AND (t.manager_id=u OR people_private.report_allowed(p_casino,u,'hr')));
END $$;

CREATE OR REPLACE FUNCTION public.cms_report_photo(p_casino uuid,p_incident uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); data text;
BEGIN
 IF NOT (people_private.report_allowed(p_casino,u,'view') OR people_private.report_allowed(p_casino,u,'hr'))
 THEN RAISE insufficient_privilege; END IF;
 SELECT encode(e.jpeg,'base64') INTO data FROM people_private.report_evidence e
 JOIN people_private.cctv_reports r USING(casino_id,incident_id) WHERE e.casino_id=p_casino AND e.incident_id=p_incident;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO people_private.report_reads(incident_id,viewer) VALUES(p_incident,u);
 RETURN data;
END $$;

CREATE OR REPLACE FUNCTION public.cms_report_board(p_casino uuid,p_box text DEFAULT 'options',p_page int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); hr boolean:=people_private.report_allowed(p_casino,u,'hr');
 mgr boolean:=people_private.report_allowed(p_casino,u,'manager'); stamp timestamptz:=people_private.clock_now();
 edition text; payload jsonb;
BEGIN
 IF NOT (hr OR mgr OR people_private.report_allowed(p_casino,u,'view')) THEN RETURN NULL; END IF;
 IF p_box='options' THEN
  SELECT catalog INTO edition FROM people_private.report_rules WHERE casino_id=p_casino;
  RETURN jsonb_build_object('hr',hr,'manager',mgr,'catalog',edition,'codes',coalesce((SELECT jsonb_agg(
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
  SELECT t.*,m.state,m.hr_id,EXISTS(SELECT FROM people_private.matter_referrals h WHERE h.matter_id=t.matter_id) AS hold,
   (m.state IN ('closed','cancelled')) IS TRUE AS finished,
   (t.stage='Next Action' AND t.release_at>stamp) AS waiting
  FROM people_private.report_tasks t LEFT JOIN people_private.matters m ON m.id=t.matter_id
  WHERE t.casino_id=p_casino AND (t.release_at<=stamp OR (p_box='hr' AND t.stage='Next Action'))
  AND (p_box='hr' OR t.manager_id=u)
  ORDER BY finished, CASE WHEN p_box='manager' THEN t.stage IN ('Manager','Next Action') ELSE t.stage IN ('HR','Suspension') END DESC,
    t.due_at,t.id LIMIT 50 OFFSET 50*p_page)
 SELECT jsonb_agg(jsonb_build_object('id',j.id,'version',j.version,'incident',j.incident_id,'employee',j.employee_id,
  'name',coalesce(e.full_name,'Former staff'),'label',r.label,'facts',i.incident,'at',i.incident_date+i.incident_time,
  'photo',f.incident_id IS NOT NULL,'stage',j.stage,'waiting',j.waiting,'release',j.release_at,'boundary',j.boundary,
  'owner',a.display_name,'mine',j.manager_id IS NOT DISTINCT FROM u,'manager',j.manager_id,
  'unassigned',NOT people_private.report_allowed(p_casino,j.manager_id,'manager'),
  'action',j.action,'state',j.state,'matter',j.matter_id,'hold',j.hold,'finished',j.finished,'controller',j.hr_id=u,
  'due',j.due_at,'late',NOT j.finished AND NOT j.hold AND j.stage<>'Case' AND j.due_at<stamp,
  'catalog',j.catalog,'code',j.code,'explanation',k.explanation,
  'files',CASE WHEN p_box='hr' AND j.stage='Suspension' AND j.hr_id=u THEN (SELECT jsonb_agg(jsonb_build_object('id',id,'name',filename))
   FROM people_private.files WHERE matter_id=j.matter_id AND category='incident_evidence') END,
  'history',(SELECT jsonb_agg(jsonb_build_object('event',v.event,'at',v.recorded_at,'by',actor.display_name,'data',v.data)
   ORDER BY v.version) FROM people_private.report_events v LEFT JOIN public.profiles actor ON actor.user_id=v.actor WHERE v.task=j.id)
 ) ORDER BY j.finished, CASE WHEN p_box='manager' THEN j.stage IN ('Manager','Next Action') ELSE j.stage IN ('HR','Suspension') END DESC,j.due_at,j.id)
 INTO payload FROM jobs j JOIN people_private.cctv_reports r USING(incident_id,casino_id)
 JOIN public.incidents i ON i.id=j.incident_id AND i.casino_id=p_casino
 LEFT JOIN public.employees e ON e.id=j.employee_id AND e.casino_id=p_casino
 LEFT JOIN people_private.report_codes k ON k.version=j.catalog AND k.code=j.code
 LEFT JOIN people_private.report_evidence f ON f.incident_id=j.incident_id AND f.casino_id=p_casino
 LEFT JOIN public.profiles a ON a.user_id=j.manager_id;
 RETURN jsonb_build_object('rows',coalesce(payload,'[]'),'managers',CASE WHEN p_box='hr' THEN
 (SELECT jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.display_name) ORDER BY p.display_name)
 FROM public.profiles p WHERE p.user_id<>u AND people_private.role_is(p.user_id,ARRAY['manager'])
 AND people_private.report_allowed(p_casino,p.user_id,'manager')) END);
END $$;

REVOKE ALL ON FUNCTION people_private.register_report_matrix(text,text,jsonb),people_private.report_allowed(uuid,uuid,text),
 people_private.report_duty(uuid,timestamp),people_private.route_report(),people_private.cctv_guard_link() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.cms_report_submit(uuid,jsonb,uuid),public.cms_report_step(uuid,uuid,int,text,jsonb,uuid),
 public.cms_report_board(uuid,text,int),public.cms_report_context(uuid,uuid),public.cms_report_photo(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_report_submit(uuid,jsonb,uuid),public.cms_report_step(uuid,uuid,int,text,jsonb,uuid),
 public.cms_report_board(uuid,text,int),public.cms_report_context(uuid,uuid),public.cms_report_photo(uuid,uuid) TO authenticated;

-- Preserve legacy review states and leave routed actions to the inbox.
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
 AND (i.incident_date+i.incident_time)>=p_from::timestamp+CASE WHEN p_employee IS NULL THEN interval '11 hours' ELSE interval '0' END
 AND (i.incident_date+i.incident_time)<p_until::timestamp+CASE WHEN p_employee IS NULL THEN interval '11 hours' ELSE interval '0' END),'[]'::jsonb);
END $$;
