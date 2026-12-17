-- Short links retain the UUID capability. Existing links still check their slug.
create or replace function jackpot_studio.player(player uuid, slug text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'release',to_jsonb(r) - 'casino_id' - 'screen_id',
    'feed',jackpot_studio.feed(s.casino_id,r.screen)
  )
  from jackpot_studio.screens s
  join jackpot_studio.releases r on r.casino_id=s.casino_id and r.screen_id=s.id and r.revision=s.published_revision
  where s.player_key=$1 and ($2 is null or s.slug=$2) and not s.archived;
$$;
--> statement-breakpoint

create or replace function jackpot_studio.player_seen(ticket uuid, tv_slug text, displayed_revision integer) returns void
language sql volatile security definer set search_path='' as $$
  update jackpot_studio.screens s set last_player_seen=now()
  where s.player_key=ticket and (tv_slug is null or s.slug=tv_slug)
    and not s.archived and s.published_revision=displayed_revision
    and (s.last_player_seen is null or s.last_player_seen<now()-interval '12 seconds');
$$;
--> statement-breakpoint

create function jackpot_studio.archived_screens(site uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not jackpot_studio.can_access(site,true) then
    raise insufficient_privilege using message='Jackpot Studio access denied';
  end if;
  return coalesce((
    select jsonb_agg(jackpot_studio.document(s) order by s.updated_at desc)
    from jackpot_studio.screens s where s.casino_id=site and s.archived
  ),'[]'::jsonb);
end;
$$;
--> statement-breakpoint

create function jackpot_studio.set_screen_archived(
  site uuid,target uuid,expected_updated_at timestamptz,target_archived boolean
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare entry jackpot_studio.screens;
begin
  if not jackpot_studio.can_access(site,true) then
    raise insufficient_privilege using message='Jackpot Studio access denied';
  end if;
  if target_archived is null then
    raise invalid_parameter_value using message='Choose whether to delete or restore the screen.';
  end if;
  update jackpot_studio.screens s
    set archived=target_archived,updated_at=clock_timestamp(),last_player_seen=null
    where s.casino_id=site and s.id=target and s.updated_at=expected_updated_at
      and s.archived is distinct from target_archived
    returning * into entry;
  if not found then
    raise sqlstate '40001' using message='Screen changed or is unavailable. Reload the catalogue and try again.';
  end if;
  return jackpot_studio.document(entry);
end;
$$;
--> statement-breakpoint

revoke all on function jackpot_studio.archived_screens(uuid),
  jackpot_studio.set_screen_archived(uuid,uuid,timestamptz,boolean) from public,anon,authenticated;
grant execute on function jackpot_studio.archived_screens(uuid),
  jackpot_studio.set_screen_archived(uuid,uuid,timestamptz,boolean) to authenticated;
--> statement-breakpoint

create function public.jp_native_archived(site uuid) returns jsonb
language sql stable security invoker set search_path=''
as $$ select jackpot_studio.archived_screens(site); $$;
create function public.jp_native_set_archived(site uuid,screen_id uuid,expected_updated_at timestamptz,target_archived boolean)
returns jsonb language sql volatile security invoker set search_path=''
as $$ select jackpot_studio.set_screen_archived(site,screen_id,expected_updated_at,target_archived); $$;
--> statement-breakpoint

revoke all on function public.jp_native_archived(uuid),
  public.jp_native_set_archived(uuid,uuid,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.jp_native_archived(uuid),
  public.jp_native_set_archived(uuid,uuid,timestamptz,boolean) to authenticated;
notify pgrst,'reload schema';
