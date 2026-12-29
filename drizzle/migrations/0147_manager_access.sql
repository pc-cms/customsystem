-- Execute in one transaction with a verified backup. Refuse roster drift.
do $$
declare roster text; hr_sites text; n int;
begin
 lock table public.user_roles, public.user_casino_access, public.profiles in share row exclusive mode;
 select md5(string_agg(r.user_id::text||':'||p.casino_id::text||':'||r.role::text,',' order by r.user_id,r.role)) k,count(*) n into roster,n from user_roles r join profiles p using(user_id) where p.disabled_at is null and r.role in ('boss','general_manager','manager','shift_manager') and not exists(select 1 from user_roles x where x.user_id=p.user_id and x.role in ('super_admin','finance_manager'));
 if n<>16 or roster is distinct from '102800ba58bb914ced17124d7a933853' then raise exception 'Recheck approved manager roster'; end if;
 if (select count(*) from public.user_roles where role='boss')<>1 or
    (select count(*) from public.user_roles where role='general_manager')<>1 then raise exception 'Role assignments changed'; end if;
 -- Only current operational accounts. Keep every network account and inactive account intact.
 -- Move only existing dual-role secondary assignments. Never make them generic memberships.
 create table people_private.retained_hr_sites(
   user_id uuid not null, casino_id uuid not null references public.casinos(id) on delete cascade,
   role public.app_role not null default 'hr' check(role='hr'),
   primary key(user_id,casino_id),
   foreign key(user_id,role) references public.user_roles(user_id,role) on delete cascade
 );
 alter table people_private.retained_hr_sites enable row level security;
 revoke all on people_private.retained_hr_sites from public,authenticated;
 with removed as (
 delete from public.user_casino_access a using public.profiles p
 where p.user_id=a.user_id and p.disabled_at is null and p.casino_id is not null and a.casino_id<>p.casino_id
 and exists(select from public.user_roles r where r.user_id=p.user_id and role in ('manager','shift_manager','general_manager'))
 and not exists(select from public.user_roles r where r.user_id=p.user_id and role in ('finance_manager','super_admin','boss'))
 returning a.user_id,a.casino_id
 ), retained as (
   insert into people_private.retained_hr_sites(user_id,casino_id)
   select d.user_id,d.casino_id from removed d
   join public.user_roles h on h.user_id=d.user_id and h.role='hr'
   returning user_id,casino_id
 )
 select (select count(*) from removed),
        md5(string_agg(user_id::text||':'||casino_id::text,',' order by user_id,casino_id))
 into n,hr_sites from retained;
 if hr_sites is distinct from '8c62aaecfcd32e57d6095d95e16043a9' then raise exception 'Recheck HR assignments'; end if;
 if n<>21 then raise exception 'Recheck secondary sites'; end if;
 -- admin_save_sites_v1 already unions profile.casino_id with explicit grants.
 insert into public.user_roles(user_id,role)
 select user_id,case when role='boss' then 'finance_manager'::public.app_role else 'manager'::public.app_role end
 from public.user_roles where role in ('general_manager','boss') on conflict(user_id,role) do nothing;
 delete from public.user_roles where role in ('general_manager','boss');
end $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.has_casino_scope(_uid uuid, _casino_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _casino_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = _uid
        AND ur.role in ('super_admin','finance_manager','boss')
    )
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = _uid AND p.casino_id = _casino_id
    )
    OR EXISTS (
      SELECT 1 FROM public.user_casino_access a
      WHERE a.user_id = _uid AND a.casino_id = _casino_id
    )
  );
$function$;
--> statement-breakpoint
insert into public.role_module_defaults(role,module_key,can_view,can_write,day_horizon) values
 ('shift_manager','reports',true,false,'30d'),('shift_manager','report_graphics',true,false,'30d'),
 ('shift_manager','finance_review',false,false,'today'),('shift_manager','finance_wallets',false,false,'today'),
 ('shift_manager','payroll',true,false,'30d'),('shift_manager','pit_breaklist',true,true,'30d'),
 ('manager','report_graphics',true,false,'all'),('finance_manager','report_graphics',true,false,'all'),
 ('finance_manager','boss_dashboard',true,false,'all')
 on conflict(role,module_key) do update set can_view=excluded.can_view,can_write=excluded.can_write,day_horizon=excluded.day_horizon;
