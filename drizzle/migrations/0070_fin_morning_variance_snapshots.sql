CREATE TABLE public.fin_morning_variance_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  snapshot_date date NOT NULL,
  taken_at timestamptz NOT NULL DEFAULT now(),
  period_start date NOT NULL,
  period_end date NOT NULL,
  expected_tzs numeric NOT NULL,
  actual_tzs numeric NOT NULL,
  variance_tzs numeric NOT NULL,
  usd_rate numeric,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (casino_id, snapshot_date)
);

ALTER TABLE public.fin_morning_variance_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fin_morning_variance_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.fin_morning_variance_snapshots TO authenticated;

CREATE POLICY fmvs_read ON public.fin_morning_variance_snapshots
  FOR SELECT TO authenticated
  USING (
    public.has_casino_scope((select auth.uid()), casino_id)
    OR (select public.can_finance((select auth.uid())))
    OR (select public.has_role((select auth.uid()), 'super_admin'::public.app_role))
  );

-- Same formula as computeBalanceTotals in src/hooks/use-fin-balance.ts.
CREATE OR REPLACE FUNCTION public.fin_balance_totals(_snap jsonb)
RETURNS TABLE (expected_tzs numeric, actual_tzs numeric, variance_tzs numeric)
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH t AS (
    SELECT
      COALESCE((_snap #>> '{starting_float,grand_tzs}')::numeric, 0)
      + (SELECT COALESCE(SUM(COALESCE((_snap #>> ARRAY['incomes', k])::numeric, 0)), 0)
           FROM unnest(ARRAY['live_game','slots','other','tips_bonus','movements','add_float','jp','missed_chips','missed_cards']) k)
      - (SELECT COALESCE(SUM(COALESCE((_snap ->> k)::numeric, 0)), 0)
           FROM unnest(ARRAY['expenses_total','collections_total','capex_total','transfers_total']) k) AS e,
      (SELECT COALESCE(SUM((w ->> 'actual_tzs')::numeric), 0)
         FROM jsonb_array_elements(COALESCE(_snap -> 'wallets', '[]'::jsonb)) w
        WHERE jsonb_typeof(w -> 'actual_tzs') = 'number') AS a
  )
  SELECT e, a, a - e FROM t;
$$;

CREATE OR REPLACE FUNCTION public.fin_morning_variance_capture()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
  v_start date := date_trunc('month', v_today)::date;
  v_end date := (date_trunc('month', v_today) + interval '1 month - 1 day')::date;
  c record;
  s jsonb;
  n integer := 0;
  v_rows integer;
BEGIN
  FOR c IN SELECT id FROM public.casinos ORDER BY id LOOP
    BEGIN
      s := public.fin_balance_snapshot(c.id, v_start, v_end);
      IF s IS NULL THEN CONTINUE; END IF;
      INSERT INTO public.fin_morning_variance_snapshots
        (casino_id, snapshot_date, period_start, period_end, expected_tzs, actual_tzs, variance_tzs, usd_rate)
      SELECT c.id, v_today, v_start, v_end, t.expected_tzs, t.actual_tzs, t.variance_tzs,
             NULLIF(s #>> '{rates,usd_tzs}', '')::numeric
        FROM public.fin_balance_totals(s) t
      ON CONFLICT (casino_id, snapshot_date) DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      n := n + v_rows;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fin_morning_variance_capture: casino % failed: %', c.id, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.fin_morning_variance_capture() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fin_balance_totals(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_balance_totals(jsonb) TO authenticated, service_role;

DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'pg_cron is not available: morning variance snapshot cannot be scheduled';
  END IF;
  -- 06:00 UTC = 09:00 Africa/Dar_es_Salaam
  PERFORM cron.schedule('fin-morning-variance-snapshot', '0 6 * * *', 'SELECT public.fin_morning_variance_capture();');
END $$;