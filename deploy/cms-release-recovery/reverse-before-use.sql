-- Separate authorized transaction. Keep old frontend and Hikvision probe in place.
-- Stop when any code, ledger or business-row revision changed. Never overwrite business records.
SET LOCAL lock_timeout = '3s';
LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.fin_month_report_snapshots, public.payroll_entries IN SHARE MODE;
LOCK TABLE people_private.hikvision_push_routes, people_private.aru_hikvision_push_credentials,
   people_private.aru_hikvision_push_receipts, people_private.staff_shift_decisions,
   boss_bonus_private.office_close_snapshots IN ACCESS EXCLUSIVE MODE;

DO $gate$
DECLARE r record;
BEGIN
  IF NOT EXISTS (
    SELECT FROM cms_release_recovery_0124.release_state
    WHERE sealed_at IS NOT NULL AND reversed_at IS NULL
  ) OR (SELECT count(*) FROM cms_release_recovery_0124.routines) <> 4
  THEN RAISE EXCEPTION 'No sealed recovery record exists for this release'; END IF;

  PERFORM cms_release_recovery_0124.verify_exact_tail();
  PERFORM cms_release_recovery_0124.verify_no_business_writes();

  FOR r IN SELECT * FROM cms_release_recovery_0124.routines ORDER BY signature LOOP
    IF md5(pg_get_functiondef(to_regprocedure(r.signature))) IS DISTINCT FROM r.installed_md5
       OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(r.signature)
         AND p.proowner=r.owner_id AND p.proacl IS NOT DISTINCT FROM r.privileges
         AND obj_description(p.oid,'pg_proc') IS NOT DISTINCT FROM r.description)
    THEN RAISE EXCEPTION 'Installed routine or privilege drift; stop with all records intact'; END IF;
    EXECUTE r.definition;
    IF pg_get_functiondef(to_regprocedure(r.signature)) IS DISTINCT FROM r.definition
    THEN RAISE EXCEPTION 'Previous routine could not be verified after recovery'; END IF;
  END LOOP;
END
$gate$;

DROP FUNCTION public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid);
DROP FUNCTION public.cms_staff_shift_decisions(uuid);
DROP FUNCTION people_private.shift_decision_check_in(uuid,uuid,text,timestamptz,timestamptz);
DROP TABLE people_private.staff_shift_decisions;
DROP INDEX people_private.staff_sessions_employee_lookup;

DROP FUNCTION boss_bonus_private.active_company_basis(integer,integer,uuid[]);
DROP FUNCTION boss_bonus_private.office_amount(numeric);
DROP FUNCTION boss_bonus_private.manager_amount(numeric);
DROP TABLE boss_bonus_private.office_close_snapshots;
DROP SCHEMA boss_bonus_private;

DROP FUNCTION public.cms_hikvision_push(text,text,jsonb);
DROP TABLE people_private.aru_hikvision_push_receipts;
DROP TABLE people_private.aru_hikvision_push_credentials;
DROP TABLE people_private.hikvision_push_routes;

DELETE FROM drizzle.__drizzle_migrations l USING cms_release_recovery_0124.approved_ledger a
WHERE l.created_at=a.created_at AND l.hash=a.hash;
UPDATE cms_release_recovery_0124.release_state SET reversed_at = clock_timestamp();
