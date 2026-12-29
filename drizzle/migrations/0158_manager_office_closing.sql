create function public.cms_manager_closing_editable(site uuid, d date)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select public.has_role(auth.uid(),'manager') and public.can_manage(auth.uid())
   and not public.cms_shift_limited() and not public.cms_site_cctv()
   and public.has_casino_scope(auth.uid(),site)
   and d=public.cms_today_eat()-1
   and exists(select from public.business_day_closures where casino_id=site and business_date=d and snapshot is not null)
   and not exists(select from public.fin_day_closing where casino_id=site and business_date=d and locked_at is not null)
   and not exists(select from public.fin_month_closures where casino_id=site and year=extract(year from d) and month=extract(month from d))
$$;
--> statement-breakpoint
revoke all on function public.cms_manager_closing_editable(uuid,date) from public,anon;
--> statement-breakpoint
grant execute on function public.cms_manager_closing_editable(uuid,date) to authenticated;
--> statement-breakpoint
alter policy cms_manager_insert on public.fin_day_closing with check (not (select public.cms_operational_manager()) or (locked_at is null and public.cms_manager_closing_editable(casino_id,business_date)));
--> statement-breakpoint
alter policy cms_manager_update on public.fin_day_closing using (not (select public.cms_operational_manager()) or (locked_at is null and public.cms_manager_closing_editable(casino_id,business_date))) with check (not (select public.cms_operational_manager()) or (locked_at is null and public.cms_manager_closing_editable(casino_id,business_date)));
--> statement-breakpoint
alter policy cms_manager_insert on public.fin_other_incomes with check ((not (select public.cms_operational_manager()) or public.cms_manager_day_editable(casino_id,business_date)) or (source='jp' and amount>0 and public.cms_manager_closing_editable(casino_id,business_date)));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.fin_lock_day_closing(p_id uuid, p_variance_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v public.fin_day_closing;
  v_snap jsonb;
  v_actual_tables numeric;
  v_actual_slots  numeric;
  v_diff_tables   numeric;
  v_diff_slots    numeric;
  v_needs_note    boolean;
  line jsonb;
BEGIN
  SELECT * INTO v FROM public.fin_day_closing WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'closing not found'; END IF;
  IF auth.uid() IS NOT NULL AND NOT (
    public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'boss')
    OR (public.can_finance(auth.uid()) AND NOT public.cms_operational_manager() AND public.has_casino_scope(auth.uid(),v.casino_id))
    OR public.cms_manager_closing_editable(v.casino_id,v.business_date)
  ) THEN RAISE EXCEPTION 'Closing unavailable for this role, site or date' USING ERRCODE='42501'; END IF;
  IF v.locked_at IS NOT NULL THEN RAISE EXCEPTION 'already locked'; END IF;

  SELECT snapshot INTO v_snap
    FROM public.business_day_closures
   WHERE casino_id = v.casino_id AND business_date = v.business_date
   ORDER BY closed_at DESC
   LIMIT 1;

  IF v_snap IS NULL THEN
    RAISE EXCEPTION 'Cannot lock: Cage business-day closure for % does not exist yet', v.business_date;
  END IF;

  v_actual_tables := COALESCE((v_snap->'totals'->>'tables_result')::numeric, 0);
  v_actual_slots  := COALESCE((v_snap->'totals'->>'slots_result')::numeric, 0);

  v_diff_tables := COALESCE(v.tables_result, 0) - v_actual_tables;
  v_diff_slots  := COALESCE(v.slots_result, 0)  - v_actual_slots;

  -- Slots are NOT reconciled against cashier slot shifts: Day Closing Slots is the
  -- ACE / manual source of truth and is isolated from the cage shift cycle.
  -- Only a Tables variance requires a reconciliation comment.
  v_needs_note := (abs(v_diff_tables) > 1);

  IF v_needs_note AND (p_variance_note IS NULL OR length(btrim(p_variance_note)) < 3) THEN
    RAISE EXCEPTION 'Variance detected (tables Δ=%) — a reconciliation comment is required', v_diff_tables;
  END IF;

  FOR line IN SELECT * FROM jsonb_array_elements(COALESCE(v.income_lines, '[]'::jsonb))
  LOOP
    IF (line->>'wallet_id') IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.fin_wallet_tx(
      casino_id, wallet_id, kind, amount, currency, fx_rate, amount_tzs,
      ref_table, ref_id, business_date, created_by, note
    )
    VALUES (
      v.casino_id, (line->>'wallet_id')::uuid, 'income',
      (line->>'amount')::numeric, line->>'currency',
      COALESCE((line->>'fx_rate')::numeric, 1),
      (line->>'amount')::numeric * COALESCE((line->>'fx_rate')::numeric, 1),
      'fin_day_closing', v.id, v.business_date, auth.uid(), 'Day closing income'
    );
  END LOOP;

  UPDATE public.fin_day_closing
     SET locked_at    = now(),
         closed_by    = auth.uid(),
         variance_note = p_variance_note
   WHERE id = p_id;

  INSERT INTO public.fin_audit_log(casino_id, actor, action, entity_table, entity_id, after)
  VALUES (v.casino_id, auth.uid(), 'lock', 'fin_day_closing', v.id,
          jsonb_build_object(
            'business_date', v.business_date,
            'entered_tables', v.tables_result,
            'entered_slots',  v.slots_result,
            'actual_tables',  v_actual_tables,
            'actual_slots',   v_actual_slots,
            'diff_tables',    v_diff_tables,
            'diff_slots',     v_diff_slots,
            'variance_note',  p_variance_note
          ));
END;
$function$;
--> statement-breakpoint
revoke execute on function public.fin_lock_day_closing(uuid,text) from public,anon;
