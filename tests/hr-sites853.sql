-- PGlite acceptance fixture only. Synthetic IDs match access853.mjs.
begin;
insert into attendance_hours(casino_id,hours) select id,8 from casinos;
insert into fin_wallet_tx(id,casino_id,amount) select gen_random_uuid(),id,42 from casinos;
alter table attendance_hours enable row level security;
alter table fin_wallet_tx enable row level security;
grant usage on schema auth to authenticated;
grant select on attendance_hours,fin_wallet_tx to authenticated;
create policy test_attendance_read on attendance_hours for select using
 (has_casino_scope(auth.uid(),casino_id) or has_role(auth.uid(),'super_admin') or can_finance(auth.uid()));
create policy test_wallet_permissive on fin_wallet_tx for select using(true);
set local role authenticated;
set local test.uid='00000000-0000-0000-0000-000000000002';
do $$
declare home uuid:='00000000-0000-0000-0000-000000000101'; site uuid;
begin
 if not has_casino_scope(auth.uid(),home) or not cms_hr_read_access(home)
   or (select count(*) from attendance_hours)<>1 or (select count(*) from fin_wallet_tx)<>1
 then raise exception 'home or isolation failure'; end if;
 for i in 102..104 loop
   site:=('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
   if cms_hr_read_access(site) is not true or has_casino_scope(auth.uid(),site) is not false
     or exists(select from attendance_hours where casino_id=site)
     or exists(select from fin_wallet_tx where casino_id=site)
   then raise exception 'HR lost or operational access leaked'; end if;
 end loop;
 if cms_hr_read_access('00000000-0000-0000-0000-000000000105') is not false
 then raise exception 'inactive site'; end if;
end $$;
set local test.uid='00000000-0000-0000-0000-000000000003';
do $$begin
 if cms_hr_read_access('00000000-0000-0000-0000-000000000102') is not false
 then raise exception 'manager-only account gained HR'; end if;
end $$;
reset role;
delete from user_roles where role='hr' and user_id='00000000-0000-0000-0000-000000000002';
insert into user_roles(user_id,role) values('00000000-0000-0000-0000-000000000002','hr');
do $$begin
 if exists(select from people_private.retained_hr_sites)
 then raise exception 'revoked links survived role change'; end if;
end $$;
rollback;
