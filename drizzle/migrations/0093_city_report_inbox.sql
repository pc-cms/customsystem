-- Shared city queue. Only explicitly configured locations opt in.
SET LOCAL lock_timeout='3s';

ALTER TABLE people_private.report_rules
 ADD COLUMN IF NOT EXISTS shared_city boolean NOT NULL DEFAULT false,
 ALTER COLUMN manager_window DROP NOT NULL, ALTER COLUMN hr_window DROP NOT NULL;
ALTER TABLE people_private.report_tasks ALTER COLUMN due_at DROP NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='people_private.report_rules'::regclass
   AND conname='report_window_mode') THEN
  ALTER TABLE people_private.report_rules ADD CONSTRAINT report_window_mode CHECK(
    (shared_city AND manager_window IS NULL AND hr_window IS NULL) OR
    (NOT shared_city AND manager_window IS NOT NULL AND hr_window IS NOT NULL));
 END IF;
END $$;

-- Bind legacy evidence to a complete Storage identity. A later unlink, replacement
-- or cross-casino reuse must never silently turn it back into a shared object.
CREATE TABLE IF NOT EXISTS people_private.aru_photo_bindings (
 object_id uuid NOT NULL,
 object_key text NOT NULL,
 casino_id uuid NOT NULL,
 report_id uuid NOT NULL,
 PRIMARY KEY (object_id,report_id,object_key)
);
ALTER TABLE people_private.aru_photo_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.aru_photo_bindings FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION people_private.incident_photo_key(ref text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE
   WHEN ref ~ '^https://[^/?#]+/storage/v1/object/public/incident-photos/[^?#%]+$'
     THEN substring(ref FROM '^https://[^/?#]+/storage/v1/object/public/incident-photos/(.+)$')
   WHEN ref !~ '(^/|://|[?#%]|(^|/)[.]{1,2}(/|$)|//)' THEN nullif(ref,'')
 END
$$;
REVOKE ALL ON FUNCTION people_private.incident_photo_key(text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION people_private.remember_aru_photo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.photo_url IS NULL OR NOT EXISTS (SELECT FROM public.casinos WHERE id=NEW.casino_id AND code='ARU')
 THEN RETURN NEW; END IF;
 INSERT INTO people_private.aru_photo_bindings
 SELECT o.id,o.name,NEW.casino_id,NEW.id FROM storage.objects o
 WHERE o.bucket_id='incident-photos' AND o.name=people_private.incident_photo_key(NEW.photo_url)
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION people_private.remember_aru_photo() FROM PUBLIC,anon,authenticated;
-- The journal uploads before saving a source. Preserve the original uploader's
-- preview only for an object created after the most recent activation.
-- Never allow a pre-existing orphan to acquire a new attribution on replay.
CREATE TABLE IF NOT EXISTS people_private.aru_photo_cutover (
 singleton boolean PRIMARY KEY CHECK (singleton),
 installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 active boolean NOT NULL DEFAULT false
);
ALTER TABLE people_private.aru_photo_cutover ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.aru_photo_cutover FROM PUBLIC,anon,authenticated;


-- Keep all existing Storage policies, including the permissive policies for
-- other casinos. The additional grant below is only for a readable ARU report.
-- Date/filename is not a site identifier. Require an exact authoritative link.
CREATE OR REPLACE FUNCTION people_private.aru_photo_scope(object_key text, storage_id uuid, uploader text, uploaded timestamptz)
RETURNS TABLE (prior_only boolean, report_id uuid, grant_via_report boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH matches AS (
   SELECT i.id,i.casino_id,i.business_date,c.code
   FROM public.incidents i LEFT JOIN public.casinos c ON c.id=i.casino_id
   WHERE object_key<>'' AND people_private.incident_photo_key(i.photo_url)=object_key
 ), pins AS (
   SELECT b.* FROM people_private.aru_photo_bindings b
   WHERE b.object_id=storage_id OR b.object_key=$1
 ), former AS (
   SELECT DISTINCT a.casino_id,c.code FROM public.incidents_audit a
   LEFT JOIN public.casinos c ON c.id=a.casino_id
   WHERE a.changes?'photo_url' AND
     (people_private.incident_photo_key(a.changes#>>'{photo_url,old}')=$1 OR
      people_private.incident_photo_key(a.changes#>>'{photo_url,new}')=$1)
 ), bound AS (
   SELECT * FROM matches
   WHERE (SELECT count(DISTINCT casino_id)=1 AND bool_and(code IS NOT NULL AND casino_id IS NOT NULL)
          FROM matches)
   AND (split_part(object_key,'/',1) !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        OR lower(split_part(object_key,'/',1))=casino_id::text)
 )
 SELECT true,NULL::uuid,false WHERE NOT EXISTS(SELECT FROM pins) AND (
   EXISTS(SELECT FROM bound WHERE code<>'ARU' OR
     (code='ARU' AND business_date NOT BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
       AND NOT EXISTS (SELECT FROM matches WHERE business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31')))
 OR (NOT EXISTS(SELECT FROM matches) AND (SELECT count(*)=1 FROM former)
   AND EXISTS(SELECT FROM former WHERE code<>'ARU' AND
     (split_part($1,'/',1) !~* '^[a-f0-9-]{36}$' OR lower(split_part($1,'/',1))=casino_id::text)))
 OR (NOT EXISTS(SELECT FROM matches) AND NOT EXISTS(SELECT FROM former) AND EXISTS (
   -- A verified non-ARU UUID folder may be awaiting the original journal save.
   -- Preserve its existing policy only. Never infer an ARU grant from a folder.
   SELECT FROM public.casinos c WHERE c.code<>'ARU'
     AND lower(split_part(object_key,'/',1))=c.id::text AND position('/' IN object_key)>0
 ))
 OR (NOT EXISTS(SELECT FROM matches)
   AND NOT EXISTS(SELECT FROM former) AND uploader=auth.uid()::text
   AND object_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9]{13}[.]jpg$'
   AND uploaded>(SELECT installed_at FROM people_private.aru_photo_cutover WHERE singleton)
   AND EXISTS(SELECT FROM public.profiles p WHERE p.user_id=auth.uid() AND p.disabled_at IS NULL)
   AND people_private.role_is(auth.uid(),ARRAY['super_admin','manager','surveillance'])
 ))
 UNION ALL
 SELECT false,i.id,acl.admin OR acl.operational FROM bound i
 CROSS JOIN (SELECT people_private.role_is(auth.uid(),ARRAY['super_admin']) AS admin,
   people_private.role_is(auth.uid(),ARRAY['surveillance','manager','shift_manager','hr','pit']) AS operational) acl
 WHERE i.code='ARU' AND i.business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31' AND (SELECT count(*) FROM matches)=1
 AND NOT EXISTS(SELECT FROM former h WHERE h.casino_id IS DISTINCT FROM i.casino_id)
 AND (SELECT count(*) FROM pins)=1
 AND EXISTS(SELECT FROM pins b WHERE b.object_id=storage_id AND b.object_key=$1
            AND b.report_id=i.id AND b.casino_id=i.casino_id)
 AND people_private.local_scope(auth.uid(),i.casino_id)
 AND (acl.admin OR EXISTS (
   SELECT FROM public.effective_module_perms(auth.uid()) m
   WHERE m.module_key='incidents' AND m.can_view AND (
     (acl.operational AND (m.day_horizon::text='all' OR
       (m.day_horizon::text='today' AND i.business_date=public.business_date_of(people_private.clock_now()))))
     -- Only pass the restrictive guard for existing finance readers. Caller
     -- incident RLS and an independent prior Storage grant remain mandatory.
     OR (m.day_horizon::text='all' AND public.can_finance(auth.uid()))
   )
 ))
$$;
REVOKE ALL ON FUNCTION people_private.aru_photo_scope(text,uuid,text,timestamptz) FROM PUBLIC,anon;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM people_private.aru_photo_cutover WHERE active) THEN
  REVOKE EXECUTE ON FUNCTION people_private.aru_photo_scope(text,uuid,text,timestamptz) FROM authenticated;
 END IF;
END $$;

-- Phase B is a separate operation by the table owner. No app RPC and no
-- privilege elevation. The migration itself never calls this function.
CREATE OR REPLACE FUNCTION people_private.set_aru_photo_guard(p_site uuid,p_enable boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $guard$
DECLARE live boolean; existing int;
BEGIN
 -- Check both directions before taking locks or writing any binding.
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_class WHERE oid='storage.objects'::regclass
               AND pg_catalog.pg_has_role(current_user,relowner,'USAGE'))
 THEN RAISE insufficient_privilege USING MESSAGE='Storage policy owner required'; END IF;
 IF p_enable IS NULL OR NOT EXISTS(SELECT FROM public.casinos WHERE id=p_site AND code='ARU')
 THEN RAISE EXCEPTION 'Expected Arusha and explicit mode'; END IF;
 LOCK TABLE people_private.aru_photo_cutover IN EXCLUSIVE MODE;
 SELECT EXISTS(SELECT FROM people_private.aru_photo_cutover WHERE active) INTO live;
 SELECT count(*) INTO existing FROM pg_catalog.pg_policy WHERE polrelid='storage.objects'::regclass
   AND polname IN ('ARU report photo guard','ARU readable report photo');
 IF existing<>(CASE WHEN live THEN 2 ELSE 0 END) OR live IS DISTINCT FROM
    EXISTS(SELECT FROM pg_catalog.pg_trigger WHERE tgrelid='public.incidents'::regclass AND tgname='aru_photo_binding')
 THEN RAISE EXCEPTION 'Unexpected photo guard state'; END IF;
 IF live=p_enable THEN RETURN; END IF;

 IF NOT p_enable THEN
  UPDATE people_private.report_rules SET enabled=false WHERE casino_id=p_site AND enabled AND shared_city;
  DROP POLICY "ARU report photo guard" ON storage.objects;
  DROP POLICY "ARU readable report photo" ON storage.objects;
  DROP TRIGGER aru_photo_binding ON public.incidents;
  REVOKE EXECUTE ON FUNCTION people_private.aru_photo_scope(text,uuid,text,timestamptz) FROM authenticated;
  UPDATE people_private.aru_photo_cutover SET active=false WHERE singleton;
  RETURN;
 END IF;

 -- Take a consistent snapshot of current December links only. Never import
 -- former paths, materialize orphans, or change existing links or files.
 LOCK TABLE public.incidents IN SHARE ROW EXCLUSIVE MODE;
 INSERT INTO people_private.aru_photo_cutover(singleton,active) VALUES(true,true)
 ON CONFLICT(singleton) DO UPDATE SET active=true,installed_at=clock_timestamp();
 CREATE TRIGGER aru_photo_binding AFTER INSERT OR UPDATE OF photo_url,casino_id,business_date ON public.incidents
  FOR EACH ROW WHEN (NEW.photo_url IS NOT NULL AND NEW.business_date >= DATE '2026-12-01' AND NEW.business_date < DATE '2027-01-01') EXECUTE FUNCTION people_private.remember_aru_photo();
 INSERT INTO people_private.aru_photo_bindings
  SELECT o.id,o.name,i.casino_id,i.id FROM public.incidents i
  JOIN public.casinos c ON c.id=i.casino_id AND c.code='ARU'
  JOIN storage.objects o ON o.bucket_id='incident-photos' AND o.name=people_private.incident_photo_key(i.photo_url)
  WHERE i.casino_id=p_site AND i.business_date >= DATE '2026-12-01' AND i.business_date < DATE '2027-01-01'
  ON CONFLICT DO NOTHING;
 GRANT EXECUTE ON FUNCTION people_private.aru_photo_scope(text,uuid,text,timestamptz) TO authenticated;
 CREATE POLICY "ARU report photo guard" ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id<>'incident-photos' OR EXISTS (
    SELECT FROM people_private.aru_photo_scope(storage.objects.name,storage.objects.id,storage.objects.owner_id,storage.objects.created_at) s
    WHERE s.prior_only OR EXISTS (SELECT FROM public.incidents i WHERE i.id=s.report_id)
  ));
 CREATE POLICY "ARU readable report photo" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='incident-photos' AND EXISTS (
    SELECT FROM people_private.aru_photo_scope(storage.objects.name,storage.objects.id,storage.objects.owner_id,storage.objects.created_at) s
    JOIN public.incidents i ON i.id=s.report_id WHERE NOT s.prior_only AND s.grant_via_report
  ));
END $guard$;
REVOKE ALL ON FUNCTION people_private.set_aru_photo_guard(uuid,boolean) FROM PUBLIC,anon,authenticated;

-- A configuration error must not switch another casino to the ARU workflow.
CREATE OR REPLACE FUNCTION people_private.guard_city_mode() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.shared_city AND NOT EXISTS (SELECT FROM public.casinos WHERE id=NEW.casino_id AND code='ARU')
 THEN RAISE EXCEPTION 'Shared report inbox is restricted to Arusha'; END IF;
 IF NEW.enabled AND NEW.shared_city AND NOT EXISTS(SELECT FROM people_private.aru_photo_cutover WHERE active)
 THEN RAISE EXCEPTION 'Enable Arusha photo protection first'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION people_private.guard_city_mode() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_city_mode ON people_private.report_rules;
CREATE TRIGGER guard_city_mode BEFORE INSERT OR UPDATE ON people_private.report_rules
 FOR EACH ROW WHEN (NEW.shared_city) EXECUTE FUNCTION people_private.guard_city_mode();

-- Return only identifiers for independent manual review. No task, case or event is inserted.
CREATE OR REPLACE FUNCTION public.cms_report_archive_extras(p_casino uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT ARRAY(SELECT i.id FROM public.incidents i
  JOIN public.casinos c ON c.id=i.casino_id AND c.code='ARU'
  WHERE i.casino_id=p_casino AND i.business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
  AND EXISTS(SELECT FROM people_private.report_rules WHERE casino_id=p_casino AND enabled AND shared_city)
  AND people_private.local_scope(auth.uid(),p_casino)
  AND (people_private.role_is(auth.uid(),ARRAY['super_admin']) OR
    (people_private.role_is(auth.uid(),ARRAY['hr']) AND
      (SELECT count(DISTINCT m.module_key) FROM public.effective_module_perms(auth.uid()) m
       WHERE m.module_key IN ('incidents','disciplinary_cases') AND m.can_view AND m.day_horizon::text='all')=2))
  AND NOT EXISTS(SELECT FROM people_private.cctv_reports r WHERE r.incident_id=i.id)
  AND NOT EXISTS(SELECT FROM people_private.cases k WHERE k.incident_id=i.id)
  AND NOT EXISTS(SELECT FROM people_private.report_tasks t WHERE t.incident_id=i.id)
  ORDER BY i.id)
$$;
REVOKE ALL ON FUNCTION public.cms_report_archive_extras(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_report_archive_extras(uuid) TO authenticated;

--> statement-breakpoint
-- Use the recorded business day, not the time of the reported incident.
-- public.business_date_of currently rolls forward one second after 07:00 EAT.
CREATE OR REPLACE FUNCTION people_private.report_business_end(day_key date, at_time timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT (coalesce(day_key,public.business_date_of(at_time))+1+time '07:00:01') AT TIME ZONE 'Africa/Dar_es_Salaam'
$$;
REVOKE ALL ON FUNCTION people_private.report_business_end(date,timestamptz) FROM PUBLIC,anon,authenticated;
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
  IF EXISTS(SELECT FROM people_private.report_rules WHERE casino_id=p_casino AND enabled AND shared_city) THEN
    -- Text recorded by CCTV is evidence, never a user ID or permission.
    manager_name:=nullif(btrim(p_data->>'manager_label'),'');
    IF manager_name IS NULL OR length(manager_name)>120 OR event_kind<>'Observation' THEN
      RAISE EXCEPTION 'Choose the manager on duty in New report';
    END IF;
  ELSE
    mgr:=nullif(p_data->>'manager','')::uuid;
  END IF;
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
--> statement-breakpoint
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
 IF rules.shared_city THEN
  SELECT people_private.report_business_end(i.business_date,people_private.clock_now())
    INTO STRICT cut FROM public.incidents i WHERE i.id=NEW.incident_id AND i.casino_id=c;
  INSERT INTO people_private.report_tasks(casino_id,incident_id,employee_id,manager_id,release_at,due_at,boundary)
    VALUES(c,NEW.incident_id,NEW.employee_id,NULL,people_private.clock_now(),cut,'Business day') RETURNING id INTO job;
  INSERT INTO people_private.report_events(task,version,actor,event,data)
    VALUES(job,1,NEW.actor,'Submitted',jsonb_build_object('boundary','Business day','release',people_private.clock_now(),'due',cut));
  RETURN NEW;
 END IF;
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_report_board(p_casino uuid,p_box text DEFAULT 'options',p_page int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); hr boolean:=people_private.report_allowed(p_casino,u,'hr');
 mgr boolean:=people_private.report_allowed(p_casino,u,'manager'); stamp timestamptz:=people_private.clock_now();
 edition text; payload jsonb; shared boolean;
BEGIN
 IF NOT (hr OR mgr OR people_private.report_allowed(p_casino,u,'view')) THEN RETURN NULL; END IF;
 SELECT shared_city INTO STRICT shared FROM people_private.report_rules WHERE casino_id=p_casino AND enabled;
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
   (m.state IN ('closed','cancelled')) IS TRUE AS finished,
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
--> statement-breakpoint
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
 JOIN people_private.matters matter ON matter.id=t.matter_id
 WHERE t.casino_id=p_casino AND t.matter_id=p_matter AND (matter.manager_id=u OR people_private.report_allowed(p_casino,u,'hr')));
END $$;
