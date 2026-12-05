-- Expected values come from the Payroll Reference Formula Guide (September 2026).
\set c '00000000-0000-0000-0000-00000000000a'
INSERT INTO public.payroll_settings (casino_id, effective_from, wcf_pct, gepf_pct, off_day_multiplier) VALUES (:'c', '2023-01-01', 0.5, 0, 1);
INSERT INTO public.payroll_periods (id, casino_id, year, month, status) VALUES
  ('00000000-0000-0000-0000-0000000000d1', :'c', 2026, 9, 'draft'),
  ('00000000-0000-0000-0000-0000000000a1', :'c', 2026, 8, 'hr_approved');
INSERT INTO public.employees (id, casino_id, full_name, basic_salary) VALUES
  ('00000000-0000-0000-0000-0000000000e1', :'c', 'Guide Example', 520000),
  ('00000000-0000-0000-0000-0000000000e2', :'c', 'Soft Removed', 300000),
  ('00000000-0000-0000-0000-0000000000e3', :'c', 'Hard Removed', 300000),
  ('00000000-0000-0000-0000-0000000000e4', :'c', 'Left In July', 300000);
INSERT INTO public.payroll_entries (period_id, employee_id, casino_id, snapshot_full_name, snapshot_basic_salary,
  public_holiday_worked, night_days, off_days, missing_days, cash_shortage, salary_advances, night_allowance_hours)
VALUES ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000e1', :'c', 'Guide Example', 520000, 1, 10, 2, 1, 5000, 10000, 117);

SELECT t.ok(public_holiday_earned = 40000, 'holiday = 520 000 / 26 x 1 x 2 = 40 000'),
       t.ok(night_allowance_hours = 100, 'night hours = 10 shifts x 10 = 100, not attendance hours'),
       t.ok(night_allowance = 13333, 'night allowance = 520 000 / 195 x 5% x 100 = 13 333'),
       t.ok(off_days_total = 40000, 'off days = 520 000 / 26 x 2 = 40 000'),
       t.ok(gross_salary = 613333, 'gross = basic + holiday + night + off days = 613 333'),
       t.ok(nssf_employee = 122666, 'NSSF = ROUND(gross x 10%) x 2 = 122 666'),
       t.ok(gepf_employee = 0, 'no GEPF deduction'),
       t.ok(taxable_pay = 490667, 'taxable = gross - NSSF = 490 667'),
       t.ok(paye = 17653, 'PAYE = 8% of excess over 270 000 = 17 653'),
       t.ok(wcf_amount = 3067, 'WCF = gross x 0.5% = 3 067'),
       t.ok(sdl_amount = 21467, 'SDL = gross x 3.5% = 21 467'),
       t.ok(deductions_missing_days = 20000, 'missing day = 520 000 / 26 = 20 000'),
       t.ok(net_salary = 438014, 'net = gross - NSSF - PAYE - shortage - advances - missing days = 438 014')
FROM public.payroll_entries WHERE employee_id = '00000000-0000-0000-0000-0000000000e1';

SELECT t.ok(public.compute_paye_for_amount(270000, '2026-09-01') = 0, 'PAYE band 1: tax free'),
       t.ok(public.compute_paye_for_amount(400000, '2026-09-01') = 10400, 'PAYE band 2: 8% over 270 000'),
       t.ok(public.compute_paye_for_amount(600000, '2026-09-01') = 36000, 'PAYE band 3: 20 000 + 20% over 520 000'),
       t.ok(public.compute_paye_for_amount(900000, '2026-09-01') = 103000, 'PAYE band 4: 68 000 + 25% over 760 000'),
       t.ok(public.compute_paye_for_amount(1500000, '2026-09-01') = 278000, 'PAYE band 5: 128 000 + 30% over 1 000 000');

-- Removed employees leave draft months only.
INSERT INTO public.payroll_entries (period_id, employee_id, casino_id, snapshot_full_name, snapshot_basic_salary)
SELECT p.id, e.id, :'c', e.full_name, e.basic_salary FROM public.payroll_periods p, public.employees e WHERE e.full_name <> 'Guide Example';
UPDATE public.employees SET deleted_at = now() WHERE full_name = 'Soft Removed';
DELETE FROM public.employees WHERE full_name = 'Hard Removed';
SELECT t.ok((SELECT count(*) = 0 FROM public.payroll_entries WHERE period_id = '00000000-0000-0000-0000-0000000000d1' AND snapshot_full_name IN ('Soft Removed','Hard Removed')), 'removed employees disappear from the draft month at once'),
       t.ok((SELECT count(*) = 2 FROM public.payroll_entries WHERE period_id = '00000000-0000-0000-0000-0000000000a1' AND snapshot_full_name IN ('Soft Removed','Hard Removed')), 'removed employees stay in the approved month'),
       t.ok((SELECT count(*) = 2 FROM public.payroll_audit_log WHERE action = 'employee_removed_from_draft'), 'each removal is logged');

-- Refresh: terminated before the month and orphan rows leave drafts, never approved months.
UPDATE public.employees SET termination_date = '2026-07-20', payroll_status = 'inactive' WHERE full_name = 'Left In July';
INSERT INTO public.payroll_entries (period_id, employee_id, casino_id, snapshot_full_name) VALUES ('00000000-0000-0000-0000-0000000000d1', NULL, :'c', 'Orphan');
INSERT INTO public.user_roles VALUES ('00000000-0000-0000-0000-0000000000f1', 'hr');
SELECT set_config('test.uid', '00000000-0000-0000-0000-0000000000f1', false);
SELECT public.payroll_refresh_period('00000000-0000-0000-0000-0000000000d1');
SELECT public.payroll_refresh_period('00000000-0000-0000-0000-0000000000a1');
SELECT t.ok((SELECT array_agg(snapshot_full_name ORDER BY 1) = ARRAY['Guide Example'] FROM public.payroll_entries WHERE period_id = '00000000-0000-0000-0000-0000000000d1'), 'draft refresh drops terminated-before-month and orphan rows'),
       t.ok((SELECT count(*) = 3 FROM public.payroll_entries WHERE period_id = '00000000-0000-0000-0000-0000000000a1' AND snapshot_full_name <> 'Guide Example'), 'approved month keeps every removed row on refresh'),
       t.ok((SELECT night_allowance_hours = 100 FROM public.payroll_entries WHERE snapshot_full_name = 'Guide Example' AND period_id = '00000000-0000-0000-0000-0000000000d1'), 'refresh keeps night hours = shifts x 10');
