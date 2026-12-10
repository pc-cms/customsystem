CREATE SEQUENCE people_private.staff_ledger_order;
CREATE TABLE people_private.staff_original_order(
 event_id uuid PRIMARY KEY REFERENCES people_private.presence_events(id),
 ledger_order bigint NOT NULL UNIQUE DEFAULT nextval('people_private.staff_ledger_order'));
INSERT INTO people_private.staff_original_order(event_id) SELECT id FROM people_private.presence_events ORDER BY recorded_at,id;
CREATE TABLE people_private.staff_corrections(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL REFERENCES public.casinos(id),
 employee_id uuid NOT NULL REFERENCES public.employees(id),session_id uuid REFERENCES people_private.sessions(id),
 prospective_session_id uuid NOT NULL DEFAULT gen_random_uuid(),changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array' AND jsonb_array_length(changes) BETWEEN 1 AND 50),
 reason text NOT NULL CHECK(length(trim(reason))>0),source_reference text NOT NULL CHECK(length(trim(source_reference))>0),
 base_fingerprint text NOT NULL,actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE SEQUENCE people_private.staff_review_order;
CREATE TABLE people_private.staff_correction_reviews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),proposal_id uuid NOT NULL UNIQUE REFERENCES people_private.staff_corrections(id),
 approved boolean NOT NULL,confirmed_actual_record boolean NOT NULL,
 note text NOT NULL CHECK(length(trim(note))>0),actor_id uuid NOT NULL REFERENCES auth.users(id),
 recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),review_order bigint NOT NULL DEFAULT nextval('people_private.staff_review_order'),
 CHECK(NOT approved OR confirmed_actual_record));
CREATE TABLE people_private.staff_manual_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES people_private.sessions(id),
 proposal_id uuid NOT NULL REFERENCES people_private.staff_corrections(id),kind text NOT NULL CHECK(kind IN('start','temporary_exit','return','end')),
 occurred_at timestamptz,recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 actor_id uuid NOT NULL REFERENCES auth.users(id),ledger_order bigint NOT NULL DEFAULT nextval('people_private.staff_ledger_order'));
