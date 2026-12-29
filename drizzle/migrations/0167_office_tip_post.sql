-- One receipt per manager request. No change to shared day/closing predicates.
create table if not exists public.office_tip_receipts (
  actor uuid not null, request_id uuid not null, payload jsonb not null,
  entry_id uuid not null, recorded_at timestamptz not null default now(),
  primary key(actor,request_id)
);
alter table public.office_tip_receipts enable row level security;
revoke all on public.office_tip_receipts from public, anon, authenticated;

create function public.office_tip_post(p_site uuid, p_request uuid, p_action text,
  p_day date, p_wallet uuid, p_kind text, p_amount numeric, p_note text,
  p_id uuid, p_expected jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp set lock_timeout='2s' as $$
declare
  actor_id uuid := auth.uid();
  today date := public.cms_today_eat();
  old_row public.fin_other_incomes%rowtype;
  receipt public.office_tip_receipts%rowtype;
  body jsonb := jsonb_build_array(p_site,p_action,p_day,p_wallet,p_kind,p_amount,p_note,p_id,p_expected);
  result uuid;
  check_day date;
begin
  if actor_id is null or p_request is null or not coalesce(
    exists(select from public.profiles where user_id=actor_id and disabled_at is null)
    and exists(select from public.user_roles where user_id=actor_id and role='manager')
    and public.cms_operational_manager() and public.can_manage(actor_id)
    and not public.cms_shift_limited() and not public.cms_site_cctv()
    and public.has_casino_scope(actor_id,p_site)
    and exists(select from public.effective_module_perms(actor_id)
      where module_key='tips_and_bonuses' and can_view and can_write),false)
  then raise insufficient_privilege using message='Manager access required at this site'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  select * into receipt from public.office_tip_receipts where actor=actor_id and request_id=p_request;
  if found then
    if receipt.payload<>body then raise exception 'Request changed. Refresh the entry.'; end if;
    return receipt.entry_id;
  end if;
  if not coalesce(p_action in ('add','edit','reverse') and p_kind in ('tips','bonus')
    and p_day in (today,today-1) and p_amount<>0 and abs(p_amount)<1e16
    and p_amount=round(p_amount,2)
    and (p_action='add')=(p_id is null) and (p_action='add')=(p_expected is null),false)
  then raise exception 'Check amount, type and business day. Only today and yesterday are editable.'; end if;
  if p_id is not null then
    select * into old_row from public.fin_other_incomes
    where id=p_id and casino_id=p_site and created_by=actor_id and source in ('tips','bonus')
      and business_date in (today,today-1) and currency='TZS' and fx_rate=1
      and fin_category_id is null and reverses_id is null and reversed_by_id is null
    for update;
    if not found or p_expected is distinct from jsonb_build_array(old_row.business_date,old_row.wallet_id,
        old_row.source,old_row.amount,old_row.note)
       or not exists(select from public.fin_wallet_tx t where t.id=old_row.wallet_tx_id
         and t.casino_id=p_site and t.wallet_id=old_row.wallet_id and t.ref_id=p_id
         and t.ref_table='fin_other_incomes' and t.kind='income' and t.amount=old_row.amount and t.posted_at is not null
         and t.currency=old_row.currency and t.fx_rate=old_row.fx_rate and t.business_date=old_row.business_date)
    then raise exception 'Entry unavailable or changed. Refresh before correcting.'; end if;
    if p_action='reverse' and row(p_day,p_wallet,p_kind,p_amount) is distinct from
      row(old_row.business_date,old_row.wallet_id,old_row.source,old_row.amount)
    then raise exception 'Reversal must match the original'; end if;
  end if;
  perform 1 from public.fin_wallets where id=p_wallet and casino_id=p_site
    and is_active and kind='cash' and currency='TZS' for share;
  if not found then raise exception 'Select an active Cash TZS wallet at this site'; end if;
  if p_id is not null and old_row.wallet_id<>p_wallet then raise exception 'Use the original wallet for corrections'; end if;
  lock table public.fin_month_closures, public.fin_month_report_snapshots in share mode;
  foreach check_day in array array[p_day,old_row.business_date] loop
    continue when check_day is null;
    perform public.fin_assert_month_not_closed(p_site,check_day);
    perform public.fin_assert_month_open(p_site,extract(year from check_day)::int,extract(month from check_day)::int);
  end loop;
  if p_action='edit' then
    update public.fin_other_incomes set business_date=p_day,source=p_kind,amount=p_amount,note=nullif(btrim(p_note),'')
      where id=p_id returning id into strict result;
  else
    insert into public.fin_other_incomes(casino_id,business_date,wallet_id,source,currency,amount,
        fx_rate,note,created_by,reverses_id)
    values(p_site,p_day,p_wallet,p_kind,'TZS',p_amount,1,
      case when p_action='reverse' then 'Reversal of '||p_id else nullif(btrim(p_note),'') end,actor_id,p_id)
    returning id into strict result;
  end if;
  insert into public.office_tip_receipts(actor,request_id,payload,entry_id) values(actor_id,p_request,body,result);
  return result;
end $$;
revoke all on function public.office_tip_post(uuid,uuid,text,date,uuid,text,numeric,text,uuid,jsonb) from public,anon;
grant execute on function public.office_tip_post(uuid,uuid,text,date,uuid,text,numeric,text,uuid,jsonb) to authenticated;
