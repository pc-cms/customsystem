alter table jackpot_studio.screens add column tv_name text;

create table jackpot_studio.tv_names (
  casino_id uuid not null,
  name text not null,
  screen_id uuid not null,
  primary key (casino_id, name),
  foreign key (casino_id, screen_id) references jackpot_studio.screens(casino_id, id)
);
alter table jackpot_studio.tv_names enable row level security;
revoke all on jackpot_studio.tv_names from public, anon, authenticated;
--> statement-breakpoint

create function jackpot_studio.reserve_tv_name(site uuid, screen uuid, title text) returns text
language plpgsql volatile set search_path='' as $$
declare
  base_name text;
  candidate text;
  sequence_number integer := 1;
  suffix text;
begin
  base_name := coalesce(nullif(trim(both '-' from left(
    regexp_replace(lower(title), '[^[:alnum:]]+', '-', 'g'), 56)), ''), 'screen');
  -- Keep names out of the existing 22-character ticket space.
  if length(base_name) = 22 then base_name := base_name || '-tv'; end if;
  loop
    suffix := case when sequence_number = 1 then '' else '-' || sequence_number end;
    candidate := trim(trailing '-' from left(base_name, 64-length(suffix))) || suffix;
    if candidate ~ '^[a-z0-9-]{22}$' then candidate := candidate || '-tv'; end if;
    insert into jackpot_studio.tv_names(casino_id, name, screen_id)
    values(site, candidate, screen)
    on conflict (casino_id, name) do nothing;
    if exists (
      select 1 from jackpot_studio.tv_names n
      where n.casino_id=site and n.name=candidate and n.screen_id=screen
    ) then return candidate; end if;
    sequence_number := sequence_number + 1;
  end loop;
end;
$$;
--> statement-breakpoint

create function jackpot_studio.assign_tv_name() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.published_revision is distinct from old.published_revision and new.published_revision is not null then
    new.tv_name := jackpot_studio.reserve_tv_name(new.casino_id, new.id, new.draft->>'name');
  end if;
  return new;
end;
$$;
create trigger assign_tv_name before update of published_revision on jackpot_studio.screens
for each row execute function jackpot_studio.assign_tv_name();

do $backfill$
declare entry record;
begin
  for entry in
    select s.casino_id, s.id, r.screen->>'name' as title
    from jackpot_studio.screens s
    join jackpot_studio.releases r on r.casino_id=s.casino_id and r.screen_id=s.id
      and r.revision=s.published_revision
    order by r.published_at, s.id
  loop
    update jackpot_studio.screens
    set tv_name=jackpot_studio.reserve_tv_name(entry.casino_id, entry.id, entry.title)
    where casino_id=entry.casino_id and id=entry.id;
  end loop;
end
$backfill$;
--> statement-breakpoint

create function jackpot_studio.named_player_key(casino text, name text) returns uuid
language sql stable set search_path='' as $$
  select s.player_key
  from public.casinos c
  join jackpot_studio.tv_names n on n.casino_id=c.id
  join jackpot_studio.screens s on s.casino_id=n.casino_id and s.id=n.screen_id
  where c.slug=$1 and n.name=$2 and not s.archived and s.published_revision is not null;
$$;

create function public.jp_native_named_player(casino text, name text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jackpot_studio.player(jackpot_studio.named_player_key(casino,name),null);
$$;

create function public.jp_native_named_player_seen(casino text, name text, revision integer) returns void
language sql volatile security definer set search_path='' as $$
  select jackpot_studio.player_seen(jackpot_studio.named_player_key(casino,name),null,revision);
$$;

revoke all on function jackpot_studio.reserve_tv_name(uuid,uuid,text),
  jackpot_studio.assign_tv_name(), jackpot_studio.named_player_key(text,text)
  from public, anon, authenticated;
revoke all on function public.jp_native_named_player(text,text), public.jp_native_named_player_seen(text,text,integer)
  from public, anon, authenticated;
grant execute on function public.jp_native_named_player(text,text), public.jp_native_named_player_seen(text,text,integer)
  to anon, authenticated;
notify pgrst,'reload schema';
