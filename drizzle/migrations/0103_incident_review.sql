-- Dispositions are separate from attendance and any disciplinary finding.
-- No backfill. An issue can be changed or removed by its attendance trigger.
CREATE TABLE people_private.attendance_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casino_id uuid NOT NULL,
  issue_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  business_date date NOT NULL,
  kind text NOT NULL,
  action text NOT NULL CHECK(action IN ('verbal','explanation','written','hearing','suspend','excused')),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
  actor_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewed_by uuid, reviewed_at timestamptz, review_note text,
  UNIQUE(casino_id,issue_id,employee_id,business_date,kind),
  CHECK ((reviewed_at IS NULL AND reviewed_by IS NULL AND review_note IS NULL)
    OR (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND review_note IS NOT NULL AND action <> 'excused'))
);
--> statement-breakpoint
ALTER TABLE people_private.attendance_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.attendance_reviews FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE INDEX attendance_reviews_by_date ON people_private.attendance_reviews(casino_id,business_date);
--> statement-breakpoint
CREATE FUNCTION public.cms_attendance_review(p_casino uuid, p_mode text, p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  u uuid:=people_private.authorize(p_casino,'cases');
  hr boolean:=people_private.role_is(u,ARRAY['super_admin','hr']);
  w public.staff_warnings%ROWTYPE;
  first_day date; result_id uuid;
  note text:=btrim(p_data->>'note');
BEGIN
  IF u IS NULL OR NOT EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU')
    OR NOT (people_private.role_is(u,ARRAY['super_admin']) OR
      (public.has_casino_scope(u,p_casino) AND (hr OR public.can_manage(u)))) IS TRUE
    THEN RAISE EXCEPTION 'Scope unavailable' USING ERRCODE='42501'; END IF;
  IF p_mode='month' THEN
    first_day:=date_trunc('month',(p_data->>'month')::date)::date;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('issue',r.issue_id,'employee',r.employee_id,'kind',r.kind,
        'date',r.business_date,'action',r.action,'note',r.reason,'at',r.recorded_at,'reviewed',r.reviewed_at))
      FROM people_private.attendance_reviews r WHERE r.casino_id=p_casino AND r.business_date>=first_day
      AND r.business_date<first_day+interval '1 month'),'[]'::jsonb);
  ELSIF p_mode='pending' AND hr THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'employee',r.employee_id,'name',e.full_name,
      'date',r.business_date,'kind',r.kind,'action',r.action,'note',r.reason,'at',r.recorded_at,
      'changed',s.id IS NULL) ORDER BY r.recorded_at)
      FROM people_private.attendance_reviews r
      LEFT JOIN public.employees e ON e.id=r.employee_id AND e.casino_id=r.casino_id
      LEFT JOIN public.staff_warnings s ON s.id=r.issue_id AND s.employee_id=r.employee_id AND s.casino_id=r.casino_id
        AND s.business_date=r.business_date AND s.kind=r.kind
      WHERE r.casino_id=p_casino AND r.reviewed_at IS NULL AND r.action<>'excused'),'[]'::jsonb);
  END IF;
  IF coalesce(length(note),0) NOT BETWEEN 1 AND 2000 OR note !~ '[^[:space:]]' THEN RAISE EXCEPTION 'Comment required'; END IF;
  IF p_mode='review' AND hr THEN
    UPDATE people_private.attendance_reviews SET reviewed_by=u,reviewed_at=clock_timestamp(),review_note=note
      WHERE casino_id=p_casino AND id=(p_data->>'id')::uuid AND action<>'excused' AND reviewed_at IS NULL RETURNING id INTO result_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable'; END IF;
  ELSIF p_mode='resolve' THEN
    SELECT * INTO w FROM public.staff_warnings WHERE casino_id=p_casino AND id=(p_data->>'id')::uuid FOR UPDATE;
    IF NOT FOUND OR w.updated_at IS DISTINCT FROM (p_data->>'updated')::timestamptz
      OR w.employee_id IS DISTINCT FROM (p_data->>'employee')::uuid OR w.kind IS DISTINCT FROM p_data->>'kind'
      OR w.business_date IS DISTINCT FROM (p_data->>'date')::date THEN RAISE EXCEPTION 'Issue changed. Reload.'; END IF;
    INSERT INTO people_private.attendance_reviews(casino_id,issue_id,employee_id,business_date,kind,action,reason,actor_id)
    VALUES(p_casino,w.id,w.employee_id,w.business_date,w.kind,p_data->>'action',note,u) RETURNING id INTO result_id;
    IF note IS DISTINCT FROM w.comment THEN UPDATE public.staff_warnings SET comment=note WHERE id=w.id AND casino_id=p_casino; END IF;
  ELSE RAISE EXCEPTION 'Action unavailable' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('id',result_id);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_attendance_review(uuid,text,jsonb) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_attendance_review(uuid,text,jsonb) TO authenticated;
