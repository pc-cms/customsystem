SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.ok((public.cms_people_capabilities(test.id('aru'))->>'staff_actual')::boolean=false,'pilot default off, even after repeated installation');
SELECT test.ok(public.cms_staff_checkin_desk(test.id('aru'))->>'desk_version'='2','old desk available with 0073');
SELECT test.denied($q$SELECT public.cms_staff_actual_month(test.id('aru'),'2026-12-01')$q$,'site closed before activation');
SELECT test.denied($q$SELECT public.cms_staff_actual_desk(test.id('aru'))$q$,'new desk gated');
SELECT test.denied($q$SELECT * FROM people_private.staff_actual_sites$q$,'no client access to rollout flags');
RESET ROLE;
INSERT INTO people_private.staff_actual_sites(casino_id,enabled) VALUES(test.id('aru'),true)
 ON CONFLICT(casino_id) DO UPDATE SET enabled=true;
SET ROLE authenticated;
SELECT test.ok((public.cms_people_capabilities(test.id('aru'))->>'staff_actual')::boolean,'pilot enabled');
SELECT test.ok(public.cms_staff_actual_desk(test.id('aru'))->>'desk_version'='2','new desk reachable in pilot');
SELECT test.denied($q$SELECT public.cms_staff_actual_desk(test.id('other'))$q$,'another site cannot use pilot desk');
SELECT test.denied($q$SELECT public.cms_staff_actual_month(test.id('other'),'2026-12-01')$q$,'another location cannot see monthly facts');
RESET ROLE;
