-- City recruitment only. No mailbox credentials in cron, no changes to existing applicants.
CREATE TABLE people_private.recruit_tick (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 challenge bytea, issued timestamptz, claimed timestamptz
);
--> statement-breakpoint
ALTER TABLE people_private.recruit_tick ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.recruit_tick FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION people_private.send_recruit_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE t text:=gen_random_uuid()::text;
BEGIN
 INSERT INTO people_private.recruit_tick(singleton,challenge,issued) VALUES(true,sha256(convert_to(t,'UTF8')),clock_timestamp())
 ON CONFLICT(singleton) DO UPDATE SET challenge=excluded.challenge,issued=excluded.issued
 WHERE people_private.recruit_tick.issued<now()-interval '3 minutes';
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM net.http_post(
   url:='https://rpehngjvwcnipvkouluu.supabase.co/functions/v1/recruitment/poll',
   headers:=jsonb_build_object('Content-Type','application/json','X-Recruit-Tick',t),
   body:='{}'::jsonb,timeout_milliseconds:=120000);
END $f$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.send_recruit_tick() FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION public.cms_recruit_tick(token text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF token IS NULL THEN
   RETURN EXISTS(SELECT FROM people_private.recruit_tick WHERE claimed>now()-interval '12 minutes');
 END IF;
 IF length(token)<>36 THEN RETURN false; END IF;
 UPDATE people_private.recruit_tick SET challenge=NULL,claimed=clock_timestamp()
 WHERE challenge=sha256(convert_to(token,'UTF8')) AND issued>now()-interval '90 seconds';
 RETURN FOUND;
END $f$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_recruit_tick(text) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_recruit_tick(text) TO service_role;
--> statement-breakpoint
-- Only install the timer on the cloud project that already schedules its other functions here.
DO $install$
BEGIN
 IF to_regclass('cron.job') IS NOT NULL THEN
   IF EXISTS (SELECT FROM cron.job WHERE command LIKE '%https://rpehngjvwcnipvkouluu.supabase.co/%')
   AND NOT EXISTS(SELECT FROM cron.job WHERE jobname='city-recruitment-poll') THEN
     PERFORM cron.schedule('city-recruitment-poll','*/5 * * * *','select people_private.send_recruit_tick()');
     PERFORM people_private.send_recruit_tick();
   END IF;
 END IF;
END $install$;
