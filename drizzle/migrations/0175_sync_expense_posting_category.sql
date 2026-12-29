-- No backfill. Run after the existing Office/Cage posting routines, in the same transaction.
create function public.sync_expense_posting_category() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp set lock_timeout='2s' as $$
declare
  e public.expenses%rowtype;
  t public.fin_wallet_tx%rowtype;
  u uuid:=auth.uid();
  y int;
  m int;
begin
  select * into e from public.expenses where id=new.id;
  -- Pending and voided expenses are handled by the existing approval flow.
  if not found or e.approved is not true or e.voided_at is not null or e.reversal_of is not null
     or e.reversed_by is not null or e.fin_category_id is distinct from new.fin_category_id then return null; end if;
  begin
    select * into strict t from public.fin_wallet_tx where ref_table='expenses' and ref_id=e.id for update;
  exception
    when too_many_rows then raise exception 'Duplicate wallet postings. Reconcile before changing category';
    when no_data_found then
      if (e.source in ('slots','live_game') and not exists(select from public.business_day_closures where casino_id=e.casino_id and business_date=e.business_date))
        or (e.source='office' and e.wallet_id is null) then return null; end if;
      raise exception 'Missing wallet posting. Reconcile before changing category';
  end;
  -- Explicit edit/move RPCs already synchronized the posting.
  if t.category_id is not distinct from e.fin_category_id then return null; end if;
  if not coalesce(exists(select from public.profiles where user_id=u and disabled_at is null)
    and public.has_casino_scope(u,e.casino_id)
    and (public.has_role(u,'finance_manager') or public.has_role(u,'super_admin'))
    and (select count(distinct module_key)=2 from public.effective_module_perms(u)
         where module_key in ('expenses','finance_wallets') and can_view and can_write),false)
    then raise exception 'Finance access required to change a posted expense category'; end if;
  y:=extract(year from e.business_date); m:=extract(month from e.business_date);
  perform pg_advisory_xact_lock(193831656,y*100+m);
  lock table public.fin_month_closures,public.fin_month_report_snapshots in share mode;
  if e.business_date is null or e.business_date>public.cms_today_eat()
    or public.fin_month_opening_status(e.casino_id,y,m) is distinct from 'open'
    or public.fin_month_report_is_closed(e.casino_id,y,m) is not false
    or exists(select from public.office_final_links where expense_id=e.id)
    then raise exception 'Month or final entry protected'; end if;
  if (old.id,old.casino_id,old.business_date,old.source,old.wallet_id) is distinct from
     (e.id,e.casino_id,e.business_date,e.source,e.wallet_id)
    or t.category_id is distinct from old.fin_category_id
    or t.casino_id is distinct from e.casino_id or t.business_date is distinct from e.business_date
    or t.kind<>'expense' or t.posted_at is null or t.reversal_of is not null
    or exists(select from public.fin_wallet_tx where reversal_of=t.id)
    or not exists(select from public.fin_categories where id=e.fin_category_id and is_active and not is_income)
    or not exists(select from public.fin_wallets where id=t.wallet_id and casino_id=e.casino_id and currency=t.currency)
    or e.amount_tzs is null or t.amount_tzs is distinct from e.amount_tzs
    or (e.wallet_id is not null and e.wallet_id<>t.wallet_id)
    or not coalesce(case when e.source='office' then e.wallet_id=t.wallet_id and t.amount=e.amount and t.currency=e.currency
                         when e.source in ('live_game','slots') then t.currency='TZS' and t.amount=e.amount_tzs end,false)
    then raise exception 'Reconcile the source and wallet posting before changing category';end if;
  update public.fin_wallet_tx set category_id=e.fin_category_id where id=t.id and category_id is not distinct from t.category_id;
  if not found then raise exception 'Wallet posting changed';end if;
  insert into public.fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
    values(e.casino_id,u,'expense.category_sync','fin_wallet_tx',t.id,jsonb_build_object('expense_id',e.id,'category_id',t.category_id),
      jsonb_build_object('expense_id',e.id,'category_id',e.fin_category_id));
  return null;
end $$;
revoke all on function public.sync_expense_posting_category() from public,anon,authenticated;
--> statement-breakpoint
create constraint trigger sync_expense_posting_category after update on public.expenses
deferrable initially deferred for each row when (old.fin_category_id is distinct from new.fin_category_id)
execute function public.sync_expense_posting_category();
