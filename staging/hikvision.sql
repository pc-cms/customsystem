-- Lab-only extension of the local device registry (not in the deployment journal).
-- The existing Anviz receiver must stay disabled for this source.
CREATE TABLE people_private.hik_sources(
 source_id uuid PRIMARY KEY REFERENCES people_private.device_sources(id),
 provider text NOT NULL DEFAULT 'hikvision' CHECK(provider IN('hikvision','anviz')),
 events_enabled boolean NOT NULL DEFAULT false,
 profile_checked boolean NOT NULL DEFAULT false,
 images_disabled boolean NOT NULL DEFAULT false
);
CREATE TABLE people_private.hik_facts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES people_private.hik_sources(source_id),
 source_event_id text NOT NULL, device_employee_id text NOT NULL,
 employee_id uuid NOT NULL REFERENCES public.employees(id),
 session_id uuid NOT NULL REFERENCES people_private.sessions(id),
 provider text NOT NULL CHECK(provider IN('hikvision','anviz')),
 kind text NOT NULL CHECK(kind IN ('start','temporary_exit','return','end')),
 occurred_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 ledger_order bigint NOT NULL DEFAULT nextval('people_private.staff_ledger_order'),
 UNIQUE(source_id,source_event_id),UNIQUE(session_id,occurred_at,kind)
);
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.hik_facts FOR EACH ROW EXECUTE FUNCTION people_private.immutable();
ALTER TABLE people_private.hik_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE people_private.hik_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.hik_sources,people_private.hik_facts FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.cms_hik_sources(p_casino uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cards');
 IF NOT people_private.role_is(u,ARRAY['super_admin']) AND NOT EXISTS(
  SELECT FROM public.effective_module_perms(u) WHERE module_key='staff_master' AND can_view AND can_write
 ) THEN RAISE EXCEPTION 'Staff Master write access required' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'label',d.device_id) ORDER BY d.device_id)
  FROM people_private.device_sources d JOIN people_private.hik_sources h ON h.source_id=d.id
  WHERE d.casino_id=p_casino AND NOT d.enabled AND d.profile_verified AND h.profile_checked AND h.images_disabled),'[]');
END $$;

