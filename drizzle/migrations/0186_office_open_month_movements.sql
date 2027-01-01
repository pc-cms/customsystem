-- Office accounting-date exception: only new Actual wallet movements and new Collections.
-- Existing RLS, triggers, historical edits and operational shift rules are untouched.
CREATE FUNCTION public.cms_office_posting_guard(p_site uuid,p_day date,p_module text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
SET lock_timeout='2s'
AS $$
DECLARE
  actor uuid := auth.uid();
  manager_day date := public.cms_today_eat();
  finance_day date := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
BEGIN
  IF (actor IS NOT NULL AND p_site IS NOT NULL AND p_day IS NOT NULL AND isfinite(p_day)
      AND p_module IN ('finance_wallets','finance_review')
      AND EXISTS(SELECT FROM public.profiles WHERE user_id=actor AND disabled_at IS NULL)
      AND NOT public.cms_shift_limited() AND NOT public.cms_site_cctv()
      AND public.has_casino_scope(actor,p_site)
      AND (public.has_role(actor,'super_admin') OR public.can_finance(actor)
        OR (public.has_role(actor,'manager') AND public.can_manage(actor)))
      AND (public.has_role(actor,'super_admin') OR EXISTS(SELECT FROM public.effective_module_perms(actor)
        WHERE module_key=p_module AND can_view AND can_write))
    ) IS NOT TRUE THEN RAISE insufficient_privilege USING MESSAGE='Office posting access required'; END IF;

  IF public.cms_operational_manager() THEN
    IF p_day>manager_day THEN
      RAISE insufficient_privilege USING MESSAGE='Select your current open day or an earlier open accounting date';
    END IF;
  ELSIF p_day>finance_day THEN
    RAISE EXCEPTION 'Posting date cannot be in the future';
  END IF;

  -- Same ordering as the existing Finance month-close/note-edit protocol.
  PERFORM pg_advisory_xact_lock(193831656,extract(year FROM p_day)::int*100+extract(month FROM p_day)::int);
  LOCK TABLE public.fin_month_closures, public.fin_month_report_snapshots IN SHARE MODE;
  IF public.cms_operational_manager() AND p_day=manager_day THEN
    LOCK TABLE public.business_day_closures, public.fin_day_closing IN SHARE MODE;
    IF public.cms_manager_day_editable(p_site,p_day) IS NOT TRUE THEN
      RAISE insufficient_privilege USING MESSAGE='Select your current open business day';
    END IF;
  END IF;
  IF public.fin_month_opening_status(p_site,extract(year FROM p_day)::int,extract(month FROM p_day)::int) IS DISTINCT FROM 'open'
     OR public.fin_month_report_is_closed(p_site,extract(year FROM p_day)::int,extract(month FROM p_day)::int) IS NOT FALSE THEN
    RAISE insufficient_privilege USING MESSAGE='Select a date in an open accounting month';
  END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_office_posting_guard(uuid,date,text) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_post_wallet_movement(
  p_site uuid,p_day date,p_wallet uuid,p_to_wallet uuid,p_mode text,p_amount numeric,
  p_currency text,p_denominations jsonb,p_note text,p_request uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
SET lock_timeout='2s'
AS $$
DECLARE
  actor uuid := auth.uid();
  w public.fin_wallets%ROWTYPE;
  dest public.fin_wallets%ROWTYPE;
  month_start date := date_trunc('month',p_day)::date;
  snapshot jsonb;
  cur_actual numeric;
  next_actual numeric;
  dest_actual numeric;
  rate numeric;
  delta numeric;
  label text;
  amount_text text;
  stored_note text;
  denom_sum numeric;
  n integer;
  expected_rows integer := CASE WHEN p_mode='transfer' THEN 2 ELSE 1 END;
BEGIN
  PERFORM public.cms_office_posting_guard(p_site,p_day,'finance_wallets');
  IF p_mode IS NULL OR p_mode NOT IN ('in','out','transfer') OR p_wallet IS NULL
    OR p_amount IS NULL OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<=0
    OR p_amount<>round(p_amount,2) OR p_request IS NULL
    OR (p_mode='transfer' AND (p_to_wallet IS NULL OR p_to_wallet=p_wallet))
    OR (p_mode<>'transfer' AND p_to_wallet IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid wallet movement';
  END IF;

  -- Deterministic row locks; immediate wallet FKs make concurrent new
  -- wallet movements, ledger inserts and physical-count inserts wait.
  PERFORM id FROM public.fin_wallets WHERE casino_id=p_site AND is_active
    AND (id=p_wallet OR id=p_to_wallet) ORDER BY id FOR UPDATE;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>expected_rows THEN RAISE insufficient_privilege USING MESSAGE='Select active wallets in this casino'; END IF;
  SELECT * INTO w FROM public.fin_wallets WHERE id=p_wallet;
  IF w.currency IS DISTINCT FROM p_currency THEN RAISE EXCEPTION 'Currency does not match selected wallet'; END IF;
  IF p_mode='transfer' THEN
    SELECT * INTO dest FROM public.fin_wallets WHERE id=p_to_wallet;
    IF dest.currency IS DISTINCT FROM w.currency THEN RAISE EXCEPTION 'Wallet currencies must match'; END IF;
  END IF;

  IF w.kind IN ('cash','safe','cage') THEN
    IF jsonb_typeof(p_denominations) IS DISTINCT FROM 'object' OR
       EXISTS(SELECT FROM jsonb_each_text(p_denominations) z(k,v)
         WHERE k !~ '^[0-9]+(\.[0-9]+)?$' OR v !~ '^[0-9]+$') THEN
      RAISE EXCEPTION 'Invalid cash denominations';
    END IF;
    IF EXISTS(SELECT FROM jsonb_each_text(p_denominations) z(k,v)
      WHERE k::numeric <> ALL(
        CASE w.currency WHEN 'TZS' THEN ARRAY[10000,5000,2000,1000,1]::numeric[]
          WHEN 'USD' THEN ARRAY[100,50,20,10,5,2,1,0.01]::numeric[]
          WHEN 'EUR' THEN ARRAY[500,200,100,50,20,10,5,0.01]::numeric[]
          WHEN 'GBP' THEN ARRAY[50,20,10,5,0.01]::numeric[]
          WHEN 'KES' THEN ARRAY[1000,500,200,100,50,0.01]::numeric[]
          ELSE ARRAY[]::numeric[] END)) THEN RAISE EXCEPTION 'Invalid denomination for currency'; END IF;
    SELECT coalesce(sum(k::numeric*v::numeric),0) INTO denom_sum FROM jsonb_each_text(p_denominations) z(k,v);
    IF denom_sum<>p_amount THEN RAISE EXCEPTION 'Denominations do not equal movement amount'; END IF;
  ELSIF p_denominations IS NOT NULL THEN
    RAISE EXCEPTION 'Denominations require a cash wallet';
  END IF;

  delta := CASE WHEN p_mode='in' THEN p_amount ELSE -p_amount END;
  amount_text := replace(to_char(p_amount,'FM999,999,999,999,990.00'),',',' ');
  IF p_mode='transfer' THEN label := 'Transfer '||w.name||' → '||dest.name;
  ELSE label := CASE WHEN p_mode='in' THEN 'Add money' ELSE 'Take money' END||' · '||amount_text||' '||w.currency; END IF;
  stored_note := concat_ws(' · ',label,nullif(btrim(p_note),''));

  -- A repeated request with the exact same payload is a no-op; mismatches fail.
  PERFORM pg_advisory_xact_lock(hashtext(p_request::text));
  SELECT count(*) INTO n FROM public.fin_wallet_tx WHERE ref_table='wallet_movement' AND ref_id=p_request;
  IF n>0 THEN
    IF n=expected_rows AND
       (SELECT count(*) FROM public.fin_wallet_tx WHERE ref_table='wallet_movement' AND ref_id=p_request
         AND casino_id=p_site AND business_date=p_day AND created_by=actor AND posted_at IS NOT NULL
         AND kind='adjustment' AND currency=p_currency AND note=stored_note
         AND denominations IS NOT DISTINCT FROM p_denominations
         AND ((wallet_id=p_wallet AND amount=delta) OR (p_mode='transfer' AND wallet_id=p_to_wallet AND amount=p_amount)))=expected_rows
       AND (SELECT count(DISTINCT wallet_id) FROM public.fin_wallet_tx WHERE ref_table='wallet_movement' AND ref_id=p_request)=expected_rows THEN
      RETURN jsonb_build_object('request_id',p_request,'already_saved',true);
    END IF;
    RAISE EXCEPTION 'Movement request already exists with different values';
  END IF;

  -- Protect existing Actual inputs as well (updates/deletes do not necessarily
  -- recheck the FK). New rows are already serialized by the wallet row locks.
  PERFORM id FROM public.cash_count_snapshots WHERE casino_id=p_site
    AND (wallet_id=p_wallet OR wallet_id=p_to_wallet)
    AND coalesce(business_date,created_at::date) BETWEEN month_start AND p_day ORDER BY id FOR SHARE;
  PERFORM id FROM public.fin_wallet_tx WHERE casino_id=p_site AND (wallet_id=p_wallet OR wallet_id=p_to_wallet)
    AND kind='adjustment' AND ref_table='wallet_movement' AND business_date BETWEEN month_start AND p_day
    ORDER BY id FOR SHARE;

  snapshot := public.fin_balance_snapshot(p_site,month_start,p_day);
  SELECT (j->>'actual_native')::numeric INTO cur_actual FROM jsonb_array_elements(snapshot->'wallets') j
    WHERE j->>'wallet_id'=p_wallet::text;
  IF cur_actual IS NULL THEN
    IF p_mode<>'in' THEN RAISE EXCEPTION 'Record an Actual balance before taking money from this wallet'; END IF;
    -- The existing snapshot seeds the first movement from the month's float.
    SELECT amount INTO cur_actual FROM public.fin_wallet_float_asof(p_site,month_start) WHERE wallet_id=p_wallet;
    cur_actual := coalesce(cur_actual,0);
  END IF;
  next_actual := cur_actual+delta;
  IF next_actual<0 THEN RAISE EXCEPTION 'Resulting wallet Actual cannot be negative'; END IF;
  IF p_mode='transfer' THEN
    SELECT (j->>'actual_native')::numeric INTO dest_actual FROM jsonb_array_elements(snapshot->'wallets') j
      WHERE j->>'wallet_id'=p_to_wallet::text;
    IF dest_actual IS NULL THEN
      SELECT amount INTO dest_actual FROM public.fin_wallet_float_asof(p_site,month_start) WHERE wallet_id=p_to_wallet;
    END IF;
    IF coalesce(dest_actual,0)+p_amount<0 THEN RAISE EXCEPTION 'Resulting destination Actual cannot be negative'; END IF;
  END IF;
  rate := CASE WHEN p_currency='TZS' THEN 1 ELSE nullif(snapshot->'rates'->>p_currency,'')::numeric END;
  IF rate IS NULL OR rate<=0 OR rate::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'No valid rate for this accounting date';
  END IF;

  INSERT INTO public.fin_wallet_tx (casino_id,wallet_id,kind,ref_table,ref_id,amount,currency,fx_rate,amount_tzs,business_date,note,created_by,denominations,posted_at)
    VALUES (p_site,p_wallet,'adjustment','wallet_movement',p_request,delta,p_currency,rate,delta*rate,p_day,stored_note,actor,p_denominations,now());
  IF p_mode='transfer' THEN
    INSERT INTO public.fin_wallet_tx (casino_id,wallet_id,kind,ref_table,ref_id,amount,currency,fx_rate,amount_tzs,business_date,note,created_by,denominations,posted_at)
      VALUES (p_site,p_to_wallet,'adjustment','wallet_movement',p_request,p_amount,p_currency,rate,p_amount*rate,p_day,stored_note,actor,p_denominations,now());
  END IF;
  RETURN jsonb_build_object('request_id',p_request,'actual',next_actual,'already_saved',false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_post_wallet_movement(uuid,date,uuid,uuid,text,numeric,text,jsonb,text,uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_post_wallet_movement(uuid,date,uuid,uuid,text,numeric,text,jsonb,text,uuid) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_add_office_collection(
  p_site uuid,p_day date,p_wallet uuid,p_category uuid,p_currency text,p_amount numeric,p_note text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
SET lock_timeout='2s'
AS $$
DECLARE
  actor uuid := auth.uid();
  rate numeric;
  entry_id uuid;
BEGIN
  PERFORM public.cms_office_posting_guard(p_site,p_day,'finance_review');
  IF p_amount IS NULL OR p_amount=0 OR p_amount::text IN ('NaN','Infinity','-Infinity')
      OR p_amount<>round(p_amount,2) THEN RAISE EXCEPTION 'Invalid collection amount'; END IF;
  PERFORM id FROM public.fin_wallets WHERE id=p_wallet AND casino_id=p_site AND is_active
    AND currency=p_currency FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE='Select an active wallet in this casino'; END IF;
  IF NOT EXISTS(SELECT FROM public.fin_categories WHERE id=p_category AND is_active AND NOT is_income
    AND bucket IN ('collection','capex')) THEN RAISE EXCEPTION 'Select a Collection or CAPEX category'; END IF;
  IF p_currency='TZS' THEN rate:=1;
  ELSE
    SELECT rate_to_tzs INTO rate FROM public.fin_daily_rates WHERE casino_id=p_site AND currency=p_currency
      AND business_date<=p_day AND rate_to_tzs>0 ORDER BY business_date DESC LIMIT 1;
  END IF;
  IF rate IS NULL OR rate<=0 OR rate::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'No valid rate for this accounting date';
  END IF;
  -- Existing before-insert mirror, audit trigger and signed collection semantics remain authoritative.
  INSERT INTO public.fin_other_incomes(casino_id,business_date,wallet_id,fin_category_id,source,currency,amount,fx_rate,note,created_by)
    VALUES(p_site,p_day,p_wallet,p_category,'collection',p_currency,p_amount,rate,nullif(p_note,''),actor)
    RETURNING id INTO entry_id;
  RETURN entry_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_add_office_collection(uuid,date,uuid,uuid,text,numeric,text) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_add_office_collection(uuid,date,uuid,uuid,text,numeric,text) TO authenticated;
--> statement-breakpoint
-- Old clients retain their existing permissions for current/open dates.
-- Guard only the two direct INSERT types so a stale Finance client cannot
-- bypass the new RPC's month/future boundary. All other sources pass unchanged.
CREATE POLICY cms_wallet_movement_posting_dates ON public.fin_wallet_tx AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
  ref_table IS DISTINCT FROM 'wallet_movement' OR (
    kind='adjustment' AND ref_id IS NULL
    AND business_date <= CASE WHEN public.cms_operational_manager() THEN public.cms_today_eat()
      ELSE (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date END
    AND public.fin_month_opening_status(casino_id,extract(year FROM business_date)::int,extract(month FROM business_date)::int)='open'
    AND public.fin_month_report_is_closed(casino_id,extract(year FROM business_date)::int,extract(month FROM business_date)::int) IS FALSE
  )
);
--> statement-breakpoint
CREATE POLICY cms_collection_posting_dates ON public.fin_other_incomes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
  source IS DISTINCT FROM 'collection' OR (
    business_date <= CASE WHEN public.cms_operational_manager() THEN public.cms_today_eat()
      ELSE (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date END
    AND public.fin_month_opening_status(casino_id,extract(year FROM business_date)::int,extract(month FROM business_date)::int)='open'
    AND public.fin_month_report_is_closed(casino_id,extract(year FROM business_date)::int,extract(month FROM business_date)::int) IS FALSE
  )
);
