CREATE FUNCTION public.get_user_casino_id(_u uuid) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.casino',true),'')::uuid $$;
ALTER TABLE public.employee_bank_accounts ADD COLUMN bank_name text DEFAULT '', ADD COLUMN id uuid DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX primary_account ON public.employee_bank_accounts(employee_id) WHERE is_primary;
ALTER TABLE public.employee_bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_entries ENABLE ROW LEVEL SECURITY;
CREATE VIEW public.payroll_bank_export_v WITH(security_invoker=true) AS SELECT period_id,employee_id,snapshot_account_number AS account_number,net_salary AS amount FROM public.payroll_entries;
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT ON public.employees,public.payroll_periods,public.user_roles TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.employee_bank_accounts,public.payroll_entries TO authenticated;
GRANT SELECT ON public.payroll_bank_export_v TO authenticated;
CREATE TABLE public.test_att(employee_id uuid,d date,effective_hours numeric,is_holiday boolean,raw_value text);
CREATE OR REPLACE FUNCTION public.get_monthly_attendance(_c uuid,_m date) RETURNS TABLE(employee_id uuid,d date,effective_hours numeric,is_holiday boolean,raw_value text)
LANGUAGE sql STABLE AS $$ SELECT * FROM public.test_att $$;