CREATE FUNCTION public.cms_hik_link(p_casino uuid,p_source uuid,p_employee uuid,p_number text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; mapped uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cards');
 PERFORM 1 FROM people_private.device_sources WHERE id=p_source AND casino_id=p_casino FOR UPDATE;
 IF NOT FOUND OR NOT (public.cms_hik_sources(p_casino) @> jsonb_build_array(jsonb_build_object('id',p_source))) THEN
  RAISE EXCEPTION 'Source unavailable' USING ERRCODE='42501';
 END IF;
 IF p_number IS NULL OR p_number !~ '^[A-Za-z0-9_-]{1,64}$' OR NOT EXISTS(
  SELECT FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active'
 ) THEN RAISE EXCEPTION 'Invalid terminal employee link'; END IF;
 SELECT employee_id INTO mapped FROM people_private.device_employee_map WHERE source_id=p_source AND device_employee_id=p_number;
 IF mapped IS NOT NULL AND mapped<>p_employee OR EXISTS(SELECT FROM people_private.device_employee_map WHERE source_id=p_source AND employee_id=p_employee AND device_employee_id<>p_number)
 OR EXISTS(SELECT FROM public.employees WHERE casino_id=p_casino AND id::text=lower(p_number) AND id<>p_employee) THEN
  RAISE EXCEPTION 'Conflicting employee link';
 END IF;
 IF mapped=p_employee OR lower(p_number)=p_employee::text THEN RETURN 'existing'; END IF;
 INSERT INTO people_private.device_employee_map VALUES(p_source,p_number,p_employee,u);
 RETURN 'linked';
END $$;

REVOKE ALL ON FUNCTION public.cms_hik_sources(uuid),public.cms_hik_link(uuid,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_hik_sources(uuid),public.cms_hik_link(uuid,uuid,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION people_private.staff_effective(s uuid) RETURNS TABLE(
 event_id uuid,kind text,occurred_at timestamptz,recorded_at timestamptz,ledger_order bigint,method text,corrected boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH base AS(
 SELECT e.id,e.kind,e.recorded_at AS original_time,e.recorded_at,o.ledger_order,CASE WHEN e.method='manual_observation' THEN 'manual_observation' ELSE 'rfid_unverified' END::text AS method FROM people_private.presence_events e JOIN people_private.staff_original_order o ON o.event_id=e.id WHERE e.session_id=s
 UNION ALL SELECT e.id,e.kind,e.occurred_at,e.recorded_at,e.ledger_order,'manual_confirmed_record' FROM people_private.staff_manual_events e WHERE e.session_id=s
 UNION ALL SELECT h.id,h.kind,h.occurred_at,h.recorded_at,h.ledger_order,h.provider FROM people_private.hik_facts h WHERE h.session_id=s
 )
 SELECT b.id,b.kind,CASE WHEN c.change IS NOT NULL THEN (c.change->>'occurred_at')::timestamptz ELSE b.original_time END,
 b.recorded_at,b.ledger_order,b.method,c.change IS NOT NULL
 FROM base b LEFT JOIN LATERAL(
 SELECT item AS change FROM people_private.staff_corrections p
 JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id AND r.approved
 CROSS JOIN LATERAL jsonb_array_elements(p.changes) item
 WHERE coalesce(p.session_id,p.prospective_session_id)=s AND item->>'target_event_id'=b.id::text
 ORDER BY r.review_order DESC LIMIT 1
 ) c ON true
 WHERE coalesce(c.change->>'operation','')<>'void' ORDER BY b.ledger_order;
$$;


-- Only a trusted collector may supply this reduced, pre-approved event envelope.
-- No HTTP endpoint, grants to browser roles or raw ISAPI ingestion.
CREATE FUNCTION people_private.terminal_apply(c uuid,src uuid,event jsonb,origin text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE d people_private.device_sources; previous people_private.hik_facts; s people_private.sessions;
 emp uuid; number text; action text; mark timestamptz; plan jsonb; slots int; local_day date;
BEGIN
 SELECT ds.* INTO d FROM people_private.device_sources ds JOIN people_private.hik_sources h ON h.source_id=ds.id
 JOIN people_private.flags f ON f.casino_id=ds.casino_id
 WHERE ds.id=src AND ds.casino_id=c AND f.reception_staff AND h.provider=origin AND ds.enabled=(origin='anviz') AND ds.profile_verified
 AND h.profile_checked AND h.images_disabled AND h.events_enabled FOR SHARE OF ds,h,f;
 IF NOT FOUND THEN RETURN 'disabled'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terminal:'||src::text,0));
 IF jsonb_typeof(event) IS DISTINCT FROM 'object' THEN RETURN 'invalid'; END IF;
 IF NOT event ?& ARRAY['device_id','source_event_id','device_employee_id','occurred_at','action']
   OR event-ARRAY['device_id','source_event_id','device_employee_id','occurred_at','action']<>'{}'::jsonb
   OR EXISTS(SELECT FROM jsonb_each(event) WHERE jsonb_typeof(value)<>'string')
   OR event->>'device_id'<>d.device_id OR event->>'source_event_id' !~ '^[a-zA-Z0-9_.:-]{1,128}$'
   OR event->>'device_employee_id' !~ '^[A-Za-z0-9_-]{1,64}$' THEN RETURN 'invalid'; END IF;
 action:=event->>'action'; number:=event->>'device_employee_id';
 IF action NOT IN ('start','temporary_exit','return','end') THEN RETURN 'review_status'; END IF;
 IF event->>'occurred_at' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+]03:00$' THEN RETURN 'review_time'; END IF;
 BEGIN
  mark:=(event->>'occurred_at')::timestamptz;
 EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN 'review_time';
 END;
 IF to_char(mark AT TIME ZONE d.timezone,'YYYY-MM-DD"T"HH24:MI:SS')||'+03:00'<>event->>'occurred_at'
 OR mark>people_private.clock_now() THEN RETURN 'review_time'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hik:'||src::text,0));
 SELECT * INTO previous FROM people_private.hik_facts WHERE source_id=src AND source_event_id=event->>'source_event_id';
 IF FOUND THEN
  IF previous.kind=action AND previous.occurred_at=mark AND previous.device_employee_id=number THEN RETURN 'duplicate'; END IF;
  RETURN 'conflict';
 END IF;
 BEGIN
  SELECT e.id INTO STRICT emp FROM public.employees e
   WHERE e.casino_id=c AND e.deleted_at IS NULL AND e.payroll_status='active'
   AND (e.id::text=lower(number) OR EXISTS(SELECT FROM people_private.device_employee_map m
    WHERE m.source_id=src AND m.device_employee_id=number AND m.employee_id=e.id)) FOR SHARE;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN 'review_mapping';
 END;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||c::text||emp::text,0));
 IF EXISTS(SELECT FROM people_private.sessions x JOIN people_private.staff_projections p ON p.session_id=x.id
   WHERE x.casino_id=c AND x.employee_id=emp AND NOT p.voided AND
   (p.effective_last_event_at>=mark OR (x.state<>'ended' AND (p.has_unknown_times OR x.state<>p.state)))) THEN RETURN 'review_order'; END IF;
 SELECT * INTO s FROM people_private.sessions WHERE casino_id=c AND employee_id=emp AND state<>'ended' FOR UPDATE;
 IF action='start' THEN
  IF s.id IS NOT NULL THEN RETURN 'review_order'; END IF;
  local_day:=(mark AT TIME ZONE d.timezone)::date;
  SELECT count(*),(jsonb_agg(to_jsonb(p))->0) INTO slots,plan FROM
    (SELECT * FROM people_private.plans(c,local_day) UNION ALL SELECT * FROM people_private.plans(c,local_day-1)) p
    WHERE p.employee_id=emp AND mark>=p.starts_at AND mark<p.ends_at;
  IF slots<>1 OR EXISTS(SELECT FROM people_private.sessions x JOIN people_private.staff_projections proj ON proj.session_id=x.id
    WHERE x.casino_id=c AND x.employee_id=emp AND NOT proj.voided AND x.plan_snapshot->>'plan_key'=plan->>'plan_key')
    THEN RETURN 'review_plan'; END IF;
  INSERT INTO people_private.sessions(casino_id,employee_id,plan_snapshot,state) VALUES(c,emp,plan,'inside') RETURNING * INTO s;
 ELSIF s.id IS NULL OR (action='return' AND s.state<>'away') OR (action='temporary_exit' AND s.state<>'inside') THEN
  RETURN 'review_order';
 ELSE
  -- Never close a forgotten shift from another day or a different rota slot.
  local_day:=(mark AT TIME ZONE d.timezone)::date;
  IF local_day > coalesce((s.plan_snapshot->>'ends_at')::timestamptz AT TIME ZONE d.timezone,
    (SELECT effective_opened_at AT TIME ZONE d.timezone FROM people_private.staff_projections WHERE session_id=s.id))::date
   OR EXISTS(SELECT FROM (SELECT * FROM people_private.plans(c,local_day) UNION ALL SELECT * FROM people_private.plans(c,local_day-1)) p
    WHERE p.employee_id=emp AND mark>=p.starts_at AND mark<p.ends_at AND p.plan_key IS DISTINCT FROM s.plan_snapshot->>'plan_key')
   THEN RETURN 'review_plan'; END IF;
 END IF;
 INSERT INTO people_private.hik_facts(source_id,source_event_id,device_employee_id,employee_id,session_id,provider,kind,occurred_at)
 VALUES(src,event->>'source_event_id',number,emp,s.id,origin,action,mark);
 PERFORM people_private.staff_reproject(s.id);
 RETURN 'accepted';
END $$;
REVOKE ALL ON FUNCTION people_private.terminal_apply(uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated;

-- Lab only. Diagnostics retain categories, not the source payload or employee identifier.
CREATE TABLE people_private.terminal_log (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES people_private.hik_sources(source_id),
 received_at timestamptz NOT NULL DEFAULT people_private.clock_now(), result text NOT NULL
);
ALTER TABLE people_private.terminal_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.terminal_log FROM PUBLIC,anon,authenticated;
CREATE FUNCTION people_private.terminal_result(c uuid,src uuid,outcome text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF outcome NOT IN('accepted','disabled','invalid','review_status','review_time','duplicate','conflict','review_mapping','review_order','review_plan','empty_sync','failed_sync')
 THEN RAISE EXCEPTION 'Invalid result'; END IF;
 INSERT INTO people_private.terminal_log(source_id,result)
 SELECT h.source_id,outcome FROM people_private.hik_sources h JOIN people_private.device_sources d ON d.id=h.source_id WHERE h.source_id=src AND d.casino_id=c;
 RETURN outcome;
END $$;
CREATE FUNCTION people_private.hik_accept(c uuid,src uuid,event jsonb) RETURNS text LANGUAGE sql
 SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.terminal_result(c,src,people_private.terminal_apply(c,src,event,'hikvision'))
$$;
-- Collector only. Staging alone cannot change presence. Promote only after explicit approval of the mapping and IN/OUT profile.
CREATE FUNCTION people_private.anviz_accept(c uuid,src uuid,staged uuid) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE r people_private.device_staged_events; device text; outcome text;
BEGIN
 SELECT * INTO r FROM people_private.device_staged_events WHERE id=staged AND source_id=src;
 SELECT d.device_id INTO device FROM people_private.device_sources d JOIN people_private.device_employee_map m ON m.source_id=d.id
 WHERE d.id=src AND d.casino_id=c AND m.device_employee_id=r.device_employee_id AND m.employee_id=r.employee_id FOR SHARE OF m;
 IF NOT FOUND THEN RETURN people_private.terminal_result(c,src,'review_mapping'); END IF;
 outcome:=people_private.terminal_apply(c,src,jsonb_build_object('device_id',device,'source_event_id',r.id::text,
 'device_employee_id',r.device_employee_id,'action',CASE r.direction WHEN 'IN' THEN 'start' WHEN 'OUT' THEN 'end' END,
 'occurred_at',to_char(r.local_time,'YYYY-MM-DD"T"HH24:MI:SS')||'+03:00'),'anviz');
 RETURN people_private.terminal_result(c,src,outcome);
END $$;
REVOKE ALL ON FUNCTION people_private.terminal_result(uuid,uuid,text),people_private.anviz_accept(uuid,uuid,uuid),people_private.hik_accept(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.cms_terminal_health(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.authorize(p_casino,'cards');
BEGIN
 IF NOT people_private.role_is(u,ARRAY['super_admin']) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM (
 SELECT h.provider,d.device_id AS label,h.events_enabled AND h.profile_checked AND h.images_disabled AND d.profile_verified AND (d.enabled=(h.provider='anviz')) AS enabled,
 (SELECT max(received_at) FROM people_private.terminal_log WHERE source_id=d.id) AS last_attempt,
 (SELECT max(received_at) FROM people_private.terminal_log WHERE source_id=d.id AND result IN('accepted','duplicate','empty_sync')) AS last_success,
 (SELECT result FROM people_private.terminal_log WHERE source_id=d.id ORDER BY seq DESC LIMIT 1) AS latest,
 (SELECT count(*) FROM people_private.terminal_log WHERE source_id=d.id AND result='duplicate')+
 (SELECT count(*) FROM people_private.device_import_results x JOIN people_private.device_import_batches b ON b.id=x.batch_id WHERE b.source_id=d.id AND x.status='duplicate') AS duplicates,
 (SELECT count(*) FROM people_private.terminal_log WHERE source_id=d.id AND result='review_mapping')+
 (SELECT count(*) FROM people_private.device_import_results x JOIN people_private.device_import_batches b ON b.id=x.batch_id WHERE b.source_id=d.id AND x.code='unmapped_employee') AS unknown,
 (SELECT count(*) FROM people_private.terminal_log WHERE source_id=d.id AND result NOT IN('empty_sync','accepted','duplicate','review_mapping'))+
 (SELECT count(*) FROM people_private.device_import_results x JOIN people_private.device_import_batches b ON b.id=x.batch_id WHERE b.source_id=d.id AND x.status='rejected' AND x.code<>'unmapped_employee') AS errors
 FROM people_private.device_sources d JOIN people_private.hik_sources h ON h.source_id=d.id WHERE d.casino_id=p_casino ORDER BY d.device_id)t),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.cms_terminal_health(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_terminal_health(uuid) TO authenticated;
