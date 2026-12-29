-- Manage an existing cashier expense and its posted TZS movement together.
create function public.office_cage_collection(p_site uuid,p_id uuid,p_origin text,p_action text,p_revision text,p_patch jsonb)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp set lock_timeout='2s' as $$
declare
  actor uuid:=auth.uid();
  e record;
  t record;
  d date;
  y int;
  m int;
  rev text;
  undo uuid;
  v_category uuid;
  memo text;
  v numeric;
  mismatch boolean;
  wallet_name text;
begin
  if not coalesce(exists(select from public.profiles where user_id=actor and disabled_at is null)
    and public.has_casino_scope(actor,p_site) and not public.cms_site_cctv() and not public.cms_shift_limited()
    and (public.has_role(actor,'super_admin') or (public.has_role(actor,'finance_manager') and public.can_finance(actor)))
    and (select count(distinct module_key)=2 from public.effective_module_perms(actor)
         where module_key in ('expenses','finance_wallets') and can_view and can_write),false)
  then raise exception 'Finance edit access required at this site'; end if;
  select x.*,x.xmin::text stamp into strict e from public.expenses x
    where id=p_id and casino_id=p_site and source in ('live_game','slots') and source=p_origin for update;
  d:=e.business_date; y:=extract(year from d); m:=extract(month from d);
  if d is null or d>public.cms_today_eat() or e.approved is not true or e.amount<=0 or e.voided_at is not null
    or e.reversal_of is not null or e.reversed_by is not null or e.is_overrun or e.bank_statement_row_id is not null
    or e.denominations is not null or e.currency is distinct from 'TZS' or e.exchange_rate is distinct from 1
    or e.amount_tzs is distinct from e.amount or e.cage_type::text is distinct from p_origin
    or exists(select from public.fin_bank_statement_rows where expense_id=p_id or matched_expense_id=p_id)
    or exists(select from public.pos_purchases where expense_id=p_id)
    or exists(select from public.boss_report_extras where expense_id=p_id)
    or not exists(select from public.fin_categories where id=e.fin_category_id and is_active and not is_income and bucket in ('collection','capex'))
  then raise exception 'Only approved, unlinked TZS cage collections can be corrected here';end if;
  if p_action is distinct from 'preview' then
    perform pg_advisory_xact_lock(193831656,y*100+m);
    lock table public.fin_month_closures,public.fin_month_report_snapshots in share mode;
  end if;
  if public.fin_month_opening_status(p_site,y,m) is distinct from 'open' or public.fin_month_report_is_closed(p_site,y,m)
  then raise exception 'Month closed or not opened'; end if;
  if exists(select from public.office_final_links where expense_id=p_id) then raise exception 'Remove the Final designation first';end if;
  if e.source='live_game' and e.cage_slots_shift_id is null then
    perform 1 from public.shifts where id=e.shift_id and casino_id=p_site and status='closed' and public.business_date_of(opened_at)=d for update;
  elsif e.source='slots' and e.shift_id is null then
    perform 1 from public.cage_slots_shifts where id=e.cage_slots_shift_id and casino_id=p_site and status='closed' and business_date=d for update;
  else raise exception 'Check the original shift';end if;
  if not found or not exists(select from public.business_day_closures where casino_id=p_site and business_date=d)
  then raise exception 'Use the original cashier workflow until the shift is posted';end if;
  begin
    select w.*,w.xmin::text stamp into strict t from public.fin_wallet_tx w where ref_table='expenses' and ref_id=p_id for update;
  exception when no_data_found or too_many_rows then raise exception 'Reconcile missing or duplicate postings first'; end;
  select name into wallet_name from public.fin_wallets where id=t.wallet_id and casino_id=p_site and is_active and currency='TZS' and kind='cash' for share;
  if not found or (e.wallet_id is not null and e.wallet_id<>t.wallet_id)
    or (t.casino_id,t.business_date,t.created_by,t.currency,t.fx_rate,t.kind,t.amount,t.amount_tzs) is distinct from
       (p_site,d,e.created_by,'TZS'::text,1::numeric,'expense'::text,e.amount,e.amount_tzs)
    or t.posted_at is null or t.denominations is not null or t.reversal_of is not null
    or exists(select from public.fin_wallet_tx where reversal_of=t.id or
       (wallet_id=t.wallet_id and ref_table='cash_count' and created_at>=t.created_at))
  then raise exception 'Reconcile amount, wallet or cash count first';end if;
  mismatch:=t.category_id is distinct from e.fin_category_id or t.note is distinct from
      ('Cage expense ('||e.source||'): '||coalesce(nullif(e.description,''),'(no description)'));
  rev:=concat_ws('/',e.id,e.stamp,t.id,t.stamp);
  if p_action='preview' then
    return jsonb_build_object('revision',rev,'amount',-e.amount,'category',e.fin_category_id,'day',d,'wallet',t.wallet_id,
      'walletName',wallet_name,'note',e.description,'mismatch',mismatch);
  end if;
  if rev is distinct from p_revision then raise exception 'Entry changed. Refresh and reopen';end if;
  if mismatch and (p_patch->>'ack') is distinct from 'true' then raise exception 'Review the wallet category and note first';end if;
  if p_action in ('edit','move') then
    v_category:=(p_patch->>'category')::uuid;
    perform 1 from public.fin_categories where id=v_category and is_active and not is_income
      and (bucket in ('collection','capex') or (p_action='move' and bucket='expense')) for share;
    if not found or (p_action='move' and v_category=e.fin_category_id) then raise exception 'Choose a valid destination';end if;
    memo:=e.description; v:=e.amount;
    if p_action='edit' then
      v:=-(p_patch->>'amount')::numeric; memo:=p_patch->>'note';
      if v is null or v<=0 or v>=1e14 or v<>round(v,2) or memo is null or length(memo)>1000
        or (p_patch->>'day')::date is distinct from d or (p_patch->>'wallet')::uuid is distinct from t.wallet_id
      then raise exception 'Keep the original day, cash wallet and outgoing direction';end if;
    end if;
    update public.expenses set amount=v,description=memo,fin_category_id=v_category where id=p_id;
    update public.fin_wallet_tx set category_id=v_category,amount=v,amount_tzs=v,
      note='Cage expense ('||e.source||'): '||coalesce(nullif(memo,''),'(no description)') where id=t.id;
    if (select count(*) from public.fin_wallet_tx where ref_table='expenses' and ref_id=p_id)<>1
      or not exists(select from public.expenses x join public.fin_wallet_tx w on w.ref_id=x.id and w.ref_table='expenses'
        where x.id=p_id and w.id=t.id and x.approved and x.amount=v and x.amount_tzs=w.amount_tzs and w.amount=v
          and x.fin_category_id=w.category_id and w.category_id=v_category and w.wallet_id=t.wallet_id)
    then raise exception 'Reconciliation failed';end if;
  elsif p_action='delete' then
    -- Detach first so the existing void trigger cannot erase the original posting.
    update public.fin_wallet_tx set ref_table='voided_expense' where id=t.id;
    update public.expenses set approved=false,voided_at=now(),voided_by=actor where id=p_id;
    insert into public.fin_wallet_tx(casino_id,wallet_id,kind,category_id,amount,currency,fx_rate,amount_tzs,ref_table,ref_id,business_date,note,created_by,reversal_of)
      values(p_site,t.wallet_id,'reversal',t.category_id,e.amount,'TZS',1,e.amount,'voided_expense',p_id,d,'Cage collection voided',actor,t.id) returning id into undo;
    if undo is null or not exists(select from public.expenses where id=p_id and not approved and voided_at is not null)
    then raise exception 'Reversal failed';end if;
  else raise exception 'Unknown action';end if;
  insert into public.fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
    values(p_site,actor,'cage_collection.'||p_action,'expenses',p_id,jsonb_build_object('expense',to_jsonb(e),'movement',to_jsonb(t)),
    jsonb_build_object('movement',t.id,'category',v_category,'amount',v,'note',memo,'reversal',undo,'reviewed',mismatch));
  return jsonb_build_object('id',p_id,'movement',t.id,'reversal',undo);
end $$;
revoke all on function public.office_cage_collection(uuid,uuid,text,text,text,jsonb) from public,anon;
grant execute on function public.office_cage_collection(uuid,uuid,text,text,text,jsonb) to authenticated;
