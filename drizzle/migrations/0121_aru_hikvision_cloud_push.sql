-- Capture only application metadata. The provider marker runs the four staged files through Drizzle.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
LOCK TABLE drizzle.__drizzle_migrations IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
LOCK TABLE public.fin_month_report_snapshots, public.payroll_entries IN SHARE MODE;
--> statement-breakpoint
DO $gate$
BEGIN
  IF (SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at DESC, id DESC LIMIT 1)
     IS DISTINCT FROM '6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d'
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
--> statement-breakpoint
CREATE SCHEMA cms_release_recovery_0124;
--> statement-breakpoint
REVOKE ALL ON SCHEMA cms_release_recovery_0124 FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE cms_release_recovery_0124.routines (
  signature text PRIMARY KEY,
  definition text NOT NULL,
  owner_id oid NOT NULL,
  privileges aclitem[],
  description text,
  installed_md5 text
);
--> statement-breakpoint
INSERT INTO cms_release_recovery_0124.routines(signature,definition,owner_id,privileges,description)
SELECT sel.signature, pg_get_functiondef(p.oid), p.proowner, p.proacl, obj_description(p.oid,'pg_proc')
FROM (VALUES
 ('public.fin_close_month_report(uuid,integer,integer,text)'),
 ('public.fin_reopen_month_report(uuid,integer,integer,text)'),
 ('public.boss_monthly_report(uuid[],integer,integer)'),
 ('public.compute_payroll_entry()')
) AS sel(signature)
JOIN pg_proc p ON p.oid = to_regprocedure(sel.signature);
--> statement-breakpoint
DO $gate$
BEGIN
  IF (SELECT count(*) FROM cms_release_recovery_0124.routines) <> 4
     OR EXISTS (SELECT FROM cms_release_recovery_0124.routines WHERE NOT pg_has_role(current_user, owner_id, 'USAGE'))
  THEN RAISE EXCEPTION 'One or more prior routine definitions cannot be restored'; END IF;
END
$gate$;
--> statement-breakpoint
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION cms_release_recovery_0124.table_revision(regclass) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TABLE cms_release_recovery_0124.release_state (
  capture_xid bigint NOT NULL,
  finance_revision bytea NOT NULL,
  payroll_revision bytea NOT NULL,
  sealed_at timestamptz,
  reversed_at timestamptz
);
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA cms_release_recovery_0124 FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
INSERT INTO cms_release_recovery_0124.release_state (capture_xid, finance_revision, payroll_revision)
VALUES (
  txid_current(),
  cms_release_recovery_0124.table_revision('public.fin_month_report_snapshots'),
  cms_release_recovery_0124.table_revision('public.payroll_entries')
);
--> statement-breakpoint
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION cms_release_recovery_0124.verify_no_business_writes() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TABLE cms_release_recovery_0124.steps (
  step integer PRIMARY KEY CHECK (step BETWEEN 121 AND 124),
  predecessor_sha256 text NOT NULL CHECK (predecessor_sha256 ~ '^[0-9a-f]{64}$'),
  object_proof bytea NOT NULL
);
--> statement-breakpoint
REVOKE ALL ON cms_release_recovery_0124.steps FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE FUNCTION cms_release_recovery_0124.object_proof(step integer) RETURNS bytea
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  routines text[];
  relations text[];
  proof jsonb;
  relation_proof jsonb;
