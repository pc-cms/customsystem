CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE TYPE app_role AS ENUM ('super_admin', 'boss', 'general_manager');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('test.uid', true), '')::uuid
$$;
CREATE FUNCTION public.has_role(uuid, app_role) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT $1 IS NOT NULL AND current_setting('test.role', true) = $2::text
$$;
CREATE FUNCTION public.can_finance(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT $1 IS NOT NULL AND current_setting('test.role', true) = 'finance'
$$;
CREATE FUNCTION public.user_has_casino_access(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT $1 IS NOT NULL AND $2::text LIKE '%000000000001'
$$;
CREATE FUNCTION public.has_casino_scope(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.casinos (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL);
CREATE TABLE public.fin_month_report_snapshots (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY, casino_id uuid NOT NULL, year integer NOT NULL, month integer NOT NULL,
  payload jsonb NOT NULL, closed_by uuid, closed_at timestamptz NOT NULL DEFAULT now(), reopened_at timestamptz, reopened_by uuid,
  UNIQUE (casino_id, year, month)
);
CREATE TABLE public.fin_manager_bonus_overrides (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY, casino_id uuid, year integer, month integer,
  old_amount numeric, new_amount numeric, reason text, created_by uuid, created_at timestamptz DEFAULT now()
);
CREATE TABLE public.fin_budget (casino_id uuid, year integer, month integer, planned_amount numeric, currency text);
CREATE TABLE public.boss_report_extras (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY, casino_id uuid, year integer, month integer, business_date date,
  description text, label text, amount numeric, currency text, amount_tzs numeric,
  paid boolean, paid_at timestamptz, paid_business_date date, wallet_id uuid, expense_id uuid, wallet_tx_id uuid,
  voided_at timestamptz, reversal_of uuid, note text, sort_order integer, created_at timestamptz DEFAULT now()
);
CREATE TABLE public.fin_liabilities (id uuid, voided_at timestamptz, transfer_id uuid, source text);
CREATE TABLE public.fin_liability_payments (casino_id uuid, liability_id uuid, amount_tzs numeric, business_date date, voided_at timestamptz);
CREATE TABLE public.business_day_closures (casino_id uuid, business_date date);
CREATE TABLE public.fin_day_closing (casino_id uuid, business_date date, tables_result numeric, cashdesk_win numeric, players_card_balance numeric);
CREATE TABLE public.expenses (casino_id uuid, business_date date, amount numeric, amount_tzs numeric, currency text, fin_category_id uuid, voided_at timestamptz);
CREATE TABLE public.fin_categories (id uuid, name text, is_income boolean, group_code text);
CREATE TABLE public.fin_daily_rates (casino_id uuid, currency text, business_date date, rate_to_tzs numeric);
CREATE TABLE public.cage_slots_exchange_rates (casino_id uuid, currency_code text, created_at timestamptz, rate_to_tzs numeric);
CREATE TABLE public.fin_other_incomes (casino_id uuid, business_date date, amount numeric, fx_rate numeric, fin_category_id uuid, reverses_id uuid, reversed_by_id uuid, source text);
CREATE TABLE public.finance_fixture (casino_id uuid PRIMARY KEY, table_income numeric, slot_income numeric, card_balance numeric, expenses numeric);
CREATE FUNCTION public.fin_balance_snapshot(uuid, date, date) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('incomes', jsonb_build_object(
    'live_game', table_income, 'slots', slot_income, 'card_balance', card_balance, 'bar_income', 7000000, 'other', 30000000
  ), 'expenses_total', expenses,
    'collections_total', 25000000, 'basic_float', jsonb_build_object('current_tzs', 1))
  FROM public.finance_fixture WHERE casino_id = $1
$$;
CREATE FUNCTION public.fin_liability_movement(uuid, date, date) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT '{"closing_tzs": 9000000}'::jsonb
$$;
CREATE FUNCTION public.fin_month_report_is_closed(uuid, integer, integer) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM public.fin_month_report_snapshots WHERE casino_id=$1 AND year=$2 AND month=$3 AND reopened_at IS NULL)
$$;
