-- Exactly one final payment per month, including expenses moved from Transactions.
alter table public.office_final_links alter column entry_id drop not null,
 add column expense_id uuid unique references public.expenses(id) on delete restrict,
 add constraint office_final_one_payment check(num_nonnulls(entry_id,expense_id)=1);
--> statement-breakpoint
create function public.office_guard_final_expense() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select from office_final_links where expense_id=old.id) then raise exception 'Unmark Final Collection before editing'; end if;
 return new;
end $$;
--> statement-breakpoint
create trigger office_guard_final_expense before update on public.expenses for each row execute function public.office_guard_final_expense();
--> statement-breakpoint
create function public.office_mark_final_expense(p_site uuid,p_entry uuid,p_final boolean,p_amount numeric)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=auth.uid(); e expenses; y int; m int;
begin
 if u is null or p_final is null or not coalesce(has_casino_scope(u,p_site) and (has_role(u,'finance_manager') or has_role(u,'super_admin')),false) then raise exception 'Not allowed'; end if;
 select * into strict e from expenses where id=p_entry and casino_id=p_site for update;
 y:=extract(year from e.business_date); m:=extract(month from e.business_date);
 perform fin_assert_month_open(p_site,y,m);
 if exists(select from fin_month_closures where casino_id=p_site and year=y and month=m) then raise exception 'Month closed'; end if;
 if p_final then
  if not coalesce(e.approved and e.voided_at is null and e.amount>0 and e.amount=-p_amount and e.amount_tzs>0 and
   exists(select from fin_categories where id=e.fin_category_id and bucket='collection' and upper(trim(name))<>'CAPEX'),false)
   then raise exception 'Select an approved outgoing collection'; end if;
  insert into office_final_links(casino_id,year,month,expense_id) values(p_site,y,m,p_entry);
 else
  delete from office_final_links where casino_id=p_site and expense_id=p_entry;
  if not found then raise exception 'Reload Collections'; end if;
 end if;
 insert into fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
 values(p_site,u,'final_link','expenses',e.id,jsonb_build_object('final',not p_final),jsonb_build_object('final',p_final,'entry',to_jsonb(e)));
end $$;
--> statement-breakpoint
revoke execute on function public.office_mark_final_expense(uuid,uuid,boolean,numeric) from public,anon;
--> statement-breakpoint
grant execute on function public.office_mark_final_expense(uuid,uuid,boolean,numeric) to authenticated;
--> statement-breakpoint
create or replace function public.office_report_lines(p_sites uuid[],p_year int,p_month int)
returns table(casino_id uuid,final_collection numeric,transactions_total numeric,month_closed boolean,entry_id uuid,expenses_total numeric)
language sql stable security definer set search_path=public,pg_temp as $$
 with bounds as (select make_date(p_year,p_month,1) as d), allowed as (
 select b.* from boss_month_final_rows(p_sites,p_year,p_month) b where has_casino_scope(auth.uid(),b.casino_id)
 and (has_role(auth.uid(),'super_admin') or has_role(auth.uid(),'boss') or can_finance(auth.uid()) or has_role(auth.uid(),'manager')))
 select a.casino_id, coalesce(e.amount_tzs,-o.amount*o.fx_rate,a.final_collection),
 case when a.month_closed then a.transactions_total else
 (select coalesce(sum(i.amount*coalesce(nullif(i.fx_rate,0),1)),0) from fin_other_incomes i
 where i.casino_id=a.casino_id and i.business_date>=d and i.business_date<d+interval '1 month'
 and i.reverses_id is null and i.reversed_by_id is null
 and coalesce(i.source,'') not in ('jp','tips','bonus','tips_bonus','collection','inter_casino_transfer')) end,
 a.month_closed,coalesce(l.entry_id,l.expense_id),
 case when a.month_closed then (select (s.payload->>'expenses_actual')::numeric from fin_month_report_snapshots s
 where s.casino_id=a.casino_id and s.year=p_year and s.month=p_month and s.reopened_at is null limit 1)
 else (fin_balance_snapshot(a.casino_id,d,(d+interval '1 month - 1 day')::date)->>'expenses_total')::numeric end
 from allowed a cross join bounds left join office_final_links l on l.casino_id=a.casino_id and l.year=p_year and l.month=p_month
 left join expenses e on e.id=l.expense_id and e.casino_id=a.casino_id
 left join fin_other_incomes o on o.id=l.entry_id and o.casino_id=a.casino_id
$$;
