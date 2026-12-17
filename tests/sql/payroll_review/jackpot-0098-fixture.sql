-- Minimal independent module dependencies for main's0099; synthetic, no screen data.
CREATE SCHEMA jackpot_studio;
CREATE TABLE jackpot_studio.screens(id uuid,casino_id uuid,player_key uuid,slug text,archived boolean,published_revision integer,last_player_seen timestamptz,updated_at timestamptz);
CREATE TABLE jackpot_studio.releases(casino_id uuid,screen_id uuid,revision integer,screen jsonb);
CREATE FUNCTION jackpot_studio.feed(uuid,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION jackpot_studio.can_access(uuid,boolean) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION jackpot_studio.document(jackpot_studio.screens) RETURNS jsonb LANGUAGE sql AS $$ SELECT to_jsonb($1) $$;
