-- Forward-only migration candidate. Register after the release ledger has a free slot.
CREATE SCHEMA IF NOT EXISTS boss_bonus_private;
REVOKE ALL ON SCHEMA boss_bonus_private FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

CREATE TABLE boss_bonus_private.office_close_snapshots (
  period_start date NOT NULL,
  branch_close_ids jsonb NOT NULL,
  profit_before_bonuses_tzs numeric NOT NULL,
  bonus_tzs numeric NOT NULL CHECK (bonus_tzs >= 0),
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period_start, branch_close_ids)
);
ALTER TABLE boss_bonus_private.office_close_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON boss_bonus_private.office_close_snapshots FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

CREATE FUNCTION boss_bonus_private.manager_amount(profit_tzs numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path TO pg_catalog AS $sql$
  SELECT CASE WHEN profit_tzs < 80000000 THEN 0
    ELSE 2400000 + (profit_tzs - 80000000) * 0.10 END;
$sql$;
--> statement-breakpoint

CREATE FUNCTION boss_bonus_private.office_amount(profit_tzs numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path TO pg_catalog AS $sql$
  -- The USD boundaries at the fixed rate of 2700 TZS/USD, without rounding.
  SELECT CASE WHEN profit_tzs < 405000000 THEN 0
    ELSE 8100000
      + LEAST(profit_tzs - 405000000, 135000000) * 0.03
      + LEAST(GREATEST(profit_tzs - 540000000, 0), 270000000) * 0.05
      + GREATEST(profit_tzs - 810000000, 0) * 0.10 END;
$sql$;
--> statement-breakpoint

CREATE FUNCTION boss_bonus_private.posted_cost_outside_actuals(items jsonb, period_start date, period_end date)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path TO pg_catalog AS $sql$
  WITH postings AS (
    SELECT min(e.amount_tzs) AS amount, max(e.amount_tzs) AS max_amount
    FROM jsonb_to_recordset(items) AS e(
      amount_tzs numeric, business_date date, paid boolean, paid_business_date date,
      expense_id uuid, wallet_tx_id uuid, voided_at timestamptz, reversal_of uuid
    )
    WHERE e.paid AND e.voided_at IS NULL AND e.reversal_of IS NULL AND e.amount_tzs > 0
      AND e.expense_id IS NULL AND e.wallet_tx_id IS NOT NULL
      AND e.business_date BETWEEN period_start AND period_end AND e.paid_business_date <= period_end
    GROUP BY e.wallet_tx_id
  )
  SELECT CASE WHEN bool_or(amount <> max_amount) THEN NULL ELSE COALESCE(sum(amount), 0) END
  FROM postings;
$sql$;
--> statement-breakpoint

CREATE FUNCTION boss_bonus_private.active_company_basis(p_year integer, p_month integer, scope_ids uuid[])
RETURNS TABLE (branch_close_ids jsonb, profit_tzs numeric)
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $sql$
  SELECT jsonb_object_agg(c.slug, s.payload->>'bonus_close_id'),
         sum((s.payload->>'bonus_profit_before_bonuses')::numeric)
  FROM public.fin_month_report_snapshots s
  JOIN public.casinos c ON c.id = s.casino_id
  WHERE s.year = p_year AND s.month = p_month AND s.reopened_at IS NULL
    AND c.slug IN ('arusha', 'dodoma', 'mbeya', 'mwanza')
    AND (scope_ids IS NULL OR c.id = ANY(scope_ids))
    AND s.payload->>'bonus_policy' = 'budget-actual-v1'
    AND s.payload->>'bonus_close_id' IS NOT NULL
    AND jsonb_typeof(s.payload->'bonus_profit_before_bonuses') = 'number'
  HAVING count(*) = 4 AND count(DISTINCT c.slug) = 4;
$sql$;
--> statement-breakpoint

DO $migration$
DECLARE
  source text := pg_get_functiondef('public.fin_close_month_report(uuid,integer,integer,text)'::regprocedure);
  original text := source;
BEGIN
  source := replace(source, '        v_bonus numeric;', $patch$        v_bonus numeric;
        v_period date := make_date(p_year, p_month, 1);
        v_policy boolean;
        v_posted_unplanned numeric;
        v_bonus_profit numeric;$patch$);
  source := replace(source, '  IF public.fin_month_report_is_closed(p_casino_id, p_year, p_month) THEN', $patch$  -- Serialize group close and reopen in the same month. Existing Finance authorization is above this lock.
  IF v_period >= DATE '2026-12-01' THEN
    PERFORM pg_advisory_xact_lock(193831656, p_year * 100 + p_month);
  END IF;
  IF public.fin_month_report_is_closed(p_casino_id, p_year, p_month) THEN$patch$);
  source := replace(source, '  INSERT INTO public.fin_month_report_snapshots (casino_id, year, month, payload, closed_by)', $patch$  -- A period already approved under the old policy stays on that policy even if explicitly reopened.
  v_policy := v_period >= DATE '2026-12-01' AND NOT EXISTS (
    SELECT 1 FROM public.fin_month_report_snapshots s
    WHERE s.casino_id = p_casino_id AND s.year = p_year AND s.month = p_month
      AND s.payload->>'bonus_policy' IS DISTINCT FROM 'budget-actual-v1'
  );
  IF v_policy THEN
    v_posted_unplanned := boss_bonus_private.posted_cost_outside_actuals(
      f->'unplanned'->'items', v_period, (v_period + interval '1 month - 1 day')::date);
    IF jsonb_typeof(f->'total_income') IS DISTINCT FROM 'number'
       OR jsonb_typeof(f->'expenses_actual') IS DISTINCT FROM 'number'
       OR v_posted_unplanned IS NULL THEN
      RAISE EXCEPTION 'Cannot freeze bonus: incomplete income, costs or conflicting posted unplanned expenses';
    END IF;
    v_bonus_profit := v_income - v_exp - v_posted_unplanned;
    v_bonus := boss_bonus_private.manager_amount(v_bonus_profit);
    v_payload := (v_payload - 'manager_bonus_budget_base') || jsonb_build_object(
      'bonus_policy', 'budget-actual-v1',
      'bonus_close_id', gen_random_uuid(),
      'bonus_profit_before_bonuses', v_bonus_profit,
      'bonus_unplanned_outside_actuals', v_posted_unplanned,
      'manager_bonus', v_bonus,
      'manager_bonus_default', v_bonus
    );
  END IF;

  INSERT INTO public.fin_month_report_snapshots (casino_id, year, month, payload, closed_by)$patch$);
  source := replace(source, '  RETURN v_payload;', $patch$  IF v_policy AND EXISTS (
    SELECT 1 FROM public.casinos c
    WHERE c.id = p_casino_id AND c.slug IN ('arusha', 'dodoma', 'mbeya', 'mwanza')
  ) THEN
    INSERT INTO boss_bonus_private.office_close_snapshots (period_start, branch_close_ids, profit_before_bonuses_tzs, bonus_tzs)
    SELECT v_period, b.branch_close_ids, b.profit_tzs, boss_bonus_private.office_amount(b.profit_tzs)
    FROM boss_bonus_private.active_company_basis(p_year, p_month, NULL) b
    ON CONFLICT (period_start, branch_close_ids) DO NOTHING;
  END IF;
  RETURN v_payload;$patch$);
  IF source = original OR position('v_period date :=' IN source) = 0
     OR position('pg_advisory_xact_lock(193831656,' IN source) = 0
     OR position('v_policy := v_period' IN source) = 0
     OR position('INSERT INTO boss_bonus_private.office_close_snapshots' IN source) = 0 THEN
    RAISE EXCEPTION 'Finance month close has changed; rebase the bonus migration';
  END IF;
  EXECUTE source;
END
$migration$;
--> statement-breakpoint

DO $migration$
DECLARE
  source text := pg_get_functiondef('public.fin_reopen_month_report(uuid,integer,integer,text)'::regprocedure);
  anchor text := '  UPDATE public.fin_month_report_snapshots';
BEGIN
  IF position(anchor IN source) = 0 THEN
    RAISE EXCEPTION 'Finance reopen has changed; rebase the bonus migration';
  END IF;
  EXECUTE replace(source, anchor, $patch$  IF p_year * 100 + p_month >= 202612 THEN
    PERFORM pg_advisory_xact_lock(193831656, p_year * 100 + p_month);
  END IF;
  UPDATE public.fin_month_report_snapshots$patch$);
END
$migration$;
--> statement-breakpoint

DO $migration$
DECLARE
  source text := pg_get_functiondef('public.boss_monthly_report(uuid[],integer,integer)'::regprocedure);
  anchor text := '  RETURN v_out;';
BEGIN
  IF position(anchor IN source) = 0 OR position('v_ids := _casino_ids;' IN source) = 0
     OR position('has_casino_scope(v_uid, cid)' IN source) = 0 THEN
    RAISE EXCEPTION 'Company Report scope or output has changed; rebase the bonus migration';
  END IF;
  EXECUTE replace(source, anchor, $patch$  -- Use the same authorized casino IDs as every other field in this report.
  v_out := v_out || COALESCE((
    SELECT jsonb_build_object('office_bonus_snapshot_tzs', s.bonus_tzs)
    FROM boss_bonus_private.active_company_basis(_year, _month, v_ids) b
    JOIN boss_bonus_private.office_close_snapshots s
      ON s.period_start = make_date(_year, _month, 1) AND s.branch_close_ids = b.branch_close_ids
  ), '{}'::jsonb);
  RETURN v_out;$patch$);
END
$migration$;