CREATE TABLE people_private.staff_projections(
 session_id uuid PRIMARY KEY REFERENCES people_private.sessions(id),state text NOT NULL,
 effective_opened_at timestamptz,effective_last_event_at timestamptz,last_recorded_at timestamptz NOT NULL,
 has_unknown_times boolean NOT NULL,voided boolean NOT NULL DEFAULT false,event_count integer NOT NULL,
 revised_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE FUNCTION people_private.staff_effective(s uuid) RETURNS TABLE(
 event_id uuid,kind text,occurred_at timestamptz,recorded_at timestamptz,ledger_order bigint,method text,corrected boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH base AS(
 SELECT e.id,e.kind,e.recorded_at AS original_time,e.recorded_at,o.ledger_order,'rfid_unverified'::text AS method FROM people_private.presence_events e JOIN people_private.staff_original_order o ON o.event_id=e.id WHERE e.session_id=s
 UNION ALL SELECT e.id,e.kind,e.occurred_at,e.recorded_at,e.ledger_order,'manual_confirmed_record' FROM people_private.staff_manual_events e WHERE e.session_id=s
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
CREATE FUNCTION people_private.staff_fingerprint(s uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT encode(sha256(convert_to(coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.ledger_order)::text FROM people_private.staff_effective(s) e),'[]'),'UTF8')),'hex');
$$;
CREATE FUNCTION people_private.staff_reproject(s uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e record; current_state text:='off_shift'; previous_known timestamptz; opened timestamptz;
 last_actual timestamptz; last_recorded timestamptz:=people_private.clock_now(); unknowns boolean:=false; n integer:=0;
BEGIN
 FOR e IN SELECT * FROM people_private.staff_effective(s) ORDER BY ledger_order LOOP
  IF e.occurred_at IS NOT NULL AND previous_known IS NOT NULL AND e.occurred_at<previous_known THEN RAISE EXCEPTION 'Correction makes known times run backwards; propose a consistent batch'; END IF;
  IF e.occurred_at IS NOT NULL THEN previous_known:=e.occurred_at; ELSE unknowns:=true; END IF;
  IF e.kind='start' AND current_state='off_shift' THEN current_state:='inside';opened:=e.occurred_at;
  ELSIF e.kind='temporary_exit' AND current_state='inside' THEN current_state:='away';
  ELSIF e.kind='return' AND current_state='away' THEN current_state:='inside';
  ELSIF e.kind='end' AND current_state IN('inside','away') THEN current_state:='ended';
  ELSE RAISE EXCEPTION 'Correction creates an invalid staff action sequence'; END IF;
  last_actual:=e.occurred_at;last_recorded:=e.recorded_at;n:=n+1;
 END LOOP;
 IF n=0 THEN current_state:='ended';unknowns:=true; END IF;
 INSERT INTO people_private.staff_projections(session_id,state,effective_opened_at,effective_last_event_at,last_recorded_at,has_unknown_times,voided,event_count)
 VALUES(s,current_state,opened,last_actual,last_recorded,unknowns,n=0,n)
 ON CONFLICT(session_id) DO UPDATE SET state=EXCLUDED.state,effective_opened_at=EXCLUDED.effective_opened_at,
 effective_last_event_at=EXCLUDED.effective_last_event_at,last_recorded_at=EXCLUDED.last_recorded_at,
 has_unknown_times=EXCLUDED.has_unknown_times,voided=EXCLUDED.voided,event_count=EXCLUDED.event_count,revised_at=people_private.clock_now();
 UPDATE people_private.sessions SET state=current_state,last_event_at=last_recorded WHERE id=s;
END $$;
CREATE FUNCTION people_private.staff_event_project_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN INSERT INTO people_private.staff_original_order(event_id) VALUES(NEW.id); PERFORM people_private.staff_reproject(NEW.session_id); RETURN NEW; END $$;
CREATE TRIGGER staff_original_projection AFTER INSERT ON people_private.presence_events FOR EACH ROW EXECUTE FUNCTION people_private.staff_event_project_trigger();
DO $$ DECLARE s uuid; BEGIN FOR s IN SELECT id FROM people_private.sessions LOOP PERFORM people_private.staff_reproject(s); END LOOP; END $$;
CREATE FUNCTION public.cms_staff_correction_propose(p_casino uuid,p_employee uuid,p_session uuid,p_changes jsonb,p_reason text,p_source_reference text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; replay jsonb; pid uuid; item jsonb; fingerprint text; target uuid; prospective uuid:=gen_random_uuid();
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 replay:=people_private.op_begin(u,p_request,'staff_correction',jsonb_build_array(p_casino,p_employee,p_session,p_changes,p_reason,p_source_reference));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 IF nullif(trim(p_reason),'') IS NULL OR nullif(trim(p_source_reference),'') IS NULL THEN RAISE EXCEPTION 'Reason and actual source reference required'; END IF;
 IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Provide a bounded correction batch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino) THEN RAISE EXCEPTION 'Employee unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 IF p_session IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino AND employee_id=p_employee) THEN RAISE EXCEPTION 'Staff session unavailable'; END IF;
  fingerprint:=people_private.staff_fingerprint(p_session);
 ELSE
  IF p_changes->0->>'operation'<>'append_manual' OR p_changes->0->>'event_kind'<>'start' THEN RAISE EXCEPTION 'A new manual session must explicitly start'; END IF;
  fingerprint:='new_session';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_changes) c WHERE c ? 'target_event_id' GROUP BY c->>'target_event_id' HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate target in correction batch'; END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
  IF coalesce(item->>'operation','') NOT IN('change_time','void','append_manual') THEN RAISE EXCEPTION 'Unknown correction operation'; END IF;
  IF item->>'operation'<>'void' THEN
   IF NOT(item ? 'occurred_at') THEN RAISE EXCEPTION 'Explicit actual timestamp or null for unknown is required'; END IF;
   IF (item->>'occurred_at')::timestamptz>people_private.clock_now() THEN RAISE EXCEPTION 'Actual attendance time cannot be in the future'; END IF;
  END IF;
  IF item->>'operation'='append_manual' THEN
   IF coalesce(item->>'event_kind','') NOT IN('start','temporary_exit','return','end') THEN RAISE EXCEPTION 'Explicit manual action required'; END IF;
  ELSE
   target:=(people_private.require_text(item,'target_event_id'))::uuid;
   IF p_session IS NULL OR NOT EXISTS(SELECT 1 FROM people_private.staff_effective(p_session) e WHERE e.event_id=target) THEN RAISE EXCEPTION 'Target must be an effective event in this staff session'; END IF;
  END IF;
 END LOOP;
 INSERT INTO people_private.staff_corrections(casino_id,employee_id,session_id,prospective_session_id,changes,reason,source_reference,base_fingerprint,actor_id)
 VALUES(p_casino,p_employee,p_session,prospective,p_changes,p_reason,p_source_reference,fingerprint,u) RETURNING id INTO pid;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('proposal_id',pid,'status','pending'));
