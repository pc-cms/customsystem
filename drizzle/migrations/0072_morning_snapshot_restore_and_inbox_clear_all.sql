CREATE OR REPLACE FUNCTION public.fin_morning_snapshot_restore(_snapshot_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.fin_morning_variance_snapshots%ROWTYPE;
  w jsonb;
  v_wallet uuid;
  v_native numeric;
  v_tzs numeric;
  v_rate numeric;
  v_denoms jsonb;
  v_last timestamptz;
  v_note text;
  v_restored integer := 0;
  v_unchanged integer := 0;
  v_skipped integer := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT * INTO s FROM public.fin_morning_variance_snapshots WHERE id = _snapshot_id;
  IF s.id IS NULL THEN RAISE EXCEPTION 'snapshot not found'; END IF;
  IF NOT (has_role(v_uid, 'super_admin'::app_role)
          OR ((can_manage(v_uid) OR can_finance(v_uid)) AND has_casino_scope(v_uid, s.casino_id))) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  IF s.snapshot_date <> (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date THEN
    RAISE EXCEPTION 'Rollback is only possible on the day of the snapshot';
  END IF;
  IF s.detail IS NULL OR jsonb_typeof(s.detail -> 'wallets') <> 'array' THEN
    RAISE EXCEPTION 'This snapshot has no wallet records to roll back to';
  END IF;

  v_note := 'Rollback to morning snapshot '
            || to_char(s.taken_at AT TIME ZONE 'Africa/Dar_es_Salaam', 'DD/MM/YYYY HH24:MI');

  -- One rollback at a time per casino.
  PERFORM pg_advisory_xact_lock(hashtext('fin_morning_restore:' || s.casino_id::text));

  FOR w IN SELECT * FROM jsonb_array_elements(s.detail -> 'wallets') LOOP
    v_wallet := NULLIF(w ->> 'wallet_id', '')::uuid;
    IF v_wallet IS NULL OR jsonb_typeof(w -> 'actual_native') <> 'number'
       OR NOT EXISTS (SELECT 1 FROM fin_wallets fw WHERE fw.id = v_wallet AND fw.casino_id = s.casino_id) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    v_native := (w ->> 'actual_native')::numeric;
    IF v_native < 0 THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    -- Nothing recorded for this wallet since the snapshot: leave it alone.
    SELECT max(created_at) INTO v_last FROM cash_count_snapshots WHERE wallet_id = v_wallet;
    IF v_last IS NULL OR v_last <= s.taken_at THEN
      v_unchanged := v_unchanged + 1;
      CONTINUE;
    END IF;

    v_tzs := CASE WHEN jsonb_typeof(w -> 'actual_tzs') = 'number' THEN (w ->> 'actual_tzs')::numeric END;
    v_rate := CASE
      WHEN v_native <> 0 AND v_tzs IS NOT NULL THEN v_tzs / v_native
      WHEN COALESCE((w ->> 'ledger_native')::numeric, 0) <> 0
        THEN (w ->> 'ledger_tzs')::numeric / (w ->> 'ledger_native')::numeric
      WHEN (w ->> 'currency') = 'USD' THEN s.usd_rate
      ELSE 1 END;

    SELECT c -> 'denominations' INTO v_denoms
      FROM jsonb_array_elements(COALESCE(s.detail -> 'wallet_counts', '[]'::jsonb)) c
     WHERE c ->> 'wallet_id' = v_wallet::text
       AND jsonb_typeof(c -> 'physical_total') = 'number'
       AND (c ->> 'physical_total')::numeric = v_native
     LIMIT 1;

    PERFORM public.fin_save_wallet_count(v_wallet, v_native, COALESCE(v_denoms, '{}'::jsonb), v_note, NULL, v_rate);
    v_restored := v_restored + 1;
  END LOOP;

  RETURN jsonb_build_object('restored', v_restored, 'unchanged', v_unchanged, 'skipped', v_skipped);
END
$$;

REVOKE ALL ON FUNCTION public.fin_morning_snapshot_restore(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_morning_snapshot_restore(uuid) TO authenticated;

-- "Clear all": NULL age = every unposted inbox of the casino.
CREATE OR REPLACE FUNCTION public.closing_inbox_skip_stale(_casino_id uuid, _older_than_days integer DEFAULT NULL)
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
  IF _older_than_days < 0 THEN RAISE EXCEPTION 'invalid age'; END IF;
  IF NOT (has_role(v_uid, 'super_admin'::app_role)
          OR ((can_manage(v_uid) OR can_finance(v_uid)) AND has_casino_scope(v_uid, _casino_id))) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  IF _older_than_days IS NOT NULL THEN
    v_cutoff := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date - _older_than_days;
  END IF;
  UPDATE closing_wallet_inbox
     SET status = 'skipped'
   WHERE casino_id = _casino_id AND status = 'ready'
     AND (v_cutoff IS NULL OR business_date < v_cutoff);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('status', 'skipped', 'count', v_n);
END
$$;

REVOKE ALL ON FUNCTION public.closing_inbox_skip_stale(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.closing_inbox_skip_stale(uuid, integer) TO authenticated;