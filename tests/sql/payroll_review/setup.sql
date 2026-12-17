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

CREATE TABLE public.casinos(id uuid PRIMARY KEY);
INSERT INTO public.casinos VALUES('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b');
ALTER TABLE public.employees ADD COLUMN department text NOT NULL DEFAULT 'Office', ADD COLUMN is_pit_boss boolean NOT NULL DEFAULT false;
CREATE TABLE public.shift_codes(casino_id uuid,department text,unit text,code text,hours numeric,is_working boolean);
CREATE TABLE public.attendance_hours(casino_id uuid,employee_id uuid,date date,hours numeric);
CREATE TABLE public.staff_attendance(casino_id uuid,employee_id uuid,date date,value text,recorded_by uuid,updated_at timestamptz DEFAULT now(),UNIQUE(casino_id,employee_id,date));
CREATE TABLE public.dealer_attendance(LIKE public.staff_attendance INCLUDING ALL);
CREATE TABLE public.synthetic_actual(value jsonb);
INSERT INTO public.synthetic_actual VALUES('[]');
CREATE FUNCTION public.cms_staff_actual_month(c uuid,m date) RETURNS jsonb LANGUAGE sql AS $$ SELECT value FROM public.synthetic_actual $$;
CREATE OR REPLACE FUNCTION public.employee_unit_key(_department text, _position text, _is_pit_boss boolean)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _department = 'Pit' THEN CASE WHEN coalesce(_is_pit_boss,false) OR _position IN ('Pit Boss','Trainer') THEN 'pit_bosses' ELSE 'dealers' END
    WHEN _department = 'Security' THEN 'security'
    WHEN _department = 'Office' THEN CASE WHEN _position = 'HR' THEN 'hr' ELSE 'it' END
    WHEN _department = 'Floor' THEN CASE _position
        WHEN 'Cashier' THEN 'cashier' WHEN 'Head Cashier' THEN 'cashier'
        WHEN 'Bartender' THEN 'bartender' WHEN 'Supervisor' THEN 'bartender'
        WHEN 'Housekeeper' THEN 'cleaner'
        WHEN 'Attendant' THEN 'hostess' WHEN 'Hostess' THEN 'hostess'
        WHEN 'Receptionist' THEN 'reception'
        ELSE 'cleaner' END
    ELSE NULL END
$$;
CREATE SCHEMA people_private;
CREATE TABLE people_private.hr_leave(id uuid,casino_id uuid,employee_id uuid,first_day date,last_day date);
CREATE TABLE people_private.hr_leave_log(request_id uuid,step integer,action text);
