-- Existing EXP editor owns linked validation. Direct entries travel with the same IDs.
create function public.office_collection_action(p_site uuid,p_id uuid,p_origin text,p_action text,p_revision text,p_patch jsonb)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp set lock_timeout='2s' as $$
declare
  actor uuid:=auth.uid();
  x record;
  t record;
  target public.fin_categories;
  src text;
  original jsonb;
  rev text;
  undo uuid;
  delta numeric;
  day date;
  wallet uuid;
  v numeric;
  memo text;
begin
  if not coalesce(exists(select from public.profiles where user_id=actor and disabled_at is null)
    and public.has_casino_scope(actor,p_site) and not public.cms_site_cctv() and not public.cms_shift_limited()
    and (public.has_role(actor,'super_admin') or (public.has_role(actor,'finance_manager') and public.can_finance(actor)))
    and (select count(distinct module_key)=2 from public.effective_module_perms(actor)
         where module_key in ('expenses','finance_wallets') and can_view and can_write),false)
  then raise exception 'Finance edit access required at this site'; end if;
  if p_origin='expense' then
    src:='expenses';
    perform public.office_collection_edit(p_site,p_id,null,null);
    select e.*,e.xmin::text stamp into strict x from public.expenses e where id=p_id and casino_id=p_site for update;
    delta:=-x.amount;
  elsif p_origin='entry' then
    src:='fin_other_incomes';
    select o.*,o.xmin::text stamp into strict x from public.fin_other_incomes o
      where id=p_id and casino_id=p_site and source='collection' for update;
    if x.reverses_id is not null or x.reversed_by_id is not null or x.currency<>'TZS' or x.fx_rate<>1 then
      raise exception 'Reversed or unsupported FX entry. Review in Finance'; end if;
    delta:=x.amount;
  else raise exception 'Unknown collection source'; end if;
  day:=x.business_date;
  if day is null or day>public.cms_today_eat() then raise exception 'Future business day'; end if;
  if p_action is distinct from 'preview' then
    perform pg_advisory_xact_lock(193831656,extract(year from day)::int*100+extract(month from day)::int);
    lock table public.office_final_links,public.fin_month_closures,public.fin_month_report_snapshots in share mode;
  end if;
  if public.fin_month_opening_status(p_site,extract(year from day)::int,extract(month from day)::int) is distinct from 'open'
     or public.fin_month_report_is_closed(p_site,extract(year from day)::int,extract(month from day)::int)
  then raise exception 'Month closed or not opened'; end if;
  if exists(select from public.office_final_links where expense_id=p_id or entry_id=p_id)
  then raise exception 'Unmark Final Collection first'; end if;
  begin
    select w.*,w.xmin::text stamp into strict t from public.fin_wallet_tx w where ref_table=src and ref_id=p_id for update;
  exception when no_data_found or too_many_rows then raise exception 'Reconcile missing or duplicate wallet entries first'; end;
  if p_origin='entry' then
    if (t.id,t.kind,t.amount,t.amount_tzs,t.note,t.fx_rate) is distinct from
       (x.wallet_tx_id,'income'::text,delta,delta,x.note,1::numeric)
    then raise exception 'Reconcile the wallet movement first';end if;
  end if;
  if (t.casino_id,t.wallet_id,t.business_date,t.currency,t.category_id) is distinct from
     (p_site,x.wallet_id,day,x.currency,x.fin_category_id)
    or t.reversal_of is not null or t.denominations is not null or t.posted_at is null
    or exists(select from public.fin_wallet_tx where reversal_of=t.id)
    or not exists(select from public.fin_categories where id=x.fin_category_id and is_active and bucket in ('collection','capex') and not is_income)
    or not exists(select from public.fin_wallets where id=t.wallet_id and casino_id=p_site and is_active and currency='TZS')
  then raise exception 'Reconcile the wallet or category first'; end if;
  if exists(select from public.fin_wallet_tx where wallet_id=t.wallet_id and ref_table='cash_count' and created_at>=t.created_at)
  then raise exception 'Later cash count. Review in Finance'; end if;
  rev:=concat_ws('/',x.id,x.stamp,t.id,t.stamp);
  if p_action='preview' then return jsonb_build_object('revision',rev,'amount',delta,'category',t.category_id,
     'day',day,'wallet',t.wallet_id,'note',t.note);end if;
  if rev is distinct from p_revision then raise exception 'Entry changed. Refresh and reopen';end if;
  original:=jsonb_build_object('source',to_jsonb(x),'movement',to_jsonb(t));
  if p_action in ('move','edit') then
    select * into strict target from public.fin_categories where id=(p_patch->>'category')::uuid
      and is_active and not is_income and bucket in ('expense','collection','capex') for share;
  end if;
  if p_action='move' then
    if exists(select from public.fin_categories where id=t.category_id and bucket=target.bucket) then raise exception 'Choose a different category';end if;
    if p_origin='expense' then
      update public.expenses set fin_category_id=target.id where id=p_id;
      update public.fin_wallet_tx set category_id=target.id where id=t.id;
    elsif target.bucket in ('expense','capex') then
      -- Migrate the source to expenses. Prelink the movement so the normal insert
      -- trigger reuses it. Detach the old FK before retiring the income row.
      if exists(select from public.expenses where id=p_id) then raise exception 'Expense ID conflict';end if;
      update public.fin_other_incomes set wallet_tx_id=null where id=p_id;
      update public.fin_wallet_tx set ref_table='expenses',kind='expense',category_id=target.id,
        amount=-delta,amount_tzs=-delta,note='Office expense: '||coalesce(nullif(t.note,''),'(no description)') where id=t.id;
      insert into public.expenses(id,casino_id,category,category_code,source,created_by,created_at,amount,currency,exchange_rate,
        description,fin_category_id,business_date,wallet_id)
      values(p_id,p_site,'other','other','office',x.created_by,x.created_at,-delta,'TZS',1,coalesce(x.note,''),target.id,day,t.wallet_id);
      delete from public.fin_other_incomes where id=p_id and wallet_tx_id is null;
      if not found then raise exception 'Transfer failed';end if;
      src:='expenses';
    else
      update public.fin_other_incomes set fin_category_id=target.id where id=p_id;
    end if;
  elsif p_action='edit' and p_origin='entry' then
    wallet:=(p_patch->>'wallet')::uuid;
    day:=(p_patch->>'day')::date;
    v:=(p_patch->>'amount')::numeric;
    memo:=p_patch->>'note';
    if day is null or day>public.cms_today_eat() or date_trunc('month',day)<>date_trunc('month',x.business_date)
      or v is null or v=0 or abs(v)>=1e14 or v<>round(v,2) or length(memo)>1000 or target.bucket is distinct from (select bucket from public.fin_categories where id=t.category_id)
      or not exists(select from public.fin_wallets where id=wallet and casino_id=p_site and is_active and currency='TZS')
      or exists(select from public.fin_wallet_tx where wallet_id=wallet and ref_table='cash_count' and created_at>=t.created_at)
    then raise exception 'Check the open month, amount and TZS wallet';end if;
    update public.fin_other_incomes set business_date=day,wallet_id=wallet,amount=v,fin_category_id=target.id,note=memo where id=p_id;
    delta:=v;
  elsif p_action='delete' then
    if p_origin='entry' then
      insert into public.fin_other_incomes(casino_id,business_date,wallet_id,fin_category_id,source,currency,amount,fx_rate,note,created_by,reverses_id)
        values(p_site,day,t.wallet_id,t.category_id,'collection','TZS',-delta,1,'Collection reversed',actor,p_id) returning wallet_tx_id into undo;
      -- Legacy mirror negates a reversal again. Wallet totals add signed reversals.
      update public.fin_wallet_tx set amount=-delta,amount_tzs=-delta,reversal_of=t.id where id=undo;
    else
      -- The legacy unapproval trigger deletes expense postings. Retain the original
      -- in the ledger as a voided expense and append its exact opposite.
      update public.fin_wallet_tx set ref_table='voided_expense' where id=t.id;
      update public.expenses set voided_at=now(),voided_by=actor where id=p_id;
      insert into public.fin_wallet_tx(casino_id,wallet_id,kind,category_id,amount,currency,fx_rate,amount_tzs,ref_table,ref_id,business_date,note,created_by,reversal_of)
        values(p_site,t.wallet_id,'reversal',t.category_id,-delta,'TZS',1,-delta,'voided_expense',p_id,day,'Collection voided',actor,t.id) returning id into undo;
    end if;
    if not exists(select from public.fin_wallet_tx where id=undo and reversal_of=t.id and amount_tzs=-delta and wallet_id=t.wallet_id)
    then raise exception 'Reversal failed'; end if;
  else raise exception 'Unsupported action';end if;
  if undo is null and ((select count(*) from public.fin_wallet_tx where ref_table=src and ref_id=p_id)<>1
    or not exists(select from public.fin_wallet_tx where id=t.id and ref_table=src and ref_id=p_id and category_id=target.id
      and wallet_id=coalesce(wallet,t.wallet_id) and business_date=day and currency='TZS'
      and kind=case when src='expenses' then 'expense' else 'income' end
      and amount=amount_tzs and amount=case when src='expenses' then -delta else delta end))
  then raise exception 'Reconciliation failed. Nothing saved';end if;
  insert into public.fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
    values(p_site,actor,'collection.'||p_action,src,p_id,original,jsonb_build_object('movement',t.id,'category',target.id,'reversal',undo));
  return jsonb_build_object('id',p_id,'movement',t.id,'reversal',undo);
end $$;
revoke all on function public.office_collection_action(uuid,uuid,text,text,text,jsonb) from public,anon;
grant execute on function public.office_collection_action(uuid,uuid,text,text,text,jsonb) to authenticated;
