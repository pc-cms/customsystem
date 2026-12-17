-- Review-only release: no payroll rows or existing rates are updated by installation.
-- NSSF https://www.nssf.go.tz/pages/rate-of-contributions (checked 2026-12-17).
ALTER TABLE public.payroll_settings ALTER COLUMN nssf_employee_multiplier SET DEFAULT 1;
--> statement-breakpoint
COMMENT ON COLUMN public.payroll_settings.nssf_employee_multiplier IS 'Legacy combined-contribution display multiplier; no longer applied to employee deductions';
--> statement-breakpoint
ALTER TABLE public.payroll_entries ADD COLUMN IF NOT EXISTS manual_inputs jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS snapshot_bank_name text NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payroll_bank_access(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND
 (c=get_user_casino_id(auth.uid()) AND
  (has_role(auth.uid(),'hr'::app_role) OR has_role(auth.uid(),'finance_manager'::app_role)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payroll_bank_access(uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payroll_bank_access(uuid) TO authenticated;
--> statement-breakpoint
-- Raw accounts and payroll snapshots contain bank details. Managers must use approval RPCs.
DROP POLICY IF EXISTS bank_accounts_select ON public.employee_bank_accounts;
--> statement-breakpoint
DROP POLICY IF EXISTS bank_accounts_write_hr ON public.employee_bank_accounts;
--> statement-breakpoint
CREATE POLICY bank_accounts_select ON public.employee_bank_accounts FOR SELECT TO authenticated
 USING (EXISTS(SELECT FROM public.employees e WHERE e.id=employee_id AND public.payroll_bank_access(e.casino_id)));
--> statement-breakpoint
CREATE POLICY bank_accounts_write_hr ON public.employee_bank_accounts FOR ALL TO authenticated
 USING (EXISTS(SELECT FROM public.employees e WHERE e.id=employee_id AND public.payroll_bank_access(e.casino_id)))
 WITH CHECK (EXISTS(SELECT FROM public.employees e WHERE e.id=employee_id AND public.payroll_bank_access(e.casino_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS entries_select ON public.payroll_entries;
--> statement-breakpoint
DROP POLICY IF EXISTS entries_write_hr_draft ON public.payroll_entries;
--> statement-breakpoint
CREATE POLICY entries_select ON public.payroll_entries FOR SELECT TO authenticated USING(public.payroll_bank_access(casino_id));
--> statement-breakpoint
CREATE POLICY entries_write_hr_draft ON public.payroll_entries FOR ALL TO authenticated
 USING(public.payroll_bank_access(casino_id) AND EXISTS(SELECT FROM public.payroll_periods p WHERE p.id=payroll_entries.period_id AND p.casino_id=payroll_entries.casino_id AND p.status='draft'))
 WITH CHECK(public.payroll_bank_access(casino_id) AND EXISTS(SELECT FROM public.payroll_periods p WHERE p.id=payroll_entries.period_id AND p.casino_id=payroll_entries.casino_id AND p.status='draft'));
--> statement-breakpoint
ALTER VIEW public.payroll_bank_export_v SET (security_invoker=true);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.compute_payroll_entry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_settings public.payroll_settings%ROWTYPE;
  v_period   public.payroll_periods%ROWTYPE;
  v_period_date DATE;
  v_basic NUMERIC;
  v_basic_eff NUMERIC;
  v_factor NUMERIC;
  v_hourly NUMERIC;
  v_daily NUMERIC;
  v_holiday NUMERIC;
  v_off NUMERIC;
  v_night_hours NUMERIC := 0;
  v_night NUMERIC := 0;
  v_ot_hours NUMERIC := 0;
  v_ot NUMERIC := 0;
  v_gross NUMERIC;
  v_gepf NUMERIC;
  v_nssf_e NUMERIC;
  v_taxable NUMERIC;
  v_paye BIGINT;
  v_miss NUMERIC;
  v_loan NUMERIC;
  v_net NUMERIC;
BEGIN
  -- Editing only payment routing must never recalculate an existing salary.
  IF TG_OP = 'UPDATE' AND
     (to_jsonb(NEW) - ARRAY['snapshot_bank_name','snapshot_account_number','snapshot_bank_code','snapshot_branch_code','updated_at']) =
     (to_jsonb(OLD) - ARRAY['snapshot_bank_name','snapshot_account_number','snapshot_bank_code','snapshot_branch_code','updated_at']) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_period FROM public.payroll_periods WHERE id = NEW.period_id;
  v_period_date := make_date(v_period.year, v_period.month, 1);

  SELECT * INTO v_settings
  FROM public.payroll_settings
  WHERE casino_id = NEW.casino_id AND effective_from <= v_period_date
  ORDER BY effective_from DESC LIMIT 1;

  IF v_settings.id IS NULL THEN
    v_settings.hours_per_month := 195;
    v_settings.gepf_pct := 0;
    v_settings.nssf_employee_pct := 10.00;
    v_settings.nssf_employer_pct := 10.00;
    v_settings.wcf_pct := 0.50;
    v_settings.sdl_pct := 3.50;
    v_settings.working_days := 26;
    v_settings.overtime_enabled := false;
    v_settings.overtime_multiplier := 1.50;
    v_settings.prorata_enabled := true;
    v_settings.night_rate_pct := 5.00;
    v_settings.night_hours_per_day := 10;
    v_settings.holiday_multiplier := 2;
    v_settings.off_day_multiplier := 1;
    v_settings.nssf_employee_multiplier := 1;
  END IF;

  v_basic  := COALESCE(NEW.snapshot_basic_salary, 0);
  v_factor := LEAST(GREATEST(COALESCE(NEW.prorata_factor, 1), 0), 1);
  IF NOT COALESCE(v_settings.prorata_enabled, true) THEN
    v_factor := 1;
    NEW.prorata_factor := 1;
  END IF;
  v_basic_eff := v_basic * v_factor;

  v_hourly := CASE WHEN v_settings.hours_per_month > 0
                   THEN v_basic / v_settings.hours_per_month
                   ELSE 0 END;
  v_daily := CASE WHEN v_settings.working_days > 0
                  THEN v_basic / v_settings.working_days
                  ELSE 0 END;

  -- Formula Guide: PHE = Basic / 26 x holidays worked x 2
  v_holiday := v_daily * GREATEST(COALESCE(NEW.public_holiday_worked,0),0) * COALESCE(v_settings.holiday_multiplier, 2);
  -- Formula Guide: ODE = Basic / 26 x off days worked
  v_off := v_daily * GREATEST(COALESCE(NEW.off_days,0),0) * COALESCE(v_settings.off_day_multiplier, 1);

  -- Formula Guide: night hours = night shifts x 10; NA = Basic / 195 x 5% x night hours
  v_night_hours := GREATEST(COALESCE(NEW.night_days, 0), 0) * COALESCE(v_settings.night_hours_per_day, 10);
  v_night := v_hourly * v_night_hours * (COALESCE(v_settings.night_rate_pct, 0) / 100.0);

  IF COALESCE(v_settings.overtime_enabled, false) THEN
    v_ot_hours := GREATEST(
      COALESCE(NEW.worked_hours,0) - COALESCE(NEW.off_days_hours,0)
        - (COALESCE(v_settings.hours_per_month,195) * v_factor), 0);
    v_ot := v_hourly * COALESCE(v_settings.overtime_multiplier,1.5) * v_ot_hours;
  END IF;

  v_gross := v_basic_eff + v_holiday + v_off + v_night + v_ot;

  v_gepf  := v_gross * (COALESCE(v_settings.gepf_pct, 0) / 100.0);
  -- NSSF's total contribution is shared; never charge the employer share to the employee.
  -- The legacy multiplier described a combined contribution, not a second employee deduction.
  IF v_settings.nssf_employee_pct NOT BETWEEN 0 AND 10
     OR v_settings.nssf_employer_pct < 0
     OR v_settings.nssf_employee_pct + v_settings.nssf_employer_pct < 20 THEN
    RAISE EXCEPTION 'Review NSSF rates: employee 0-10 percent, combined at least 20 percent';
  END IF;
  v_nssf_e := ROUND(v_gross * v_settings.nssf_employee_pct / 100.0);
  v_taxable := v_gross - v_gepf - v_nssf_e;

  v_paye := public.compute_paye_for_amount(ROUND(v_taxable)::BIGINT, v_period_date);

  v_miss := v_daily * COALESCE(NEW.missing_days,0);

  v_loan := COALESCE(NEW.loan_installment, 0);

  v_net := v_gross - v_gepf - v_nssf_e - v_paye
           - COALESCE(NEW.cash_shortage,0)
           - COALESCE(NEW.salary_advances,0)
           - v_miss
           - COALESCE(NEW.gepf_loan,0)
           - v_loan;

  NEW.net_clamped := false;
  IF v_net < 0 AND v_loan > 0 THEN
    v_loan := GREATEST(v_loan + v_net, 0);
    v_net := v_gross - v_gepf - v_nssf_e - v_paye
             - COALESCE(NEW.cash_shortage,0)
             - COALESCE(NEW.salary_advances,0)
             - v_miss
             - COALESCE(NEW.gepf_loan,0)
             - v_loan;
    NEW.net_clamped := true;
  END IF;

  NEW.loan_installment       := ROUND(v_loan)::BIGINT;
  NEW.overtime_hours         := ROUND(v_ot_hours, 2);
  NEW.overtime_amount        := ROUND(v_ot)::BIGINT;
  NEW.public_holiday_earned  := ROUND(v_holiday)::BIGINT;
  NEW.night_allowance_hours  := ROUND(v_night_hours)::INT;
  NEW.night_allowance        := ROUND(v_night)::BIGINT;
  NEW.off_days_total         := ROUND(v_off)::BIGINT;
  NEW.gross_salary           := ROUND(v_gross)::BIGINT;
  NEW.gepf_employee          := ROUND(v_gepf)::BIGINT;
  NEW.nssf_employee          := ROUND(v_nssf_e)::BIGINT;
  NEW.taxable_pay            := ROUND(v_taxable)::BIGINT;
  NEW.paye                   := v_paye;
  NEW.deductions_missing_days:= ROUND(v_miss)::BIGINT;
  NEW.net_salary             := ROUND(v_net)::BIGINT;

  NEW.nssf_employer := ROUND(v_gross * v_settings.nssf_employer_pct / 100.0)::BIGINT;
  NEW.wcf_amount    := ROUND(v_gross * v_settings.wcf_pct / 100.0)::BIGINT;
  NEW.sdl_amount    := ROUND(v_gross * v_settings.sdl_pct / 100.0)::BIGINT;

  RETURN NEW;
END;
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payroll_remember_manual_inputs() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
DECLARE k text;
BEGIN
 IF current_setting('payroll.refreshing',true) IS DISTINCT FROM 'on' THEN
  FOREACH k IN ARRAY ARRAY['public_holiday_worked','hrs_worked_on_holiday','missing_days','off_days','off_days_hours'] LOOP
   IF to_jsonb(NEW)->k IS DISTINCT FROM to_jsonb(OLD)->k THEN
    NEW.manual_inputs := jsonb_set(NEW.manual_inputs,ARRAY[k],to_jsonb(NEW)->k);
   END IF;
  END LOOP;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_payroll_manual_inputs ON public.payroll_entries;
--> statement-breakpoint
CREATE TRIGGER trg_payroll_manual_inputs BEFORE UPDATE ON public.payroll_entries
 FOR EACH ROW EXECUTE FUNCTION public.payroll_remember_manual_inputs();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payroll_remember_manual_inputs() FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payroll_refresh_period(_period_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_period RECORD;
  v_start DATE;
  v_end DATE;
  v_days_in_month INT;
  v_working_days INT;
  v_added INT := 0;
  v_updated INT := 0;
  v_removed INT := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_period FROM public.payroll_periods WHERE id = _period_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Period not found'; END IF;
  IF v_period.status <> 'draft' THEN RAISE EXCEPTION 'Only draft payroll may be refreshed'; END IF;
  IF NOT public.payroll_bank_access(v_period.casino_id) THEN RAISE EXCEPTION 'Local HR or Finance required'; END IF;

  IF NOT (public.has_role(auth.uid(),'hr'::app_role)
          OR public.has_role(auth.uid(),'finance_manager'::app_role)
          OR public.has_role(auth.uid(),'super_admin'::app_role)
          OR public.has_role(auth.uid(),'manager'::app_role)) THEN
    RAISE EXCEPTION 'HR, Manager, Finance Manager or Super Admin role required';
  END IF;

  v_start := make_date(v_period.year, v_period.month, 1);
  v_end := (v_start + INTERVAL '1 month - 1 day')::DATE;
  v_days_in_month := EXTRACT(DAY FROM v_end)::INT;

  SELECT COALESCE(s.working_days, 26) INTO v_working_days
  FROM public.payroll_settings s
  WHERE s.casino_id = v_period.casino_id AND s.effective_from <= v_start
  ORDER BY s.effective_from DESC LIMIT 1;
  v_working_days := COALESCE(v_working_days, 26);

  WITH del AS (
    DELETE FROM public.payroll_entries pe
    USING public.employees e
    WHERE pe.period_id = v_period.id
      AND v_period.status = 'draft'
      AND e.id = pe.employee_id
      AND (e.deleted_at IS NOT NULL OR e.termination_date < v_start)
    RETURNING 1
  )
  SELECT count(*) INTO v_removed FROM del;

  -- rows whose employee no longer exists at all (draft months only)
  IF v_period.status = 'draft' THEN
    WITH orphan AS (
      DELETE FROM public.payroll_entries pe
      WHERE pe.period_id = v_period.id AND pe.employee_id IS NULL
      RETURNING 1
    )
    SELECT v_removed + count(*) INTO v_removed FROM orphan;
  END IF;

  WITH inserted AS (
    INSERT INTO public.payroll_entries (
      period_id, employee_id, casino_id,
      snapshot_full_name, snapshot_position, snapshot_basic_salary,
      snapshot_account_number, snapshot_bank_code, snapshot_branch_code, snapshot_bank_name
    )
    SELECT v_period.id, e.id, e.casino_id,
           e.full_name, e.position, e.basic_salary,
           COALESCE(b.account_number,''), COALESCE(b.bank_code,''), COALESCE(b.branch_code,''), COALESCE(b.bank_name,'')
    FROM public.employees e
    LEFT JOIN public.employee_bank_accounts b ON b.employee_id = e.id AND b.is_primary
    WHERE e.casino_id = v_period.casino_id
      AND e.deleted_at IS NULL
      AND (e.payroll_status = 'active' OR (e.termination_date IS NOT NULL AND e.termination_date BETWEEN v_start AND v_end))
      AND (e.termination_date IS NULL OR e.termination_date >= v_start)
      AND (e.employment_date IS NULL OR e.employment_date <= v_end)
      AND NOT EXISTS (
        SELECT 1 FROM public.payroll_entries pe
        WHERE pe.period_id = v_period.id AND pe.employee_id = e.id
      )
    RETURNING 1
  )
  SELECT count(*) INTO v_added FROM inserted;

  WITH pr AS (
    SELECT e.id AS employee_id,
           GREATEST(0,
             (LEAST(COALESCE(e.termination_date, v_end), v_end)
              - GREATEST(COALESCE(e.employment_date, v_start), v_start) + 1))::INT AS days
    FROM public.employees e
    WHERE e.casino_id = v_period.casino_id
  )
  UPDATE public.payroll_entries pe
  SET prorata_days = LEAST(pr.days, v_days_in_month),
      prorata_factor = ROUND(LEAST(pr.days, v_days_in_month)::NUMERIC / v_days_in_month, 4)
  FROM pr
  WHERE pe.period_id = v_period.id AND pe.employee_id = pr.employee_id;

  PERFORM set_config('payroll.refreshing', 'on', true);
  WITH att AS (
    SELECT * FROM public.get_monthly_attendance(v_period.casino_id, v_start)
  ),
  rota AS (
    SELECT employee_id, date FROM public.pit_rota
    WHERE casino_id = v_period.casino_id AND date BETWEEN v_start AND v_end
      AND UPPER(COALESCE(shift::text,'')) IN ('N','EN')
    UNION
    SELECT employee_id, date FROM public.staff_rota
    WHERE casino_id = v_period.casino_id AND date BETWEEN v_start AND v_end
      AND UPPER(COALESCE(shift::text,'')) IN ('N','EN')
  ),
  daily AS (
    SELECT a.employee_id, a.d, a.effective_hours, a.is_holiday, a.raw_value,
           (r.employee_id IS NOT NULL) AS is_night,
           ROW_NUMBER() OVER (PARTITION BY a.employee_id
                              ORDER BY CASE WHEN a.effective_hours > 0 THEN 0 ELSE 1 END, a.d) AS worked_rank
    FROM att a
    LEFT JOIN rota r ON r.employee_id = a.employee_id AND r.date = a.d
  ),
  agg AS (
    SELECT d.employee_id,
           SUM(CASE WHEN d.is_holiday THEN d.effective_hours ELSE 0 END)::INT AS holiday_hours,
           SUM(CASE WHEN d.is_holiday AND d.effective_hours > 0 THEN 1 ELSE 0 END)::INT AS holiday_days,
           SUM(CASE WHEN UPPER(COALESCE(d.raw_value,'')) = 'A' THEN 1 ELSE 0 END)::INT AS missing_days,
           SUM(CASE WHEN d.effective_hours > 0 THEN 1 ELSE 0 END)::INT AS worked_days,
           COALESCE(SUM(d.effective_hours), 0)::NUMERIC AS worked_hours,
           SUM(CASE WHEN d.is_night AND d.effective_hours > 0 THEN 1 ELSE 0 END)::INT AS night_days,
           COALESCE(SUM(CASE WHEN d.is_night THEN d.effective_hours ELSE 0 END), 0)::NUMERIC AS night_hours,
           SUM(CASE WHEN d.effective_hours > 0 AND d.worked_rank > v_working_days THEN 1 ELSE 0 END)::INT AS off_days,
           COALESCE(SUM(CASE WHEN d.effective_hours > 0 AND d.worked_rank > v_working_days
                             THEN d.effective_hours ELSE 0 END), 0)::NUMERIC AS off_days_hours
    FROM daily d
    GROUP BY d.employee_id
  ),
  upd AS (
    UPDATE public.payroll_entries pe
    SET hrs_worked_on_holiday = COALESCE((pe.manual_inputs->>'hrs_worked_on_holiday')::integer, agg.holiday_hours, 0),
        public_holiday_worked = COALESCE((pe.manual_inputs->>'public_holiday_worked')::integer, agg.holiday_days, 0),
        missing_days = COALESCE((pe.manual_inputs->>'missing_days')::integer, agg.missing_days, 0),
        worked_days = COALESCE(agg.worked_days, 0),
        worked_hours = COALESCE(agg.worked_hours, 0),
        night_days = COALESCE(agg.night_days, 0),
        off_days = COALESCE((pe.manual_inputs->>'off_days')::integer, agg.off_days, 0),
        off_days_hours = COALESCE((pe.manual_inputs->>'off_days_hours')::integer, agg.off_days_hours, 0),
        updated_at = now()
    FROM agg
    WHERE pe.period_id = v_period.id AND pe.employee_id = agg.employee_id
    RETURNING 1
  )
  SELECT count(*) INTO v_updated FROM upd;

  PERFORM set_config('payroll.refreshing', 'off', true);
  -- advances recorded in the HR advances sheet for this month
  PERFORM public.payroll_apply_advances(v_period.id);

  DELETE FROM public.staff_loan_payments WHERE period_id = v_period.id;

  WITH due AS (
    SELECT l.id AS loan_id, l.employee_id,
           LEAST(
             l.monthly_installment,
             GREATEST(l.principal - COALESCE((
               SELECT SUM(p.amount) FROM public.staff_loan_payments p WHERE p.loan_id = l.id
             ), 0), 0)
           ) AS amount
    FROM public.staff_loans l
    WHERE l.casino_id = v_period.casino_id
      AND l.status = 'active'
      AND make_date(l.start_year, l.start_month, 1) <= v_start
  ),
  ins AS (
    INSERT INTO public.staff_loan_payments (loan_id, period_id, amount)
    SELECT due.loan_id, v_period.id, due.amount FROM due WHERE due.amount > 0
    RETURNING loan_id, amount
  ),
  per_emp AS (
    SELECT d.employee_id, SUM(i.amount) AS total
    FROM ins i JOIN due d ON d.loan_id = i.loan_id
    GROUP BY d.employee_id
  )
  UPDATE public.payroll_entries pe
  SET loan_installment = COALESCE(per_emp.total, 0)
  FROM per_emp
  WHERE pe.period_id = v_period.id AND pe.employee_id = per_emp.employee_id;

  UPDATE public.payroll_entries pe
  SET loan_installment = 0
  WHERE pe.period_id = v_period.id
    AND pe.loan_installment > 0
    AND NOT EXISTS (
      SELECT 1 FROM public.staff_loan_payments p
      JOIN public.staff_loans l ON l.id = p.loan_id
      WHERE p.period_id = v_period.id AND l.employee_id = pe.employee_id
    );

  INSERT INTO public.payroll_audit_log(period_id, casino_id, action, actor_id, details)
  VALUES (v_period.id, v_period.casino_id, 'refresh_period', auth.uid(),
          jsonb_build_object('added', v_added, 'updated', v_updated, 'removed', v_removed));

  RETURN jsonb_build_object('added', v_added, 'updated', v_updated, 'removed', v_removed);
END;
$function$;
--> statement-breakpoint
-- Employee card is the only bank editing surface. Draft snapshots follow atomically;
-- signed-off periods retain their original routing and salary values.
CREATE OR REPLACE FUNCTION public.hr_employee_bank_save(_employee uuid,_bank_name text,_account text,_bank_code text,_branch text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e public.employees; p public.payroll_periods;
BEGIN
 SELECT * INTO e FROM public.employees WHERE id=_employee;
 IF NOT FOUND OR e.deleted_at IS NOT NULL OR NOT public.payroll_bank_access(e.casino_id)
 THEN RAISE EXCEPTION 'Active employee and local HR or Finance required'; END IF;
 -- Same period-before-employee lock order as refresh, avoiding a payroll/FK lock cycle.
 PERFORM pp.id FROM public.payroll_periods pp WHERE pp.casino_id=e.casino_id AND pp.status='draft'
  AND EXISTS(SELECT FROM public.payroll_entries pe WHERE pe.period_id=pp.id AND pe.employee_id=e.id)
  ORDER BY pp.id FOR UPDATE;
 SELECT * INTO e FROM public.employees WHERE id=_employee FOR UPDATE;
 IF e.deleted_at IS NOT NULL OR NOT public.payroll_bank_access(e.casino_id) THEN RAISE EXCEPTION 'Active local employee required'; END IF;
 IF nullif(trim(_account),'') IS NULL OR nullif(trim(_bank_code),'') IS NULL
    OR length(_account)>64 OR length(_bank_code)>32 OR length(_branch)>32 OR length(_bank_name)>100
 THEN RAISE EXCEPTION 'Valid account and bank code required'; END IF;
 UPDATE public.employee_bank_accounts SET bank_name=coalesce(trim(_bank_name),''),account_number=trim(_account),bank_code=trim(_bank_code),branch_code=coalesce(trim(_branch),'')
 WHERE employee_id=e.id AND is_primary;
 IF NOT FOUND THEN
  INSERT INTO public.employee_bank_accounts(employee_id,bank_name,account_number,bank_code,branch_code,is_primary)
  VALUES(e.id,coalesce(trim(_bank_name),''),trim(_account),trim(_bank_code),coalesce(trim(_branch),''),true);
 END IF;
 FOR p IN SELECT pp.* FROM public.payroll_periods pp WHERE pp.casino_id=e.casino_id AND pp.status='draft'
 AND EXISTS(SELECT FROM public.payroll_entries pe WHERE pe.period_id=pp.id AND pe.employee_id=e.id)
 ORDER BY pp.id FOR UPDATE LOOP
  IF p.status='draft' THEN
   UPDATE public.payroll_entries SET snapshot_bank_name=coalesce(trim(_bank_name),''),snapshot_account_number=trim(_account),snapshot_bank_code=trim(_bank_code),snapshot_branch_code=coalesce(trim(_branch),'')
   WHERE employee_id=e.id AND period_id=p.id AND casino_id=e.casino_id;
  END IF;
 END LOOP;
 INSERT INTO public.payroll_audit_log(period_id,casino_id,action,actor_id,details)
 VALUES(NULL,e.casino_id,'employee_bank_updated',auth.uid(),jsonb_build_object('employee_id',e.id));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.hr_employee_bank_save(uuid,text,text,text,text) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.hr_employee_bank_save(uuid,text,text,text,text) TO authenticated;
--> statement-breakpoint
-- Managers retain salary review while bank routing remains restricted.
CREATE OR REPLACE FUNCTION public.payroll_entries_for_period(_period uuid) RETURNS SETOF public.payroll_entries
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c uuid;
BEGIN
 SELECT casino_id INTO c FROM public.payroll_periods WHERE id=_period;
 IF c IS NULL OR auth.uid() IS NULL OR NOT (public.payroll_bank_access(c) OR public.has_role(auth.uid(),'super_admin'::app_role) OR
  (c=public.get_user_casino_id(auth.uid()) AND public.has_role(auth.uid(),'manager'::app_role)))
 THEN RAISE EXCEPTION 'Local payroll access required'; END IF;
 RETURN QUERY SELECT (CASE WHEN public.payroll_bank_access(c) THEN e ELSE
  jsonb_populate_record(NULL::public.payroll_entries,to_jsonb(e)||jsonb_build_object(
   'snapshot_bank_name','','snapshot_account_number','','snapshot_bank_code','','snapshot_branch_code','')) END).*
 FROM public.payroll_entries e WHERE e.period_id=_period AND e.casino_id=c ORDER BY e.snapshot_full_name;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payroll_entries_for_period(uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payroll_entries_for_period(uuid) TO authenticated;
--> statement-breakpoint
-- Editable HR department names retain their stable operational Rota group.
CREATE TABLE public.hr_departments(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL REFERENCES public.casinos(id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80 AND name !~ '[[:cntrl:]]'),
 rota_group text NOT NULL CHECK(rota_group IN('Pit','Floor','Security','Office','Unassigned')),
 is_default boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,casino_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_departments_name ON public.hr_departments(casino_id,lower(trim(name)));
--> statement-breakpoint
CREATE UNIQUE INDEX hr_departments_default ON public.hr_departments(casino_id,rota_group) WHERE is_default;
--> statement-breakpoint
INSERT INTO public.hr_departments(casino_id,name,rota_group,is_default)
 SELECT c.id,g.name,g.name,true FROM public.casinos c CROSS JOIN(VALUES('Pit'),('Floor'),('Security'),('Office'),('Unassigned'))g(name);
--> statement-breakpoint
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS hr_department_id uuid;
--> statement-breakpoint
ALTER TABLE public.employees ADD CONSTRAINT employee_hr_department_local FOREIGN KEY(hr_department_id,casino_id) REFERENCES public.hr_departments(id,casino_id);
--> statement-breakpoint
ALTER TABLE public.hr_departments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.hr_departments FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT SELECT ON public.hr_departments TO authenticated;
--> statement-breakpoint
CREATE POLICY hr_departments_local_read ON public.hr_departments FOR SELECT TO authenticated
 USING(casino_id=public.get_user_casino_id(auth.uid()));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.hr_department_save(_casino uuid,_id uuid,_name text,_rota_group text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result uuid;
BEGIN
 IF auth.uid() IS NULL OR _casino IS DISTINCT FROM public.get_user_casino_id(auth.uid()) OR NOT public.has_role(auth.uid(),'hr'::public.app_role)
 THEN RAISE EXCEPTION 'Local HR required'; END IF;
 IF _name IS NULL OR length(trim(_name)) NOT BETWEEN 1 AND 80 OR _name ~ '[[:cntrl:]]'
 OR _rota_group IS NULL OR _rota_group NOT IN('Pit','Floor','Security','Office','Unassigned') THEN RAISE EXCEPTION 'Valid department name and Rota group required'; END IF;
 IF _id IS NULL THEN
  INSERT INTO public.hr_departments(casino_id,name,rota_group) VALUES(_casino,trim(_name),_rota_group) RETURNING id INTO result;
 ELSE
  PERFORM 1 FROM public.hr_departments WHERE id=_id AND casino_id=_casino FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Local department required'; END IF;
  IF EXISTS(SELECT FROM public.employees WHERE hr_department_id=_id) AND EXISTS(SELECT FROM public.hr_departments WHERE id=_id AND rota_group<>_rota_group)
  OR EXISTS(SELECT FROM public.hr_departments WHERE id=_id AND is_default AND rota_group<>_rota_group)
  THEN RAISE EXCEPTION 'An assigned or default department must retain its Rota group'; END IF;
  UPDATE public.hr_departments SET name=trim(_name),rota_group=_rota_group,updated_at=now() WHERE id=_id AND casino_id=_casino RETURNING id INTO result;
 END IF;
 INSERT INTO public.payroll_audit_log(casino_id,action,actor_id,details) VALUES(_casino,'hr_department_saved',auth.uid(),jsonb_build_object('department_id',result));
 RETURN result;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.hr_employee_department_set(_employee uuid,_department uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e public.employees; d public.hr_departments;
BEGIN
 SELECT * INTO e FROM public.employees WHERE id=_employee FOR UPDATE;
 IF NOT FOUND OR e.deleted_at IS NOT NULL OR auth.uid() IS NULL OR e.casino_id IS DISTINCT FROM public.get_user_casino_id(auth.uid()) OR NOT public.has_role(auth.uid(),'hr'::public.app_role)
 THEN RAISE EXCEPTION 'Active local employee and HR required'; END IF;
 SELECT * INTO d FROM public.hr_departments WHERE id=_department AND casino_id=e.casino_id FOR SHARE;
 IF NOT FOUND OR d.rota_group IS DISTINCT FROM e.department THEN RAISE EXCEPTION 'Department must match the employee Rota group'; END IF;
 UPDATE public.employees SET hr_department_id=d.id WHERE id=e.id;
 INSERT INTO public.payroll_audit_log(casino_id,action,actor_id,details) VALUES(e.casino_id,'employee_department_set',auth.uid(),jsonb_build_object('employee_id',e.id,'department_id',d.id));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.hr_department_save(uuid,uuid,text,text),public.hr_employee_department_set(uuid,uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.hr_department_save(uuid,uuid,text,text),public.hr_employee_department_set(uuid,uuid) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.hr_department_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.hr_department_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.hr_departments d WHERE d.id=NEW.hr_department_id AND d.casino_id=NEW.casino_id AND d.rota_group=NEW.department) THEN
  IF TG_OP='UPDATE' AND NEW.department IS DISTINCT FROM OLD.department AND NEW.hr_department_id IS NOT DISTINCT FROM OLD.hr_department_id THEN NEW.hr_department_id:=NULL;
  ELSE RAISE EXCEPTION 'Department must belong to the employee location and Rota group'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trg_hr_department_guard BEFORE INSERT OR UPDATE OF department,hr_department_id,casino_id ON public.employees FOR EACH ROW EXECUTE FUNCTION public.hr_department_guard();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.hr_department_guard() FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
-- A plan alone must never generate worked Attendance. Verified full daytime
-- sessions may fill blank cells; HR keeps control of existing values/corrections.
-- Partial, overnight, break and unplanned cases remain for HR until policy is settled.
CREATE OR REPLACE FUNCTION public.attendance_autofill_day(_casino_id uuid,_date date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE facts jsonb; r record; planned numeric; code text; rota_count integer; n integer:=0; changed integer;
BEGIN
 IF auth.uid() IS NULL OR _date>(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date THEN RETURN 0; END IF;
 BEGIN
  facts:=public.cms_staff_actual_month(_casino_id,date_trunc('month',_date)::date);
 EXCEPTION WHEN insufficient_privilege THEN RETURN 0;
 END;
 FOR r IN
  SELECT x->>'employee_id' employee_id,sum((x->>'seconds')::numeric)/3600 hours,count(*) sessions,max(x->>'shift') recorded_shift,
   bool_and(x->>'status'='closed' AND x->>'start_at' IS NOT NULL AND x->>'end_at' IS NOT NULL
    AND (x->>'start_at')::timestamptz<(x->>'end_at')::timestamptz AND (x->>'end_at')::timestamptz<=now()
    AND ((x->>'start_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam')::date=_date
    AND ((x->>'end_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam')::date=_date
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(coalesce(x->'events','[]')) ev WHERE ev->>'kind' IN('temporary_exit','return'))
   ) complete
  FROM jsonb_array_elements(facts) x WHERE (x->>'day')::date=_date GROUP BY x->>'employee_id'
 LOOP
  IF NOT coalesce(r.complete,false) OR r.sessions<>1 OR r.hours IS NULL OR r.hours<=0 OR r.recorded_shift IS NULL THEN CONTINUE; END IF;
  SELECT count(*) INTO rota_count FROM(SELECT p.shift::text FROM public.pit_rota p WHERE p.casino_id=_casino_id AND p.employee_id=r.employee_id::uuid AND p.date=_date UNION ALL SELECT p.shift::text FROM public.staff_rota p WHERE p.casino_id=_casino_id AND p.employee_id=r.employee_id::uuid AND p.date=_date) slots;
  IF rota_count<>1 THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM people_private.hr_leave l WHERE l.casino_id=_casino_id AND l.employee_id=r.employee_id::uuid AND _date BETWEEN l.first_day AND l.last_day
   AND(SELECT a.action FROM people_private.hr_leave_log a WHERE a.request_id=l.id ORDER BY a.step DESC LIMIT 1) IN('Approved','Manager approved')) THEN CONTINUE; END IF;
  planned:=NULL;code:=NULL;
  SELECT sc.hours,rr.shift INTO planned,code FROM public.employees e
   JOIN LATERAL(SELECT p.shift::text shift FROM public.pit_rota p WHERE p.casino_id=_casino_id AND p.employee_id=e.id AND p.date=_date
    UNION ALL SELECT p.shift::text FROM public.staff_rota p WHERE p.casino_id=_casino_id AND p.employee_id=e.id AND p.date=_date)rr ON true
   JOIN LATERAL(SELECT s.hours FROM public.shift_codes s WHERE s.casino_id=_casino_id
    AND s.department=CASE e.department WHEN 'Pit' THEN 'pit' WHEN 'Security' THEN 'security' WHEN 'Office' THEN 'office' ELSE 'floor' END
    AND upper(s.code)=upper(rr.shift) AND s.is_working AND s.hours>0
    AND(s.unit IS NULL OR s.unit=public.employee_unit_key(e.department,e.position,e.is_pit_boss))
    ORDER BY(s.unit IS NOT NULL) DESC LIMIT 1)sc ON true
   WHERE e.id=r.employee_id::uuid AND e.casino_id=_casino_id AND e.deleted_at IS NULL;
  IF planned IS NULL OR planned<>r.hours OR upper(code) IS DISTINCT FROM upper(r.recorded_shift) OR upper(coalesce(code,'')) IN('N','EN') THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM public.attendance_hours h WHERE h.casino_id=_casino_id AND h.employee_id=r.employee_id::uuid AND h.date=_date) THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM public.employees e WHERE e.id=r.employee_id::uuid AND e.department='Pit') THEN
   INSERT INTO public.dealer_attendance(casino_id,employee_id,date,value,recorded_by)
    VALUES(_casino_id,r.employee_id::uuid,_date,trim(to_char(r.hours,'FM999990.##'),'.'),auth.uid())
    ON CONFLICT(casino_id,employee_id,date) DO NOTHING;
  ELSE
   INSERT INTO public.staff_attendance(casino_id,employee_id,date,value,recorded_by)
    VALUES(_casino_id,r.employee_id::uuid,_date,trim(to_char(r.hours,'FM999990.##'),'.'),auth.uid())
    ON CONFLICT(casino_id,employee_id,date) DO NOTHING;
  END IF;
  GET DIAGNOSTICS changed=ROW_COUNT;n:=n+changed;
 END LOOP;
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_autofill_day(uuid,date) FROM PUBLIC,anon,authenticated;
