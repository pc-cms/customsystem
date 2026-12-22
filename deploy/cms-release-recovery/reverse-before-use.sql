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

  -- The operator may provide the verified one-line provider marker hash, if present.
  IF NOT EXISTS (
    WITH applied AS (
      SELECT array_agg(hash ORDER BY created_at,id) AS hashes
      FROM drizzle.__drizzle_migrations
      WHERE created_at > (SELECT created_at FROM drizzle.__drizzle_migrations WHERE hash =
        '6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d')
    ), reviewed AS (
      SELECT ARRAY['b55c3d8a050384f2096292535d7f08ee9d69b6036f90ef31e9b5359ceb23f037','45737a99ca928ef58e8f0e07c9f2ff21a2761a565a8b13539f3ed7669edeb932','2604bfdc6942842a68d9680bf389b2daf25a0b411ae243028cb33f6e88432f9d','d645c905e4f27c5e061decde181ebe1e7815f9b97a762e90dd3290c00ea57efa'] AS hashes
    )
    SELECT FROM applied a, reviewed approval WHERE a.hashes=approval.hashes OR a.hashes=
      array_append(approval.hashes,nullif(current_setting('cms.release_marker_sha256',true),''))
  ) OR (SELECT count(*) FROM cms_release_recovery_0124.steps) <> 4
     OR EXISTS (SELECT FROM cms_release_recovery_0124.steps s
                WHERE s.object_proof IS DISTINCT FROM cms_release_recovery_0124.object_proof(s.step))
  THEN RAISE EXCEPTION 'Installed migration or object evidence changed; abort scoped reverse'; END IF;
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

DROP FUNCTION boss_bonus_private.active_company_basis(integer,integer,uuid[]);
DROP FUNCTION boss_bonus_private.office_amount(numeric);
DROP FUNCTION boss_bonus_private.manager_amount(numeric);
DROP TABLE boss_bonus_private.office_close_snapshots;
DROP SCHEMA boss_bonus_private;

DROP FUNCTION public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid);
DROP FUNCTION public.cms_staff_shift_decisions(uuid);
DROP FUNCTION people_private.shift_decision_check_in(uuid,uuid,text,timestamptz,timestamptz);
DROP TABLE people_private.staff_shift_decisions;
DROP INDEX people_private.staff_sessions_employee_lookup;

DROP FUNCTION public.cms_hikvision_push(text,text,jsonb);
DROP TABLE people_private.aru_hikvision_push_receipts;
DROP TABLE people_private.aru_hikvision_push_credentials;
DROP TABLE people_private.hikvision_push_routes;

-- Retain all applied ledger records. Ship the reverse only as a reviewed tracked forward correction.
UPDATE cms_release_recovery_0124.release_state SET reversed_at = clock_timestamp();
