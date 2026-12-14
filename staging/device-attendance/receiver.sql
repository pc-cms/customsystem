-- LAB CANDIDATE ONLY. Deliberately outside the Drizzle migration journal.
-- No attendance sessions, live presence, monthly attendance or payroll are written.
CREATE TABLE people_private.device_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL REFERENCES public.casinos(id),
 device_id text NOT NULL CHECK(length(device_id) BETWEEN 1 AND 128),
 enabled boolean NOT NULL DEFAULT false, profile_verified boolean NOT NULL DEFAULT false,
 timezone text NOT NULL DEFAULT 'Africa/Dar_es_Salaam' CHECK(timezone='Africa/Dar_es_Salaam'),
 record_id_required boolean NOT NULL DEFAULT true,
 UNIQUE(casino_id,device_id)
);
CREATE TABLE people_private.device_employee_map (
 source_id uuid NOT NULL REFERENCES people_private.device_sources(id),
 device_employee_id text NOT NULL CHECK(length(device_employee_id) BETWEEN 1 AND 128),
 employee_id uuid NOT NULL REFERENCES public.employees(id), approved_by uuid NOT NULL REFERENCES auth.users(id),
 PRIMARY KEY(source_id,device_employee_id)
);
CREATE TABLE people_private.device_import_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_id uuid NOT NULL REFERENCES people_private.device_sources(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 row_count integer NOT NULL CHECK(row_count BETWEEN 1 AND 500)
);
CREATE TABLE people_private.device_staged_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), batch_id uuid NOT NULL REFERENCES people_private.device_import_batches(id),
 source_id uuid NOT NULL REFERENCES people_private.device_sources(id), source_key text NOT NULL,
 source_event_id text, device_employee_id text NOT NULL, employee_id uuid NOT NULL REFERENCES public.employees(id),
 local_time timestamp NOT NULL, occurred_at timestamptz NOT NULL, direction text NOT NULL CHECK(direction IN('IN','OUT')),
 recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 UNIQUE(source_id,source_key)
);
CREATE TABLE people_private.device_import_results (
 batch_id uuid NOT NULL REFERENCES people_private.device_import_batches(id), row_number integer NOT NULL,
 status text NOT NULL CHECK(status IN('staged','duplicate','rejected')), code text NOT NULL,
 event_id uuid REFERENCES people_private.device_staged_events(id), PRIMARY KEY(batch_id,row_number)
);