END $$;
CREATE FUNCTION public.cms_staff_correction_review(p_proposal uuid,p_approve boolean,p_confirmed_actual_record boolean,p_note text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p people_private.staff_corrections; u uuid; replay jsonb; sid uuid; item jsonb; rid uuid; prior_state text;
BEGIN
 SELECT * INTO p FROM people_private.staff_corrections WHERE id=p_proposal;
 IF NOT FOUND THEN RAISE EXCEPTION 'Proposal unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.authorize(p.casino_id,'cards');
 replay:=people_private.op_begin(u,p_request,'staff_review',jsonb_build_array(p_proposal,p_approve,p_confirmed_actual_record,p_note));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 IF u=p.actor_id THEN RAISE EXCEPTION 'A different manager/HR must review this correction'; END IF;
 IF nullif(trim(p_note),'') IS NULL THEN RAISE EXCEPTION 'Approval/rejection reason required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p.casino_id::text||p.employee_id::text,0));
 IF EXISTS(SELECT 1 FROM people_private.staff_correction_reviews WHERE proposal_id=p.id) THEN RAISE EXCEPTION 'Proposal already reviewed'; END IF;
 IF p_approve THEN
  IF p_confirmed_actual_record IS DISTINCT FROM true THEN RAISE EXCEPTION 'Approver must confirm the actual source; do not invent times'; END IF;
  IF p.session_id IS NOT NULL AND people_private.staff_fingerprint(p.session_id)<>p.base_fingerprint THEN RAISE EXCEPTION 'Session changed since proposal; create a new reviewed correction'; END IF;
 END IF;
 INSERT INTO people_private.staff_correction_reviews(proposal_id,approved,confirmed_actual_record,note,actor_id)
 VALUES(p.id,p_approve,coalesce(p_confirmed_actual_record,false),p_note,u) RETURNING id INTO rid;
 IF p_approve THEN
  sid:=coalesce(p.session_id,p.prospective_session_id);
  IF p.session_id IS NULL THEN
   INSERT INTO people_private.sessions(id,casino_id,employee_id,plan_snapshot,unplanned_reason,state,opened_at,last_event_at)
   VALUES(sid,p.casino_id,p.employee_id,NULL,'Approved manual source: '||p.reason,'ended',people_private.clock_now(),people_private.clock_now());
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p.changes) LOOP
   IF item->>'operation'='append_manual' THEN
    INSERT INTO people_private.staff_manual_events(session_id,proposal_id,kind,occurred_at,actor_id)
    VALUES(sid,p.id,item->>'event_kind',(item->>'occurred_at')::timestamptz,u);
   END IF;
  END LOOP;
  PERFORM people_private.staff_reproject(sid);
 END IF;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('proposal_id',p.id,'review_id',rid,'approved',p_approve,'session_id',sid));
