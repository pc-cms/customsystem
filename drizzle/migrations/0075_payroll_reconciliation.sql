-- Independent opt-in. No recalculation or period update at installation.
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS people_private.payroll_pilot(
 casino_id uuid PRIMARY KEY REFERENCES public.casinos(id), enabled boolean NOT NULL DEFAULT false
);
REVOKE ALL ON people_private.payroll_pilot FROM PUBLIC,anon,authenticated;
ALTER TABLE people_private.payroll_pilot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Preserve owner, attributes, argument names and grants of the installed functions.
DO $patch$
DECLARE a text:=pg_get_functiondef('public.payroll_apply_advances(uuid)'::regprocedure);
 r text:=pg_get_functiondef('public.payroll_refresh_period(uuid)'::regprocedure);
BEGIN
 IF position('hr_paid_only_v1' in a)>0 AND position('hr_reconcile_v1' in r)>0 THEN RETURN; END IF;
 IF position('IF NOT FOUND OR v_period.status = ''locked'' THEN RETURN; END IF;' in a)=0 OR
    position('IF v_period.status = ''locked'' THEN' in r)=0 OR
    position('PERFORM public.payroll_apply_advances(v_period.id);' in r)=0 OR
    position('''refresh_period'', auth.uid()' in r)=0 THEN RAISE EXCEPTION 'Unexpected payroll revision'; END IF;
 a:=replace(a,'IF NOT FOUND OR v_period.status = ''locked'' THEN RETURN; END IF;', $body$
  IF NOT FOUND OR v_period.status = 'locked' THEN RETURN; END IF;
  -- hr_paid_only_v1
  IF EXISTS(SELECT FROM people_private.payroll_pilot WHERE casino_id=v_period.casino_id AND enabled) THEN
    IF v_period.status<>'draft' THEN RETURN; END IF;
    PERFORM 1 FROM public.payroll_periods WHERE id=_period_id AND status='draft' FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    WITH totals AS (
      SELECT pe.id, coalesce(sum(a.amount) FILTER(WHERE a.paid_out IS TRUE),0)::bigint AS paid
      FROM public.payroll_entries pe
      LEFT JOIN public.staff_advances a ON a.employee_id=pe.employee_id AND a.casino_id=v_period.casino_id
        AND a.year=v_period.year AND a.month=v_period.month
      WHERE pe.period_id=_period_id AND pe.employee_id IS NOT NULL GROUP BY pe.id
    )
    UPDATE public.payroll_entries pe SET salary_advances=t.paid,updated_at=now() FROM totals t
    WHERE pe.id=t.id AND pe.salary_advances IS DISTINCT FROM t.paid;
    INSERT INTO public.payroll_audit_log(period_id,casino_id,action,actor_id,details)
     VALUES (_period_id,v_period.casino_id,'advances_applied',auth.uid(),'{"paid_only":true}'::jsonb);
    RETURN;
  END IF;
 $body$);
 r:=replace(r,'IF v_period.status = ''locked'' THEN',$body$
  -- hr_reconcile_v1
  IF EXISTS(SELECT FROM people_private.payroll_pilot WHERE casino_id=v_period.casino_id AND enabled) THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('payroll:'||v_period.casino_id::text,0));
   PERFORM 1 FROM public.payroll_periods WHERE id=_period_id AND status='draft' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Reopen the period before recalculating'; END IF;
  END IF;
  IF v_period.status = 'locked' THEN$body$);
 IF position('INSERT INTO public.payroll_audit_log(period_id, casino_id, action, actor_id, details)' in r)=0 THEN
  RAISE EXCEPTION 'Refresh audit marker missing'; END IF;
 r:=replace(r,'INSERT INTO public.payroll_audit_log(period_id, casino_id, action, actor_id, details)', $body$
  IF EXISTS(SELECT FROM people_private.payroll_pilot WHERE casino_id=v_period.casino_id AND enabled) THEN
   -- A missing employee must never appear to have paid a loan.
   DELETE FROM public.staff_loan_payments p USING public.staff_loans l
    WHERE p.period_id=_period_id AND p.loan_id=l.id AND NOT EXISTS(
     SELECT FROM public.payroll_entries e WHERE e.period_id=_period_id AND e.employee_id=l.employee_id);
   IF EXISTS(SELECT FROM public.staff_loan_payments p JOIN public.staff_loans l ON l.id=p.loan_id
    JOIN public.payroll_entries e ON e.period_id=p.period_id AND e.employee_id=l.employee_id
    WHERE p.period_id=_period_id GROUP BY l.employee_id,e.loan_installment
    HAVING count(*)>1 AND sum(p.amount)<>e.loan_installment)
   THEN RAISE EXCEPTION 'Multiple loans need an approved allocation before refresh'; END IF;
   DELETE FROM public.staff_loan_payments p USING public.staff_loans l, public.payroll_entries e
    WHERE p.period_id=_period_id AND l.id=p.loan_id AND e.period_id=p.period_id
     AND e.employee_id=l.employee_id AND e.loan_installment=0;
   UPDATE public.staff_loan_payments p SET amount=e.loan_installment
    FROM public.staff_loans l, public.payroll_entries e
    WHERE p.period_id=_period_id AND l.id=p.loan_id AND e.period_id=p.period_id
     AND e.employee_id=l.employee_id AND p.amount>e.loan_installment;
  END IF;
  INSERT INTO public.payroll_audit_log(period_id, casino_id, action, actor_id, details)$body$);
 EXECUTE a;
 EXECUTE r;
END $patch$;
