-- Opt-in extension of 0073. Leave is an overlay, never edits published rota or salary.
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS people_private.hr_leave (
 id uuid PRIMARY KEY, casino_id uuid NOT NULL REFERENCES public.casinos,
 employee_id uuid NOT NULL REFERENCES public.employees, first_day date NOT NULL,
 last_day date NOT NULL, kind text NOT NULL CHECK(kind IN ('Annual','Sick','Unpaid')),
 days numeric NOT NULL CHECK(days>0 AND days<=last_day-first_day+1),
 requester uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(),
 CHECK(last_day>=first_day AND last_day-first_day<=365)
);
CREATE TABLE IF NOT EXISTS people_private.hr_leave_log (
 request_id uuid NOT NULL REFERENCES people_private.hr_leave, step smallint NOT NULL,
 actor uuid NOT NULL, action text NOT NULL, reason text NOT NULL, at_time timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request_id,step)
);
CREATE TABLE IF NOT EXISTS people_private.hr_numbers (
 casino_id uuid NOT NULL REFERENCES public.casinos, employee_id uuid PRIMARY KEY REFERENCES public.employees,
 employee_no text NOT NULL CHECK(employee_no ~ '^[A-Z0-9][A-Z0-9_-]{0,23}$'),
 assigned_by uuid NOT NULL, assigned_at timestamptz NOT NULL DEFAULT now(), UNIQUE(casino_id,employee_no)
);
ALTER TABLE people_private.hr_leave ENABLE ROW LEVEL SECURITY;
ALTER TABLE people_private.hr_leave_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE people_private.hr_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.hr_leave,people_private.hr_leave_log,people_private.hr_numbers FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.hr_scope(c uuid,editing boolean DEFAULT false) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; h text; d date:=(people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
 u:=people_private.authorize(c,'cards');
 IF NOT EXISTS(SELECT FROM people_private.staff_actual_sites WHERE casino_id=c AND enabled) THEN RAISE EXCEPTION 'HR pilot inactive'; END IF;
 IF people_private.role_is(u,ARRAY['super_admin']) THEN RETURN '-infinity'::date; END IF;
 SELECT day_horizon::text INTO h FROM public.effective_module_perms(u) WHERE module_key='staff_master' AND can_view AND (NOT editing OR can_write);
 IF h IS NULL THEN RAISE EXCEPTION 'Staff access required'; END IF;
 RETURN CASE h WHEN 'all' THEN '-infinity'::date WHEN '30d' THEN d-29 WHEN '7d' THEN d-6 ELSE d END;
END $$;
REVOKE ALL ON FUNCTION people_private.hr_scope(uuid,boolean) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_hr_month(p_casino uuid,p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE lo date:=greatest(people_private.hr_scope(p_casino),p_month); hi date:=(p_month+interval '1 month')::date;
BEGIN
 IF p_month IS NULL OR extract(day FROM p_month)<>1 OR lo>=hi THEN RAISE EXCEPTION 'Month outside allowed range'; END IF;
 RETURN jsonb_build_object('from_day',lo,'actual',coalesce((SELECT jsonb_agg(f.item||jsonb_build_object('plan_key',s.plan_snapshot->>'plan_key') ORDER BY f.ord)
 FROM jsonb_array_elements(public.cms_staff_actual_month(p_casino,p_month)) WITH ORDINALITY f(item,ord)
 JOIN people_private.sessions s ON s.id=(f.item->>'id')::uuid AND s.casino_id=p_casino),'[]'),
 'balances',coalesce((SELECT jsonb_object_agg(e.id,jsonb_build_object(
 'earned',coalesce(e.annual_leave_earned,0),'used',coalesce(e.annual_leave_used,0),'sold',coalesce(e.annual_leave_sold,0),
 'approved',coalesce((SELECT sum(r.days) FROM people_private.hr_leave r WHERE r.employee_id=e.id AND r.casino_id=p_casino AND r.kind='Annual'
 AND (SELECT action FROM people_private.hr_leave_log WHERE request_id=r.id ORDER BY step DESC LIMIT 1)='Approved'),0)))
 FROM public.employees e WHERE e.casino_id=p_casino AND e.deleted_at IS NULL),'{}'),
 'plans',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.plan_date,p.starts_at,p.plan_key)
 FROM generate_series(0,hi-lo-1) i CROSS JOIN LATERAL people_private.plans(p_casino,lo+i) p),'[]'),
 'leave',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('log',
  coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.step) FROM people_private.hr_leave_log a WHERE a.request_id=l.id),'[]')) ORDER BY l.requested_at DESC)
 FROM people_private.hr_leave l WHERE l.casino_id=p_casino AND l.first_day>=people_private.hr_scope(p_casino)
 AND l.first_day<hi AND l.last_day>=lo),'[]'));
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_hr_number(p_casino uuid,p_employee uuid DEFAULT NULL,p_number text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM people_private.hr_scope(p_casino,p_employee IS NOT NULL);
 IF p_employee IS NOT NULL THEN
  IF NOT people_private.role_is(auth.uid(),ARRAY['hr','super_admin']) OR NOT EXISTS(
   SELECT 1 FROM public.employees WHERE id=p_employee AND casino_id=p_casino AND deleted_at IS NULL)
  THEN RAISE EXCEPTION 'HR and active local employee required'; END IF;
  INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,assigned_by)
  VALUES(p_casino,p_employee,upper(trim(p_number)),auth.uid()) ON CONFLICT(employee_id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM people_private.hr_numbers WHERE casino_id=p_casino AND employee_id=p_employee AND employee_no=upper(trim(p_number)))
  THEN RAISE EXCEPTION 'Employee number already assigned'; END IF;
 END IF;
 RETURN coalesce((SELECT jsonb_object_agg(employee_id,employee_no) FROM people_private.hr_numbers WHERE casino_id=p_casino),'{}');
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_hr_leave(p_casino uuid,p_id uuid,p_action text,p_data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); l people_private.hr_leave; last_action text; manager_id uuid; d date:=people_private.hr_scope(p_casino,true);
 emp uuid; reason text:=nullif(trim(p_data->>'reason'),''); next_step int; used_days numeric; available numeric;
