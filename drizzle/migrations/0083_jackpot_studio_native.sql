create schema if not exists jackpot_studio;
revoke all on schema jackpot_studio from public, anon, authenticated;
grant usage on schema jackpot_studio to anon, authenticated;

create table jackpot_studio.screens (
  casino_id uuid not null references public.casinos(id),
  id uuid not null,
  slug text not null,
  player_key uuid not null unique default gen_random_uuid(),
  draft jsonb not null,
  revision integer not null default 1,
  published_revision integer,
  archived boolean not null default false,
  last_player_seen timestamptz,
  updated_at timestamptz not null default now(),
  primary key (casino_id, id)
);
create table jackpot_studio.releases (
  casino_id uuid not null,
  screen_id uuid not null,
  revision integer not null,
  screen jsonb not null,
  published_at timestamptz not null default now(),
  primary key (casino_id,screen_id,revision),
  foreign key (casino_id,screen_id) references jackpot_studio.screens(casino_id,id)
);
create table jackpot_studio.live_sources (
  casino_id uuid not null references public.casinos(id),
  id text not null,
  namespace text not null,
  snapshot jsonb not null,
  received_at timestamptz not null default now(),
  primary key (casino_id,id,namespace)
);
alter table jackpot_studio.screens enable row level security;
alter table jackpot_studio.releases enable row level security;
alter table jackpot_studio.live_sources enable row level security;
revoke all on all tables in schema jackpot_studio from public, anon, authenticated;

create function jackpot_studio.can_access(site uuid, writing boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p
    join public.user_roles r on r.user_id = p.user_id
    join auth.sessions s on s.id::text = (auth.jwt()->>'session_id') and s.user_id = p.user_id
    where p.user_id = auth.uid() and p.casino_id = site and p.disabled_at is null
      and (s.not_after is null or s.not_after > now())
      and (r.role = 'super_admin' or (r.role = 'finance_manager' and exists(
        select 1 from public.effective_module_perms(p.user_id) m
        where m.module_key = 'finance_review' and m.can_view and (not writing or m.can_write)
      )))
  );
$$;

create function jackpot_studio.document(entry jackpot_studio.screens) returns jsonb
language sql immutable set search_path='' as $$
  select to_jsonb(entry) - 'casino_id' - 'id' - 'archived';
$$;

create function jackpot_studio.feed(site uuid, scene jsonb default null) returns jsonb
language sql stable set search_path='' as $$
  with allowed as (
    select distinct l->'binding'->>'sourceId' as id, l->'binding'->>'namespace' as namespace,
      l->'binding'->>'jackpotId' as jackpot_id
    from jsonb_array_elements(coalesce(scene->'layers','[]'::jsonb)) l
    where l->>'type'='odometer' and coalesce(l->>'hidden','false')='false'
  ), sources as (
    select * from jackpot_studio.live_sources s where s.casino_id=site
      and (scene is null or exists(select 1 from allowed a where a.id=s.id and a.namespace=s.namespace))
  )
  select jsonb_build_object(
    'now',floor(extract(epoch from statement_timestamp())*1000)::bigint,
    'sources',coalesce((select jsonb_agg(
      (s.snapshot - 'records' - 'wins') || jsonb_build_object(
        'id',s.id,'namespace',s.namespace,'receivedAt',s.received_at,
        'status',case when s.received_at<now()-interval '20 seconds' then 'offline' else 'connected' end,
        'records',coalesce((select jsonb_agg(record) from jsonb_array_elements(s.snapshot->'records') record
          where scene is null or exists(select 1 from allowed a where a.id=s.id and a.namespace=s.namespace
             and a.jackpot_id=record->>'jackpotId')),'[]'::jsonb)
      ) order by s.id,s.namespace) from sources s),'[]'::jsonb),
    'wins',coalesce((select jsonb_agg(win) from sources s
      cross join lateral jsonb_array_elements(s.snapshot->'wins') win
      where s.received_at>=now()-interval '20 seconds'
        and (scene is null or exists(select 1 from allowed a where a.id=s.id and a.namespace=s.namespace
          and a.jackpot_id=win->>'jackpotId'))),'[]'::jsonb)
  );
$$;

