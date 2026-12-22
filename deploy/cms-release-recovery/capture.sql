-- Run on the authorized release connection in the same transaction as all four migrations and seal.sql.
SET LOCAL lock_timeout = '3s';
LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.fin_month_report_snapshots, public.payroll_entries IN SHARE MODE;

DO $gate$
BEGIN
  IF (SELECT (created_at, hash) FROM drizzle.__drizzle_migrations ORDER BY created_at DESC, id DESC LIMIT 1)
     IS DISTINCT FROM ROW(1797723847975::bigint,'6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d'::text)
     OR to_regnamespace('boss_bonus_private') IS NOT NULL
     OR to_regclass('people_private.hikvision_push_routes') IS NOT NULL
     OR to_regclass('people_private.aru_hikvision_push_credentials') IS NOT NULL
     OR to_regclass('people_private.aru_hikvision_push_receipts') IS NOT NULL
     OR to_regclass('people_private.staff_shift_decisions') IS NOT NULL
     OR to_regclass('people_private.staff_sessions_employee_lookup') IS NOT NULL
     OR to_regprocedure('public.cms_hikvision_push(text,text,jsonb)') IS NOT NULL
     OR to_regprocedure('public.cms_staff_shift_decisions(uuid)') IS NOT NULL
     OR to_regprocedure('public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid)') IS NOT NULL
     OR to_regprocedure('people_private.shift_decision_check_in(uuid,uuid,text,timestamptz,timestamptz)') IS NOT NULL
  THEN RAISE EXCEPTION '0120 baseline drift, stop before making a recovery snapshot'; END IF;
END
$gate$;

CREATE SCHEMA cms_release_recovery_0124;
REVOKE ALL ON SCHEMA cms_release_recovery_0124 FROM PUBLIC, anon, authenticated;
DO $gate$
DECLARE owner_oid oid;
BEGIN
  IF to_regrole('service_role') IS NOT NULL THEN
    REVOKE ALL ON SCHEMA cms_release_recovery_0124 FROM service_role;
  END IF;
  SELECT n.nspowner INTO owner_oid FROM pg_namespace n WHERE n.nspname='cms_release_recovery_0124';
  IF EXISTS(
    SELECT FROM pg_namespace n, LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',owner_oid))) a
    WHERE n.nspname='cms_release_recovery_0124' AND a.grantee <> owner_oid
  ) THEN RAISE EXCEPTION 'Recovery schema grants access outside its owner'; END IF;
END
$gate$;

CREATE TABLE cms_release_recovery_0124.routines (
  signature text PRIMARY KEY,
  definition text NOT NULL,
  owner_id oid NOT NULL,
  privileges aclitem[],
  description text,
  installed_md5 text
);

INSERT INTO cms_release_recovery_0124.routines(signature,definition,owner_id,privileges,description)
SELECT sel.signature, pg_get_functiondef(p.oid), p.proowner, p.proacl, obj_description(p.oid,'pg_proc')
FROM (VALUES
 ('public.fin_close_month_report(uuid,integer,integer,text)'),
 ('public.fin_reopen_month_report(uuid,integer,integer,text)'),
 ('public.boss_monthly_report(uuid[],integer,integer)'),
 ('public.compute_payroll_entry()')
) AS sel(signature)
JOIN pg_proc p ON p.oid = to_regprocedure(sel.signature);

DO $gate$
BEGIN
  IF (SELECT count(*) FROM cms_release_recovery_0124.routines) <> 4
     OR EXISTS (SELECT FROM cms_release_recovery_0124.routines WHERE NOT pg_has_role(current_user, owner_id, 'USAGE'))
  THEN RAISE EXCEPTION 'One or more prior routine definitions cannot be restored'; END IF;
END
$gate$;

