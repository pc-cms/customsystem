-- Former staff cards, audited CCTV notes, scoped attendance reads and case numbering.
SET LOCAL lock_timeout='3s';
--> statement-breakpoint
CREATE FUNCTION public.cms_former_staff(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  is_admin boolean := people_private.role_is(actor,ARRAY['super_admin']);
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
  IF NOT coalesce(people_private.local_scope(actor,p_casino) AND
    (is_admin OR (people_private.role_is(actor,ARRAY['hr']) AND EXISTS (
      SELECT FROM public.effective_module_perms(actor)
      WHERE module_key='staff_master' AND can_view AND day_horizon::text='all'
    ))) AND EXISTS (SELECT FROM people_private.mobility_sites WHERE casino_id=p_casino AND former),false)
  THEN RAISE insufficient_privilege; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'profile',CASE WHEN people_private.local_scope(actor,e.casino_id) THEN e.id END,
      'name',e.full_name,'department',e.department,'position',e.position,
      'site',c.name,'number',n.employee_no,'left',e.termination_date
    ) ORDER BY e.termination_date DESC,e.full_name,e.id)
    FROM public.employees e
    JOIN public.casinos c ON c.id=e.casino_id
    JOIN people_private.mobility_sites f ON f.casino_id=e.casino_id AND f.former
    LEFT JOIN people_private.hr_numbers n ON n.employee_id=e.id AND n.casino_id=e.casino_id
    WHERE e.termination_date<=today AND (e.deleted_at IS NOT NULL OR e.payroll_status='inactive')
      AND e.moved_out_at IS NULL
  ),'[]'::jsonb);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_former_staff(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_former_staff(uuid) TO authenticated;
--> statement-breakpoint
CREATE TABLE people_private.case_numbers (
  matter_id uuid PRIMARY KEY REFERENCES people_private.matters(id),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE NOT NULL
);
ALTER TABLE people_private.case_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.case_numbers FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION people_private.number_case() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.state<>'queued' OR NEW.created_by=NEW.hr_id THEN
    INSERT INTO people_private.case_numbers(matter_id) VALUES(NEW.id) ON CONFLICT(matter_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION people_private.number_case() FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TRIGGER assign_case_number AFTER INSERT OR UPDATE OF state ON people_private.matters
FOR EACH ROW EXECUTE FUNCTION people_private.number_case();
INSERT INTO people_private.case_numbers(matter_id)
SELECT m.id FROM people_private.matters m
WHERE m.state<>'queued' OR m.created_by=m.hr_id
   OR EXISTS(SELECT FROM people_private.report_tasks r WHERE r.matter_id=m.id AND r.casino_id=m.casino_id)
ORDER BY m.created_at,m.id ON CONFLICT(matter_id) DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION public.cms_case_numbers(p_casino uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_object_agg(m.id,'CASE-'||lpad(n.number::text,greatest(6,length(n.number::text)),'0')),'{}'::jsonb)
 FROM jsonb_to_recordset(public.cms_case_inbox_v2(p_casino)) AS visible(id uuid)
 JOIN people_private.matters m ON m.id=visible.id AND m.casino_id=p_casino
 JOIN people_private.case_numbers n ON n.matter_id=m.id
$$;
REVOKE ALL ON FUNCTION public.cms_case_numbers(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_case_numbers(uuid) TO authenticated;
--> statement-breakpoint
-- CCTV gets the existing exceptions for its site, without HR comments or dispositions.
CREATE FUNCTION public.cms_cctv_attendance_issues(p_casino uuid,p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := people_private.cctv_access(p_casino,false);
  first_day date := date_trunc('month',p_month)::date;
BEGIN
  IF NOT coalesce(people_private.role_is(actor,ARRAY['surveillance','super_admin']) AND
    people_private.city_incident_scope(p_casino,actor) AND
    EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU'),false)
  THEN RAISE insufficient_privilege; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',w.id,'casino_id',w.casino_id,'employee_id',w.employee_id,'business_date',w.business_date,
    'kind',w.kind,'comment','','updated_at',w.updated_at,
    'employees',jsonb_build_object('full_name',e.full_name,'department',e.department)
  ) ORDER BY w.business_date DESC,w.id)
  FROM public.staff_warnings w
  JOIN public.employees e ON e.id=w.employee_id AND e.casino_id=p_casino
  WHERE w.casino_id=p_casino AND w.business_date>=first_day AND w.business_date<first_day+interval '1 month'),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.cms_cctv_attendance_issues(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_cctv_attendance_issues(uuid,date) TO authenticated;
--> statement-breakpoint
-- Addenda have their own revision history and never rewrite the original report.
CREATE TABLE people_private.cctv_notes (
  incident_id uuid NOT NULL,
  casino_id uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 2000),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(incident_id,version),
  FOREIGN KEY(casino_id,incident_id) REFERENCES people_private.cctv_reports(casino_id,incident_id)
);
ALTER TABLE people_private.cctv_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON people_private.cctv_notes FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_cctv_note(p_casino uuid,p_incident uuid,p_expected integer DEFAULT NULL,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  report people_private.cctv_reports;
  latest integer;
  allowed boolean;
BEGIN
  IF p_note IS NOT NULL OR people_private.report_allowed(p_casino,actor,'hr') IS NOT TRUE THEN
    actor:=people_private.cctv_access(p_casino,p_note IS NOT NULL);
  END IF;
  IF NOT coalesce(people_private.city_incident_scope(p_casino,actor) AND
    EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU'),false)
  THEN RAISE insufficient_privilege; END IF;
  IF p_note IS NOT NULL THEN
    SELECT * INTO report FROM people_private.cctv_reports
      WHERE casino_id=p_casino AND incident_id=p_incident FOR UPDATE;
  ELSE
    SELECT * INTO report FROM people_private.cctv_reports
      WHERE casino_id=p_casino AND incident_id=p_incident;
  END IF;
  IF NOT FOUND OR report.recorded_at<='2026-12-16T19:20:48.766366Z' THEN RAISE insufficient_privilege; END IF;
  allowed := report.created_by=actor OR people_private.role_is(actor,ARRAY['super_admin']);
  IF p_note IS NOT NULL AND NOT allowed THEN RAISE insufficient_privilege; END IF;
  IF p_note IS NULL AND (allowed OR coalesce(report.manager_id=actor,false)
      OR people_private.report_allowed(p_casino,actor,'manager') OR people_private.report_allowed(p_casino,actor,'hr')) IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
  SELECT coalesce(max(version),0) INTO latest FROM people_private.cctv_notes WHERE incident_id=p_incident AND casino_id=p_casino;
  IF p_note IS NOT NULL THEN
    IF p_expected IS DISTINCT FROM latest THEN RAISE EXCEPTION 'Note changed. Reload the report.'; END IF;
    IF length(btrim(p_note)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Enter a note between 1 and 2000 characters'; END IF;
    INSERT INTO people_private.cctv_notes(incident_id,casino_id,version,note,actor_id)
    VALUES(p_incident,p_casino,latest+1,btrim(p_note),actor);
    latest:=latest+1;
  END IF;
  RETURN jsonb_build_object('version',latest,'editable',allowed,'history',coalesce((
    SELECT jsonb_agg(jsonb_build_object('version',version,'note',note,'at',recorded_at) ORDER BY version DESC)
    FROM people_private.cctv_notes WHERE incident_id=p_incident AND casino_id=p_casino),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.cms_cctv_note(uuid,uuid,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_cctv_note(uuid,uuid,integer,text) TO authenticated;
