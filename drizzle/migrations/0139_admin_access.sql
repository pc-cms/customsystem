-- Apply before deploying Admin. Both RPCs retain caller RLS and require Super Admin.
create or replace function public.admin_save_sites_v1(
  target uuid, expected_primary uuid, expected_sites uuid[], new_primary uuid, new_sites uuid[]
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare old_site uuid; previous uuid[]; desired uuid[];
begin
  if auth.uid() is null or public.has_role(auth.uid(),'super_admin') is not true then
    raise exception 'Super Admin required' using errcode='42501';
  end if;
    perform pg_advisory_xact_lock(hashtextextended(target::text, 811));
  select casino_id into strict old_site from public.profiles where user_id=target;
  select array_agg(distinct id order by id) into previous from (
    select old_site id union all select casino_id from public.user_casino_access where user_id=target
  ) s;
  if old_site is distinct from expected_primary or previous is distinct from
    array(select distinct id from unnest(expected_sites) id order by id) then
    raise exception 'Access changed. Reload this user before saving.';
  end if;
  desired := array(select distinct id from unnest(new_sites) id order by id);
  if new_primary is null or (new_primary = any(desired)) is not true or
    cardinality(desired) <> (select count(*) from public.casinos where id=any(desired)) then
    raise exception 'Select a valid primary casino and accessible sites';
  end if;
  if new_primary <> old_site then
    perform public.admin_set_user_primary_casino(target,new_primary);
  end if;
  delete from public.user_casino_access where user_id=target
    and (casino_id=new_primary or not (casino_id=any(desired)));
  insert into public.user_casino_access(user_id,casino_id,granted_by)
    select target,id,auth.uid() from unnest(desired) as id_site(id) where id<>new_primary
    and not exists(select from public.user_casino_access a where a.user_id=target and a.casino_id=id_site.id)
    ;
  if (select casino_id from public.profiles where user_id=target) is distinct from new_primary
    or array(select casino_id from public.user_casino_access where user_id=target order by casino_id)
        is distinct from array_remove(desired,new_primary) then
    raise exception 'Could not verify casino access';
  end if;
end $$;
revoke all on function public.admin_save_sites_v1(uuid,uuid,uuid[],uuid,uuid[]) from public,anon;
grant execute on function public.admin_save_sites_v1(uuid,uuid,uuid[],uuid,uuid[]) to authenticated;

create or replace function public.admin_apply_overrides_v1(changes jsonb)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare item jsonb; target uuid; k text; current_row jsonb; wanted jsonb;
begin
  if auth.uid() is null or public.has_role(auth.uid(),'super_admin') is not true then
    raise exception 'Super Admin required' using errcode='42501';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' or jsonb_array_length(changes)=0 then
    raise exception 'No changes';
  end if;
  for item in select value from jsonb_array_elements(changes) order by value->>'user_id', value->>'module_key' loop
    target := (item->>'user_id')::uuid;
    k := item->>'module_key';
    wanted := item->'after';
    if k is null or target is null or wanted is null then raise exception 'Incomplete permission edit'; end if;
    perform pg_advisory_xact_lock(hashtextextended(target::text, 811));
    perform 1 from public.profiles where user_id=target;
    if not found then raise exception 'Profile unavailable'; end if;
    select jsonb_build_object('module_key',module_key,'can_view',can_view,'can_write',can_write,'day_horizon',day_horizon)
      into current_row from public.user_module_permissions where user_id=target and module_key=k for update;
    if coalesce(current_row,'null'::jsonb) is distinct from item->'before' then
      raise exception 'Permissions changed. Reload before saving.';
    end if;
    if wanted='null'::jsonb then
      delete from public.user_module_permissions where user_id=target and module_key=k and history_horizon is null;
      if not found then raise exception 'Reset refused. Check separate history restrictions.'; end if;
    else
      if wanted->>'module_key' is distinct from k or jsonb_typeof(wanted->'can_view') is distinct from 'boolean'
         then raise exception 'Invalid override'; end if;
      if current_row is null then
        insert into public.user_module_permissions(user_id,module_key,can_view,can_write,day_horizon,granted_by)
          values(target,k,(wanted->>'can_view')::boolean,(wanted->>'can_write')::boolean,
            (wanted->>'day_horizon')::public.day_horizon,auth.uid());
      else
        update public.user_module_permissions set can_view=(wanted->>'can_view')::boolean,
          can_write=(wanted->>'can_write')::boolean, day_horizon=(wanted->>'day_horizon')::public.day_horizon,
          granted_by=auth.uid() where user_id=target and module_key=k;
      end if;
    end if;
    if not found then raise exception 'Permission update refused'; end if;
  end loop;
end $$;
revoke all on function public.admin_apply_overrides_v1(jsonb) from public,anon;
grant execute on function public.admin_apply_overrides_v1(jsonb) to authenticated;