-- Compare PostgreSQL row revisions only. No table values, employee identifiers or credential hashes are read.
CREATE FUNCTION cms_release_recovery_0124.table_revision(target regclass) RETURNS bytea
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
DECLARE revision bytea;
BEGIN
  EXECUTE format($sql$
    SELECT sha256(convert_to(coalesce(string_agg(
      format('%%s:%%s:%%s', tableoid, ctid, xmin), E'\n' ORDER BY tableoid, ctid), ''), 'UTF8'))
    FROM %s
  $sql$, target) INTO revision;
  RETURN revision;
END
$function$;
REVOKE ALL ON FUNCTION cms_release_recovery_0124.table_revision(regclass) FROM PUBLIC, anon, authenticated;

CREATE TABLE cms_release_recovery_0124.release_state (
  capture_xid bigint NOT NULL,
  finance_revision bytea NOT NULL,
  payroll_revision bytea NOT NULL,
  sealed_at timestamptz,
  reversed_at timestamptz
);
REVOKE ALL ON ALL TABLES IN SCHEMA cms_release_recovery_0124 FROM PUBLIC, anon, authenticated;

INSERT INTO cms_release_recovery_0124.release_state (capture_xid, finance_revision, payroll_revision)
VALUES (
  txid_current(),
  cms_release_recovery_0124.table_revision('public.fin_month_report_snapshots'),
  cms_release_recovery_0124.table_revision('public.payroll_entries')
);

CREATE VIEW cms_release_recovery_0124.approved_ledger AS
SELECT * FROM (VALUES
  (1797851427000::bigint,'e4b4270db38aff93c1c42969f8c6650eda63ecfcdfd6fce44feca9141cff6332'::text),
  (1797851427001::bigint,'4d13bb680c7acf75a2a9777f9632ed8935545eecd848489bd98a79f2a900b8a1'::text),
  (1797851428000::bigint,'05c9c022c9cff7e2210ba33eba8a2d70082967c962b0fe156bb3f507f63ca88f'::text),
  (1797851429000::bigint,'783f1ac014f9992b65eab19020f7066eaf7255d9690483e094ac07b2b4b7f776'::text)
) AS approvals(created_at,hash);
REVOKE ALL ON cms_release_recovery_0124.approved_ledger FROM PUBLIC, anon, authenticated;

CREATE FUNCTION cms_release_recovery_0124.verify_exact_tail() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE created_at > 1797723847975) <> 4
     OR EXISTS (
       SELECT created_at, hash FROM cms_release_recovery_0124.approved_ledger
       EXCEPT
       SELECT created_at, hash FROM drizzle.__drizzle_migrations WHERE created_at > 1797723847975
     )
     OR NOT EXISTS (
       SELECT FROM drizzle.__drizzle_migrations WHERE created_at=1797723847975
        AND hash='6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d'
     )
  THEN RAISE EXCEPTION 'Ledger differs from the four approved migrations'; END IF;
END
$function$;
REVOKE ALL ON FUNCTION cms_release_recovery_0124.verify_exact_tail() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION cms_release_recovery_0124.verify_no_business_writes() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT FROM cms_release_recovery_0124.release_state
    WHERE finance_revision = cms_release_recovery_0124.table_revision('public.fin_month_report_snapshots')
      AND payroll_revision = cms_release_recovery_0124.table_revision('public.payroll_entries')
  )
    OR EXISTS(SELECT FROM people_private.hikvision_push_routes)
    OR EXISTS(SELECT FROM people_private.aru_hikvision_push_credentials)
    OR EXISTS(SELECT FROM people_private.aru_hikvision_push_receipts)
    OR EXISTS(SELECT FROM people_private.staff_shift_decisions)
    OR EXISTS(SELECT FROM boss_bonus_private.office_close_snapshots)
  THEN RAISE EXCEPTION 'Operational writes or provisioning detected; preserve records and use a reviewed forward correction'; END IF;
END
$function$;
REVOKE ALL ON FUNCTION cms_release_recovery_0124.verify_no_business_writes() FROM PUBLIC, anon, authenticated;
