-- Additive. No historical backfill. Existing budget writes remain subject to RLS.
create function public.office_budget_seed(p_site uuid,p_year int,p_month int)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare prev int;
begin
 if auth.uid() is null or not coalesce(has_casino_scope(auth.uid(),p_site),false) or p_month not between 1 and 12 then raise exception 'Invalid scope or month'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_site::text||':plan:'||(p_year*100+p_month),0));
 if fin_month_report_is_closed(p_site,p_year,p_month) or exists(select from fin_month_closures where casino_id=p_site and year=p_year and month=p_month) then raise exception 'Month closed'; end if;
 if exists(select 1 from fin_budget where casino_id=p_site and year=p_year and month=p_month) then return; end if;
 select max(year*100+month) into prev from fin_budget where casino_id=p_site and month between 1 and 12 and year*100+month<p_year*100+p_month;
 insert into fin_budget(casino_id,year,month,category_id,currency,planned_amount,overrun_limit_pct)
 select p_site,p_year,p_month,category_id,currency,planned_amount,overrun_limit_pct from fin_budget
 where casino_id=p_site and month between 1 and 12 and year*100+month=prev
 on conflict(casino_id,year,month,category_id,currency) do nothing;
end $$;
--> statement-breakpoint
create function public.office_budget_start() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform office_budget_seed(new.casino_id,new.year,new.month);
 return new;
end $$;
--> statement-breakpoint
create trigger office_budget_start after insert on public.fin_month_opening for each row execute function public.office_budget_start();
--> statement-breakpoint
create function public.office_budget_edit(p_site uuid,p_year int,p_month int,p_category uuid,p_currency text,p_value numeric)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform office_budget_seed(p_site,p_year,p_month);
 insert into fin_budget(casino_id,year,month,category_id,currency,planned_amount)
 values(p_site,p_year,p_month,p_category,p_currency,p_value)
 on conflict(casino_id,year,month,category_id,currency) do update set planned_amount=excluded.planned_amount
 where fin_budget.locked_at is null;
 if not found then raise exception 'Budget locked'; end if;
end $$;

-- A designation, never another cash posting. No direct write grants.
--> statement-breakpoint
create table public.office_final_links(
 casino_id uuid not null references public.casinos(id), year int not null, month int not null,
 entry_id uuid not null unique references public.fin_other_incomes(id) on delete restrict,
 primary key(casino_id,year,month));
--> statement-breakpoint
alter table public.office_final_links enable row level security;
--> statement-breakpoint
revoke all on public.office_final_links from public,anon,authenticated;
--> statement-breakpoint
create function public.office_protect_final() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select from office_final_links where entry_id=old.id) then raise exception 'Unmark Final Collection before editing'; end if;
 return new;
end $$;
--> statement-breakpoint
create trigger office_protect_final before update on public.fin_other_incomes for each row execute function public.office_protect_final();
--> statement-breakpoint
create function public.office_mark_final(p_site uuid,p_entry uuid,p_final boolean,p_amount numeric)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=auth.uid(); o fin_other_incomes; y int; m int;
begin
 if u is null or not coalesce(has_casino_scope(u,p_site) and (has_role(u,'finance_manager') or has_role(u,'super_admin')),false) then raise exception 'Not allowed'; end if;
 select * into strict o from fin_other_incomes where id=p_entry and casino_id=p_site and source='collection' for update;
 y:=extract(year from o.business_date); m:=extract(month from o.business_date);
 perform fin_assert_month_open(p_site,y,m);
 if exists(select from fin_month_closures where casino_id=p_site and year=y and month=m) then raise exception 'Month closed'; end if;
 if p_final then
  if o.amount>=0 or o.amount is distinct from p_amount or o.fx_rate is null or o.fx_rate<=0 or o.reverses_id is not null or o.reversed_by_id is not null or
   not exists(select from fin_categories where id=o.fin_category_id and bucket='collection' and upper(trim(name))<>'CAPEX') then raise exception 'Select an outgoing collection with valid FX'; end if;
  insert into office_final_links values(p_site,y,m,p_entry);
 else
  delete from office_final_links where casino_id=p_site and entry_id=p_entry;
  if not found then raise exception 'Reload Collections'; end if;
 end if;
 insert into fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
 values(p_site,u,'final_link','fin_other_incomes',o.id,jsonb_build_object('final',not p_final),jsonb_build_object('final',p_final,'entry',to_jsonb(o)));