BEGIN
  CASE step
    WHEN 121 THEN
      routines := ARRAY['public.cms_hikvision_push(text,text,jsonb)'];
      relations := ARRAY['people_private.hikvision_push_routes','people_private.aru_hikvision_push_credentials','people_private.aru_hikvision_push_receipts'];
    WHEN 122 THEN
      routines := ARRAY['public.cms_staff_shift_decisions(uuid)',
        'public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid)',
        'people_private.shift_decision_check_in(uuid,uuid,text,timestamptz,timestamptz)'];
      relations := ARRAY['people_private.staff_shift_decisions','people_private.staff_sessions_employee_lookup'];
    WHEN 123 THEN
      routines := ARRAY['public.fin_close_month_report(uuid,integer,integer,text)',
        'public.fin_reopen_month_report(uuid,integer,integer,text)','public.boss_monthly_report(uuid[],integer,integer)',
        'boss_bonus_private.manager_amount(numeric)','boss_bonus_private.office_amount(numeric)',
        'boss_bonus_private.active_company_basis(integer,integer,uuid[])'];
      relations := ARRAY['boss_bonus_private.office_close_snapshots'];
    WHEN 124 THEN
      routines := ARRAY['public.compute_payroll_entry()'];
      relations := ARRAY[]::text[];
    ELSE RAISE EXCEPTION 'Unknown CMS release stage';
  END CASE;
  IF EXISTS(SELECT FROM unnest(routines) AS r WHERE to_regprocedure(r) IS NULL)
     OR EXISTS(SELECT FROM unnest(relations) AS r WHERE to_regclass(r) IS NULL)
  THEN RAISE EXCEPTION 'Required objects missing in release stage %', step; END IF;

  SELECT jsonb_agg(jsonb_build_array(r, pg_get_functiondef(p.oid), p.proowner, p.proacl) ORDER BY r) INTO proof
  FROM unnest(routines) AS r JOIN pg_proc p ON p.oid=to_regprocedure(r);
  SELECT jsonb_agg(jsonb_build_array(r,c.relkind,c.relowner,c.relrowsecurity,c.relacl,
       CASE WHEN c.relkind='i' THEN pg_get_indexdef(c.oid) END,
       (SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),
       (SELECT jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)
     ) ORDER BY r) INTO relation_proof
  FROM unnest(relations) AS r JOIN pg_class c ON c.oid=to_regclass(r);
  RETURN sha256(convert_to(jsonb_build_array(proof,relation_proof)::text,'UTF8'));
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION cms_release_recovery_0124.object_proof(integer) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE FUNCTION cms_release_recovery_0124.require_predecessor(previous_step integer, previous_hash text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF NOT EXISTS (SELECT FROM cms_release_recovery_0124.release_state WHERE capture_xid=txid_current() AND sealed_at IS NULL)
     OR (SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at DESC,id DESC LIMIT 1) IS DISTINCT FROM previous_hash
     OR (SELECT count(*) FROM cms_release_recovery_0124.steps) <> previous_step - 120
     OR EXISTS (SELECT FROM cms_release_recovery_0124.steps s WHERE s.object_proof IS DISTINCT FROM cms_release_recovery_0124.object_proof(s.step))
  THEN RAISE EXCEPTION 'Pending CMS stages must apply together with the exact predecessor journal and schema'; END IF;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION cms_release_recovery_0124.require_predecessor(integer,text) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
SELECT cms_release_recovery_0124.require_predecessor(120,'6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d');
--> statement-breakpoint
-- Direct Hikvision push starts disabled. No sites or credentials are provisioned here.
CREATE TABLE people_private.hikvision_push_routes (
    hostname text PRIMARY KEY CHECK (hostname IN (
        'hik.arusha.casinosystem.app', 'hik.dodoma.casinosystem.app',
        'hik.mbeya.casinosystem.app', 'hik.mwanza.casinosystem.app'
    )),
    casino_id uuid UNIQUE NOT NULL REFERENCES public.casinos(id),
    gateway_key_hash bytea UNIQUE NOT NULL CHECK (octet_length(gateway_key_hash) = 32),
    enabled boolean NOT NULL DEFAULT false,
    accept_events boolean NOT NULL DEFAULT false,
    revoked_at timestamptz
);
--> statement-breakpoint
ALTER TABLE people_private.hikvision_push_routes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.hikvision_push_routes FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TABLE people_private.aru_hikvision_push_credentials (
    source_id uuid PRIMARY KEY REFERENCES people_private.aru_hikvision_source(source_id),
    device_username text UNIQUE NOT NULL CHECK (device_username ~ '^[a-z0-9][a-z0-9_-]{2,47}$'),
    key_hash bytea UNIQUE NOT NULL CHECK (octet_length(key_hash) = 32),
    revoked_at timestamptz
);
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_push_credentials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.aru_hikvision_push_credentials FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TABLE people_private.aru_hikvision_push_receipts (
    source_id uuid NOT NULL REFERENCES people_private.aru_hikvision_source(source_id),
    source_event_id text NOT NULL CHECK (source_event_id ~ '^(0|[1-9][0-9]{0,19})$'),
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    status text NOT NULL CHECK (status IN (
        'accepted','duplicate','pilot','before_cutover','review_mapping','review_order','review_plan','review_time','conflict'
    )),
    review_event jsonb,
    PRIMARY KEY (source_id, source_event_id)
);
--> statement-breakpoint
CREATE INDEX aru_hikvision_push_receipts_day
    ON people_private.aru_hikvision_push_receipts (source_id, occurred_at);
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_push_receipts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.aru_hikvision_push_receipts FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_hikvision_push(
    p_hostname text, p_device_username text, p_event jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    source people_private.aru_hikvision_source;
    request_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
    gateway_key text := request_headers->>'x-hikvision-gateway-key';
    device_key text := request_headers->>'x-hikvision-device-key';
    accept_events boolean;
    event_id text;
    fingerprint_hash bytea;
    existing people_private.aru_hikvision_push_receipts;
    result text;
BEGIN
    IF gateway_key IS NULL OR gateway_key !~ '^[a-f0-9]{64}$'
       OR device_key IS NULL OR device_key !~ '^[A-Za-z0-9_-]{20,96}$'
       OR device_key = gateway_key
       OR p_device_username IS NULL OR p_device_username !~ '^[a-z0-9][a-z0-9_-]{2,47}$'
       OR p_hostname IS NULL OR length(p_hostname) > 63 THEN
        RETURN '{"status":"unauthorized"}'::jsonb;
    END IF;

    SELECT h.* INTO source
    FROM people_private.hikvision_push_routes r
    JOIN public.casinos c ON c.id = r.casino_id
    JOIN people_private.aru_hikvision_source h ON h.casino_id = c.id
    JOIN people_private.aru_hikvision_push_credentials k ON k.source_id = h.source_id
    JOIN people_private.flags f ON f.casino_id = c.id AND f.reception_staff
    JOIN people_private.staff_actual_sites a ON a.casino_id = c.id AND a.enabled
    WHERE r.hostname = p_hostname
      AND r.hostname = CASE c.code
          WHEN 'ARU' THEN 'hik.arusha.casinosystem.app'
          WHEN 'DOD' THEN 'hik.dodoma.casinosystem.app'
          WHEN 'MBY' THEN 'hik.mbeya.casinosystem.app'
          WHEN 'MWZ' THEN 'hik.mwanza.casinosystem.app'
      END
      AND r.enabled AND r.revoked_at IS NULL
      AND r.gateway_key_hash = sha256(convert_to(gateway_key, 'UTF8'))
      AND h.enabled
      AND k.device_username = p_device_username AND k.revoked_at IS NULL
      AND k.key_hash = sha256(convert_to(device_key, 'UTF8'))
    FOR SHARE OF r, h, k, f, a;

    IF NOT FOUND THEN
        RETURN '{"status":"unauthorized"}'::jsonb;
    END IF;
    -- A scoped authentication check acquires no receipt and never invokes attendance logic.
    IF p_event IS NULL THEN
        RETURN '{"status":"ready"}'::jsonb;
    END IF;
    SELECT r.accept_events INTO accept_events
    FROM people_private.hikvision_push_routes r WHERE r.hostname = p_hostname;
    IF NOT accept_events THEN
        RETURN '{"status":"unavailable"}'::jsonb;
    END IF;
    IF jsonb_typeof(p_event) IS DISTINCT FROM 'object'
       OR octet_length(p_event::text) > 2048 THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    IF NOT (p_event ?& ARRAY['source_event_id','employee_id','occurred_at','action'])
       OR p_event - ARRAY['source_event_id','employee_id','occurred_at','action'] <> '{}'::jsonb
       OR EXISTS (SELECT FROM jsonb_each(p_event) e WHERE jsonb_typeof(e.value) <> 'string') THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;

    event_id := p_event->>'source_event_id';
    IF event_id !~ '^(0|[1-9][0-9]{0,19})$'
       OR p_event->>'employee_id' !~ '^[A-Z0-9]{1,24}$'
       OR p_event->>'action' NOT IN ('start','temporary_exit','return','end')
       OR p_event->>'occurred_at' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+]03:00$' THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;

    fingerprint_hash := sha256(convert_to(p_event::text, 'UTF8'));
    -- This is the same per-terminal transaction lock as the canonical IBM writer.
    PERFORM pg_advisory_xact_lock(hashtextextended('aru-hik:' || source.terminal_serial, 0));
    SELECT * INTO existing FROM people_private.aru_hikvision_push_receipts
      WHERE source_id = source.source_id AND source_event_id = event_id;
    IF FOUND THEN
        RETURN jsonb_build_object('status', CASE WHEN existing.fingerprint = fingerprint_hash
            THEN existing.status ELSE 'conflict' END);
    END IF;

    result := people_private.aru_hikvision_record(source, p_event, source.first_live_at)->>'status';
    IF result IS NULL OR result NOT IN (
        'accepted','duplicate','pilot','before_cutover','review_mapping','review_order','review_plan','review_time','conflict'
    ) THEN
        RETURN jsonb_build_object('status', coalesce(result, 'unavailable'));
    END IF;

    INSERT INTO people_private.aru_hikvision_push_receipts
        (source_id, source_event_id, occurred_at, fingerprint, status, review_event)
    VALUES (source.source_id, event_id, (p_event->>'occurred_at')::timestamptz, fingerprint_hash, result,
        CASE WHEN result LIKE 'review_%' OR result = 'conflict' THEN p_event END);
    RETURN jsonb_build_object('status', result);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_hikvision_push(text,text,jsonb) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_hikvision_push(text,text,jsonb) TO anon;
--> statement-breakpoint
INSERT INTO cms_release_recovery_0124.steps(step,predecessor_sha256,object_proof)
VALUES (121,'6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d',cms_release_recovery_0124.object_proof(121));
