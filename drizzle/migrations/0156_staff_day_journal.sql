-- TEST template only: coordinator assigns a new migration after the 1.3.853 train.
--> statement-breakpoint
SET LOCAL lock_timeout='3s';
--> statement-breakpoint
SET LOCAL statement_timeout='60s';
--> statement-breakpoint
DO $$ BEGIN
 IF to_regprocedure('public.cms_staff_correction_save(uuid,uuid,uuid,jsonb,text,text,uuid,text)') IS NULL
 OR to_regclass('people_private.staff_session_rollovers') IS NULL
 OR to_regprocedure('people_private.staff_effective(uuid)') IS NULL
 OR to_regprocedure('public.effective_module_perms(uuid)') IS NULL THEN
 RAISE EXCEPTION 'Staff journal dependency missing'; END IF;
END $$;
--> statement-breakpoint
CREATE TABLE people_private.staff_journal_edits(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL REFERENCES public.casinos(id),employee_id uuid NOT NULL REFERENCES public.employees(id),
 session_id uuid NOT NULL REFERENCES people_private.sessions(id),business_date date NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 reason text NOT NULL CHECK(length(btrim(reason))>0),before_events jsonb NOT NULL,after_events jsonb NOT NULL,
 request_id uuid NOT NULL,UNIQUE(actor_id,request_id)
);
--> statement-breakpoint
CREATE INDEX staff_journal_edits_session ON people_private.staff_journal_edits(session_id,recorded_at,id);
--> statement-breakpoint
ALTER TABLE people_private.staff_journal_edits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.staff_journal_edits FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.staff_journal_edits
 FOR EACH ROW EXECUTE FUNCTION people_private.immutable();

