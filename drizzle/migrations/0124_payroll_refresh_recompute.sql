SELECT cms_release_recovery_0124.require_predecessor(123,'2604bfdc6942842a68d9680bf389b2daf25a0b411ae243028cb33f6e88432f9d');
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
  -- Ignore bank-only and other no-op edits unless an authorized draft Refresh
  -- is explicitly recalculating all Attendance rows for the period.
  IF TG_OP = 'UPDATE' AND
     current_setting('payroll.refreshing', true) IS DISTINCT FROM 'on' AND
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
INSERT INTO cms_release_recovery_0124.steps(step,predecessor_sha256,object_proof)
VALUES (124,'2604bfdc6942842a68d9680bf389b2daf25a0b411ae243028cb33f6e88432f9d',cms_release_recovery_0124.object_proof(124));
--> statement-breakpoint
-- Run immediately before COMMIT on the capture/migration connection.
DO $gate$
BEGIN
  IF NOT EXISTS (
    SELECT FROM cms_release_recovery_0124.release_state
    WHERE capture_xid=txid_current() AND sealed_at IS NULL AND reversed_at IS NULL
  ) THEN RAISE EXCEPTION 'Recovery capture and release must share one transaction'; END IF;

  PERFORM cms_release_recovery_0124.verify_no_business_writes();

  IF EXISTS (
    SELECT FROM cms_release_recovery_0124.routines AS r
    LEFT JOIN pg_proc p ON p.oid=to_regprocedure(r.signature)
    WHERE p.oid IS NULL OR p.proowner <> r.owner_id OR p.proacl IS DISTINCT FROM r.privileges
      OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM r.description
      OR pg_get_functiondef(p.oid) = r.definition
  ) OR to_regprocedure('public.cms_hikvision_push(text,text,jsonb)') IS NULL
     OR to_regprocedure('public.cms_staff_shift_decisions(uuid)') IS NULL
     OR to_regprocedure('public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid)') IS NULL
     OR to_regclass('people_private.staff_sessions_employee_lookup') IS NULL
  THEN RAISE EXCEPTION 'Installed definitions or privileges do not match the expected release shape'; END IF;

  UPDATE cms_release_recovery_0124.routines SET installed_md5=md5(pg_get_functiondef(to_regprocedure(signature)));
  UPDATE cms_release_recovery_0124.release_state SET sealed_at = clock_timestamp();
END
$gate$;
