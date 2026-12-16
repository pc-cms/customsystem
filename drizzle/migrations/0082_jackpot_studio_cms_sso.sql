create schema if not exists jp_private;
revoke all on schema jp_private from public,anon,authenticated;
create table jp_private.studio_grants (
 digest bytea primary key, site uuid not null, operation text not null, expires timestamptz not null
);
alter table jp_private.studio_grants enable row level security;
revoke all on jp_private.studio_grants from public,anon,authenticated;
create index studio_grants_expiry on jp_private.studio_grants(expires);
create function public.jp_studio_ticket(site uuid, action text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare t text;
begin
 if site is distinct from '48f4404f-7724-418c-8365-29af3998e113'::uuid or action is null or action not in ('read','project','publish','media','validate','restore')
 or not exists (
  select 1 from public.profiles p join public.user_roles r on r.user_id=p.user_id
  join auth.sessions s on s.user_id=p.user_id and s.id::text=(auth.jwt()->>'session_id')
  where p.user_id=auth.uid() and p.casino_id=site and p.disabled_at is null
  and (s.not_after is null or s.not_after>now())
  and (r.role='super_admin' or (r.role='finance_manager' and exists (
    select 1 from public.effective_module_perms(p.user_id) m where m.module_key='finance_review' and m.can_view and (action='read' or m.can_write)
  )))
 ) then raise insufficient_privilege using message='Studio access denied'; end if;

 delete from jp_private.studio_grants where expires<=clock_timestamp();
 t:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into jp_private.studio_grants values(sha256(convert_to(t,'UTF8')),site,action,clock_timestamp()+interval '10 seconds');
 return jsonb_build_object('ticket',t);
end $$;
revoke all on function public.jp_studio_ticket(uuid,text) from public,anon;
grant execute on function public.jp_studio_ticket(uuid,text) to authenticated;
create function public.jp_studio_redeem(p_site uuid,p_action text,p_ticket text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
 if p_ticket is null or p_ticket !~ '^[0-9a-f]{64}$' then return false; end if;
 delete from jp_private.studio_grants where digest=sha256(convert_to(p_ticket,'UTF8'))
 and site=p_site and operation=p_action and expires>clock_timestamp();
 return found;
end $$;
revoke all on function public.jp_studio_redeem(uuid,text,text) from public;
grant execute on function public.jp_studio_redeem(uuid,text,text) to anon,authenticated;
notify pgrst,'reload schema';