BEGIN
 IF reason IS NULL OR length(reason)>500 THEN RAISE EXCEPTION 'Short reason required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('leave:'||p_casino::text,0));
 SELECT * INTO l FROM people_private.hr_leave WHERE id=p_id AND casino_id=p_casino FOR UPDATE;
 IF p_action='Request' THEN
  emp:=(p_data->>'employee')::uuid;
  IF l.id IS NOT NULL THEN
   IF l.requester=u AND l.employee_id=emp AND l.first_day=(p_data->>'first')::date AND l.last_day=(p_data->>'last')::date
    AND l.kind=p_data->>'kind' AND l.days=(p_data->>'days')::numeric AND EXISTS(SELECT 1 FROM people_private.hr_leave_log WHERE request_id=p_id AND step=1 AND hr_leave_log.reason=trim(p_data->>'reason')) THEN RETURN p_id; END IF;
   RAISE EXCEPTION 'Request already recorded';
  END IF;
  IF (p_data->>'first')::date<d OR NOT EXISTS(SELECT 1 FROM public.employees WHERE id=emp AND casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active')
  THEN RAISE EXCEPTION 'Employee or dates unavailable'; END IF;
  IF EXISTS(SELECT 1 FROM people_private.hr_leave a WHERE a.casino_id=p_casino AND a.employee_id=emp
   AND a.first_day<=(p_data->>'last')::date AND a.last_day>=(p_data->>'first')::date
   AND NOT EXISTS(SELECT 1 FROM people_private.hr_leave_log WHERE request_id=a.id AND action IN ('Rejected','Cancelled')))
   THEN RAISE EXCEPTION 'Overlapping leave request'; END IF;
  INSERT INTO people_private.hr_leave(id,casino_id,employee_id,first_day,last_day,kind,days,requester)
   VALUES(p_id,p_casino,emp,(p_data->>'first')::date,(p_data->>'last')::date,p_data->>'kind',(p_data->>'days')::numeric,u);
  next_step:=1;
 ELSE
  IF l.id IS NULL OR l.first_day<d THEN RAISE EXCEPTION 'Request unavailable'; END IF;
  SELECT action,step+1 INTO last_action,next_step FROM people_private.hr_leave_log WHERE request_id=p_id ORDER BY step DESC LIMIT 1;
  SELECT actor INTO manager_id FROM people_private.hr_leave_log WHERE request_id=p_id AND action='Manager approved';
  IF p_action='Cancelled' AND last_action IN('Request','Manager approved','Approved') AND
    (people_private.role_is(u,ARRAY['hr','super_admin']) OR (l.requester=u AND last_action='Request')) THEN NULL;
  ELSIF last_action='Request' AND u<>l.requester AND p_action IN ('Manager approved','Rejected') AND people_private.role_is(u,ARRAY['manager','super_admin']) THEN NULL;
  ELSIF last_action='Manager approved' AND u<>manager_id AND p_action IN ('Approved','Rejected') AND people_private.role_is(u,ARRAY['hr','super_admin']) THEN NULL;
  ELSE RAISE EXCEPTION 'Invalid leave transition or reviewer'; END IF;
  IF p_action='Approved' THEN
   SELECT coalesce(annual_leave_earned,0)-coalesce(annual_leave_used,0)-coalesce(annual_leave_sold,0) INTO available FROM public.employees
    WHERE casino_id=p_casino AND id=l.employee_id AND deleted_at IS NULL AND payroll_status='active' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Employee no longer active'; END IF;
   SELECT coalesce(sum(a.days),0) INTO used_days FROM people_private.hr_leave a WHERE a.employee_id=l.employee_id AND a.casino_id=p_casino AND a.kind='Annual'
    AND (SELECT action FROM people_private.hr_leave_log WHERE request_id=a.id ORDER BY step DESC LIMIT 1)='Approved';
   IF l.kind='Annual' AND available<used_days+l.days THEN RAISE EXCEPTION 'Insufficient annual balance'; END IF;
  END IF;
 END IF;
 INSERT INTO people_private.hr_leave_log VALUES(p_id,next_step,u,p_action,reason,now());
 RETURN p_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_hr_month(uuid,date),public.cms_hr_number(uuid,uuid,text),public.cms_hr_leave(uuid,uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_hr_month(uuid,date),public.cms_hr_number(uuid,uuid,text),public.cms_hr_leave(uuid,uuid,text,jsonb) TO authenticated;

--> statement-breakpoint
-- Same ACL and predicates as 0061. Include only the recorded action deadline.
CREATE OR REPLACE FUNCTION public.cms_case_inbox_v2(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'full_name',m.subject_snapshot->>'full_name','department',m.subject_snapshot->>'department',
 'employee_id',m.employee_id,'state',m.state,'version',m.version,'action_due_at',m.action_due_at,'manager_id',m.manager_id,'hr_id',m.hr_id,'created_at',m.created_at,
 'incident_ids',(SELECT jsonb_agg(incident_id ORDER BY created_at,id) FROM people_private.cases WHERE matter_id=m.id),
 'referred',EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m.id)) ORDER BY m.created_at)
 FROM people_private.matters m WHERE m.casino_id=p_casino AND (m.manager_id=u OR m.hr_id=u OR people_private.role_is(u,ARRAY['hr','super_admin'])
 OR EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m.id AND chair_id=u))),'[]'::jsonb);
END $$;