end $$;

--> statement-breakpoint
create function public.office_report_lines(p_sites uuid[],p_year int,p_month int)
returns table(casino_id uuid,final_collection numeric,transactions_total numeric,month_closed boolean,entry_id uuid,expenses_total numeric)
language sql stable security definer set search_path=public,pg_temp as $$
 with bounds as (select make_date(p_year,p_month,1) as d), allowed as (
 select b.* from boss_month_final_rows(p_sites,p_year,p_month) b where has_casino_scope(auth.uid(),b.casino_id)
 and (has_role(auth.uid(),'super_admin') or has_role(auth.uid(),'boss') or can_finance(auth.uid()) or has_role(auth.uid(),'manager')))
 select a.casino_id, coalesce(-o.amount*o.fx_rate,a.final_collection),
 case when a.month_closed then a.transactions_total else
 (select coalesce(sum(i.amount*coalesce(nullif(i.fx_rate,0),1)),0) from fin_other_incomes i
 where i.casino_id=a.casino_id and i.business_date>=d and i.business_date<d+interval '1 month'
 and i.reverses_id is null and i.reversed_by_id is null
 and coalesce(i.source,'') not in ('jp','tips','bonus','tips_bonus','collection','inter_casino_transfer')) end,
 a.month_closed,l.entry_id,
 case when a.month_closed then (select (s.payload->>'expenses_actual')::numeric from fin_month_report_snapshots s
 where s.casino_id=a.casino_id and s.year=p_year and s.month=p_month and s.reopened_at is null limit 1)
 else (fin_balance_snapshot(a.casino_id,d,(d+interval '1 month - 1 day')::date)->>'expenses_total')::numeric end
 from allowed a cross join bounds left join office_final_links l on l.casino_id=a.casino_id and l.year=p_year and l.month=p_month
 left join fin_other_incomes o on o.id=l.entry_id and o.casino_id=a.casino_id
$$;

