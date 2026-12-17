-- Legacy public.incidents have no cctv_reports parent. Do not manufacture a
-- report, queue item or disciplinary matter to attach an existing employee.
-- Apply as one transaction. No data backfill. Revoke both RPC grants to disable.
SET LOCAL lock_timeout = '3s';
CREATE TABLE IF NOT EXISTS people_private.archive_staff_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  incident_id uuid NOT NULL REFERENCES public.incidents(id),
  employee_id uuid NOT NULL REFERENCES public.employees(id),
  person_id uuid NOT NULL REFERENCES public.employees(id),
  duty text NOT NULL CHECK(duty IN ('Dealer','Inspector','Employee','Pit boss')),
  linked_by uuid NOT NULL REFERENCES auth.users(id),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  removed_by uuid REFERENCES auth.users(id),
  removed_at timestamptz,
  reason text,
  CHECK ((removed_at IS NULL AND removed_by IS NULL AND reason IS NULL) OR
    (removed_at IS NOT NULL AND removed_by IS NOT NULL AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 3 AND 300))
);
ALTER TABLE people_private.archive_staff_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.archive_staff_links FROM PUBLIC,anon,authenticated;
CREATE UNIQUE INDEX IF NOT EXISTS archive_staff_current ON people_private.archive_staff_links(incident_id,person_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS archive_staff_profile ON people_private.archive_staff_links(casino_id,employee_id) WHERE removed_at IS NULL;

CREATE OR REPLACE FUNCTION people_private.archive_staff_access(c uuid, editing boolean)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=people_private.cctv_access(c,false,true);
BEGIN
 IF u IS NULL OR NOT EXISTS (SELECT FROM public.casinos WHERE id=c AND code='ARU') THEN RAISE EXCEPTION 'Scope unavailable'; END IF;
 IF people_private.role_is(u,ARRAY['super_admin']) THEN RETURN u; END IF;
 IF NOT people_private.role_is(u,ARRAY['hr']) OR
   (SELECT count(DISTINCT m.module_key) FROM public.effective_module_perms(u) m
    WHERE m.module_key IN ('staff_master','incidents','disciplinary_cases') AND m.can_view AND m.day_horizon::text='all'
    AND (NOT editing OR m.module_key<>'disciplinary_cases' OR m.can_write))<>3
 THEN RAISE EXCEPTION 'Archive access restricted'; END IF;
 RETURN u;
END $$;
REVOKE ALL ON FUNCTION people_private.archive_staff_access(uuid,boolean) FROM PUBLIC,anon,authenticated;

-- Resolve the employment assignment at incident time. Never follow a transfer
-- forward to a different casino or return a global person ID to the browser.
CREATE OR REPLACE FUNCTION people_private.archive_staff_at(c uuid,t timestamp)
RETURNS TABLE(employee uuid, person uuid, label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT e.id,coalesce(m.person,e.id),concat_ws(' · ',e.full_name,nullif(h.position,''),nullif(h.department,''))
 FROM public.employees e
 LEFT JOIN people_private.assignment_moves m ON m.next_id=e.id
 JOIN LATERAL (SELECT position,department FROM public.employee_role_history
  WHERE employee_id=e.id AND effective_from<=t::date ORDER BY effective_from DESC LIMIT 1) h ON true
 WHERE e.casino_id=c AND e.deleted_at IS NULL
 AND (m.next_id IS NULL OR (m.destination=c AND m.happened_at<=t AT TIME ZONE 'Africa/Dar_es_Salaam'))
 AND coalesce(e.employment_date,e.onboarding_date)<=t::date
 AND (e.termination_date IS NULL OR e.termination_date>=t::date)
 AND (e.moved_out_at IS NULL OR e.moved_out_at>t AT TIME ZONE 'Africa/Dar_es_Salaam')
$$;
REVOKE ALL ON FUNCTION people_private.archive_staff_at(uuid,timestamp) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.cms_archive_staff(
 p_casino uuid,p_incident uuid,p_action text DEFAULT 'Read',p_employee uuid DEFAULT NULL,
 p_duty text DEFAULT NULL,p_link uuid DEFAULT NULL,p_reason text DEFAULT NULL,p_request uuid DEFAULT NULL,p_version text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 u uuid:=people_private.archive_staff_access(p_casino,p_action IS DISTINCT FROM 'Read');
 src public.incidents%ROWTYPE;
 event_time timestamp; target uuid; result jsonb; replay jsonb; version_key text;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('Read','Link','Unlink') THEN RAISE EXCEPTION 'Invalid action'; END IF;
 IF p_action<>'Read' THEN
   IF p_request IS NULL THEN RAISE EXCEPTION 'Request required'; END IF;
   replay:=people_private.op_begin(u,p_request,'archive_staff',jsonb_build_array(p_casino,p_incident,p_action,p_employee,p_duty,p_link,p_reason,p_version));
   IF replay IS NOT NULL THEN RETURN replay; END IF;
 END IF;
 SELECT * INTO src FROM public.incidents WHERE casino_id=p_casino AND id=p_incident
   AND created_at<='2026-12-16T19:20:48.766366Z' AND incident_date IS NOT NULL AND incident_time IS NOT NULL
   AND NOT EXISTS(SELECT FROM people_private.cctv_reports WHERE incident_id=p_incident) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Historical report unavailable'; END IF;
 event_time:=src.incident_date+src.incident_time;
 version_key:=md5(row_to_json(src)::text);
 IF p_action='Read' THEN
   RETURN jsonb_build_object('version',version_key,'staff',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',employee,'label',label) ORDER BY label,employee)
      FROM people_private.archive_staff_at(p_casino,event_time)),'[]'),
     'links',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'employee',l.employee_id,'name',e.full_name,'duty',l.duty) ORDER BY l.linked_at)
      FROM people_private.archive_staff_links l JOIN public.employees e ON e.id=l.employee_id AND e.casino_id=p_casino
      WHERE l.incident_id=p_incident AND l.casino_id=p_casino AND l.removed_at IS NULL),'[]'));
 END IF;
 IF p_version IS DISTINCT FROM version_key THEN RAISE EXCEPTION 'Report changed. Refresh before linking'; END IF;
 IF p_action='Link' THEN
   IF p_duty IS NULL OR p_duty NOT IN ('Dealer','Inspector','Employee','Pit boss') THEN RAISE EXCEPTION 'Choose a role'; END IF;
   PERFORM FROM public.employees WHERE id=p_employee AND casino_id=p_casino FOR SHARE;
   SELECT a.person INTO target FROM people_private.archive_staff_at(p_casino,event_time) a
    WHERE a.employee=p_employee AND trim(a.label)<>'' AND NOT EXISTS (
     SELECT FROM people_private.archive_staff_at(p_casino,event_time) b WHERE b.employee<>a.employee AND lower(trim(a.label))=lower(trim(b.label)));
   IF target IS NULL THEN RAISE EXCEPTION 'Verify the historical assignment'; END IF;
   INSERT INTO people_private.archive_staff_links(casino_id,incident_id,employee_id,person_id,duty,linked_by)
     VALUES(p_casino,p_incident,p_employee,target,p_duty,u)
     ON CONFLICT(incident_id,person_id) WHERE removed_at IS NULL DO NOTHING;
   SELECT jsonb_build_object('id',id) INTO result FROM people_private.archive_staff_links
     WHERE casino_id=p_casino AND incident_id=p_incident AND person_id=target AND employee_id=p_employee AND duty=p_duty AND removed_at IS NULL;
   IF result IS NULL THEN RAISE EXCEPTION 'Already linked under another role'; END IF;
 ELSE
   UPDATE people_private.archive_staff_links SET removed_by=u,removed_at=clock_timestamp(),reason=trim(p_reason)
    WHERE id=p_link AND casino_id=p_casino AND incident_id=p_incident AND employee_id=p_employee AND removed_at IS NULL
    RETURNING jsonb_build_object('id',id) INTO result;
   IF NOT FOUND THEN RAISE EXCEPTION 'Refresh the linked employees'; END IF;
 END IF;
 RETURN people_private.op_finish(u,p_request,result);
END $$;
REVOKE ALL ON FUNCTION public.cms_archive_staff(uuid,uuid,text,uuid,text,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cms_archive_staff(uuid,uuid,text,uuid,text,uuid,text,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cms_archive_history(p_casino uuid,p_employee uuid,p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM people_private.archive_staff_access(p_casino,false);
 IF p_month IS NULL OR NOT isfinite(p_month) OR extract(day from p_month)<>1 THEN RAISE EXCEPTION 'Choose a month'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'at',i.incident_date+i.incident_time,
    'duty',l.duty,'type',i.violation_type) ORDER BY i.incident_date DESC,i.incident_time DESC,i.id)
   FROM people_private.archive_staff_links l
   JOIN public.incidents i ON i.id=l.incident_id AND i.casino_id=l.casino_id
   JOIN public.employees e ON e.id=l.employee_id AND e.casino_id=l.casino_id
   WHERE l.casino_id=p_casino AND l.removed_at IS NULL AND l.employee_id=p_employee
     AND i.incident_date>=p_month AND i.incident_date<p_month+interval '1 month'),'[]');
END $$;
REVOKE ALL ON FUNCTION public.cms_archive_history(uuid,uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cms_archive_history(uuid,uuid,date) TO authenticated;
