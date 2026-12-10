-- Transaction owned by Drizzle migrator; keep pending changes atomic.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
CREATE SCHEMA people_private;
REVOKE ALL ON SCHEMA people_private FROM PUBLIC, anon, authenticated;
CREATE TABLE people_private.flags (
 casino_id uuid PRIMARY KEY REFERENCES public.casinos(id) ON DELETE RESTRICT,
 reception_staff boolean NOT NULL DEFAULT false,
 disciplinary_cases boolean NOT NULL DEFAULT false
);
CREATE TABLE people_private.cards (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 casino_id uuid NOT NULL REFERENCES public.casinos(id) ON DELETE RESTRICT,
 employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
 uid_digest text NOT NULL,
 issued_by uuid NOT NULL REFERENCES auth.users(id),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz, revoked_by uuid REFERENCES auth.users(id), revoke_reason text,
 UNIQUE(casino_id,uid_digest)
);
CREATE UNIQUE INDEX staff_one_active_card ON people_private.cards(casino_id,employee_id) WHERE revoked_at IS NULL;
CREATE TABLE people_private.card_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), card_id uuid NOT NULL REFERENCES people_private.cards(id),
 kind text NOT NULL CHECK(kind IN ('issued','revoked')), actor_id uuid NOT NULL REFERENCES auth.users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), reason text NOT NULL CHECK(length(trim(reason))>0)
);
CREATE TABLE people_private.sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 casino_id uuid NOT NULL REFERENCES public.casinos(id) ON DELETE RESTRICT,
 employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
 plan_snapshot jsonb, unplanned_reason text,
 state text NOT NULL CHECK(state IN ('inside','away','ended')),
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_event_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(plan_snapshot IS NOT NULL OR coalesce(length(trim(unplanned_reason)),0)>0)
);
CREATE UNIQUE INDEX staff_one_open_session ON people_private.sessions(casino_id,employee_id) WHERE state<>'ended';
CREATE TABLE people_private.presence_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 casino_id uuid NOT NULL REFERENCES public.casinos(id) ON DELETE RESTRICT,
 employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL REFERENCES people_private.sessions(id),
 card_id uuid NOT NULL REFERENCES people_private.cards(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),
 kind text NOT NULL CHECK(kind IN ('start','temporary_exit','return','end')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 device_label text NOT NULL,
 method text NOT NULL DEFAULT 'rfid_keyboard' CHECK(method='rfid_keyboard'),
 verification text NOT NULL DEFAULT 'unverified' CHECK(verification='unverified'),
 request_id uuid NOT NULL, request_fingerprint text NOT NULL,
 UNIQUE(casino_id,actor_id,request_id)
);
CREATE INDEX staff_presence_session_events ON people_private.presence_events(session_id,recorded_at,id);
CREATE TABLE people_private.cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 casino_id uuid NOT NULL REFERENCES public.casinos(id) ON DELETE RESTRICT,
 incident_id uuid NOT NULL REFERENCES public.incidents(id) ON DELETE RESTRICT,
 employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
 manager_id uuid NOT NULL REFERENCES auth.users(id),
 hr_id uuid NOT NULL REFERENCES auth.users(id),
 source_snapshot jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','fact_review','facts_verified')),
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_by uuid NOT NULL REFERENCES auth.users(id),
 request_id uuid NOT NULL,
 UNIQUE(casino_id,incident_id,employee_id),
 UNIQUE(casino_id,created_by,request_id)
);
CREATE TABLE people_private.case_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES people_private.cases(id),
 kind text NOT NULL CHECK(kind IN ('opened','begin_review','verify_facts','archive_note','refer_external')),
 note text NOT NULL, actor_id uuid NOT NULL REFERENCES auth.users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), version integer NOT NULL,
 request_id uuid NOT NULL, request_fingerprint text NOT NULL,
 UNIQUE(case_id,actor_id,request_id)
);
CREATE TABLE people_private.external_referrals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 casino_id uuid NOT NULL REFERENCES public.casinos(id) ON DELETE RESTRICT,
 incident_id uuid NOT NULL REFERENCES public.incidents(id) ON DELETE RESTRICT,
 employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
 reference text NOT NULL CHECK(length(trim(reference))>0),
 recorded_by uuid NOT NULL REFERENCES auth.users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION people_private.immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Append-only history'; END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['flags','cards','card_events','sessions','presence_events','cases','case_events','external_referrals'] LOOP
  EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON TABLE people_private.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['card_events','presence_events','case_events','external_referrals'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.%I FOR EACH ROW EXECUTE FUNCTION people_private.immutable()',t);
 END LOOP;
END $$;
CREATE FUNCTION people_private.local_scope(u uuid,c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT u IS NOT NULL AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=u AND p.disabled_at IS NULL) AND (
  EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=u AND p.casino_id=c)
  OR EXISTS(SELECT 1 FROM public.user_casino_access a WHERE a.user_id=u AND a.casino_id=c));