END $$;
CREATE FUNCTION public.cms_staff_correction_context(p_casino uuid,p_session uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; events jsonb;
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 IF p_session IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino) THEN RAISE EXCEPTION 'Staff session unavailable'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY ledger_order),'[]'::jsonb) INTO events FROM people_private.staff_effective(p_session) e;
 END IF;
 RETURN jsonb_build_object('actor_id',u,'can_review',people_private.role_is(u,ARRAY['manager','hr','super_admin']),
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'label',e.full_name||' · '||e.department) ORDER BY e.full_name) FROM public.employees e WHERE casino_id=p_casino),'[]'::jsonb),
 'sessions',coalesce((SELECT jsonb_agg(sj ORDER BY event_time DESC) FROM(
  SELECT to_jsonb(s)||jsonb_build_object('full_name',e.full_name,'projection',to_jsonb(p)) AS sj,s.last_event_at AS event_time
  FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id LEFT JOIN people_private.staff_projections p ON p.session_id=s.id
  WHERE s.casino_id=p_casino ORDER BY s.last_event_at DESC LIMIT 200) limited),'[]'::jsonb),
 'events',coalesce(events,'[]'::jsonb),
 'proposals',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('review',to_jsonb(r)) ORDER BY p.recorded_at DESC)
  FROM people_private.staff_corrections p LEFT JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id WHERE p.casino_id=p_casino),'[]'::jsonb));
END $$;
CREATE FUNCTION public.cms_staff_board_v2(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b jsonb; presence_json jsonb;
BEGIN
 b:=public.cms_staff_board(p_casino);
 SELECT coalesce(jsonb_agg(v||jsonb_build_object('effective_opened_at',p.effective_opened_at,'effective_last_event_at',p.effective_last_event_at,
 'last_recorded_at',coalesce(p.last_recorded_at,(v->>'last_event_at')::timestamptz),'has_unknown_times',coalesce(p.has_unknown_times,false))),'[]'::jsonb)
 INTO presence_json FROM jsonb_array_elements(b->'presence') v LEFT JOIN people_private.staff_projections p ON p.session_id=(v->>'session_id')::uuid;
 RETURN jsonb_set(b,'{presence}',presence_json);
END $$;
DO $$ DECLARE t text; f regprocedure;
BEGIN
 FOREACH t IN ARRAY ARRAY['staff_original_order','staff_corrections','staff_correction_reviews','staff_manual_events','staff_projections'] LOOP
  EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON TABLE people_private.%I FROM PUBLIC,anon,authenticated',t);
  IF t<>'staff_projections' THEN EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.%I FOR EACH ROW EXECUTE FUNCTION people_private.immutable()',t); END IF;
 END LOOP;
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN('cms_staff_correction_propose','cms_staff_correction_review','cms_staff_correction_context','cms_staff_board_v2') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f);
 END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA people_private FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.cms_staff_card_manage_v2(p_casino uuid,p_employee uuid,p_action text,p_uid text,p_reason text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; replay jsonb; card uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cards');
 replay:=people_private.op_begin(u,p_request,'card_manage_v2',jsonb_build_array(p_casino,p_employee,p_action,p_uid,p_reason));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 card:=public.cms_staff_card_manage(p_casino,p_employee,p_action,p_uid,p_reason);
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('card_id',card,'action',p_action));
END $$;
REVOKE EXECUTE ON FUNCTION public.cms_staff_card_manage(uuid,uuid,text,text,text) FROM authenticated;
REVOKE ALL ON FUNCTION public.cms_staff_card_manage_v2(uuid,uuid,text,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_card_manage_v2(uuid,uuid,text,text,text,uuid) TO authenticated;
