-- Preview with null patch. Save requires the revision of BOTH posted rows.
create function public.office_collection_edit(p_site uuid,p_expense uuid,p_revision text,p_patch jsonb)
returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,pg_temp set lock_timeout='2s' as $$
declare
  e record;
  t record;
  target uuid;
  signed numeric;
  memo text;
  revision text;
  converted numeric;
  actor uuid := auth.uid();
begin
  if not coalesce(exists(select from public.profiles where user_id=actor and disabled_at is null)
    and public.has_casino_scope(actor,p_site) and
    (public.has_role(actor,'super_admin') or public.has_role(actor,'finance_manager'))
    and (select count(distinct module_key)=2 from public.effective_module_perms(actor)
         where module_key in ('expenses','finance_wallets') and can_view and can_write),false)
  then raise exception 'Finance edit access required at this site'; end if;

  select x.*,x.xmin::text as rev into e from public.expenses x
    where id=p_expense and casino_id=p_site for update;
  if not found or e.source is distinct from 'office' then raise exception 'Open the original expense in Expenses'; end if;
  if e.approved is not true or e.voided_at is not null or e.reversal_of is not null
    or e.reversed_by is not null or e.denominations is not null or e.bank_statement_row_id is not null
    or e.shift_id is not null or e.cage_slots_shift_id is not null or e.is_overrun is true
  then raise exception 'This expense requires source review'; end if;

  begin
    select x.*,x.xmin::text as rev into strict t from public.fin_wallet_tx x
      where ref_table='expenses' and ref_id=e.id for update;
  exception when no_data_found or too_many_rows then
    raise exception 'Reconcile missing or duplicate wallet entries first';
  end;
  if e.wallet_id is null or e.wallet_id is distinct from t.wallet_id or
     not exists(select from public.fin_wallets where id=e.wallet_id and casino_id=p_site and is_active and currency=e.currency)
  then raise exception 'Reconcile the expense wallet first'; end if;
  if t.category_id is distinct from e.fin_category_id or not exists(
     select from public.fin_categories where id=e.fin_category_id and bucket in ('collection','capex') and is_active)
  then raise exception 'Reconcile the expense category first'; end if;
  if (t.amount,t.amount_tzs,t.fx_rate) is distinct from (e.amount,e.amount_tzs,e.exchange_rate)
    or e.currency is distinct from 'TZS' or e.exchange_rate is distinct from 1 or e.amount is distinct from e.amount_tzs
  then raise exception 'Check amount and exchange rate. Only matched TZS entries are editable'; end if;
  if t.posted_at is null or t.note is distinct from ('Office expense: '||coalesce(nullif(e.description,''),'(no description)'))
     or exists(select from public.fin_wallet_tx where wallet_id=t.wallet_id and ref_table='cash_count' and created_at>=t.created_at)
  then raise exception 'Reconcile the posting, note or subsequent cash count before editing'; end if;
  if (t.casino_id,t.business_date,t.kind,t.currency) is distinct from (p_site,e.business_date,'expense'::text,e.currency)
    or t.reversal_of is not null or t.denominations is not null or exists(select from public.fin_wallet_tx where reversal_of=t.id)
  then raise exception 'Reconcile the linked movement first'; end if;
  if e.business_date is null or e.business_date > public.cms_today_eat()
     or public.fin_month_opening_status(p_site,extract(year from e.business_date)::int,extract(month from e.business_date)::int) is distinct from 'open'
     or exists(select from public.fin_month_closures where casino_id=p_site and year=extract(year from e.business_date) and month=extract(month from e.business_date))
  then raise exception 'Finance requires an open month and a non-future business date'; end if;
  -- Same month lock as fin_close_month_report. Never modify the closing or its snapshot.
  if p_patch is not null then
    perform pg_advisory_xact_lock(193831656,extract(year from e.business_date)::int * 100 + extract(month from e.business_date)::int);
    -- fin_close_month uses a separate writer without the report advisory lock.
    lock table public.fin_month_closures, public.fin_month_report_snapshots in share mode;
    if public.fin_month_opening_status(p_site,extract(year from e.business_date)::int,extract(month from e.business_date)::int) is distinct from 'open'
    then raise exception 'Month closed during editing. Refresh the ledger'; end if;
  end if;
  if not exists(select from public.office_report_lines(array[p_site],extract(year from e.business_date)::int,
      extract(month from e.business_date)::int) r where r.casino_id=p_site and not r.month_closed and r.entry_id is distinct from e.id)
    or exists(select from public.fin_month_report_snapshots where casino_id=p_site and year=extract(year from e.business_date) and month=extract(month from e.business_date) and reopened_at is null)
  then raise exception 'Final Collection or closed month. Editing unavailable'; end if;
  revision := concat_ws('/',e.id,e.rev,t.id,t.rev);
  if p_patch is null then
    return jsonb_build_object('revision',revision,'amount',e.amount,'note',e.description,'wallet',e.wallet_id,
      'category',e.fin_category_id,'day',e.business_date);
  end if;
  if revision is distinct from p_revision then raise exception 'Entry changed. Refresh and reopen'; end if;
  signed := (p_patch->>'amount')::numeric;
  target := (p_patch->>'category')::uuid;
  memo := p_patch->>'note';
  if signed is null or signed=0 or abs(signed)>=1e10 or signed<>round(signed,2) or memo is null or length(memo)>1000
     or not exists(select from public.fin_categories where id=target and is_active and bucket in ('collection','capex') and not is_income)
  then raise exception 'Check category, amount and note'; end if;
  if (signed,target,memo) is not distinct from (e.amount,e.fin_category_id,coalesce(e.description,'')) then raise exception 'No changes'; end if;
  update public.expenses set amount=signed,description=memo,fin_category_id=target where id=e.id
    returning amount_tzs into converted;
  if not found or converted is distinct from signed then raise exception 'Expense update rejected'; end if;
  update public.fin_wallet_tx set amount=signed,amount_tzs=converted,category_id=target,
    note='Office expense: '||coalesce(nullif(memo,''),'(no description)') where id=t.id and ref_id=e.id;
  if not found then raise exception 'Wallet update rejected'; end if;
  if not exists(select from public.fin_wallet_tx where id=t.id and ref_table='expenses' and ref_id=e.id and amount=signed and amount_tzs=signed and category_id=target and wallet_id=e.wallet_id)
     or (select count(*) from public.fin_wallet_tx where ref_table='expenses' and ref_id=e.id)<>1
     or e.business_date is null or e.business_date > public.cms_today_eat()
     or public.fin_month_opening_status(p_site,extract(year from e.business_date)::int,extract(month from e.business_date)::int) is distinct from 'open'
     or exists(select from public.fin_month_closures where casino_id=p_site and year=extract(year from e.business_date) and month=extract(month from e.business_date))
  then raise exception 'Posting changed. Refresh and reopen'; end if;
  return jsonb_build_object('id',e.id,'movement',t.id);
end $$;
revoke all on function public.office_collection_edit(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.office_collection_edit(uuid,uuid,text,jsonb) to authenticated;
