BEGIN;
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('people_private.staff_prepare_start(uuid,uuid,timestamptz,jsonb,uuid,text)')) IS DISTINCT FROM 'de200bed7ce0efc67dd766d775bcf254' THEN
  RAISE EXCEPTION 'Unexpected staff_prepare_start baseline'; END IF;
END $guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.staff_prepare_start(c uuid,e uuid,mark timestamptz,plan jsonb,actor uuid,why text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE old people_private.sessions; p people_private.staff_projections; old_end timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||c::text||e::text,0));
 SELECT * INTO old FROM people_private.sessions WHERE casino_id=c AND employee_id=e AND state IN('inside','away') FOR UPDATE;
 IF old.id IS NULL THEN RETURN; END IF;
 SELECT * INTO p FROM people_private.staff_projections WHERE session_id=old.id;
 IF p.effective_last_event_at IS NULL OR p.effective_last_event_at>=mark OR p.has_unknown_times OR p.voided OR old.state IS DISTINCT FROM p.state THEN
  RAISE EXCEPTION 'Previous attendance needs a verified correction before this time'; END IF;
 old_end:=(old.plan_snapshot->>'ends_at')::timestamptz;
 -- A new plan, not midnight alone, separates a night shift from the following shift.
 IF old_end IS NOT NULL AND plan->>'plan_key' IS NOT NULL THEN
  IF old.plan_snapshot->>'plan_key'=plan->>'plan_key' OR old_end>mark
     OR (plan->>'starts_at')::timestamptz<old_end THEN RAISE EXCEPTION 'Shift already open'; END IF;
 ELSE
  -- No business-day cutoff is inferred for an unplanned session. A unique,
  -- subsequent configured plan is the only automatic handover evidence.
  IF plan->>'plan_key' IS NULL OR (plan->>'starts_at')::timestamptz IS NULL
    OR p.effective_last_event_at>=(plan->>'starts_at')::timestamptz
    OR (old_end IS NOT NULL AND old_end>mark) THEN
    RAISE EXCEPTION 'Previous unplanned attendance requires HR review'; END IF;
 END IF;
 INSERT INTO people_private.staff_session_rollovers(session_id,casino_id,employee_id,previous_state,next_plan,occurred_at,actor_id,reason,original_fingerprint)
 VALUES(old.id,c,e,old.state,plan,mark,actor,why,people_private.staff_fingerprint(old.id));
 UPDATE people_private.sessions SET state='incomplete' WHERE id=old.id;
END $$;
COMMIT;
