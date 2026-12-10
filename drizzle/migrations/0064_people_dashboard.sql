CREATE INDEX people_cases_matter ON people_private.cases(matter_id);
CREATE INDEX people_workflow_asof ON people_private.workflow_events(matter_id,recorded_at,version DESC);
CREATE INDEX people_decisions_matter ON people_private.decisions(matter_id);
CREATE INDEX people_warnings_matter ON people_private.warnings(matter_id,issued_on,expires_on);
CREATE FUNCTION public.cms_people_month_dashboard(p_casino uuid,p_month date,p_as_of timestamptz DEFAULT NULL,p_employee uuid DEFAULT NULL,p_department text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; first_day date; lower_at timestamptz; upper_at timestamptz; at_time timestamptz; result_json jsonb;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 first_day:=date_trunc('month',p_month::timestamp)::date;
 IF first_day IS NULL THEN RAISE EXCEPTION 'Month required'; END IF;
 lower_at:=first_day::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
 upper_at:=(first_day+interval '1 month')::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam';
 IF lower_at>people_private.clock_now() THEN RAISE EXCEPTION 'Future reporting month unavailable'; END IF;
 at_time:=least(coalesce(p_as_of,people_private.clock_now()),people_private.clock_now(),upper_at-interval '1 microsecond');
 IF at_time<lower_at THEN RAISE EXCEPTION 'As-of time precedes reporting month'; END IF;
 WITH visible AS(
 SELECT m.id,m.employee_id,emp.full_name AS full_name,m.subject_snapshot->>'department' AS department,
   p.after_projection AS projection
 FROM people_private.matters m JOIN public.employees emp ON emp.id=m.employee_id
 JOIN LATERAL(SELECT e.after_projection FROM people_private.workflow_events e WHERE e.matter_id=m.id AND e.recorded_at<=at_time ORDER BY e.version DESC LIMIT 1) p ON true
 WHERE m.casino_id=p_casino AND m.created_at<=at_time
 AND (m.manager_id=u OR m.hr_id=u OR people_private.role_is(u,ARRAY['hr','super_admin'])
  OR EXISTS(SELECT 1 FROM people_private.hearings h WHERE h.matter_id=m.id AND h.chair_id=u))
 AND (p_employee IS NULL OR m.employee_id=p_employee)
 AND (p_department IS NULL OR m.subject_snapshot->>'department'=p_department)
 ),dimensions AS(
 SELECT DISTINCT employee_id,full_name,department FROM visible
 ),episodes AS(
 SELECT DISTINCT v.employee_id,v.full_name,v.department,c.incident_id FROM visible v JOIN people_private.cases c ON c.matter_id=v.id
 WHERE c.created_at<=at_time AND coalesce((c.source_snapshot->>'created_at')::timestamptz,c.created_at)>=lower_at
 AND coalesce((c.source_snapshot->>'created_at')::timestamptz,c.created_at)<upper_at
 AND coalesce((c.source_snapshot->>'created_at')::timestamptz,c.created_at)<=at_time
 ),decision_state AS(
 SELECT v.employee_id,v.full_name,v.department,d.*,
  (SELECT r.kind FROM people_private.decision_reviews r WHERE r.decision_id=d.id AND r.recorded_at<=at_time ORDER BY r.review_order DESC LIMIT 1) AS last_review,
  (SELECT min(r.recorded_at) FROM people_private.decision_reviews r WHERE r.decision_id=d.id AND r.kind='accepted' AND r.recorded_at<=at_time) AS accepted_at
 FROM visible v JOIN people_private.decisions d ON d.matter_id=v.id WHERE d.recorded_at<=at_time
 ),warning_state AS(
 SELECT v.employee_id,v.full_name,v.department,w.*,
 EXISTS(SELECT 1 FROM people_private.warning_events e WHERE e.warning_id=w.id AND e.recorded_at<=at_time) AS withdrawn,
 EXISTS(SELECT 1 FROM people_private.services s WHERE s.document_id=w.document_id AND s.recorded_at<=at_time
   AND NOT EXISTS(SELECT 1 FROM people_private.services n WHERE n.supersedes_id=s.id AND n.recorded_at<=at_time)) AS served
 FROM visible v JOIN people_private.warnings w ON w.matter_id=v.id WHERE w.recorded_at<=at_time
 ),metric_rows AS(
 SELECT employee_id,full_name,department,'registered_episodes'::text AS metric,count(*)::bigint AS value FROM episodes GROUP BY 1,2,3
 UNION ALL SELECT d.employee_id,d.full_name,d.department,'confirmed_findings',count(*) FROM decision_state d CROSS JOIN LATERAL jsonb_array_elements(d.findings) f
 WHERE d.last_review='accepted' AND d.accepted_at>=lower_at AND d.accepted_at<upper_at AND f->>'finding'='confirmed' GROUP BY 1,2,3
 UNION ALL SELECT d.employee_id,d.full_name,d.department,'decisions_accepted',count(*) FROM decision_state d WHERE d.accepted_at>=lower_at AND d.accepted_at<upper_at GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'decisions_superseded',count(*) FROM visible v JOIN people_private.decisions d ON d.matter_id=v.id
 JOIN people_private.decision_reviews r ON r.decision_id=d.id AND r.kind='superseded' WHERE r.recorded_at>=lower_at AND r.recorded_at<upper_at AND r.recorded_at<=at_time GROUP BY 1,2,3
 UNION ALL SELECT w.employee_id,w.full_name,w.department,'warnings_active',count(*) FROM warning_state w WHERE NOT withdrawn
 AND w.issued_on<=(at_time AT TIME ZONE 'Africa/Dar_es_Salaam')::date AND w.expires_on>(at_time AT TIME ZONE 'Africa/Dar_es_Salaam')::date GROUP BY 1,2,3
 UNION ALL SELECT w.employee_id,w.full_name,w.department,'warnings_expired',count(*) FROM warning_state w WHERE NOT withdrawn AND w.expires_on<=(at_time AT TIME ZONE 'Africa/Dar_es_Salaam')::date GROUP BY 1,2,3
 UNION ALL SELECT w.employee_id,w.full_name,w.department,'warnings_issued_unserved',count(*) FROM warning_state w WHERE NOT withdrawn AND NOT served GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'open_overdue',count(*) FROM visible v WHERE v.projection->>'state' NOT IN('closed','cancelled')
 AND (v.projection->>'action_due_at')::timestamptz<at_time GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'open_without_deadline',count(*) FROM visible v WHERE v.projection->>'state' NOT IN('closed','cancelled')
 AND v.projection->>'action_due_at' IS NULL GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'hearings_scheduled',count(*) FROM visible v JOIN people_private.hearings h ON h.id=(v.projection->>'current_hearing_id')::uuid
 WHERE h.hearing_at>=lower_at AND h.hearing_at<upper_at AND h.recorded_at<=at_time GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'hearings_held',count(*) FROM visible v JOIN people_private.hearings h ON h.matter_id=v.id JOIN people_private.hearing_records r ON r.hearing_id=h.id
 WHERE r.occurred_at>=lower_at AND r.occurred_at<upper_at AND r.recorded_at<=at_time GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'judicial_holds',count(*) FROM visible v WHERE EXISTS(
 SELECT 1 FROM people_private.matter_referrals r WHERE r.matter_id=v.id AND r.recorded_at<=at_time) GROUP BY 1,2,3
 UNION ALL SELECT v.employee_id,v.full_name,v.department,'retention_review_due',count(*) FROM visible v
 JOIN LATERAL(SELECT e.data FROM people_private.workflow_events e WHERE e.matter_id=v.id AND e.kind='close' AND e.recorded_at<=at_time ORDER BY e.version DESC LIMIT 1) ce ON true
 WHERE v.projection->>'state'='closed' AND (ce.data->>'retention_review_on')::date<=(at_time AT TIME ZONE 'Africa/Dar_es_Salaam')::date
 AND NOT EXISTS(SELECT 1 FROM people_private.matter_referrals r WHERE r.matter_id=v.id AND r.recorded_at<=at_time) GROUP BY 1,2,3
 ),counts AS(
 SELECT employee_id,full_name,department,jsonb_object_agg(metric,value) AS counters FROM metric_rows GROUP BY 1,2,3
 ),zeroes AS(
 SELECT jsonb_build_object('registered_episodes',0,'confirmed_findings',0,'decisions_accepted',0,'decisions_superseded',0,
 'warnings_active',0,'warnings_expired',0,'warnings_issued_unserved',0,'open_overdue',0,'open_without_deadline',0,
 'hearings_scheduled',0,'hearings_held',0,'judicial_holds',0,'retention_review_due',0) AS z
 )
 SELECT jsonb_build_object('casino_id',p_casino,'month',first_day,'timezone','Africa/Dar_es_Salaam','as_of',at_time,
 'registered_distinct_source_episodes',(SELECT count(DISTINCT incident_id) FROM episodes),
 'unlinked_source_episodes',(SELECT count(*) FROM public.incidents i WHERE i.casino_id=p_casino AND i.created_at>=lower_at AND i.created_at<=at_time AND i.created_at<upper_at
  AND NOT EXISTS(SELECT 1 FROM people_private.cases c WHERE c.incident_id=i.id AND c.created_at<=at_time)),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('employee_id',d.employee_id,'full_name',d.full_name,'department',d.department,'counts',z.z||coalesce(c.counters,'{}'::jsonb)) ORDER BY d.department,d.full_name)
 FROM dimensions d CROSS JOIN zeroes z LEFT JOIN counts c ON c.employee_id=d.employee_id AND c.department IS NOT DISTINCT FROM d.department),'[]'::jsonb),
 'definitions',jsonb_build_object('registered_episodes','Distinct source incidents per employee; allegations, not findings',
 'confirmed_findings','Accepted human findings in the month, excluding superseded decisions as of this report',
 'warnings','Individual issue-date policy; active and expired are as-of counters, service pending is separate',
 'overdue','Only explicit recorded human action deadlines; no inference of misconduct',
 'retention','Manual retention review only; no automatic purge, judicial holds prevent review-based disposal')) INTO result_json;
 RETURN result_json;
END $$;
REVOKE ALL ON FUNCTION public.cms_people_month_dashboard(uuid,date,timestamptz,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_people_month_dashboard(uuid,date,timestamptz,uuid,text) TO authenticated;
