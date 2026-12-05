-- Minimal stand-ins for the CMS objects payroll reads. Synthetic data only.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
CREATE TYPE public.app_role AS ENUM ('manager','finance_manager','super_admin','hr');
CREATE TABLE public.user_roles (user_id uuid, role public.app_role);
CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE TABLE public.employees (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL, full_name text NOT NULL, position text NOT NULL DEFAULT '', basic_salary bigint NOT NULL DEFAULT 0, payroll_status text NOT NULL DEFAULT 'active', employment_date date, termination_date date, deleted_at timestamptz);
CREATE TABLE public.employee_bank_accounts (employee_id uuid, account_number text, bank_code text, branch_code text, is_primary boolean);
CREATE TABLE public.payroll_periods (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL, year int NOT NULL, month int NOT NULL, status text NOT NULL DEFAULT 'draft');
CREATE TABLE public.payroll_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL, effective_from date NOT NULL, hours_per_month int NOT NULL DEFAULT 195, night_hours_per_day int NOT NULL DEFAULT 10, night_rate_pct numeric NOT NULL DEFAULT 5.00, gepf_pct numeric NOT NULL DEFAULT 10.00, nssf_employee_pct numeric NOT NULL DEFAULT 10.00, nssf_employer_pct numeric NOT NULL DEFAULT 10.00, wcf_pct numeric NOT NULL DEFAULT 1.00, sdl_pct numeric NOT NULL DEFAULT 3.50, working_days int NOT NULL DEFAULT 26, off_day_multiplier numeric NOT NULL DEFAULT 2.00, overtime_enabled boolean NOT NULL DEFAULT false, overtime_multiplier numeric NOT NULL DEFAULT 1.50, prorata_enabled boolean NOT NULL DEFAULT true);
CREATE TABLE public.payroll_entries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), period_id uuid NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE, employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL, casino_id uuid NOT NULL, snapshot_full_name text NOT NULL DEFAULT '', snapshot_position text NOT NULL DEFAULT '', snapshot_basic_salary bigint NOT NULL DEFAULT 0, snapshot_account_number text NOT NULL DEFAULT '', snapshot_bank_code text NOT NULL DEFAULT '', snapshot_branch_code text NOT NULL DEFAULT '',
  public_holiday_worked int NOT NULL DEFAULT 0, hrs_worked_on_holiday int NOT NULL DEFAULT 0, night_days int NOT NULL DEFAULT 0, off_days int NOT NULL DEFAULT 0, off_days_hours int NOT NULL DEFAULT 0, cash_shortage bigint NOT NULL DEFAULT 0, salary_advances bigint NOT NULL DEFAULT 0, missing_days int NOT NULL DEFAULT 0, gepf_loan bigint NOT NULL DEFAULT 0,
  public_holiday_earned bigint NOT NULL DEFAULT 0, night_allowance_hours int NOT NULL DEFAULT 0, night_allowance bigint NOT NULL DEFAULT 0, off_days_total bigint NOT NULL DEFAULT 0, gross_salary bigint NOT NULL DEFAULT 0, gepf_employee bigint NOT NULL DEFAULT 0, nssf_employee bigint NOT NULL DEFAULT 0, taxable_pay bigint NOT NULL DEFAULT 0, paye bigint NOT NULL DEFAULT 0, deductions_missing_days bigint NOT NULL DEFAULT 0, net_salary bigint NOT NULL DEFAULT 0, nssf_employer bigint NOT NULL DEFAULT 0, wcf_amount bigint NOT NULL DEFAULT 0, sdl_amount bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(), worked_days int NOT NULL DEFAULT 0, worked_hours numeric NOT NULL DEFAULT 0, overtime_hours numeric NOT NULL DEFAULT 0, overtime_amount bigint NOT NULL DEFAULT 0, prorata_factor numeric NOT NULL DEFAULT 1, prorata_days int NOT NULL DEFAULT 0, loan_installment bigint NOT NULL DEFAULT 0, net_clamped boolean NOT NULL DEFAULT false, UNIQUE (period_id, employee_id));
CREATE TABLE public.payroll_audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), period_id uuid, casino_id uuid NOT NULL, action text NOT NULL, actor_id uuid, details jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.staff_loans (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL, employee_id uuid NOT NULL, principal bigint NOT NULL DEFAULT 0, monthly_installment bigint NOT NULL DEFAULT 0, start_year int NOT NULL, start_month int NOT NULL, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.staff_loan_payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), loan_id uuid NOT NULL, period_id uuid NOT NULL, amount bigint NOT NULL DEFAULT 0);
CREATE TABLE public.pit_rota (employee_id uuid, casino_id uuid, date date, shift text);
CREATE TABLE public.staff_rota (employee_id uuid, casino_id uuid, date date, shift text);
CREATE FUNCTION public.get_monthly_attendance(_c uuid, _m date) RETURNS TABLE(employee_id uuid, d date, effective_hours numeric, is_holiday boolean, raw_value text) LANGUAGE sql STABLE AS $$ SELECT NULL::uuid, NULL::date, NULL::numeric, NULL::boolean, NULL::text WHERE false $$;
CREATE FUNCTION public.payroll_apply_advances(_p uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
-- PAYE table as it is in production (already the guide's bands).
CREATE TABLE public.tax_brackets (effective_from date, bracket_order int, lower_bound bigint, upper_bound bigint, base_tax bigint, rate_pct numeric);
INSERT INTO public.tax_brackets VALUES ('2023-07-01',1,0,270000,0,0),('2023-07-01',2,270000,520000,0,8),('2023-07-01',3,520000,760000,20000,20),('2023-07-01',4,760000,1000000,68000,25),('2023-07-01',5,1000000,NULL,128000,30);
CREATE FUNCTION public.compute_paye_for_amount(_amount bigint, _at date) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT ROUND(base_tax + (_amount - lower_bound) * rate_pct / 100.0)::bigint FROM public.tax_brackets
    WHERE lower_bound <= _amount AND (upper_bound IS NULL OR _amount < upper_bound) ORDER BY bracket_order DESC LIMIT 1), 0) $$;
CREATE FUNCTION public.compute_payroll_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER trg_compute_payroll_entry BEFORE INSERT OR UPDATE ON public.payroll_entries FOR EACH ROW EXECUTE FUNCTION public.compute_payroll_entry();
CREATE FUNCTION public.payroll_refresh_period(_period_id uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE SCHEMA t;
CREATE FUNCTION t.ok(_cond boolean, _what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF _cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', _what; END IF; END $$;