CREATE FUNCTION public.cms_device_attendance_stage(p_casino uuid,p_source uuid,p_rows jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; src people_private.device_sources; replay jsonb; batch uuid; item jsonb; seq integer:=0;
 employee uuid; local_at timestamp; actual timestamptz; key text; eid uuid; old people_private.device_staged_events;
 status text; code text; result jsonb; record_id text; bad boolean;
BEGIN
 u:=people_private.authorize(p_casino,'cards');
 SELECT * INTO src FROM people_private.device_sources WHERE id=p_source AND casino_id=p_casino FOR SHARE;
 IF NOT FOUND OR src.enabled IS DISTINCT FROM true OR src.profile_verified IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Device source unavailable or export profile unverified' USING ERRCODE='42501';
 END IF;
 -- First rollout is explicitly Arusha; expansion requires a separately reviewed release.
 IF NOT EXISTS(SELECT 1 FROM public.casinos c WHERE c.id=p_casino AND c.code='ARU') THEN RAISE EXCEPTION 'Device staging limited to Arusha' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 500 OR octet_length(p_rows::text)>1000000 THEN RAISE EXCEPTION 'Bounded attendance-only batch required'; END IF;
 replay:=people_private.op_begin(u,p_request,'device_attendance_stage',jsonb_build_array(p_casino,p_source,p_rows));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('device-import:'||p_source::text,0));
 INSERT INTO people_private.device_import_batches(source_id,actor_id,row_count) VALUES(p_source,u,jsonb_array_length(p_rows)) RETURNING id INTO batch;
 FOR item IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
  seq:=seq+1; employee:=NULL; eid:=NULL; status:='rejected'; code:=NULL;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN code:='invalid_fields';
  ELSIF NOT (item ?& ARRAY['source_event_id','device_employee_id','local_time','direction']) OR
    EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN('source_event_id','device_employee_id','local_time','direction')) THEN code:='invalid_fields';
  ELSIF jsonb_typeof(item->'device_employee_id')<>'string' OR jsonb_typeof(item->'local_time')<>'string' OR jsonb_typeof(item->'direction')<>'string' OR
    jsonb_typeof(item->'source_event_id') NOT IN('string','null') THEN code:='invalid_fields';
  ELSE
   record_id:=item->>'source_event_id';
   IF length(item->>'device_employee_id') NOT BETWEEN 1 AND 128 OR (item->>'device_employee_id')~'[[:cntrl:]]' OR
     (record_id IS NOT NULL AND (length(record_id) NOT BETWEEN 1 AND 128 OR record_id~'[[:cntrl:]]')) OR
     (src.record_id_required AND record_id IS NULL) OR (NOT src.record_id_required AND record_id IS NOT NULL) THEN code:='invalid_identifier';
   ELSIF (item->>'direction') NOT IN('IN','OUT') THEN code:='unknown_direction';
   ELSIF (item->>'local_time') !~ '^(20[0-9]{2}|2100)-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$' THEN code:='invalid_time';
   ELSE
    bad:=false;
    BEGIN
     local_at:=(item->>'local_time')::timestamp;
     IF to_char(local_at,'YYYY-MM-DD HH24:MI:SS')<>item->>'local_time' THEN bad:=true; END IF;
     actual:=local_at AT TIME ZONE src.timezone;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN bad:=true;
    END;
    IF bad THEN code:='invalid_time';
    ELSIF actual>people_private.clock_now() THEN code:='future_time';
    ELSE
     SELECT m.employee_id INTO employee FROM people_private.device_employee_map m JOIN public.employees e ON e.id=m.employee_id
      WHERE m.source_id=p_source AND m.device_employee_id=item->>'device_employee_id' AND e.casino_id=p_casino AND e.deleted_at IS NULL FOR SHARE OF m,e;
     IF employee IS NULL THEN code:='unmapped_employee';
     ELSE
      key:=CASE WHEN record_id IS NOT NULL THEN 'record:'||record_id ELSE 'content:'||encode(sha256(convert_to(jsonb_build_array(item->>'device_employee_id',item->>'local_time',item->>'direction')::text,'UTF8')),'hex') END;
      SELECT * INTO old FROM people_private.device_staged_events WHERE source_id=p_source AND source_key=key;
      IF FOUND THEN
       IF old.device_employee_id=item->>'device_employee_id' AND old.local_time=local_at AND old.direction=item->>'direction' AND old.employee_id=employee THEN status:='duplicate';code:='already_staged';eid:=old.id;
       ELSE code:='source_record_conflict'; END IF;
      ELSE
       INSERT INTO people_private.device_staged_events(batch_id,source_id,source_key,source_event_id,device_employee_id,employee_id,local_time,occurred_at,direction)
        VALUES(batch,p_source,key,record_id,item->>'device_employee_id',employee,local_at,actual,item->>'direction') RETURNING id INTO eid;
       status:='staged';code:='pending_source_review';
      END IF;
     END IF;
    END IF;
   END IF;
  END IF;
  INSERT INTO people_private.device_import_results(batch_id,row_number,status,code,event_id) VALUES(batch,seq,status,code,eid);
 END LOOP;
 SELECT jsonb_build_object('batch_id',batch,'staged',count(*) FILTER(WHERE r.status='staged'),'duplicates',count(*) FILTER(WHERE r.status='duplicate'),
  'rejected',count(*) FILTER(WHERE r.status='rejected'),'rows',jsonb_agg(jsonb_build_object('row',row_number,'status',r.status,'code',r.code) ORDER BY row_number)) INTO result
  FROM people_private.device_import_results r WHERE batch_id=batch;
 RETURN people_private.op_finish(u,p_request,result);
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['device_sources','device_employee_map','device_import_batches','device_staged_events','device_import_results'] LOOP
  EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON TABLE people_private.%I FROM PUBLIC,anon,authenticated',t);
  IF t NOT IN('device_sources','device_employee_map') THEN EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.%I FOR EACH ROW EXECUTE FUNCTION people_private.immutable()',t); END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.cms_device_attendance_stage(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_device_attendance_stage(uuid,uuid,jsonb,uuid) TO authenticated;
CREATE FUNCTION people_private.device_source_identity_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF (NEW.casino_id,NEW.device_id,NEW.timezone,NEW.record_id_required) IS DISTINCT FROM (OLD.casino_id,OLD.device_id,OLD.timezone,OLD.record_id_required)
  AND EXISTS(SELECT 1 FROM people_private.device_staged_events WHERE source_id=OLD.id) THEN
  RAISE EXCEPTION 'Source identity and key mode are fixed after staging; register a reviewed new source';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixed_source_identity BEFORE UPDATE ON people_private.device_sources FOR EACH ROW EXECUTE FUNCTION people_private.device_source_identity_guard();
REVOKE ALL ON FUNCTION people_private.device_source_identity_guard() FROM PUBLIC,anon,authenticated;
