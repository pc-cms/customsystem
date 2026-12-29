create function public.office_reconcile_jp(p_site uuid,p_day date,p_id uuid,p_expected numeric,p_amount numeric)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_uid uuid:=auth.uid(); v_locked timestamptz;
begin
  if not (exists(select from public.profiles where user_id=v_uid and disabled_at is null)
      and public.cms_manager_closing_editable(p_site,p_day) is true
      and public.cms_operational_manager() is true
      and p_expected>0 and p_amount>0 and p_amount<10000000000000000
      and p_amount=round(p_amount,2)
      and p_expected<>p_amount) or p_expected is null or p_amount is null then
    raise insufficient_privilege using message='JP adjustment unavailable';
  end if;
  select locked_at into v_locked from public.fin_day_closing
    where casino_id=p_site and business_date=p_day for update;
  if not found or v_locked is not null or public.cms_manager_closing_editable(p_site,p_day) is not true
    or public.fin_month_report_is_closed(p_site,extract(year from p_day)::int,extract(month from p_day)::int)
    or public.fin_month_opening_status(p_site,extract(year from p_day)::int,extract(month from p_day)::int) is distinct from 'open' then
    raise insufficient_privilege using message='Closing unavailable';
  end if;
  update public.fin_other_incomes o set amount=p_amount
    where o.id=p_id and o.casino_id=p_site and o.business_date=p_day
      and o.source='jp' and o.amount=p_expected and o.amount>0
      and o.reverses_id is null and o.reversed_by_id is null
      and exists(select from public.fin_wallets w where w.id=o.wallet_id and w.casino_id=p_site and w.currency=o.currency)
      and exists(select from public.fin_wallet_tx t where t.id=o.wallet_tx_id and t.casino_id=p_site and t.business_date=p_day
        and t.ref_table='fin_other_incomes' and t.ref_id=o.id and t.wallet_id=o.wallet_id and t.amount=o.amount and t.kind='income')
      and not exists(select from public.fin_other_incomes j where j.casino_id=p_site and j.business_date=p_day and j.source='jp'
        and j.amount>0 and j.reverses_id is null and j.reversed_by_id is null and j.id<>o.id);
  if not found then raise insufficient_privilege using message='Refresh JP or request Finance review'; end if;
end $$;
--> statement-breakpoint
revoke all on function public.office_reconcile_jp(uuid,date,uuid,numeric,numeric) from public,anon;
--> statement-breakpoint
grant execute on function public.office_reconcile_jp(uuid,date,uuid,numeric,numeric) to authenticated;