$$;
CREATE FUNCTION people_private.role_is(u uuid,rs text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=u AND r.role::text=ANY(rs));
$$;
CREATE FUNCTION people_private.authorize(c uuid,area text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); enabled boolean; allowed boolean;
BEGIN
 SELECT CASE WHEN area IN ('presence','cards') THEN reception_staff ELSE disciplinary_cases END INTO enabled
 FROM people_private.flags WHERE casino_id=c;
 allowed:=people_private.local_scope(u,c) AND people_private.role_is(u,
  CASE area
   WHEN 'presence' THEN ARRAY['reception','manager','hr','super_admin']
   WHEN 'cards' THEN ARRAY['manager','hr','super_admin']
   WHEN 'intake' THEN ARRAY['surveillance','manager','hr','super_admin']
   ELSE ARRAY['manager','hr','super_admin'] END);
 IF enabled IS DISTINCT FROM true OR allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'People module unavailable for this location or role' USING ERRCODE='42501'; END IF;
 RETURN u;
END $$;
CREATE FUNCTION public.cms_people_capabilities(p_casino uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'presence',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin']),
  'intake',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino) AND people_private.role_is(auth.uid(),ARRAY['surveillance','manager','hr','super_admin']),
 'cases',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin']))
 FROM (SELECT 1) s LEFT JOIN people_private.flags f ON f.casino_id=p_casino;