--> statement-breakpoint
-- Use the existing scoped inbox for access and the dashboard's own cutoff.
CREATE FUNCTION public.cms_people_warning_register(p_casino uuid,p_month date,p_as_of timestamptz DEFAULT NULL,
 p_employee uuid DEFAULT NULL,p_department text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE report jsonb; cutoff timestamptz; today date; since_at timestamptz;
BEGIN
 IF NOT EXISTS(SELECT FROM public.casinos WHERE id=p_casino AND code='ARU') THEN
   RAISE EXCEPTION 'Scope unavailable' USING ERRCODE='42501';
 END IF;
 report:=public.cms_people_month_dashboard(p_casino,p_month,p_as_of,p_employee,p_department);
 cutoff:=(report->>'as_of')::timestamptz;
 today:=(cutoff AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
 since_at:=date_trunc('month',p_month::timestamp) AT TIME ZONE 'Africa/Dar_es_Salaam';
 RETURN report||jsonb_build_object('register',coalesce((
 WITH visible AS (
   SELECT i.id,i.employee_id,i.full_name,i.department,e.after_projection->>'state' AS state,
     (e.after_projection->>'action_due_at')::timestamptz AS due_at,
     EXISTS(SELECT FROM people_private.matter_referrals f WHERE f.matter_id=i.id AND f.recorded_at<=cutoff) AS hold
   FROM jsonb_to_recordset(public.cms_case_inbox_v2(p_casino)) AS i(id uuid,employee_id uuid,full_name text,department text,created_at timestamptz)
   JOIN LATERAL (SELECT after_projection FROM people_private.workflow_events WHERE matter_id=i.id AND recorded_at<=cutoff ORDER BY version DESC LIMIT 1) e ON true
   WHERE i.created_at<=cutoff AND (p_employee IS NULL OR i.employee_id=p_employee)
    AND (p_department IS NULL OR i.department=p_department)
 ), records AS (
   SELECT v.*,c.incidents,c.latest,
    coalesce(w.active,0) AS active,coalesce(w.pending,0) AS pending,w.expiry,
    v.state NOT IN ('closed','cancelled') AND NOT v.hold AS needs_review
   FROM visible v
   JOIN LATERAL (
      SELECT jsonb_agg(c.incident_id ORDER BY c.created_at,c.id) AS incidents,
       max(coalesce((c.source_snapshot->>'created_at')::timestamptz,c.created_at)) AS latest
      FROM people_private.cases c WHERE c.matter_id=v.id AND c.created_at<=cutoff
   ) c ON true
   JOIN LATERAL (
      SELECT count(*) FILTER(WHERE a.issued_on<=today AND a.expires_on>today) AS active,
       min(a.expires_on) FILTER(WHERE a.issued_on<=today AND a.expires_on>today) AS expiry,
       count(*) FILTER(WHERE NOT EXISTS(SELECT FROM people_private.services s WHERE s.document_id=a.document_id
         AND s.recorded_at<=cutoff AND NOT EXISTS(SELECT FROM people_private.services n WHERE n.supersedes_id=s.id AND n.recorded_at<=cutoff))) AS pending,
       max(a.recorded_at) AS issued
      FROM people_private.warnings a WHERE a.matter_id=v.id AND a.recorded_at<=cutoff
       AND NOT EXISTS(SELECT FROM people_private.warning_events e WHERE e.warning_id=a.id AND e.recorded_at<=cutoff)
   ) w ON true
   WHERE c.latest BETWEEN since_at AND cutoff OR w.issued>=since_at OR w.active>0 OR w.pending>0 OR v.hold
     OR v.state NOT IN ('closed','cancelled')
 )
 SELECT jsonb_agg(to_jsonb(r) ORDER BY r.needs_review DESC,r.latest DESC,r.id) FROM records r
 ),'[]'::jsonb));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_people_warning_register(uuid,date,timestamptz,uuid,text) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_people_warning_register(uuid,date,timestamptz,uuid,text) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_archive_names(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM people_private.archive_staff_access(p_casino,false);
 RETURN coalesce((SELECT jsonb_object_agg(x.incident_id,x.names) FROM (
    SELECT l.incident_id,jsonb_agg(e.full_name ORDER BY l.linked_at) AS names
    FROM people_private.archive_staff_links l JOIN public.employees e ON e.id=l.employee_id AND e.casino_id=l.casino_id
    JOIN public.incidents i ON i.id=l.incident_id AND i.casino_id=l.casino_id
    WHERE l.casino_id=p_casino AND l.removed_at IS NULL AND i.created_at<='2026-12-16T19:20:48.766366Z'
    GROUP BY l.incident_id
 ) x),'{}'::jsonb);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_archive_names(uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_archive_names(uuid) TO authenticated;
