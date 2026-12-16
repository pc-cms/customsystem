-- Minimal stand-ins for Table Check hourly metrics. Synthetic data only.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION public.has_casino_scope(_uid uuid, _casino_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT _uid IS NOT NULL AND current_setting('test.allowed_casino', true) = _casino_id::text $$;
CREATE FUNCTION public.get_effective_live_start(_casino_id uuid, _business_date date) RETURNS text LANGUAGE sql STABLE AS $$ SELECT '18:00'::text $$;
CREATE FUNCTION public.get_current_business_date(_casino_id uuid) RETURNS date LANGUAGE sql STABLE AS $$ SELECT '2026-12-16'::date $$;

CREATE TABLE public.casino_visits (casino_id uuid NOT NULL, player_id uuid NOT NULL, date date NOT NULL, checked_in_at timestamptz NOT NULL, checked_out_at timestamptz);
CREATE TABLE public.casino_visits_archive (LIKE public.casino_visits INCLUDING ALL);
CREATE TABLE public.chip_snapshots (casino_id uuid NOT NULL, date date NOT NULL, location_type text NOT NULL, created_at timestamptz NOT NULL);
CREATE TABLE public.table_tracker (casino_id uuid NOT NULL, date date NOT NULL, time_slot text NOT NULL, created_at timestamptz NOT NULL);
CREATE TABLE public.cage_transfers (casino_id uuid NOT NULL, transfer_type text NOT NULL, amount bigint NOT NULL, created_at timestamptz NOT NULL);

CREATE SCHEMA t;
CREATE FUNCTION t.ok(_cond boolean, _what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF _cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', _what; END IF; END $$;
