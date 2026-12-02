DO $do$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  -- 1. fin_balance_snapshot_base: Office Rates first, shift rate only as fallback
  v_def := pg_get_functiondef('public.fin_balance_snapshot_base(uuid,date,date)'::regprocedure);
  v_old := $q$v_usd_tzs := COALESCE(v_usd_tzs, 2600);$q$;
  v_new := $q$v_usd_tzs := COALESCE(
    (SELECT rate_to_tzs FROM fin_daily_rates
      WHERE casino_id = p_casino_id AND currency = 'USD' AND rate_to_tzs > 0
        AND business_date <= p_period_end
      ORDER BY business_date DESC LIMIT 1),
    v_usd_tzs, 2600);$q$;
  IF position(v_old in v_def) = 0 THEN RAISE EXCEPTION 'fin_balance_snapshot_base: pattern not found'; END IF;
  EXECUTE replace(v_def, v_old, v_new);

  -- 2. fin_close_month
  v_def := pg_get_functiondef('public.fin_close_month(uuid,integer,integer,jsonb,jsonb,text)'::regprocedure);
  v_old := $q$v_usd := COALESCE(v_usd, 2600);$q$;
  v_new := $q$v_usd := COALESCE(
    (SELECT rate_to_tzs FROM fin_daily_rates
      WHERE casino_id = p_casino_id AND currency = 'USD' AND rate_to_tzs > 0
        AND business_date <= v_last_day
      ORDER BY business_date DESC LIMIT 1),
    v_usd, 2600);$q$;
  IF position(v_old in v_def) = 0 THEN RAISE EXCEPTION 'fin_close_month: pattern not found'; END IF;
  EXECUTE replace(v_def, v_old, v_new);

  -- 3. finance_hub_wallet_snapshot
  v_def := pg_get_functiondef('public.finance_hub_wallet_snapshot(uuid[])'::regprocedure);
  v_old := $q$(SELECT NULLIF((s.exchange_rates->>'USD'),'')::numeric FROM shifts s$q$;
  v_new := $q$NULLIF(NULLIF((SELECT (m->>'USD') FROM rates WHERE rates.casino_id = c.id),'')::numeric, 0),
        (SELECT NULLIF((s.exchange_rates->>'USD'),'')::numeric FROM shifts s$q$;
  IF position(v_old in v_def) = 0 THEN RAISE EXCEPTION 'finance_hub_wallet_snapshot: pattern not found'; END IF;
  EXECUTE replace(v_def, v_old, v_new);

  -- 4. fin_wallet_autocount: new automatic balance records use the current Office Rate
  v_def := pg_get_functiondef('public.fin_wallet_autocount(uuid,numeric,jsonb,uuid,text)'::regprocedure);
  v_old := $q$rate := COALESCE(NULLIF(lastc.exchange_rate,0), 1);$q$;
  v_new := $q$rate := CASE WHEN COALESCE(w.currency,'TZS') = 'TZS' THEN 1 ELSE COALESCE(
    (SELECT rate_to_tzs FROM fin_daily_rates
      WHERE casino_id = w.casino_id AND currency = w.currency AND rate_to_tzs > 0
        AND business_date <= public.business_date_of(now())
      ORDER BY business_date DESC LIMIT 1),
    NULLIF(lastc.exchange_rate,0), 1) END;$q$;
  IF position(v_old in v_def) = 0 THEN RAISE EXCEPTION 'fin_wallet_autocount: pattern not found'; END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$do$;