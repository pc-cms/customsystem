-- Run immediately before COMMIT on the capture/migration connection.
DO $gate$
BEGIN
  IF NOT EXISTS (
    SELECT FROM cms_release_recovery_0124.release_state
    WHERE capture_xid=txid_current() AND sealed_at IS NULL AND reversed_at IS NULL
  ) THEN RAISE EXCEPTION 'Recovery capture and release must share one transaction'; END IF;

  PERFORM cms_release_recovery_0124.verify_exact_tail();
  PERFORM cms_release_recovery_0124.verify_no_business_writes();

  IF EXISTS (
    SELECT FROM cms_release_recovery_0124.routines AS r
    LEFT JOIN pg_proc p ON p.oid=to_regprocedure(r.signature)
    WHERE p.oid IS NULL OR p.proowner <> r.owner_id OR p.proacl IS DISTINCT FROM r.privileges
      OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM r.description
      OR pg_get_functiondef(p.oid) = r.definition
  ) OR to_regprocedure('public.cms_hikvision_push(text,text,jsonb)') IS NULL
     OR to_regprocedure('public.cms_staff_shift_decisions(uuid)') IS NULL
     OR to_regprocedure('public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid)') IS NULL
     OR to_regclass('people_private.staff_sessions_employee_lookup') IS NULL
  THEN RAISE EXCEPTION 'Installed definitions or privileges do not match the expected release shape'; END IF;

  UPDATE cms_release_recovery_0124.routines SET installed_md5=md5(pg_get_functiondef(to_regprocedure(signature)));
  UPDATE cms_release_recovery_0124.release_state SET sealed_at = clock_timestamp();
END
$gate$;