--> statement-breakpoint
CREATE FUNCTION people_private.staff_journal_sessions(c uuid,d date)
RETURNS TABLE(session_id uuid,employee_id uuid,business_date date,date_basis text,check_in_at timestamptz,
 check_out_at timestamptz,last_at timestamptz,last_kind text,state text,events jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH selected AS (
 SELECT s.*,p.effective_opened_at,
 ((coalesce((s.plan_snapshot->>'starts_at')::timestamptz,p.effective_opened_at,s.opened_at)
 AT TIME ZONE 'Africa/Dar_es_Salaam')-interval '7 hours')::date AS business_date,
 CASE WHEN s.plan_snapshot->>'starts_at' IS NOT NULL THEN 'shift' WHEN p.effective_opened_at IS NOT NULL THEN 'actual' ELSE 'unconfirmed' END AS basis
 FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id AND NOT p.voided
 WHERE s.casino_id=c
 )
 SELECT s.id,s.employee_id,s.business_date,s.basis,f.entered,
 CASE WHEN f.last_kind='end' THEN f.last_at END,f.last_at,f.last_kind,s.state,f.events
 FROM selected s CROSS JOIN LATERAL (
 SELECT (array_agg(kind ORDER BY ledger_order))[1] first_kind,
 (array_agg(kind ORDER BY ledger_order DESC))[1] last_kind,
 (array_agg(occurred_at ORDER BY ledger_order))[1] entered,
 (array_agg(occurred_at ORDER BY ledger_order DESC))[1] last_at,
 jsonb_agg(to_jsonb(e) ORDER BY ledger_order) AS events
 FROM people_private.staff_effective(s.id) e
 ) f WHERE s.business_date=d AND f.events IS NOT NULL;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.staff_journal_sessions(uuid,date) FROM PUBLIC,anon,authenticated;

--> statement-breakpoint
CREATE FUNCTION people_private.staff_journal_access(c uuid,editing boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.authorize(c,CASE WHEN editing THEN 'corrections' ELSE 'presence' END);
BEGIN
 IF NOT people_private.role_is(u,ARRAY['super_admin']) AND NOT EXISTS(
 SELECT FROM public.effective_module_perms(u) m WHERE m.module_key='staff_presence'
 AND m.can_view AND (NOT editing OR m.can_write)) THEN RAISE insufficient_privilege; END IF;
 IF editing AND NOT people_private.hr_operator(u) THEN RAISE insufficient_privilege; END IF;
 RETURN u;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.staff_journal_access(uuid,boolean) FROM PUBLIC,anon,authenticated;

--> statement-breakpoint
CREATE FUNCTION public.cms_staff_day_journal(p_casino uuid,p_day date DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.staff_journal_access(p_casino,false);
 today date:=((people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')-interval '7 hours')::date;
 d date:=coalesce(p_day,today); horizon text; oldest date; editing boolean; rows jsonb; n integer;
BEGIN
 SELECT m.day_horizon::text INTO horizon FROM public.effective_module_perms(u) m
 WHERE m.module_key='staff_presence' AND m.can_view;
 oldest:=CASE WHEN people_private.role_is(u,ARRAY['super_admin']) OR horizon='all' THEN '-infinity'::date
 WHEN horizon='30d' THEN today-29 WHEN horizon='7d' THEN today-6 ELSE today END;
 IF NOT isfinite(d) OR d>today OR d<oldest THEN RAISE EXCEPTION 'Business date outside permitted history' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>10000 THEN RAISE EXCEPTION 'Invalid page'; END IF;
 editing:=people_private.hr_operator(u) AND (people_private.role_is(u,ARRAY['super_admin']) OR EXISTS(
 SELECT FROM public.effective_module_perms(u) m WHERE m.module_key='staff_presence' AND m.can_write));
 WITH page AS (
 SELECT j.*,e.full_name,e.department,e.photo_url,s.plan_snapshot->>'shift_code' shift,
 people_private.staff_fingerprint(j.session_id) fingerprint
 FROM people_private.staff_journal_sessions(p_casino,d) j
 JOIN people_private.sessions s ON s.id=j.session_id
 JOIN public.employees e ON e.id=j.employee_id AND e.casino_id=p_casino
 ORDER BY j.check_in_at NULLS LAST,j.session_id LIMIT 101 OFFSET p_offset
 ), shown AS (SELECT * FROM page ORDER BY check_in_at NULLS LAST,session_id LIMIT 100)
 SELECT (SELECT count(*) FROM page),coalesce(jsonb_agg(to_jsonb(v)||jsonb_build_object(
 'classification',coalesce((SELECT category FROM people_private.staff_session_notes WHERE session_id=v.session_id ORDER BY sequence DESC LIMIT 1),'work'),
 'missing_out',v.last_kind<>'end' AND (d<today OR v.state='incomplete'),
 'can_correct',editing AND d>=today-2 AND v.date_basis<>'unconfirmed' AND v.check_in_at IS NOT NULL,
 'audit',coalesce((SELECT jsonb_agg(jsonb_build_object('actor_id',a.actor_id,'actor_name',coalesce((SELECT display_name FROM public.profiles WHERE user_id=a.actor_id LIMIT 1),a.actor_id::text),'at',a.recorded_at,'reason',a.reason,
 'business_date',a.business_date,'before',a.before_events,'after',a.after_events) ORDER BY a.recorded_at,a.id)
 FROM people_private.staff_journal_edits a WHERE a.session_id=v.session_id),'[]'::jsonb)
 ) ORDER BY v.check_in_at NULLS LAST,v.session_id),'[]'::jsonb) INTO n,rows FROM shown v;
 RETURN jsonb_build_object('today',today,'day',d,'timezone','Africa/Dar_es_Salaam','cutoff','07:00',
 'observed_at',people_private.clock_now(),'can_previous',d>oldest,'has_more',n>100,'rows',rows);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_day_journal(uuid,date,integer) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_day_journal(uuid,date,integer) TO authenticated;

--> statement-breakpoint
CREATE FUNCTION public.cms_staff_day_checkout(p_casino uuid,p_session uuid,p_day date,p_at timestamptz,
 p_reason text,p_fingerprint text,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.staff_journal_access(p_casino,true);
 today date:=((people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')-interval '7 hours')::date;
 s people_private.sessions; j record; replay jsonb; result jsonb; change jsonb; ending uuid; before_json jsonb; after_json jsonb;
BEGIN
 replay:=people_private.op_begin(u,p_request,'staff_day_checkout',jsonb_build_array(p_casino,p_session,p_day,p_at,p_reason,p_fingerprint));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 IF p_day IS NULL OR p_day<today-2 OR p_day>today OR NOT isfinite(p_day) THEN
 RAISE EXCEPTION 'Only today and the two preceding business days can be corrected'; END IF;
 PERFORM public.cms_staff_day_journal(p_casino,p_day,0);
 IF p_at IS NULL OR NOT isfinite(p_at) OR p_at>people_private.clock_now() OR nullif(btrim(p_reason),'') IS NULL
 OR length(p_reason)>2000 THEN RAISE EXCEPTION 'Actual checkout time and reason required'; END IF;
 SELECT * INTO s FROM people_private.sessions WHERE id=p_session AND casino_id=p_casino;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||s.employee_id::text,0));
 PERFORM 1 FROM people_private.sessions WHERE id=p_session FOR UPDATE;
 IF p_fingerprint IS NULL OR p_fingerprint IS DISTINCT FROM people_private.staff_fingerprint(p_session) THEN
 RAISE EXCEPTION 'Attendance changed. Reload this business day before saving.'; END IF;
 SELECT * INTO j FROM people_private.staff_journal_sessions(p_casino,p_day) WHERE session_id=p_session;
 IF NOT FOUND OR j.date_basis='unconfirmed' OR j.check_in_at IS NULL THEN RAISE EXCEPTION 'Verify the original shift date first'; END IF;
 SELECT event_id INTO ending FROM people_private.staff_effective(p_session) WHERE kind='end';
 IF (j.events->0->>'kind')<>'start' OR p_at<=j.check_in_at
 OR EXISTS(SELECT FROM people_private.staff_effective(p_session) e WHERE e.kind<>'end' AND (e.occurred_at IS NULL OR e.occurred_at>p_at)) THEN
 RAISE EXCEPTION 'Checkout contradicts recorded shift events'; END IF;
 -- An old missing-out is not treated as an infinite interval. Other actual starts still bound this correction.
 IF EXISTS(SELECT FROM people_private.sessions o JOIN people_private.staff_projections p ON p.session_id=o.id AND NOT p.voided
 WHERE o.casino_id=p_casino AND o.employee_id=s.employee_id AND o.id<>s.id
 AND p.effective_opened_at>=j.check_in_at AND p.effective_opened_at<p_at) THEN
 RAISE EXCEPTION 'Checkout overlaps a later recorded shift'; END IF;
 IF ending IS NOT NULL AND j.check_out_at=p_at THEN RAISE EXCEPTION 'This checkout is already recorded'; END IF;
 before_json:=j.events;
 change:=CASE WHEN ending IS NULL THEN jsonb_build_object('operation','append_manual','event_kind','end','occurred_at',p_at)
 ELSE jsonb_build_object('operation','change_time','target_event_id',ending,'occurred_at',p_at) END;
 result:=public.cms_staff_correction_save(p_casino,s.employee_id,p_session,jsonb_build_array(change),p_reason,
 'Staff day journal · '||p_day::text,gen_random_uuid(),p_fingerprint);
 SELECT jsonb_agg(to_jsonb(e) ORDER BY ledger_order) INTO after_json FROM people_private.staff_effective(p_session) e;
 INSERT INTO people_private.staff_journal_edits(casino_id,employee_id,session_id,business_date,actor_id,reason,before_events,after_events,request_id)
 VALUES(p_casino,s.employee_id,p_session,p_day,u,btrim(p_reason),before_json,after_json,p_request);
 RETURN people_private.op_finish(u,p_request,result||jsonb_build_object('business_date',p_day,'status','saved'));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_day_checkout(uuid,uuid,date,timestamptz,text,text,uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_day_checkout(uuid,uuid,date,timestamptz,text,text,uuid) TO authenticated;