create function jackpot_studio.edit(site uuid, operation text, target uuid default null,
  expected integer default null, scene jsonb default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  screen_row jackpot_studio.screens;
  is_write boolean := operation in ('save','publish','archive');
  screen_name text;
begin
  if not jackpot_studio.can_access(site,is_write) then
    raise insufficient_privilege using message='Jackpot Studio access denied';
  end if;
  if operation='list' then
    return jsonb_build_object('writable',jackpot_studio.can_access(site,true),'screens',coalesce((
      select jsonb_agg(jackpot_studio.document(s) order by s.updated_at desc)
      from jackpot_studio.screens s where s.casino_id=site and not s.archived
    ),'[]'::jsonb));
  elsif operation='feed' then
    return jackpot_studio.feed(site);
  elsif operation='versions' then
    return coalesce((select jsonb_agg(to_jsonb(r) - 'casino_id' - 'screen_id' order by revision desc)
       from (select * from jackpot_studio.releases where casino_id=site and screen_id=target order by revision desc limit 50) r),'[]'::jsonb);
  end if;

  if operation='save' then
    screen_name := btrim(scene->>'name');
    if jsonb_typeof(scene) is distinct from 'object' or pg_column_size(scene)>524288
      or screen_name is null or length(screen_name) not between 1 and 120
      or coalesce(scene->>'id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      or coalesce(scene->>'width','') !~ '^[0-9]{1,4}$'
      or coalesce(scene->>'height','') !~ '^[0-9]{1,4}$'
      or (scene->>'width')::int not between 64 and 8192
      or (scene->>'height')::int not between 64 and 8192
      or jsonb_typeof(scene->'background') is distinct from 'object'
      or jsonb_typeof(scene->'ads') is distinct from 'object'
      or jsonb_typeof(scene->'music') is distinct from 'object'
      or jsonb_typeof(scene->'winner') is distinct from 'object'
      or jsonb_typeof(scene->'layers') is distinct from 'array'
      or jsonb_array_length(scene->'layers')>100 then
      raise invalid_parameter_value using message='Invalid screen';
    end if;
    target := (scene->>'id')::uuid;
    scene := jsonb_set(scene,'{name}',to_jsonb(screen_name));
    if expected=0 then
      insert into jackpot_studio.screens(casino_id,id,slug,draft)
      values(site,target,coalesce(nullif(trim(both '-' from left(regexp_replace(lower(screen_name),'[^a-z0-9]+','-','g'),64)),''),'screen'),scene)
      on conflict do nothing returning * into screen_row;
    else
      update jackpot_studio.screens s set draft=scene,revision=s.revision+1,updated_at=now()
      where s.casino_id=site and s.id=target and s.revision=expected and not s.archived
      returning * into screen_row;
    end if;
  elsif operation='publish' then
    select * into screen_row from jackpot_studio.screens s
     where s.casino_id=site and s.id=target and s.revision=expected and not s.archived for update;
    if found and screen_row.published_revision is distinct from expected then
      insert into jackpot_studio.releases(casino_id,screen_id,revision,screen)
      values(site,target,expected,screen_row.draft);
      update jackpot_studio.screens s set published_revision=expected,updated_at=now()
      where s.casino_id=site and s.id=target returning * into screen_row;
    end if;
  elsif operation='archive' then
    update jackpot_studio.screens s set archived=true,updated_at=now()
    where s.casino_id=site and s.id=target and s.revision=expected and s.published_revision is null
    returning * into screen_row;
  else
    raise invalid_parameter_value using message='Unknown Jackpot Studio operation';
  end if;
  if screen_row.id is null then
    raise sqlstate '40001' using message='Screen changed or is unavailable. Reload before saving again.';
  end if;
  return jackpot_studio.document(screen_row);
end;
$$;

create function jackpot_studio.player(player uuid, slug text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'release',to_jsonb(r) - 'casino_id' - 'screen_id',
    'feed',jackpot_studio.feed(s.casino_id,r.screen)
  )
  from jackpot_studio.screens s
  join jackpot_studio.releases r on r.casino_id=s.casino_id and r.screen_id=s.id and r.revision=s.published_revision
  where s.player_key=$1 and s.slug=$2;
$$;

create function jackpot_studio.player_seen(ticket uuid, tv_slug text, displayed_revision integer) returns void
language sql volatile security definer set search_path='' as $$
  update jackpot_studio.screens s set last_player_seen=now()
  where s.player_key=ticket and s.slug=tv_slug and s.published_revision=displayed_revision
    and (s.last_player_seen is null or s.last_player_seen < now()-interval '12 seconds');
$$;

revoke all on all functions in schema jackpot_studio from public, anon, authenticated;
grant execute on function jackpot_studio.can_access(uuid,boolean) to authenticated;
grant execute on function jackpot_studio.edit(uuid,text,uuid,integer,jsonb) to authenticated;
grant execute on function jackpot_studio.player(uuid,text) to anon, authenticated;
grant execute on function jackpot_studio.player_seen(uuid,text,integer) to anon, authenticated;

create function public.jp_native_list(site uuid) returns jsonb language sql security invoker set search_path=''
as $$ select jackpot_studio.edit(site,'list'); $$;
create function public.jp_native_feed(site uuid) returns jsonb language sql security invoker set search_path=''
as $$ select jackpot_studio.edit(site,'feed'); $$;
create function public.jp_native_save(site uuid, expected integer, scene jsonb) returns jsonb language sql security invoker set search_path=''
as $$ select jackpot_studio.edit(site,'save',null,expected,scene); $$;
create function public.jp_native_publish(site uuid, screen_id uuid, expected integer) returns jsonb language sql security invoker set search_path=''
as $$ select jackpot_studio.edit(site,'publish',screen_id,expected); $$;
create function public.jp_native_versions(site uuid, screen_id uuid) returns jsonb language sql security invoker set search_path=''
as $$ select jackpot_studio.edit(site,'versions',screen_id); $$;
create function public.jp_native_archive(site uuid, screen_id uuid, expected integer) returns jsonb language sql security invoker set search_path=''
as $$ select jackpot_studio.edit(site,'archive',screen_id,expected); $$;
create function public.jp_native_player(player uuid, slug text) returns jsonb language sql stable security invoker set search_path=''
as $$ select jackpot_studio.player(player,slug); $$;

revoke all on function public.jp_native_list(uuid),public.jp_native_feed(uuid),public.jp_native_save(uuid,integer,jsonb),
  public.jp_native_publish(uuid,uuid,integer),public.jp_native_versions(uuid,uuid),public.jp_native_archive(uuid,uuid,integer)
  from public, anon;
grant execute on function public.jp_native_list(uuid),public.jp_native_feed(uuid),public.jp_native_save(uuid,integer,jsonb),
  public.jp_native_publish(uuid,uuid,integer),public.jp_native_versions(uuid,uuid),public.jp_native_archive(uuid,uuid,integer)
  to authenticated;
revoke all on function public.jp_native_player(uuid,text) from public;
grant execute on function public.jp_native_player(uuid,text) to anon,authenticated;

create function public.jp_native_player_seen(player uuid, slug text, revision integer) returns void
language sql volatile security invoker set search_path=''
as $$ select jackpot_studio.player_seen(player,slug,revision); $$;
revoke all on function public.jp_native_player_seen(uuid,text,integer) from public;
grant execute on function public.jp_native_player_seen(uuid,text,integer) to anon,authenticated;

create function jackpot_studio.merge_records(previous jsonb, next jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(
    case when (old.record->>'updatedAt')::bigint > (incoming.record->>'updatedAt')::bigint
      then old.record || jsonb_build_object('problem','out-of-order')
      else incoming.record || jsonb_build_object(
        'lastGood',coalesce(nullif(incoming.record->'lastGood','null'::jsonb),old.record->'lastGood'),
        'lastNonZero',coalesce(nullif(incoming.record->'lastNonZero','null'::jsonb),old.record->'lastNonZero'))
    end
  ),'[]'::jsonb)
  from jsonb_array_elements(next) incoming(record)
  left join lateral (
    select r as record from jsonb_array_elements(previous) r where r->>'jackpotId'=incoming.record->>'jackpotId' limit 1
  ) old on true;
$$;
revoke all on function jackpot_studio.merge_records(jsonb,jsonb) from public,anon,authenticated;

create function public.jp_native_ingest(site uuid, source_id text, source_namespace text, payload jsonb) returns void
language sql volatile security definer set search_path='' as $$
  insert into jackpot_studio.live_sources(casino_id,id,namespace,snapshot)
  values(site,source_id,source_namespace,payload)
  on conflict (casino_id,id,namespace) do update
  set snapshot=jsonb_set(excluded.snapshot,'{records}',
    jackpot_studio.merge_records(jackpot_studio.live_sources.snapshot->'records',excluded.snapshot->'records')),received_at=now()
  where (excluded.snapshot->>'sequence')::bigint > (jackpot_studio.live_sources.snapshot->>'sequence')::bigint;
$$;
revoke all on function public.jp_native_ingest(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.jp_native_ingest(uuid,text,text,jsonb) to service_role;

create table jackpot_studio.ingest_sources (
  location_code text not null, source_id text not null, namespace text not null,
  casino_id uuid not null references public.casinos(id),
  key_sha256 text not null check (key_sha256 ~ '^[a-f0-9]{64}$'),
  enabled boolean not null default true,
  primary key (location_code, source_id, namespace)
);
alter table jackpot_studio.ingest_sources enable row level security;
revoke all on jackpot_studio.ingest_sources from public, anon, authenticated;

create function public.jp_native_ingest_registered(location text, source text, source_namespace text, digest text, payload jsonb)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare site uuid;
begin
  select r.casino_id into site from jackpot_studio.ingest_sources r
  where r.location_code=location and r.source_id=source and r.namespace=source_namespace
    and r.enabled and r.key_sha256=digest;
  if site is null then return false; end if;
  perform public.jp_native_ingest(site,source,source_namespace,payload);
  return true;
end;
$$;
revoke all on function public.jp_native_ingest_registered(text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.jp_native_ingest_registered(text,text,text,text,jsonb) to service_role;

create policy jackpot_studio_media_insert on storage.objects for insert to authenticated with check (
  bucket_id='jackpot-studio-media'
  and jackpot_studio.can_access(case when (storage.foldername(name))[1] ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    then (storage.foldername(name))[1]::uuid end,true)
);
notify pgrst,'reload schema';