--> statement-breakpoint
update public.role_module_defaults set day_horizon='30d'
where role='shift_manager' and can_view and day_horizon='all' and module_key not in ('pit_rota','staff_rota');
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.manager_day_ranking(_casino_ids uuid[], _from date, _to date)
 RETURNS TABLE(casino_id uuid, business_date date, live numeric, slots numeric, drop numeric, managers jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (public.has_role(auth.uid(), 'boss') OR public.has_role(auth.uid(), 'finance_manager') OR public.has_role(auth.uid(), 'super_admin')) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  RETURN QUERY
  SELECT d.casino_id, d.business_date,
         COALESCE(d.tables_result, 0)::numeric,
         COALESCE(d.slots_result, 0)::numeric,
         COALESCE((SELECT SUM(c.peak) FROM player_day_drop_cache c
                   WHERE c.casino_id = d.casino_id AND c.business_date = d.business_date), 0)::numeric,
         COALESCE((
           SELECT jsonb_agg(DISTINCT jsonb_build_object('id', p.id, 'name', p.name, 'shift', r.shift))
           FROM management_rota r
           JOIN management_slots s ON s.id = r.slot_id AND s.block = 'casino' AND s.casino_id = d.casino_id
           JOIN management_people p ON p.id = s.person_id
           WHERE r.date = d.business_date AND r.shift IN ('N', 'M')
             AND NOT EXISTS (SELECT 1 FROM management_attendance a
                             WHERE a.slot_id = r.slot_id AND a.date = r.date AND a.value IN ('A', 'L', 'S'))
         ), '[]'::jsonb)
  FROM fin_day_closing d
  WHERE public.has_casino_scope(auth.uid(),d.casino_id) and d.casino_id = ANY(_casino_ids) AND d.locked_at IS NOT NULL
    AND d.business_date BETWEEN _from AND _to;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.office_shift_facts(p_site uuid, p_from date, p_to date)
 RETURNS TABLE(id uuid, day date, signer text, amount numeric, drop_amount numeric, closed boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
 where (public.has_role(auth.uid(),'finance_manager') or public.has_role(auth.uid(),'boss') or public.has_role(auth.uid(),'super_admin')) and s.casino_id=p_site and has_casino_scope(auth.uid(),p_site)
 and s.opened_at >= (p_from+time '07:00') at time zone 'Africa/Dar_es_Salaam'
 and s.opened_at < ((p_to+1)+time '07:00') at time zone 'Africa/Dar_es_Salaam'
 group by s.id order by s.opened_at,s.id
$function$;
--> statement-breakpoint
create function public.cms_shift_limited() returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select has_role(auth.uid(),'shift_manager') and not (has_role(auth.uid(),'super_admin') or has_role(auth.uid(),'finance_manager'))
$$;
--> statement-breakpoint
create function public.cms_today_eat() returns date language sql stable as $$
 select ((now() at time zone 'Africa/Dar_es_Salaam')-interval '7 hours')::date
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.graphics_yearly(_casino_id uuid, _year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE _from date; _to date; _historical boolean; _out jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_casino_scope(auth.uid(), _casino_id) THEN RAISE EXCEPTION 'Casino access required' USING ERRCODE='42501'; END IF;
 IF _year IS NULL OR _year < 2000 OR _year > 2100 THEN RAISE EXCEPTION 'Invalid year'; END IF;
 _from := make_date(_year,1,1); _to := make_date(_year+1,1,1);
 IF public.cms_shift_limited() THEN
 _from:=greatest(_from,public.cms_today_eat()-29);
 _to:=least(_to,public.cms_today_eat()+1);
 END IF;
 SELECT code='ARU' INTO _historical FROM public.casinos WHERE id=_casino_id;
 WITH
 drops AS (SELECT extract(month from business_date)::int m,sum(peak) v FROM public.player_day_drop_cache WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to GROUP BY 1),
 closings AS (SELECT business_date, tables_result, drop_slots,
 CASE WHEN _historical AND business_date>='2026-06-01' AND business_date<'2026-08-01' THEN slots_result
 WHEN cashdesk_win IS NULL THEN slots_result ELSE cashdesk_win END slot_result
 FROM public.fin_day_closing WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to),
 manual AS (SELECT business_date,sum(manual_drop_slots) v FROM public.cage_slots_shifts WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to AND status='closed' GROUP BY 1),
 slot_days AS (SELECT coalesce(c.business_date,s.business_date) d, CASE WHEN coalesce(c.drop_slots,0)<>0 THEN c.drop_slots ELSE coalesce(s.v,c.drop_slots) END drop_v FROM closings c FULL JOIN manual s USING(business_date)),
 slot_drops AS (SELECT extract(month from d)::int m,sum(drop_v) v FROM slot_days GROUP BY 1),
 results AS (SELECT extract(month from business_date)::int m,sum(tables_result) table_v,sum(slot_result) slot_v FROM closings GROUP BY 1),
 visits AS (SELECT extract(month from date)::int m,count(*) v,count(distinct player_id) u FROM public.casino_visits WHERE casino_id=_casino_id AND date>=_from AND date<_to GROUP BY 1),
 new_players AS (SELECT extract(month from created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::int m,count(*) v FROM public.players WHERE casino_id=_casino_id AND created_at>=(_from::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam') AND created_at<(_to::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam') GROUP BY 1),
 monthly AS (SELECT m, d.v AS "dropTable",r.table_v AS "resultTable",s.v AS "dropSlots",r.slot_v AS "resultSlots",coalesce(v.v,0) AS "headCount",coalesce(v.u,0) AS "uniquePlayers",coalesce(n.v,0) AS "newPlayers" FROM generate_series(1,12) m LEFT JOIN drops d USING(m) LEFT JOIN results r USING(m) LEFT JOIN slot_drops s USING(m) LEFT JOIN visits v USING(m) LEFT JOIN new_players n USING(m)),
 table_results AS (SELECT extract(month from date)::int m,table_id,sum(result) v FROM public.table_daily_results WHERE casino_id=_casino_id AND date>=_from AND date<_to GROUP BY 1,2),
 table_drops AS (SELECT extract(month from business_date)::int m,table_id,sum(amount) v FROM public.transactions WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to AND type IN ('in','buy') AND cancelled_at IS NULL AND table_id IS NOT NULL GROUP BY 1,2),
 detail AS (SELECT coalesce(r.m,d.m) m,coalesce(r.table_id,d.table_id) AS "tableId",g.name,g.game,d.v AS drop,r.v AS result FROM table_results r FULL JOIN table_drops d USING(m,table_id) LEFT JOIN public.gaming_tables g ON g.id=coalesce(r.table_id,d.table_id) AND g.casino_id=_casino_id)
 SELECT jsonb_build_object('monthly',(SELECT jsonb_agg(to_jsonb(monthly) ORDER BY m) FROM monthly),'tables',coalesce((SELECT jsonb_agg(to_jsonb(detail) ORDER BY name,m) FROM detail),'[]'::jsonb)) INTO _out;
 RETURN _out;
END $function$;
--> statement-breakpoint
-- Apply only to operational managers. Existing policies still have to allow each request.
create function public.cms_operational_manager() returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select (has_role(auth.uid(),'manager') or has_role(auth.uid(),'shift_manager')) and
 not (has_role(auth.uid(),'super_admin') or has_role(auth.uid(),'finance_manager') or has_role(auth.uid(),'boss'))
$$;
--> statement-breakpoint
do $$
declare name text; day_col text; rule text;
begin
 foreach name in array array['breaklist','breaklist_logs','breaklist_logs_archive','transactions','shifts','expenses','player_day_drop_cache','cage_slots_shifts','fin_day_closing','fin_wallet_tx','fin_other_incomes','fin_money_change','fin_wallets','fin_budget','fin_month_closures','fin_month_opening','fin_month_final_collection','payroll_periods'] loop
   day_col:=case when name like 'breaklist%' then 'date' when name='shifts' then '((opened_at at time zone ''Africa/Dar_es_Salaam'')-interval ''7 hours'')::date'
     when name in ('transactions','expenses','player_day_drop_cache','cage_slots_shifts','fin_day_closing') then 'business_date' end;
   rule:='(not (select public.cms_operational_manager()) or public.has_casino_scope(auth.uid(),casino_id))';
   if day_col is not null then
     rule:=rule||' and (not (select public.cms_shift_limited()) or '||day_col||' between (select public.cms_today_eat()-29) and (select public.cms_today_eat()))';
   elsif name <> 'payroll_periods' then
     rule:=rule||' and not (select public.cms_shift_limited())';
   end if;
   execute format('create policy cms_manager_scope on public.%I as restrictive for all to authenticated using (%s) with check (%s)',name,rule,rule);
 end loop;
end $$;
--> statement-breakpoint
-- Limit direct manager writes only. Keep the existing business calendar,
-- privileged posting functions and rollover triggers unchanged.
create function public.cms_manager_day_editable(site uuid, d date)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select d=public.business_date_of(now())
   and d=public.get_current_business_date(site)
   and not exists(select from public.business_day_closures where casino_id=site and business_date=d)
   and not exists(select from public.fin_day_closing where casino_id=site and business_date=d and locked_at is not null)
   and not exists(select from public.fin_month_closures where casino_id=site and year=extract(year from d) and month=extract(month from d))
   and public.has_casino_scope(auth.uid(),site)
$$;
--> statement-breakpoint
revoke all on function public.cms_manager_day_editable(uuid,date) from public;
--> statement-breakpoint
grant execute on function public.cms_manager_day_editable(uuid,date) to authenticated;
--> statement-breakpoint
do $$ declare name text;
 rule text := '(not (select public.cms_operational_manager()) or public.cms_manager_day_editable(casino_id,business_date))';
begin
 foreach name in array array['expenses','fin_other_incomes','fin_money_change','fin_day_closing','fin_wallet_tx'] loop
   execute format('create policy cms_manager_insert on public.%I as restrictive for insert to authenticated with check (%s)',name,rule);
   execute format('create policy cms_manager_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)',name,rule,rule);
   execute format('create policy cms_manager_delete on public.%I as restrictive for delete to authenticated using (%s)',name,rule);
 end loop;
end $$;