$$;
-- Only plan data from employee-keyed rosters; never read daily attendance/payroll.
CREATE FUNCTION people_private.plans(c uuid,d date) RETURNS TABLE(
 plan_key text,employee_id uuid,full_name text,department text,"position" text,plan_date date,
 shift_code text,starts_at timestamptz,ends_at timestamptz,code_known boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH r AS (
  SELECT 'staff:'||s.id::text AS key,s.employee_id,s.date,s.shift::text FROM public.staff_rota s WHERE s.casino_id=c AND s.date=d
  UNION ALL SELECT 'pit:'||s.id::text,s.employee_id,s.date,s.shift::text FROM public.pit_rota s WHERE s.casino_id=c AND s.date=d
 ), x AS (
 SELECT r.*,e.full_name,e.department,e.position,sc.id AS sc_id,sc.start_time,sc.end_time,sc.is_working
 FROM r JOIN public.employees e ON e.id=r.employee_id AND e.casino_id=c
 LEFT JOIN LATERAL (
  SELECT s.* FROM public.shift_codes s
  WHERE s.casino_id=c AND s.code=r.shift
   AND s.department=CASE e.department WHEN 'Pit' THEN 'pit' WHEN 'Floor' THEN 'floor' WHEN 'Security' THEN 'security' WHEN 'Office' THEN 'office' ELSE 'management' END
   AND (s.unit IS NULL OR s.unit=public.employee_unit_key(e.department,e.position,e.is_pit_boss))
  ORDER BY (s.unit IS NOT NULL) DESC LIMIT 1
 ) sc ON true
 WHERE e.deleted_at IS NULL AND e.payroll_status='active'
  AND (sc.is_working IS DISTINCT FROM false) AND r.shift IS NOT NULL
 )
 SELECT key,employee_id,full_name,department,x.position,date,shift,
  CASE WHEN start_time IS NOT NULL AND end_time IS NOT NULL THEN (date+start_time) AT TIME ZONE 'Africa/Dar_es_Salaam' END,
  CASE WHEN start_time IS NOT NULL AND end_time IS NOT NULL THEN
   (date+end_time+CASE WHEN end_time<=start_time THEN interval '1 day' ELSE interval '0 day' END) AT TIME ZONE 'Africa/Dar_es_Salaam' END,
  sc_id IS NOT NULL FROM x;
$$;
CREATE FUNCTION public.cms_staff_board(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE d date:=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date; out_json jsonb;
BEGIN
 PERFORM people_private.authorize(p_casino,'presence');
 SELECT jsonb_build_object('timezone','Africa/Dar_es_Salaam','date',d,'observed_at',clock_timestamp(),
 'plans',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.starts_at,p.full_name)
 FROM (SELECT * FROM people_private.plans(p_casino,d)
       UNION ALL SELECT * FROM people_private.plans(p_casino,d-1) WHERE ends_at>d::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam') p),'[]'::jsonb),
 'presence',coalesce((SELECT jsonb_agg(jsonb_build_object(
  'employee_id',s.employee_id,'full_name',e.full_name,'department',e.department,
  'session_id',s.id,'state',s.state,'last_event_at',s.last_event_at,'opened_at',s.opened_at,
  'review_required',s.opened_at<clock_timestamp()-interval '24 hours',
  'planned',s.plan_snapshot IS NOT NULL,'verification','unverified') ORDER BY e.full_name)
 FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id
 WHERE s.casino_id=p_casino AND s.state<>'ended'),'[]'::jsonb)) INTO out_json;
 RETURN out_json;
END $$;
CREATE FUNCTION public.cms_staff_card_manage(p_casino uuid,p_employee uuid,p_action text,p_uid text,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; card uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cards');
 IF nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Reason required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND (p_action='revoke' OR (deleted_at IS NULL AND payroll_status='active'))) THEN RAISE EXCEPTION 'Employee unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 IF p_action='issue' THEN
  IF nullif(trim(p_uid),'') IS NULL OR length(p_uid)>128 THEN RAISE EXCEPTION 'Invalid card'; END IF;
  IF EXISTS(SELECT 1 FROM public.player_cards WHERE rfid_uid=trim(p_uid)) THEN RAISE EXCEPTION 'Card identifier unavailable for staff assignment'; END IF;
  INSERT INTO people_private.cards(casino_id,employee_id,uid_digest,issued_by)
  VALUES(p_casino,p_employee,encode(sha256(convert_to(p_casino::text||':'||trim(p_uid),'UTF8')),'hex'),u) RETURNING id INTO card;
  INSERT INTO people_private.card_events(card_id,kind,actor_id,reason) VALUES(card,'issued',u,p_reason);
 ELSIF p_action='revoke' THEN
  UPDATE people_private.cards SET revoked_at=clock_timestamp(),revoked_by=u,revoke_reason=p_reason
  WHERE casino_id=p_casino AND employee_id=p_employee AND revoked_at IS NULL RETURNING id INTO card;
  IF card IS NULL THEN RAISE EXCEPTION 'No active card'; END IF;
  INSERT INTO people_private.card_events(card_id,kind,actor_id,reason) VALUES(card,'revoked',u,p_reason);
 ELSE RAISE EXCEPTION 'Unknown card action'; END IF;
 RETURN card;
END $$;
CREATE FUNCTION public.cms_staff_presence_record(p_casino uuid,p_uid text,p_kind text,p_device text,p_request uuid,
 p_plan_key text DEFAULT NULL,p_unplanned_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; fp text; old_event people_private.presence_events; card people_private.cards;
 s people_private.sessions; plan jsonb; evt people_private.presence_events; next_state text;
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 IF p_request IS NULL OR p_kind NOT IN ('start','temporary_exit','return','end') OR p_kind IS NULL
  OR nullif(trim(p_device),'') IS NULL OR length(p_device)>120
  OR nullif(trim(p_uid),'') IS NULL OR length(p_uid)>128 THEN RAISE EXCEPTION 'Invalid presence request'; END IF;
 fp:=encode(sha256(convert_to(jsonb_build_array(trim(p_uid),p_kind,p_device,p_plan_key,p_unplanned_reason)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('request:'||p_casino::text||u::text||p_request::text,0));
 SELECT * INTO old_event FROM people_private.presence_events WHERE casino_id=p_casino AND actor_id=u AND request_id=p_request;
 IF FOUND THEN
  IF old_event.request_fingerprint<>fp THEN RAISE EXCEPTION 'Idempotency key payload mismatch'; END IF;
  RETURN jsonb_build_object('event_id',old_event.id,'session_id',old_event.session_id,'kind',old_event.kind,'recorded_at',old_event.recorded_at,'verification','unverified','replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM public.player_cards WHERE rfid_uid=trim(p_uid)) THEN RAISE EXCEPTION 'Card identifier conflicts with guest registry'; END IF;
 SELECT c.* INTO card FROM people_private.cards c JOIN public.employees e ON e.id=c.employee_id AND e.casino_id=c.casino_id
 WHERE c.casino_id=p_casino AND c.uid_digest=encode(sha256(convert_to(p_casino::text||':'||trim(p_uid),'UTF8')),'hex')
  AND c.revoked_at IS NULL AND e.deleted_at IS NULL AND e.payroll_status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Active staff card not recognized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||card.employee_id::text,0));
 SELECT c.* INTO card FROM people_private.cards c JOIN public.employees e ON e.id=c.employee_id AND e.casino_id=c.casino_id WHERE c.id=card.id AND c.revoked_at IS NULL AND e.deleted_at IS NULL AND e.payroll_status='active' FOR SHARE OF c,e;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active staff card not recognized'; END IF;
 SELECT * INTO s FROM people_private.sessions WHERE casino_id=p_casino AND employee_id=card.employee_id AND state<>'ended' FOR UPDATE;
 IF p_kind='start' THEN
  IF s.id IS NOT NULL THEN RAISE EXCEPTION 'Shift already open'; END IF;
  IF p_plan_key IS NOT NULL THEN
   SELECT to_jsonb(p) INTO plan FROM (
    SELECT * FROM people_private.plans(p_casino,d) UNION ALL SELECT * FROM people_private.plans(p_casino,d-1)
   ) p WHERE p.plan_key=p_plan_key AND p.employee_id=card.employee_id;
   IF plan IS NULL THEN RAISE EXCEPTION 'Plan does not match staff card'; END IF;
  ELSIF nullif(trim(p_unplanned_reason),'') IS NULL THEN RAISE EXCEPTION 'Unplanned start reason required'; END IF;
  INSERT INTO people_private.sessions(casino_id,employee_id,plan_snapshot,unplanned_reason,state)
  VALUES(p_casino,card.employee_id,plan,p_unplanned_reason,'inside') RETURNING * INTO s;
  next_state:='inside';
 ELSE
  IF s.id IS NULL THEN RAISE EXCEPTION 'No open shift'; END IF;
  IF p_kind='temporary_exit' AND s.state='inside' THEN next_state:='away';
  ELSIF p_kind='return' AND s.state='away' THEN next_state:='inside';
  ELSIF p_kind='end' THEN next_state:='ended';
  ELSE RAISE EXCEPTION 'Action conflicts with last recorded state'; END IF;
 END IF;
 INSERT INTO people_private.presence_events(casino_id,employee_id,session_id,card_id,actor_id,kind,device_label,request_id,request_fingerprint)
 VALUES(p_casino,card.employee_id,s.id,card.id,u,p_kind,p_device,p_request,fp) RETURNING * INTO evt;
 UPDATE people_private.sessions SET state=next_state,last_event_at=evt.recorded_at WHERE id=s.id;
 RETURN jsonb_build_object('event_id',evt.id,'session_id',s.id,'kind',evt.kind,'recorded_at',evt.recorded_at,'verification','unverified','replayed',false);
END $$;
CREATE FUNCTION public.cms_case_open(p_casino uuid,p_incident uuid,p_employee uuid,p_manager uuid,p_hr uuid,p_request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; src jsonb; c people_private.cases;
BEGIN
 u:=people_private.authorize(p_casino,'intake');
 IF p_request IS NULL THEN RAISE EXCEPTION 'Request ID required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('case:'||p_casino::text||p_incident::text||p_employee::text,0));
 IF EXISTS(SELECT 1 FROM people_private.external_referrals WHERE casino_id=p_casino AND incident_id=p_incident AND employee_id=p_employee) THEN RAISE EXCEPTION 'ELRA 37(6): matter referred to CMA or Court'; END IF;
 SELECT * INTO c FROM people_private.cases WHERE casino_id=p_casino AND incident_id=p_incident AND employee_id=p_employee;
 IF FOUND THEN
  IF c.manager_id<>p_manager OR c.hr_id<>p_hr THEN RAISE EXCEPTION 'Case already linked with different assignment'; END IF;
  RETURN c.id;
 END IF;
 SELECT to_jsonb(i) INTO src FROM public.incidents i WHERE i.id=p_incident AND i.casino_id=p_casino;
 IF src IS NULL OR NOT EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Incident or employee unavailable'; END IF;
 IF NOT people_private.local_scope(p_manager,p_casino) OR NOT people_private.role_is(p_manager,ARRAY['manager','super_admin'])
  OR NOT people_private.local_scope(p_hr,p_casino) OR NOT people_private.role_is(p_hr,ARRAY['hr','super_admin']) THEN RAISE EXCEPTION 'Local manager and HR controller required'; END IF;
 INSERT INTO people_private.cases(casino_id,incident_id,employee_id,manager_id,hr_id,source_snapshot,created_by,request_id)
 VALUES(p_casino,p_incident,p_employee,p_manager,p_hr,src,u,p_request) RETURNING * INTO c;
 INSERT INTO people_private.case_events(case_id,kind,note,actor_id,version,request_id,request_fingerprint)
 VALUES(c.id,'opened','Alleged incident linked; no finding of misconduct',u,1,p_request,'open');
 RETURN c.id;
END $$;
CREATE FUNCTION public.cms_case_inbox(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'incident_id',c.incident_id,'employee_id',c.employee_id,
  'full_name',e.full_name,'department',e.department,'manager_id',c.manager_id,'hr_id',c.hr_id,'state',c.state,'version',c.version,
  'referred',EXISTS(SELECT 1 FROM people_private.external_referrals r WHERE r.casino_id=c.casino_id AND r.incident_id=c.incident_id AND r.employee_id=c.employee_id),
  'created_at',c.created_at) ORDER BY c.created_at)
 FROM people_private.cases c JOIN public.employees e ON e.id=c.employee_id
 WHERE c.casino_id=p_casino AND (c.manager_id=u OR people_private.role_is(u,ARRAY['hr','super_admin']))),'[]'::jsonb);
END $$;
CREATE FUNCTION public.cms_case_record(p_case uuid,p_kind text,p_note text,p_expected_version integer,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; c people_private.cases; old people_private.case_events; fp text;
BEGIN
 SELECT * INTO c FROM people_private.cases WHERE id=p_case;
 IF NOT FOUND THEN RAISE EXCEPTION 'Case unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.authorize(c.casino_id,'cases');
 IF c.manager_id<>u AND NOT people_private.role_is(u,ARRAY['hr','super_admin']) THEN RAISE EXCEPTION 'Case unavailable' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR nullif(trim(p_note),'') IS NULL OR p_kind IS NULL OR p_kind NOT IN ('begin_review','verify_facts','archive_note','refer_external') THEN RAISE EXCEPTION 'Invalid case event'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('case:'||c.casino_id::text||c.incident_id::text||c.employee_id::text,0));
 SELECT * INTO c FROM people_private.cases WHERE id=p_case FOR UPDATE;
 fp:=encode(sha256(convert_to(jsonb_build_array(p_kind,p_note,p_expected_version)::text,'UTF8')),'hex');
 SELECT * INTO old FROM people_private.case_events WHERE case_id=p_case AND actor_id=u AND request_id=p_request;
 IF FOUND THEN
  IF old.request_fingerprint<>fp THEN RAISE EXCEPTION 'Idempotency key payload mismatch'; END IF;
  RETURN jsonb_build_object('event_id',old.id,'version',old.version,'replayed',true);
 END IF;
 IF p_expected_version IS DISTINCT FROM c.version THEN RAISE EXCEPTION 'Case changed; reload before recording'; END IF;
 IF p_kind<>'archive_note' AND EXISTS(SELECT 1 FROM people_private.external_referrals WHERE casino_id=c.casino_id AND incident_id=c.incident_id AND employee_id=c.employee_id) THEN RAISE EXCEPTION 'ELRA 37(6): matter referred to CMA or Court'; END IF;
 IF p_kind='begin_review' THEN
  IF c.state<>'queued' THEN RAISE EXCEPTION 'Case not queued'; END IF; c.state:='fact_review';
 ELSIF p_kind='verify_facts' THEN
  IF c.state<>'fact_review' THEN RAISE EXCEPTION 'Fact review required'; END IF; c.state:='facts_verified';
 ELSIF p_kind='refer_external' THEN
  INSERT INTO people_private.external_referrals(casino_id,incident_id,employee_id,reference,recorded_by)
  VALUES(c.casino_id,c.incident_id,c.employee_id,p_note,u);
 END IF;
 UPDATE people_private.cases SET state=c.state,version=version+1 WHERE id=c.id RETURNING * INTO c;
 INSERT INTO people_private.case_events(case_id,kind,note,actor_id,version,request_id,request_fingerprint)
 VALUES(c.id,p_kind,p_note,u,c.version,p_request,fp) RETURNING * INTO old;
 RETURN jsonb_build_object('event_id',old.id,'version',c.version,'replayed',false);
END $$;
-- Fail closed if an underlying matter is referred before a case is opened.
CREATE FUNCTION public.cms_matter_refer(p_casino uuid,p_incident uuid,p_employee uuid,p_reference text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; rid uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 IF nullif(trim(p_reference),'') IS NULL THEN RAISE EXCEPTION 'Referral reference required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.incidents WHERE id=p_incident AND casino_id=p_casino)
 OR NOT EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino) THEN RAISE EXCEPTION 'Matter unavailable'; END IF;
 IF NOT people_private.role_is(u,ARRAY['hr','super_admin']) AND NOT EXISTS(
 SELECT 1 FROM people_private.cases WHERE casino_id=p_casino AND incident_id=p_incident AND employee_id=p_employee AND manager_id=u) THEN RAISE EXCEPTION 'HR or assigned manager required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('case:'||p_casino::text||p_incident::text||p_employee::text,0));
 INSERT INTO people_private.external_referrals(casino_id,incident_id,employee_id,reference,recorded_by)
 VALUES(p_casino,p_incident,p_employee,p_reference,u) RETURNING id INTO rid;
 RETURN rid;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA people_private FROM PUBLIC,anon,authenticated;
DO $$
DECLARE f regprocedure;
BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname IN ('cms_people_capabilities','cms_staff_board','cms_staff_card_manage','cms_staff_presence_record','cms_case_open','cms_case_inbox','cms_case_record','cms_matter_refer') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f);
 END LOOP;
END $$;

CREATE FUNCTION public.cms_case_link_options(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM people_private.authorize(p_casino,'intake');
 RETURN jsonb_build_object(
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'label',full_name||' · '||department) ORDER BY full_name)
  FROM public.employees WHERE casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active'),'[]'::jsonb),
 'managers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',user_id,'label',display_name) ORDER BY display_name) FROM public.profiles p
  WHERE p.disabled_at IS NULL AND people_private.local_scope(p.user_id,p_casino) AND people_private.role_is(p.user_id,ARRAY['manager','super_admin'])),'[]'::jsonb),
 'hr',coalesce((SELECT jsonb_agg(jsonb_build_object('id',user_id,'label',display_name) ORDER BY display_name) FROM public.profiles p
  WHERE p.disabled_at IS NULL AND people_private.local_scope(p.user_id,p_casino) AND people_private.role_is(p.user_id,ARRAY['hr','super_admin'])),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.cms_case_link_options(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_case_link_options(uuid) TO authenticated;
