create table public.fin_month_final_collection (
  id uuid primary key default gen_random_uuid(),
  casino_id uuid not null references public.casinos(id),
  year int not null, month int not null check (month between 1 and 12),
  amount_tzs numeric not null default 0,
  updated_by uuid, updated_at timestamptz not null default now(),
  unique (casino_id, year, month)
);
grant select on public.fin_month_final_collection to authenticated;
grant all on public.fin_month_final_collection to service_role;
alter table public.fin_month_final_collection enable row level security;
create policy "read final collection" on public.fin_month_final_collection for select to authenticated
  using (public.has_casino_scope((select auth.uid()), casino_id));

create or replace function public.set_month_final_collection(_casino_id uuid, _year int, _month int, _amount numeric)
returns void language plpgsql security definer set search_path=public as $$
declare _me uuid := auth.uid(); _before jsonb; _row fin_month_final_collection;
begin
  if _me is null or not (has_role(_me,'super_admin') or has_role(_me,'finance_manager')) then
    raise exception 'Not allowed';
  end if;
  select to_jsonb(f) into _before from fin_month_final_collection f where casino_id=_casino_id and year=_year and month=_month;
  insert into fin_month_final_collection(casino_id,year,month,amount_tzs,updated_by,updated_at)
  values(_casino_id,_year,_month,coalesce(_amount,0),_me,now())
  on conflict (casino_id,year,month) do update set amount_tzs=excluded.amount_tzs, updated_by=_me, updated_at=now()
  returning * into _row;
  insert into fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
  values(_casino_id,_me,'set_final_collection','fin_month_final_collection',_row.id,_before,to_jsonb(_row));
end $$;
revoke all on function public.set_month_final_collection(uuid,int,int,numeric) from public, anon;
grant execute on function public.set_month_final_collection(uuid,int,int,numeric) to authenticated;

create or replace function public.boss_month_final_rows(_casino_ids uuid[], _year int, _month int)
returns table(casino_id uuid, final_collection numeric, transactions_total numeric, month_closed boolean)
language sql stable security definer set search_path=public as $$
  select c.id,
    (select f.amount_tzs from fin_month_final_collection f where f.casino_id=c.id and f.year=_year and f.month=_month),
    case when exists(select 1 from fin_month_closures m where m.casino_id=c.id and m.year=_year and m.month=_month)
      then (select coalesce(sum(o.amount*coalesce(nullif(o.fx_rate,0),1)),0) from fin_other_incomes o
            where o.casino_id=c.id
              and o.business_date >= make_date(_year,_month,1)
              and o.business_date < (make_date(_year,_month,1) + interval '1 month')::date
              and coalesce(o.source,'') not in ('jp','tips','bonus','tips_bonus','collection','inter_casino_transfer'))
      else null end,
    exists(select 1 from fin_month_closures m where m.casino_id=c.id and m.year=_year and m.month=_month)
  from unnest(_casino_ids) as u(id) join casinos c on c.id=u.id
  where has_casino_scope(auth.uid(), c.id)
$$;
revoke all on function public.boss_month_final_rows(uuid[],int,int) from public, anon;
grant execute on function public.boss_month_final_rows(uuid[],int,int) to authenticated;