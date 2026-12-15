\set employee '00000000-0000-0000-0000-0000000000e1'
\set period '00000000-0000-0000-0000-0000000000d1'
INSERT INTO public.staff_advances VALUES (:'c',:'employee',2026,9,3000,true),(:'c',:'employee',2026,9,9000,false);
SELECT t.ok(NOT EXISTS(SELECT 1 FROM people_private.payroll_pilot),'payroll pilot off by default');
INSERT INTO people_private.payroll_pilot VALUES (:'c',true);
SELECT public.payroll_refresh_period(:'period');
SELECT t.ok((SELECT salary_advances=3000 FROM public.payroll_entries WHERE period_id=:'period' AND employee_id=:'employee'),'only paid');
UPDATE public.staff_advances SET paid_out=false;
SELECT public.payroll_refresh_period(:'period');
SELECT t.ok((SELECT salary_advances=0 FROM public.payroll_entries WHERE period_id=:'period' AND employee_id=:'employee'),'clear unissued');
INSERT INTO public.staff_loans(casino_id,employee_id,principal,monthly_installment,start_year,start_month)
VALUES(:'c',:'employee',3000000,2000000,2026,9);
SELECT public.payroll_refresh_period(:'period');
SELECT t.ok((SELECT sum(amount) FROM public.staff_loan_payments WHERE period_id=:'period')=
 (SELECT loan_installment FROM public.payroll_entries WHERE period_id=:'period' AND employee_id=:'employee'),'net-clamped loan agrees with ledger');
UPDATE public.payroll_periods SET status='paid' WHERE id=:'period';
DO $$BEGIN
 BEGIN
 PERFORM public.payroll_refresh_period('00000000-0000-0000-0000-0000000000d1');
 RAISE EXCEPTION 'Paid period was refreshed';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Reopen the period%' THEN RAISE; END IF; END;
END$$;
