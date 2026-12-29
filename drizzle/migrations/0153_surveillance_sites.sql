-- Preserve existing membership rows. New Surveillance assignments start at home.
-- Never populate all casinos on role assignment or on creation of another casino.
create table people_private.site_cctv (
 user_id uuid primary key,
 role public.app_role not null default 'surveillance' check (role='surveillance'),
 foreign key(user_id,role) references public.user_roles(user_id,role) on delete cascade
);
--> statement-breakpoint
alter table people_private.site_cctv enable row level security;
--> statement-breakpoint
revoke all on people_private.site_cctv from public,anon,authenticated;
--> statement-breakpoint
drop trigger trg_grant_surveillance_on_new_casino on public.casinos;
--> statement-breakpoint
create or replace function public.grant_surveillance_access_on_role()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare home uuid;
begin
 if new.role='surveillance' then
   select casino_id into strict home from public.profiles where user_id=new.user_id;
   if home is null then raise exception 'A home casino is required for Surveillance'; end if;
   insert into people_private.site_cctv(user_id) values(new.user_id);
   insert into public.user_casino_access(user_id,casino_id,granted_by)
   values(new.user_id,home,coalesce(auth.uid(),(select user_id from public.user_roles where role='super_admin' limit 1)))
   on conflict(user_id,casino_id) do nothing;
 end if;
 return new;
end $$;
--> statement-breakpoint
-- Fail closed if the expected production trigger is absent.
do $$begin
 if not exists(select from pg_trigger where tgrelid='public.user_roles'::regclass
   and tgfoid='public.grant_surveillance_access_on_role()'::regprocedure
   and tgname='trg_grant_surveillance_access' and tgenabled in ('O','A')) then
   raise exception 'Review Surveillance provisioning trigger';
 end if;
end $$;
--> statement-breakpoint
-- The extra restrictions apply only to newly provisioned CCTV, never to legacy accounts.
create function public.cms_site_cctv() returns boolean language sql stable security definer
set search_path=pg_catalog,pg_temp as $$
 select exists(select from people_private.site_cctv where user_id=auth.uid())
 and not exists(select from public.user_roles where user_id=auth.uid() and role in ('super_admin','finance_manager','boss'))
$$;
--> statement-breakpoint
revoke all on function public.cms_site_cctv() from public,anon;
--> statement-breakpoint
grant execute on function public.cms_site_cctv() to authenticated;
--> statement-breakpoint
-- Some legacy policies permit all staff independently of their casino.
do $$declare t text;
begin
 foreach t in array array['players','casino_visits','player_daily_zones','player_day_drop_cache',
 'table_day_drop_cache','management_slots','casino_settings','chip_color_settings','shift_codes',
 'expense_categories','pos_modifier_menu_items','pos_modifier_recipe_effects'] loop
   execute format('create policy site_cctv_scope on public.%I as restrictive for all to authenticated using (not (select public.cms_site_cctv()) or public.has_casino_scope(auth.uid(),casino_id))',t);
 end loop;
 for t in select tablename from pg_tables where schemaname='public' and rowsecurity
           and tablename ~ '^(fin_|payroll_)' loop
   execute format('create policy site_cctv_no_finance on public.%I as restrictive for all to authenticated using (not (select public.cms_site_cctv()))',t);
 end loop;
end $$;
--> statement-breakpoint
create policy site_cctv_tags on public.player_tags as restrictive for all to authenticated
using (not (select public.cms_site_cctv()) or exists(select from public.players p where p.id=player_tags.player_id and public.has_casino_scope(auth.uid(),p.casino_id)));
--> statement-breakpoint
-- Profile self-service must not change the home used by the scope helpers.
create function people_private.keep_cctv_home() returns trigger language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
begin
 if new.user_id=auth.uid() and public.cms_site_cctv()
    and (tg_op='INSERT' or new.casino_id is distinct from old.casino_id) then
    raise insufficient_privilege using message='Casino assignment requires an administrator';
 end if;
 return new;
end $$;
--> statement-breakpoint
revoke all on function people_private.keep_cctv_home() from public,anon,authenticated;
--> statement-breakpoint
create trigger keep_cctv_home before insert or update of casino_id on public.profiles
for each row execute function people_private.keep_cctv_home();