-- Same wallet, currency and effective day. Signed expense = -signed transaction.
--> statement-breakpoint
create function public.office_move_income(p_site uuid,p_id uuid,p_category uuid,p_expected jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=auth.uid(); o fin_other_incomes; e expenses; c fin_categories; mirror fin_wallet_tx; rate numeric;
begin
 if u is null or not coalesce(has_casino_scope(u,p_site) and (has_role(u,'super_admin') or (has_role(u,'finance_manager') and can_finance(u))),false) then raise exception 'Finance access required'; end if;
 select * into strict o from fin_other_incomes where casino_id=p_site and id=p_id for update;
 if o.source is null or o.source not in ('commission','agent_commission','fee','investment','office','other')
 or o.reverses_id is not null or o.reversed_by_id is not null or o.amount=0 or o.currency not in ('TZS','USD')
 then raise exception 'Unsupported or reversed entry'; end if;
 if (to_jsonb(o)-'created_at'-'created_by') is distinct from (p_expected-'created_at'-'created_by'-'fin_wallets'-'fin_categories')
 then raise exception 'Entry changed. Reload before moving.'; end if;
 perform fin_assert_month_open(p_site,extract(year from o.business_date)::int,extract(month from o.business_date)::int);
 if exists(select from fin_month_closures where casino_id=p_site and year=extract(year from o.business_date)::int and month=extract(month from o.business_date)::int) then raise exception 'Month closed'; end if;
 select * into strict c from fin_categories where id=p_category and is_active and not is_income and bucket in ('expense','collection','capex') for share;
 perform 1 from fin_wallets where id=o.wallet_id and casino_id=p_site and is_active and currency=o.currency for share;
 if not found then raise exception 'Invalid wallet'; end if;
 rate:=o.fx_rate;
 if rate is null or rate<=0 or (o.currency='TZS' and rate<>1) then raise exception 'Check FX rate'; end if;
 select * into strict mirror from fin_wallet_tx where id=o.wallet_tx_id and casino_id=p_site and wallet_id=o.wallet_id
 and currency=o.currency and amount=o.amount and amount_tzs=round(o.amount*rate,2) and ref_id=o.id and reversal_of is null for update;
 if exists(select from fin_wallet_tx where reversal_of=mirror.id) then raise exception 'Reversed wallet entry'; end if;
 insert into expenses(casino_id,fin_category_id,wallet_id,amount,currency,exchange_rate,amount_tzs,description,business_date,created_by,source,cage_type,category)
 values(p_site,c.id,o.wallet_id,-o.amount,o.currency,rate,-mirror.amount_tzs,coalesce(o.note,c.name),o.business_date,u,'office','live_game','other') returning * into e;
 perform fin_other_income_delete(o.id);
 if exists(select from fin_wallet_tx where id=mirror.id) then raise exception 'Old ledger entry still exists'; end if;
 insert into fin_wallet_tx(casino_id,wallet_id,kind,category_id,amount,currency,fx_rate,amount_tzs,ref_table,ref_id,business_date,note,created_by)
 values(p_site,o.wallet_id,'expense',c.id,e.amount,e.currency,rate,e.amount_tzs,'expenses',e.id,e.business_date,e.description,u);
 if (select count(*) from fin_wallet_tx where ref_id=e.id and ref_table='expenses')<>1 or e.amount is distinct from -o.amount or e.amount_tzs is distinct from -mirror.amount_tzs then raise exception 'Wallet mismatch'; end if;
 insert into fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
 values(p_site,u,'move_income','expenses',e.id,to_jsonb(o),to_jsonb(e));
 return e.id;
end $$;

-- Aggregate only closed cashier shifts. Do not use compute_shift_table_results here:
-- it can return the imported full day for each shift. Caller RLS applies.
--> statement-breakpoint
create function public.office_shift_facts(p_site uuid,p_from date,p_to date)
returns table(id uuid,day date,signer text,amount numeric,drop_amount numeric,closed boolean)
language sql security invoker stable set search_path=public,pg_temp as $$
 with running as (
 select t.shift_id,t.player_id,t.business_date,t.created_at,t.id,
 sum(case when t.type in ('in','buy') then t.amount else -t.amount end)
 over(partition by t.player_id,t.business_date order by t.created_at,t.id rows unbounded preceding) as net
 from transactions t where t.casino_id=p_site and t.business_date between p_from and p_to
 and t.cancelled_at is null and t.player_id is not null and t.type in ('in','buy','out','cashout')
), increments as (
 select shift_id,business_date,greatest(0,net-greatest(0,max(net) over(
 partition by player_id,business_date order by created_at,id rows between unbounded preceding and 1 preceding))) as amount
 from running
)
 select s.id,((s.opened_at at time zone 'Africa/Dar_es_Salaam')-interval '7 hours')::date,
 nullif(trim(s.manager_name),''),s.shift_result,
 coalesce(sum(t.amount),0),s.status='closed' and s.closed_at is not null
 from shifts s left join increments t on t.shift_id=s.id
 and t.business_date=((s.opened_at at time zone 'Africa/Dar_es_Salaam')-interval '7 hours')::date
 where s.casino_id=p_site and has_casino_scope(auth.uid(),p_site)
 and s.opened_at >= (p_from+time '07:00') at time zone 'Africa/Dar_es_Salaam'
 and s.opened_at < ((p_to+1)+time '07:00') at time zone 'Africa/Dar_es_Salaam'
 group by s.id order by s.opened_at,s.id
$$;
--> statement-breakpoint
revoke execute on function public.office_budget_start(),public.office_protect_final() from public,anon,authenticated;
--> statement-breakpoint
revoke execute on function public.office_shift_facts(uuid,date,date), public.office_budget_seed(uuid,int,int),
 public.office_budget_edit(uuid,int,int,uuid,text,numeric),public.office_mark_final(uuid,uuid,boolean,numeric),
 public.office_report_lines(uuid[],int,int),public.office_move_income(uuid,uuid,uuid,jsonb) from public,anon;
--> statement-breakpoint
grant execute on function public.office_shift_facts(uuid,date,date), public.office_budget_seed(uuid,int,int),
 public.office_budget_edit(uuid,int,int,uuid,text,numeric),public.office_mark_final(uuid,uuid,boolean,numeric),
 public.office_report_lines(uuid[],int,int),public.office_move_income(uuid,uuid,uuid,jsonb) to authenticated;
