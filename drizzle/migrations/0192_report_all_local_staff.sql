-- Reports may identify active, non-deleted local staff in any department.
-- Existing payroll_status='active', local access, and standalone incident area
-- validation are retained; no directory, grant, or operational roster change.
DO $patch$
DECLARE d text; old_text text:=$a$AND deleted_at IS NULL AND payroll_status='active' FOR SHARE;
    IF NOT FOUND OR (area_key='game' AND who.department<>'Pit') OR (area_key='floor' AND who.department<>'Floor')
      OR (area_key<>'game' AND participant->>'duty'<>'Employee') THEN RAISE EXCEPTION 'Check employee and department'; END IF;$a$; new_text text:=$b$AND deleted_at IS NULL AND payroll_status='active' FOR SHARE;
    IF NOT FOUND OR (event_kind='Incident' AND ((area_key='game' AND who.department<>'Pit') OR (area_key='floor' AND who.department<>'Floor')))
      OR NOT coalesce(participant->>'duty' IN ('Dealer','Inspector','Pit boss','Employee'),false)
      OR ((area_key<>'game' OR who.department IS DISTINCT FROM 'Pit') AND participant->>'duty'<>'Employee') THEN RAISE EXCEPTION 'Check employee and department'; END IF;$b$;
BEGIN
 d:=pg_get_functiondef('public.cms_cctv_write(uuid,text,jsonb,uuid)'::regprocedure);
 IF md5(d)<>'5d16b93cd03f2bf325dbb86027589522' OR (length(d)-length(replace(d,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'Unexpected baseline for cms_cctv_write(uuid,text,jsonb,uuid)'; END IF;
 d:=replace(d,old_text,new_text);
 IF md5(d)<>'5b92eacf5318369c36c4bc69ed8db334' THEN RAISE EXCEPTION 'Unexpected reviewed target'; END IF;
 EXECUTE d;
 IF md5(pg_get_functiondef('public.cms_cctv_write(uuid,text,jsonb,uuid)'::regprocedure))<>'5b92eacf5318369c36c4bc69ed8db334' THEN RAISE EXCEPTION 'Report migration postcondition failed'; END IF;
END $patch$;
--> statement-breakpoint
DO $patch$
DECLARE d text; old_text text:=$a$AND e.deleted_at IS NULL AND e.payroll_status='active'
       AND (p_data->>'area'<>'game' OR e.department='Pit') AND (p_data->>'area'<>'floor' OR e.department='Floor')
       AND (p_data->>'area'='game' OR a->>'duty'='Employee')))$a$; new_text text:=$b$AND e.deleted_at IS NULL AND e.payroll_status='active'
       AND a->>'duty' IN ('Dealer','Inspector','Pit boss','Employee')
       AND ((p_data->>'area'='game' AND e.department='Pit') OR a->>'duty'='Employee')))$b$;
BEGIN
 d:=pg_get_functiondef('public.cms_observation_submit(uuid,jsonb,uuid)'::regprocedure);
 IF md5(d)<>'740677008780f03abc6d66aee707b0af' OR (length(d)-length(replace(d,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'Unexpected baseline for cms_observation_submit(uuid,jsonb,uuid)'; END IF;
 d:=replace(d,old_text,new_text);
 IF md5(d)<>'ea4d2bf996b60e0e0f94286a59911f56' THEN RAISE EXCEPTION 'Unexpected reviewed target'; END IF;
 EXECUTE d;
 IF md5(pg_get_functiondef('public.cms_observation_submit(uuid,jsonb,uuid)'::regprocedure))<>'ea4d2bf996b60e0e0f94286a59911f56' THEN RAISE EXCEPTION 'Report migration postcondition failed'; END IF;
END $patch$;
