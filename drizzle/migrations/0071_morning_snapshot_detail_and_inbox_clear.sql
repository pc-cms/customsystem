ALTER TABLE public.fin_morning_variance_snapshots ADD COLUMN IF NOT EXISTS detail jsonb;
COMMENT ON COLUMN public.fin_morning_variance_snapshots.detail IS
  'Full fin_balance_snapshot at capture time plus wallet_counts (last physical count per wallet with denominations).';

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
  v_counts jsonb;
  n integer := 0;
  v_rows integer;
BEGIN
  FOR c IN SELECT id FROM public.casinos ORDER BY id LOOP
    BEGIN
      s := public.fin_balance_snapshot(c.id, v_start, v_end);
      IF s IS NULL THEN CONTINUE; END IF;
      -- Last physical count per wallet (same rule as the Wallets screen:
      -- Add money / Take money / Transfer rows are not counts).
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'wallet_id', x.wallet_id,
               'denominations', COALESCE(x.denominations, '{}'::jsonb),
               'physical_total', x.physical_total,
               'counted_at', x.created_at,
               'source', x.source)), '[]'::jsonb)
        INTO v_counts
        FROM (
          SELECT DISTINCT ON (ccs.wallet_id) ccs.wallet_id, ccs.denominations, ccs.physical_total, ccs.created_at, ccs.source
            FROM public.cash_count_snapshots ccs
           WHERE ccs.casino_id = c.id AND ccs.wallet_id IS NOT NULL
             AND COALESCE(ccs.note, '') !~* '^(add money|take money|transfer)'
           ORDER BY ccs.wallet_id, ccs.created_at DESC
        ) x;
      INSERT INTO public.fin_morning_variance_snapshots
        (casino_id, snapshot_date, period_start, period_end, expected_tzs, actual_tzs, variance_tzs, usd_rate, detail)
      SELECT c.id, v_today, v_start, v_end, t.expected_tzs, t.actual_tzs, t.variance_tzs,
             NULLIF(s #>> '{rates,usd_tzs}', '')::numeric,
             s || jsonb_build_object('wallet_counts', v_counts)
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

-- Closing Inbox "Clear all": skip (never post, never delete) every still-unposted
-- inbox of one casino whose business date is older than _older_than_days.
CREATE OR REPLACE FUNCTION public.closing_inbox_skip_stale(_casino_id uuid, _older_than_days integer DEFAULT 7)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_cutoff date;
  v_n integer;
BEGIN
  IF _casino_id IS NULL THEN RAISE EXCEPTION 'casino required'; END IF;
  IF _older_than_days IS NULL OR _older_than_days < 0 THEN RAISE EXCEPTION 'invalid age'; END IF;
  IF NOT (has_role(v_uid, 'super_admin'::app_role)
          OR ((can_manage(v_uid) OR can_finance(v_uid)) AND has_casino_scope(v_uid, _casino_id))) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  v_cutoff := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date - _older_than_days;
  UPDATE closing_wallet_inbox
     SET status = 'skipped'
   WHERE casino_id = _casino_id AND status = 'ready' AND business_date < v_cutoff;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('status', 'skipped', 'count', v_n, 'before', v_cutoff);
END
$$;

REVOKE ALL ON FUNCTION public.closing_inbox_skip_stale(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.closing_inbox_skip_stale(uuid, integer) TO authenticated;