-- Minimal stand-ins for the CMS objects the lottery ledger reads. Synthetic only.
-- Roles are shared by the whole throwaway cluster. The upgrade database reuses
-- them; never alter an existing role's attributes or grants while bootstrapping.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN;
  END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated, anon, service_role;
CREATE TYPE public.app_role AS ENUM ('cashier','pit','manager','reception','finance_manager','surveillance','super_admin','hr','shift_manager','boss','general_manager');
CREATE TYPE public.day_horizon AS ENUM ('today','7d','30d','all');
CREATE TYPE public.transaction_type AS ENUM ('buy','cashout','in','out','tips_live');
CREATE TABLE public.casinos (id uuid PRIMARY KEY, name text);
CREATE TABLE public.user_roles (user_id uuid, role public.app_role);
CREATE TABLE public.profiles (user_id uuid, display_name text);
CREATE TABLE public.user_casinos (user_id uuid, casino_id uuid);
CREATE TABLE public.role_module_defaults (role public.app_role, module_key text, can_view boolean, can_write boolean, day_horizon public.day_horizon);
CREATE TABLE public.user_module_permissions (user_id uuid, module_key text, can_view boolean, can_write boolean, day_horizon public.day_horizon);
CREATE TABLE public.business_day_closures (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL, business_date date NOT NULL, closed_at timestamptz NOT NULL DEFAULT now(), UNIQUE (casino_id, business_date));
CREATE TABLE public.player_ace_identities (id uuid PRIMARY KEY, casino_id uuid NOT NULL, ace_player_id text NOT NULL, ace_name text);
CREATE TABLE public.ace_player_daily (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), identity_id uuid NOT NULL, casino_id uuid NOT NULL, business_date date NOT NULL, handle_amount numeric, is_final boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (identity_id, business_date));
CREATE TABLE public.players (id uuid PRIMARY KEY, casino_id uuid, first_name text NOT NULL, last_name text NOT NULL, nickname text NOT NULL DEFAULT '');
CREATE TABLE public.transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL, player_id uuid, type public.transaction_type NOT NULL, amount numeric(12,2) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), business_date date, cancelled_at timestamptz);
CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE FUNCTION public.user_has_casino_access(_user_id uuid, _casino_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS (SELECT 1 FROM public.user_casinos WHERE user_id = _user_id AND casino_id = _casino_id) $$;
CREATE FUNCTION public.business_date_of(_ts timestamptz) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT (((_ts AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours 1 second'))::date $$;
CREATE FUNCTION public.effective_module_perms(p_user_id uuid) RETURNS TABLE(module_key text, can_view boolean, can_write boolean, day_horizon public.day_horizon) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH ur AS (SELECT role FROM public.user_roles WHERE user_id = p_user_id),
  role_merge AS (
    SELECT d.module_key, bool_or(d.can_view) AS can_view, bool_or(d.can_write) AS can_write,
      (ARRAY_AGG(d.day_horizon ORDER BY CASE d.day_horizon WHEN 'all' THEN 4 WHEN '30d' THEN 3 WHEN '7d' THEN 2 ELSE 1 END DESC))[1] AS day_horizon
    FROM public.role_module_defaults d JOIN ur ON ur.role = d.role GROUP BY d.module_key),
  ovr AS (SELECT module_key, can_view, can_write, day_horizon FROM public.user_module_permissions WHERE user_id = p_user_id)
  SELECT COALESCE(o.module_key, r.module_key), COALESCE(o.can_view, r.can_view, false), COALESCE(o.can_write, r.can_write, false),
         COALESCE(o.day_horizon, r.day_horizon, 'today'::day_horizon)
  FROM role_merge r FULL OUTER JOIN ovr o ON o.module_key = r.module_key $$;
CREATE FUNCTION public.get_current_business_date(_casino_id uuid) RETURNS date LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _last_closed date; _now_eat timestamp; _today date;
BEGIN
  SELECT MAX(business_date) INTO _last_closed FROM public.business_day_closures WHERE casino_id = _casino_id;
  _now_eat := (now() AT TIME ZONE 'Africa/Dar_es_Salaam'); _today := _now_eat::date;
  IF _last_closed IS NOT NULL THEN RETURN LEAST(_last_closed + 1, _today); END IF;
  IF EXTRACT(HOUR FROM _now_eat)::int < 7 THEN RETURN _today - 1; END IF;
  RETURN _today;
END $$;

-- Registration-only stand-in for 0053. It tests the actual migration and its
-- job/grant checks, not pg_cron's daemon or execution at a scheduled wall time.
CREATE SCHEMA cron;
CREATE TABLE cron.job (
  jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  jobname text NOT NULL UNIQUE,
  schedule text NOT NULL,
  command text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE FUNCTION cron.schedule(_name text, _schedule text, _command text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v_id bigint;
BEGIN
  INSERT INTO cron.job(jobname, schedule, command) VALUES (_name, _schedule, _command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command, active = true
  RETURNING jobid INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION cron.schedule(text, text, text) FROM PUBLIC, anon, authenticated, service_role;
