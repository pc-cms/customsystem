DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.cms_hr_today(uuid)')) IS DISTINCT FROM '46f7faf63392dc4a8b1eb8e3e88a0c1c'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.cms_hr_cctv_directory(uuid)')) IS DISTINCT FROM '44236c68b857659de81968fbb4720b8f'
 OR NOT EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='employees'
      AND policyname='hr_cctv_directory_0134' AND permissive='RESTRICTIVE')
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.employees'::regclass)
 THEN RAISE EXCEPTION 'Unexpected HR functions or employee RLS baseline'; END IF;
END $guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_hr_today(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid:=auth.uid();
 stamp timestamptz:=people_private.clock_now();
 d date:=((stamp AT TIME ZONE 'Africa/Dar_es_Salaam')-interval '7 hours')::date;
 start_at timestamptz:=(d+time '07:00') AT TIME ZONE 'Africa/Dar_es_Salaam';
 admin boolean:=people_private.role_is(actor,ARRAY['super_admin']);
 office boolean:=people_private.role_is(actor,ARRAY['manager','hr','super_admin']);
 modules text[];
 camera_today boolean:=false;
 result jsonb;
BEGIN
 IF actor IS NULL OR p_casino IS NULL OR NOT coalesce(people_private.local_scope(actor,p_casino)
  AND EXISTS(SELECT FROM public.casinos c JOIN people_private.flags f ON f.casino_id=c.id
      WHERE c.id=p_casino AND c.code='ARU' AND f.reception_staff),false)
 THEN RAISE insufficient_privilege; END IF;
 SELECT coalesce(array_agg(module_key::text),'{}') INTO modules FROM public.effective_module_perms(actor)
 WHERE can_view AND day_horizon::text='all';
 -- Only the existing surveillance path may use today's employee permission.
 camera_today:=NOT office AND NOT ('employee_playlist'=ANY(modules)) AND EXISTS(
   SELECT FROM public.effective_module_perms(actor) WHERE module_key='employee_playlist'
     AND can_view AND day_horizon::text='today');
 IF NOT coalesce(admin OR (office AND 'staff_presence'=ANY(modules)) OR
   (people_private.role_is(actor,ARRAY['surveillance']) AND ('employee_playlist'=ANY(modules) OR camera_today)
    AND people_private.report_allowed(p_casino,actor,'view')),false)
 THEN RAISE insufficient_privilege; END IF;
 WITH plans AS (
  SELECT * FROM people_private.plans(p_casino,d-1) WHERE ends_at>stamp AND starts_at<start_at
  UNION ALL SELECT * FROM people_private.plans(p_casino,d) WHERE starts_at IS NULL OR starts_at>=start_at OR ends_at>stamp
  UNION ALL SELECT * FROM people_private.plans(p_casino,d+1) WHERE starts_at<start_at+interval '1 day'
 ), actual AS (
  SELECT s.employee_id,s.plan_snapshot->>'plan_key' plan_key,CASE WHEN camera_today AND p.effective_opened_at<start_at THEN NULL
        ELSE p.effective_opened_at END entered,
   s.state='inside' present,s.state='away' away,s.state='incomplete' incomplete
  FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id
  WHERE s.casino_id=p_casino AND NOT p.voided AND p.effective_opened_at<=stamp
   AND (p.effective_opened_at>=start_at OR (s.state IN ('inside','away') AND p.effective_opened_at>stamp-interval '24 hours'
       AND (NOT camera_today OR EXISTS(SELECT FROM plans live WHERE live.employee_id=s.employee_id
         AND live.plan_key=s.plan_snapshot->>'plan_key' AND live.starts_at<=stamp AND live.ends_at>stamp))))
   AND (SELECT n.category FROM people_private.staff_session_notes n WHERE n.session_id=s.id
         ORDER BY n.sequence DESC LIMIT 1) IS DISTINCT FROM 'visit'
 ), roster AS (
  SELECT employee_id,plan_key,starts_at planned FROM plans
 ), today AS (
  SELECT e.full_name AS name,e.department,CASE WHEN camera_today AND r.planned<start_at THEN NULL ELSE r.planned END planned,a.entered,
   CASE WHEN r.employee_id IS NULL THEN 'Unplanned'
        WHEN r.planned IS NULL THEN 'Unknown'
        WHEN (r.planned AT TIME ZONE 'Africa/Dar_es_Salaam')::time >= time '19:00'
          OR (r.planned AT TIME ZONE 'Africa/Dar_es_Salaam')::time < time '07:00' THEN 'Night' ELSE 'Day' END AS shift,
   CASE WHEN a.present THEN 'In' WHEN a.away THEN 'Temporary exit' WHEN a.incomplete THEN 'Incomplete'
    WHEN a.entered IS NOT NULL THEN 'Out' WHEN r.planned IS NULL THEN 'Review'
    WHEN r.planned>stamp THEN 'Upcoming'
    WHEN EXISTS(SELECT FROM actual other WHERE other.employee_id=r.employee_id AND other.plan_key IS NULL) THEN 'Review' ELSE 'No check-in' END AS status
  FROM roster r FULL JOIN actual a USING(employee_id,plan_key)
  JOIN public.employees e ON e.id=coalesce(r.employee_id,a.employee_id) AND e.casino_id=p_casino AND e.deleted_at IS NULL
 )
 SELECT jsonb_build_object('day',d,'observed',stamp,'rows',coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.planned,t.name),'[]'))
 INTO result FROM today t;
 IF office AND (admin OR 'staff_master'=ANY(modules)) THEN
  result:=result||jsonb_build_object('contracts',(SELECT count(*) FROM public.employees e
    WHERE e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='active'
    AND e.contract_end<=(stamp AT TIME ZONE 'Africa/Dar_es_Salaam')::date+30));
 END IF;
 IF office AND (admin OR 'staff_presence'=ANY(modules)) THEN
  result:=result||jsonb_build_object('corrections',(SELECT count(*) FROM people_private.staff_corrections c
    WHERE c.casino_id=p_casino AND NOT EXISTS(SELECT FROM people_private.staff_correction_reviews r WHERE r.proposal_id=c.id)));
 END IF;
 IF admin OR 'hr_warnings'=ANY(modules) AND office OR NOT office AND people_private.report_allowed(p_casino,actor,'view') THEN
  result:=result||jsonb_build_object('issues',(SELECT count(*) FROM public.staff_warnings w
    WHERE w.casino_id=p_casino AND w.business_date=d AND (NOT office OR NOT EXISTS(
     SELECT FROM people_private.attendance_reviews r WHERE r.casino_id=p_casino AND r.employee_id=w.employee_id
      AND r.business_date=w.business_date AND r.issue_id=w.id AND r.kind=w.kind))));
 END IF;
 RETURN result;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_hr_cctv_directory(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR NOT coalesce(people_private.local_scope(actor,p_casino)
 AND people_private.role_is(actor,ARRAY['surveillance']) AND people_private.report_allowed(p_casino,actor,'view')
 AND EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU')
 AND EXISTS(SELECT FROM public.effective_module_perms(actor) WHERE module_key='employee_playlist' AND can_view AND day_horizon::text IN ('today','all')),false)
 THEN RAISE insufficient_privilege; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name,'department',department,'position',e.position,
   'photo',CASE WHEN photo_url LIKE id::text||'/%' THEN split_part(photo_url,'?',1) END) ORDER BY full_name),'[]')
 FROM public.employees e WHERE casino_id=p_casino AND deleted_at IS NULL AND payroll_status='active');
END $$;
