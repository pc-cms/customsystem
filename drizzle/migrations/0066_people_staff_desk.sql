-- Staff-card preview is read-only; recording an attendance event is always a separate explicit action.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
CREATE FUNCTION public.cms_staff_card_lookup(p_casino uuid,p_uid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c record; b jsonb;
BEGIN
 PERFORM people_private.authorize(p_casino,'presence');
 IF nullif(trim(p_uid),'') IS NULL OR length(p_uid)>128 THEN RAISE EXCEPTION 'Scan a personal staff card'; END IF;
 IF EXISTS(SELECT 1 FROM public.player_cards WHERE rfid_uid=trim(p_uid)) THEN RAISE EXCEPTION 'This is a guest card. Use guest check-in'; END IF;
 SELECT k.employee_id,k.revoked_at,e.full_name,e.department INTO c
 FROM people_private.cards k JOIN public.employees e ON e.id=k.employee_id AND e.casino_id=k.casino_id
 WHERE k.casino_id=p_casino AND k.uid_digest=encode(sha256(convert_to(p_casino::text||':'||trim(p_uid),'UTF8')),'hex')
 AND e.deleted_at IS NULL AND e.payroll_status='active';
 IF NOT FOUND THEN RETURN jsonb_build_object('found',false); END IF;
 b:=public.cms_staff_board_v2(p_casino);
 RETURN jsonb_build_object('found',true,'active',c.revoked_at IS NULL,
 'employee',jsonb_build_object('id',c.employee_id,'label',c.full_name||' · '||c.department),
 'plans',coalesce((SELECT jsonb_agg(v) FROM jsonb_array_elements(b->'plans') v WHERE v->>'employee_id'=c.employee_id::text),'[]'::jsonb),
 'presence',(SELECT v FROM jsonb_array_elements(b->'presence') v WHERE v->>'employee_id'=c.employee_id::text LIMIT 1),
 'observed_at',b->'observed_at');
END $$;
REVOKE ALL ON FUNCTION public.cms_staff_card_lookup(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_card_lookup(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cms_staff_correction_context(p_casino uuid,p_session uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; events jsonb;
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 IF p_session IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino) THEN RAISE EXCEPTION 'Staff session unavailable'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY ledger_order),'[]'::jsonb) INTO events FROM people_private.staff_effective(p_session) e;
 END IF;
 RETURN jsonb_build_object('actor_id',u,'can_review',people_private.role_is(u,ARRAY['manager','hr','super_admin']),
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'label',e.full_name||' · '||e.department,'has_card',EXISTS(SELECT 1 FROM people_private.cards k WHERE k.casino_id=p_casino AND k.employee_id=e.id AND k.revoked_at IS NULL)) ORDER BY e.full_name) FROM public.employees e WHERE casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active'),'[]'::jsonb),
 'sessions',coalesce((SELECT jsonb_agg(sj ORDER BY event_time DESC) FROM(
  SELECT to_jsonb(s)||jsonb_build_object('full_name',e.full_name,'projection',to_jsonb(p)) AS sj,s.last_event_at AS event_time
  FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id LEFT JOIN people_private.staff_projections p ON p.session_id=s.id
  WHERE s.casino_id=p_casino ORDER BY s.last_event_at DESC LIMIT 200) limited),'[]'::jsonb),
 'events',coalesce(events,'[]'::jsonb),
 'proposals',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('review',to_jsonb(r)) ORDER BY p.recorded_at DESC)
  FROM people_private.staff_corrections p LEFT JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id WHERE p.casino_id=p_casino),'[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION public.cms_staff_correction_context(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_correction_context(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION people_private.staff_effective(s uuid) RETURNS TABLE(
 event_id uuid,kind text,occurred_at timestamptz,recorded_at timestamptz,ledger_order bigint,method text,corrected boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH base AS(
 SELECT e.id,e.kind,e.recorded_at AS original_time,e.recorded_at,o.ledger_order,CASE WHEN e.method='manual_observation' THEN 'manual_observation' ELSE 'rfid_unverified' END::text AS method FROM people_private.presence_events e JOIN people_private.staff_original_order o ON o.event_id=e.id WHERE e.session_id=s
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

-- Manual check-in/out is a new observed fact. Only retrospective corrections need independent approval.
ALTER TABLE people_private.presence_events ALTER COLUMN card_id DROP NOT NULL;
ALTER TABLE people_private.presence_events DROP CONSTRAINT presence_events_method_check;
ALTER TABLE people_private.presence_events DROP CONSTRAINT presence_events_verification_check;
ALTER TABLE people_private.presence_events ADD CONSTRAINT staff_presence_source_check CHECK(
 (method='rfid_keyboard' AND card_id IS NOT NULL AND verification='unverified') OR
 (method='manual_observation' AND card_id IS NULL AND verification='operator_confirmed')
);
CREATE FUNCTION public.cms_staff_manual_record(p_casino uuid,p_employee uuid,p_kind text,p_device text,p_request uuid,
 p_plan_key text DEFAULT NULL,p_unplanned_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; replay jsonb; s people_private.sessions; plan jsonb; evt people_private.presence_events; next_state text;
 d date:=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date; fp text;
BEGIN
 u:=people_private.authorize(p_casino,'presence');
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN('start','temporary_exit','return','end')
 OR nullif(trim(p_device),'') IS NULL OR length(p_device)>120 THEN RAISE EXCEPTION 'Invalid manual attendance request'; END IF;
 replay:=people_private.op_begin(u,p_request,'manual_presence',jsonb_build_array(p_casino,p_employee,p_kind,p_device,p_plan_key,p_unplanned_reason));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active') THEN RAISE EXCEPTION 'Active staff member unavailable'; END IF;
 SELECT * INTO s FROM people_private.sessions WHERE casino_id=p_casino AND employee_id=p_employee AND state<>'ended' FOR UPDATE;
 IF p_kind='start' THEN
  IF s.id IS NOT NULL THEN RAISE EXCEPTION 'Shift already open'; END IF;
  IF p_plan_key IS NOT NULL THEN
   SELECT to_jsonb(p) INTO plan FROM (SELECT * FROM people_private.plans(p_casino,d) UNION ALL SELECT * FROM people_private.plans(p_casino,d-1)) p WHERE p.plan_key=p_plan_key AND p.employee_id=p_employee;
   IF plan IS NULL THEN RAISE EXCEPTION 'Scheduled shift does not match this staff member'; END IF;
  ELSIF nullif(trim(p_unplanned_reason),'') IS NULL THEN RAISE EXCEPTION 'Reason required for an unplanned arrival'; END IF;
  INSERT INTO people_private.sessions(casino_id,employee_id,plan_snapshot,unplanned_reason,state)
  VALUES(p_casino,p_employee,plan,p_unplanned_reason,'inside') RETURNING * INTO s;
  next_state:='inside';
 ELSE
  IF s.id IS NULL THEN RAISE EXCEPTION 'No open shift'; END IF;
  IF p_kind='temporary_exit' AND s.state='inside' THEN next_state:='away';
  ELSIF p_kind='return' AND s.state='away' THEN next_state:='inside';
  ELSIF p_kind='end' THEN next_state:='ended';
  ELSE RAISE EXCEPTION 'Action conflicts with the last recorded state'; END IF;
 END IF;
 fp:=encode(sha256(convert_to(jsonb_build_array(p_employee,p_kind,p_device,p_plan_key,p_unplanned_reason)::text,'UTF8')),'hex');
 INSERT INTO people_private.presence_events(casino_id,employee_id,session_id,card_id,actor_id,kind,device_label,method,verification,request_id,request_fingerprint)
 VALUES(p_casino,p_employee,s.id,NULL,u,p_kind,p_device,'manual_observation','operator_confirmed',p_request,fp) RETURNING * INTO evt;
 UPDATE people_private.sessions SET state=next_state,last_event_at=evt.recorded_at WHERE id=s.id;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('event_id',evt.id,'session_id',s.id,'kind',evt.kind,'recorded_at',evt.recorded_at,'verification','operator_confirmed','method','manual_observation'));
END $$;
REVOKE ALL ON FUNCTION public.cms_staff_manual_record(uuid,uuid,text,text,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_manual_record(uuid,uuid,text,text,uuid,text,text) TO authenticated;
