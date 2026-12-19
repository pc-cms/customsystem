-- Attendance correction decisions apply to staff-enabled casinos and locally scoped roles.
-- Device facts, request authors, decision actors, original timestamps and payroll are unchanged.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.authorize(c uuid,area text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); enabled boolean; allowed boolean;
BEGIN
 SELECT CASE WHEN area IN ('presence','cards','corrections') THEN reception_staff ELSE disciplinary_cases END INTO enabled
 FROM people_private.flags WHERE casino_id=c;
 allowed:=people_private.local_scope(u,c) AND people_private.role_is(u,
  CASE area
   WHEN 'presence' THEN ARRAY['reception','manager','hr','super_admin']
   WHEN 'cards' THEN ARRAY['manager','hr','super_admin']
    WHEN 'corrections' THEN ARRAY['manager','hr','super_admin','finance_manager']
   WHEN 'intake' THEN ARRAY['surveillance','manager','hr','super_admin']
   ELSE ARRAY['manager','hr','super_admin'] END);
 IF enabled IS DISTINCT FROM true OR allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'People module unavailable for this location or role' USING ERRCODE='42501'; END IF;
 RETURN u;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_correction_review(p_proposal uuid,p_approve boolean,p_confirmed_actual_record boolean,p_note text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p people_private.staff_corrections; u uuid; replay jsonb; sid uuid; item jsonb; rid uuid; prior_state text;
BEGIN
 SELECT * INTO p FROM people_private.staff_corrections WHERE id=p_proposal;
 IF NOT FOUND THEN RAISE EXCEPTION 'Proposal unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.authorize(p.casino_id,'corrections');
 replay:=people_private.op_begin(u,p_request,'staff_review',jsonb_build_array(p_proposal,p_approve,p_confirmed_actual_record,p_note));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_staff_correction_context(p_casino uuid,p_session uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 u uuid:=auth.uid();
 finance_only boolean:=people_private.role_is(u,ARRAY['finance_manager']) AND NOT people_private.role_is(u,ARRAY['reception','manager','hr','super_admin']);
 events jsonb;
BEGIN
 IF finance_only THEN
  PERFORM people_private.authorize(p_casino,'corrections');
 ELSE
  PERFORM people_private.authorize(p_casino,'presence');
 END IF;
 IF p_session IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino) THEN RAISE EXCEPTION 'Staff session unavailable'; END IF;
  -- Finance can inspect evidence for a correction, not unrelated session histories.
  IF finance_only AND NOT EXISTS(
   SELECT FROM people_private.staff_corrections p
   WHERE p.casino_id=p_casino AND p.session_id=p_session
  ) THEN RAISE insufficient_privilege; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY ledger_order),'[]'::jsonb) INTO events FROM people_private.staff_effective(p_session) e;
 END IF;
 RETURN jsonb_build_object('actor_id',u,'can_review',people_private.role_is(u,ARRAY['manager','hr','super_admin','finance_manager']),
 'can_review_own',true,
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'label',e.full_name||' · '||e.department,'has_card',NOT finance_only AND EXISTS(SELECT 1 FROM people_private.cards k WHERE k.casino_id=p_casino AND k.employee_id=e.id AND k.revoked_at IS NULL)) ORDER BY e.full_name) FROM public.employees e WHERE e.casino_id=p_casino AND (
   (NOT finance_only AND e.deleted_at IS NULL AND e.payroll_status='active') OR
   (finance_only AND EXISTS(SELECT FROM people_private.staff_corrections p
    WHERE p.casino_id=p_casino AND p.employee_id=e.id))
  )),'[]'::jsonb),
 'sessions',coalesce((SELECT jsonb_agg(sj ORDER BY event_time DESC) FROM(
  SELECT to_jsonb(s)||jsonb_build_object('full_name',e.full_name,'projection',to_jsonb(p)) AS sj,s.last_event_at AS event_time
  FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id LEFT JOIN people_private.staff_projections p ON p.session_id=s.id
  WHERE NOT finance_only AND s.casino_id=p_casino ORDER BY s.last_event_at DESC LIMIT 200) limited),'[]'::jsonb),
 'events',coalesce(events,'[]'::jsonb),
 'proposals',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('review',to_jsonb(r)) ORDER BY p.recorded_at DESC)
  FROM people_private.staff_corrections p LEFT JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id WHERE p.casino_id=p_casino),'[]'::jsonb));
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_people_capabilities(p_casino uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'presence',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin']),
  'staff_actual',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin'])
   AND EXISTS(SELECT 1 FROM people_private.staff_actual_sites a WHERE a.casino_id=p_casino AND a.enabled),
  'staff_corrections',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
    AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin','finance_manager']),
  'intake',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino) AND people_private.role_is(auth.uid(),ARRAY['surveillance','manager','hr','super_admin']),
 'cases',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin']))
 FROM (SELECT 1) s LEFT JOIN people_private.flags f ON f.casino_id=p_casino;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_correction_review(uuid,boolean,boolean,text,uuid),
 public.cms_staff_correction_context(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_correction_review(uuid,boolean,boolean,text,uuid),
 public.cms_staff_correction_context(uuid,uuid) TO authenticated;
