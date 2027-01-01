-- Reports accept current and inactive, non-deleted local staff. Operational
-- roster, legacy incident validation and existing directory stay unchanged.
CREATE FUNCTION public.cms_cctv_report_options(p_casino uuid,p_at timestamp without time zone) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $f$
DECLARE u uuid; result jsonb; staff jsonb; numbers jsonb:='{}';
BEGIN
 -- Existing function enforces the reporting role, casino scope and time.
 result:=public.cms_cctv_options(p_casino,p_at);
 -- Readers retain their previous active-only view; expanded report selection
 -- is needed only by callers who already have authoring permission.
 BEGIN PERFORM people_private.cctv_access(p_casino,true);
 EXCEPTION WHEN raise_exception OR insufficient_privilege THEN RETURN result; END;
 u:=auth.uid();
 IF people_private.role_is(u,ARRAY['manager','super_admin']) THEN
   BEGIN numbers:=public.cms_hr_number(p_casino);
   EXCEPTION WHEN raise_exception OR insufficient_privilege THEN numbers:='{}'; END;
 END IF;
 SELECT COALESCE(jsonb_agg(x || jsonb_build_object('payrollStatus','active')),'[]') INTO staff
 FROM jsonb_array_elements(result->'staff') x;
 RETURN jsonb_set(result,'{staff}',staff || COALESCE((
   SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',e.full_name,'department',e.department,'position',e.position,
     'payrollStatus','inactive','number',numbers->>e.id::text,'present',NULL,'breakRole',NULL,'breakTable',NULL,'plans','[]'::jsonb)
     ORDER BY e.full_name,e.id)
   FROM public.employees e WHERE e.casino_id=p_casino AND e.deleted_at IS NULL AND e.payroll_status='inactive'
 ),'[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.cms_cctv_report_options(uuid,timestamp without time zone) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cms_cctv_report_options(uuid,timestamp without time zone) TO authenticated;
--> statement-breakpoint
DO $patch$
DECLARE d text; old_text text:=$a$AND deleted_at IS NULL AND payroll_status='active' FOR SHARE;
    IF NOT FOUND OR (area_key='game' AND who.department<>'Pit') OR (area_key='floor' AND who.department<>'Floor')
      OR (area_key<>'game' AND participant->>'duty'<>'Employee') THEN RAISE EXCEPTION 'Check employee and department'; END IF;$a$; new_text text:=$b$AND deleted_at IS NULL FOR SHARE;
    IF NOT FOUND OR (event_kind='Incident' AND (who.payroll_status IS DISTINCT FROM 'active' OR (area_key='game' AND who.department IS DISTINCT FROM 'Pit') OR (area_key='floor' AND who.department IS DISTINCT FROM 'Floor')))
      OR NOT coalesce(participant->>'duty' IN ('Dealer','Inspector','Pit boss','Employee'),false)
      OR ((area_key<>'game' OR who.department IS DISTINCT FROM 'Pit') AND participant->>'duty'<>'Employee') THEN RAISE EXCEPTION 'Check employee and department'; END IF;$b$;
BEGIN
 d:=pg_get_functiondef('public.cms_cctv_write(uuid,text,jsonb,uuid)'::regprocedure);
 IF md5(d)<>'5d16b93cd03f2bf325dbb86027589522' OR (length(d)-length(replace(d,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'Unexpected baseline for cms_cctv_write(uuid,text,jsonb,uuid)'; END IF;
 d:=replace(d,old_text,new_text);
 IF md5(d)<>'5d6fcf3c93e6b6598baf3282662133d3' THEN RAISE EXCEPTION 'Unexpected reviewed target'; END IF;
 EXECUTE d;
 IF md5(pg_get_functiondef('public.cms_cctv_write(uuid,text,jsonb,uuid)'::regprocedure))<>'5d6fcf3c93e6b6598baf3282662133d3' THEN RAISE EXCEPTION 'Report migration postcondition failed'; END IF;
END $patch$;
--> statement-breakpoint
DO $patch$
DECLARE d text; old_text text:=$a$AND e.deleted_at IS NULL AND e.payroll_status='active'
       AND (p_data->>'area'<>'game' OR e.department='Pit') AND (p_data->>'area'<>'floor' OR e.department='Floor')
       AND (p_data->>'area'='game' OR a->>'duty'='Employee')))$a$; new_text text:=$b$AND e.deleted_at IS NULL
       AND a->>'duty' IN ('Dealer','Inspector','Pit boss','Employee')
       AND ((p_data->>'area'='game' AND e.department='Pit') OR a->>'duty'='Employee')))$b$;
BEGIN
 d:=pg_get_functiondef('public.cms_observation_submit(uuid,jsonb,uuid)'::regprocedure);
 IF md5(d)<>'740677008780f03abc6d66aee707b0af' OR (length(d)-length(replace(d,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'Unexpected baseline for cms_observation_submit(uuid,jsonb,uuid)'; END IF;
 d:=replace(d,old_text,new_text);
 IF md5(d)<>'cb9c838c965f12f3508d4d4ba99f17a8' THEN RAISE EXCEPTION 'Unexpected reviewed target'; END IF;
 EXECUTE d;
 IF md5(pg_get_functiondef('public.cms_observation_submit(uuid,jsonb,uuid)'::regprocedure))<>'cb9c838c965f12f3508d4d4ba99f17a8' THEN RAISE EXCEPTION 'Report migration postcondition failed'; END IF;
END $patch$;
