-- Check the actual row even when the caller uses the existing SECURITY DEFINER RPC.
CREATE FUNCTION public.cms_guard_money_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  matched integer;
  actor uuid := auth.uid();
  dest uuid := coalesce(NEW.to_casino_id,NEW.casino_id);
  elevated boolean := public.has_role(actor,'super_admin');
  finance boolean := elevated OR public.can_finance(actor);
BEGIN
  IF (actor IS NOT NULL AND NEW.business_date IS NOT NULL AND isfinite(NEW.business_date)
      AND EXISTS(SELECT FROM public.profiles WHERE user_id=actor AND disabled_at IS NULL)
      AND NOT public.cms_site_cctv() AND NOT public.cms_shift_limited()
      AND (finance OR (public.has_role(actor,'manager') AND public.can_manage(actor)))
      AND (elevated OR EXISTS(SELECT FROM public.effective_module_perms(actor)
          WHERE module_key='finance_wallets' AND can_view AND can_write))
      AND public.has_casino_scope(actor,NEW.casino_id) AND public.has_casino_scope(actor,dest)
      AND (TG_OP<>'INSERT' OR NEW.manager_id=actor)
      AND (finance OR (public.cms_manager_day_editable(NEW.casino_id,NEW.business_date)
                       AND public.cms_manager_day_editable(dest,NEW.business_date)))) IS NOT TRUE
  THEN RAISE insufficient_privilege; END IF;

  IF TG_OP='UPDATE' AND (OLD.casino_id,OLD.to_casino_id,OLD.from_wallet_id,OLD.to_wallet_id,
    OLD.business_date,OLD.manager_id) IS DISTINCT FROM
    (NEW.casino_id,NEW.to_casino_id,NEW.from_wallet_id,NEW.to_wallet_id,NEW.business_date,NEW.manager_id)
  THEN RAISE insufficient_privilege; END IF;

  IF EXISTS(SELECT FROM public.fin_month_closures m WHERE m.casino_id IN (NEW.casino_id,dest)
          AND m.year=extract(year FROM NEW.business_date) AND m.month=extract(month FROM NEW.business_date))
     OR EXISTS(SELECT FROM public.fin_day_closing d WHERE d.casino_id IN (NEW.casino_id,dest)
          AND d.business_date=NEW.business_date AND d.locked_at IS NOT NULL)
  THEN RAISE insufficient_privilege; END IF;

  -- Lock in the same order for both directions. Reject inactive or mislabelled wallets.
  PERFORM w.id FROM public.fin_wallets w WHERE w.is_active AND
    ((w.id=NEW.from_wallet_id AND w.casino_id=NEW.casino_id AND w.currency=NEW.from_currency)
     OR (w.id=NEW.to_wallet_id AND w.casino_id=dest AND w.currency=NEW.to_currency))
    ORDER BY w.id FOR SHARE;
  GET DIAGNOSTICS matched = ROW_COUNT;
  IF matched<>2
  THEN RAISE insufficient_privilege; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_guard_money_change() FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE TRIGGER cms_guard_money_change BEFORE INSERT OR UPDATE ON public.fin_money_change
FOR EACH ROW EXECUTE FUNCTION public.cms_guard_money_change();
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.fin_money_change_create(uuid,uuid,uuid,uuid,numeric,text,numeric,text,numeric,date,text) FROM PUBLIC,anon;
