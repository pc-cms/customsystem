-- Narrow exception for creating an Office expense in an explicitly OPEN historical month.
-- Existing same-day and non-Office write paths remain unchanged.
CREATE OR REPLACE FUNCTION public.create_office_expense(p_casino_id uuid, p_category_code text, p_amount numeric, p_description text, p_wallet_id uuid DEFAULT NULL::uuid, p_fin_category_id uuid DEFAULT NULL::uuid, p_currency text DEFAULT 'TZS'::text, p_exchange_rate numeric DEFAULT 1, p_business_date date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_cat expense_category;
  v_rate numeric := COALESCE(NULLIF(p_exchange_rate, 0), 1);
  v_wallet public.fin_wallets%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
  v_date date;
  v_allow_negative boolean := false;
  v_is_finance boolean := false;
  v_manager_historical boolean := false;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'auth required'; END IF;

  v_is_finance := public.has_role(v_uid,'finance_manager'::app_role)
               OR public.has_role(v_uid,'super_admin'::app_role);

  IF NOT (
       public.has_role(v_uid,'manager'::app_role)
    OR v_is_finance
    OR public.has_role(v_uid,'general_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'manager role required';
  END IF;

  -- Collections (owner withdrawal / CAPEX / transfers) may be negative,
  -- e.g. a partially returned collection.
  IF p_fin_category_id IS NOT NULL THEN
    SELECT (group_code = 'collections') INTO v_allow_negative
      FROM public.fin_categories WHERE id = p_fin_category_id;
    v_allow_negative := COALESCE(v_allow_negative, false);
  END IF;

  -- Finance Manager / Super Admin may post negative office expenses in ANY category.
  IF v_is_finance THEN
    v_allow_negative := true;
  END IF;

  IF p_amount IS NULL OR p_amount = 0 OR (NOT v_allow_negative AND p_amount < 0) THEN
    RAISE EXCEPTION 'amount must be positive';
  END IF;

  IF p_wallet_id IS NULL THEN
    RAISE EXCEPTION 'wallet is required for office expense';
  END IF;

  IF public.cms_operational_manager() THEN
    v_today := public.cms_today_eat();
    IF public.cms_shift_limited() OR public.cms_site_cctv()
       OR NOT EXISTS(SELECT FROM public.profiles WHERE user_id=v_uid AND disabled_at IS NULL)
    THEN RAISE insufficient_privilege USING MESSAGE='Manager Office access required'; END IF;
    v_manager_historical := p_business_date IS NOT NULL AND p_business_date < v_today;
    IF v_manager_historical THEN
      -- Same lock order as the existing note-edit/Finance month-close flow.
      PERFORM pg_advisory_xact_lock(193831656,
        extract(year from p_business_date)::int * 100 + extract(month from p_business_date)::int);
      LOCK TABLE public.fin_month_closures, public.fin_month_report_snapshots IN SHARE MODE;
    END IF;
    IF public.cms_manager_day_editable(p_casino_id,coalesce(p_business_date,v_today)) IS NOT TRUE
       AND (
         v_manager_historical
         AND public.has_role(v_uid,'manager'::app_role)
         AND public.has_casino_scope(v_uid,p_casino_id)
         AND EXISTS(SELECT FROM public.effective_module_perms(v_uid)
                    WHERE module_key='expenses' AND can_view AND can_write)
         AND public.fin_month_opening_status(p_casino_id,extract(year from p_business_date)::int,extract(month from p_business_date)::int)='open'
         AND public.fin_month_report_is_closed(p_casino_id,extract(year from p_business_date)::int,extract(month from p_business_date)::int) IS FALSE
       ) IS NOT TRUE
    THEN RAISE insufficient_privilege USING MESSAGE='Select a date in your open accounting month'; END IF;
  END IF;
  v_date := COALESCE(p_business_date, v_today);

  IF v_date > v_today THEN
    RAISE EXCEPTION 'posting date cannot be in the future';
  END IF;

  PERFORM public.fin_assert_month_started(p_casino_id, v_date);

  SELECT * INTO v_wallet FROM public.fin_wallets
   WHERE id = p_wallet_id AND casino_id = p_casino_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet not found for this casino';
  END IF;

  -- Historical Manager postings must use the actual selected-date wallet rate.
  IF v_manager_historical THEN
    IF p_currency IS DISTINCT FROM v_wallet.currency THEN
      RAISE EXCEPTION 'currency does not match the selected wallet';
    END IF;
    IF v_wallet.currency = 'TZS' THEN
      v_rate := 1;
    ELSE
      SELECT rate_to_tzs INTO v_rate FROM public.fin_daily_rates
       WHERE casino_id=p_casino_id AND business_date=v_date AND currency=v_wallet.currency;
      IF v_rate IS NULL OR v_rate <= 0 THEN
        RAISE EXCEPTION 'No Office rate set for the selected date';
      END IF;
    END IF;
  END IF;

  BEGIN
    v_cat := p_category_code::expense_category;
  EXCEPTION WHEN others THEN
    v_cat := 'other'::expense_category;
  END;

  INSERT INTO public.expenses (
    casino_id, category, category_code, fin_category_id, amount, description,
    player_name, created_by, cage_type, source,
    wallet_id, currency, exchange_rate, amount_tzs, business_date
  ) VALUES (
    p_casino_id, v_cat, p_category_code, p_fin_category_id, p_amount, COALESCE(p_description,''),
    '', v_uid, 'live_game', 'office',
    p_wallet_id, COALESCE(p_currency, v_wallet.currency, 'TZS'), v_rate, p_amount * v_rate,
    v_date
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
