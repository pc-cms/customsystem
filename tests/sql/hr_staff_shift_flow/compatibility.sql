-- Synthetic release-consumer regression using both real RPCs.
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
VALUES(test.id('flow-compat'),test.id('flow-aru'),'Synthetic compatibility','Office','IT',0);
INSERT INTO people_private.hr_numbers(casino_id,employee_id,employee_no,assigned_by)
VALUES(test.id('flow-aru'),test.id('flow-compat'),'COMPAT',test.id('flow-manager'));
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
SELECT test.id('compat-'||d::text),test.id('flow-aru'),test.id('flow-compat'),d,'D',test.id('flow-manager')
FROM unnest(ARRAY['2026-12-24'::date,'2026-12-25'::date,'2026-12-26'::date])d;
SELECT test.ok(test.flow('101','COMPAT','2026-12-24T09:00:00+03:00','start')='accepted','compat old real start');
SELECT test.ok(test.flow('102','COMPAT','2026-12-25T09:00:00+03:00','start')='accepted','compat new real start');
SELECT test.ok(test.flow('103','COMPAT','2026-12-25T18:00:00+03:00','end')='accepted','compat new real checkout');
SELECT test.ok(test.flow('104','COMPAT','2026-12-26T09:00:00+03:00','start')='accepted','compat third real start');
SELECT test.ok(test.flow('105','COMPAT','2026-12-26T12:00:00+03:00','end')='accepted','compat third real checkout');
SELECT set_config('request.jwt.claim.sub',test.id('flow-manager')::text,false);
INSERT INTO public.role_module_defaults(role,module_key,can_view,can_write,day_horizon)
VALUES('manager','staff_master',true,true,'all'),('manager','staff_presence',true,true,'all'),('manager','disciplinary_cases',true,true,'all')
ON CONFLICT(role,module_key) DO UPDATE SET can_view=true,can_write=true,day_horizon='all';

UPDATE people_private.flags SET disciplinary_cases=true WHERE casino_id=test.id('flow-aru');
INSERT INTO people_private.cctv_sites(casino_id,enabled) VALUES(test.id('flow-aru'),true);
CREATE TABLE IF NOT EXISTS public.gaming_tables(name text,casino_id uuid,is_archived boolean);
CREATE FUNCTION test.compat_present(at_local timestamp) RETURNS boolean LANGUAGE sql AS $$
 SELECT (person->>'present')::boolean
 FROM jsonb_array_elements(public.cms_cctv_options(test.id('flow-aru'),at_local)->'staff') person
 WHERE person->>'id'=test.id('flow-compat')::text
$$;
SELECT test.ok(test.compat_present('2026-12-24 12:00') IS TRUE,'historical start remains visible');
SELECT test.ok(test.compat_present('2026-12-25 09:00') IS TRUE,'new shift present at handover');
SELECT test.ok(test.compat_present('2026-12-25 18:00') IS FALSE,'no stale presence at checkout');
SELECT test.ok(test.compat_present('2026-12-26 11:00') IS TRUE,'third shift visible');
SELECT test.ok(test.compat_present('2026-12-26 12:00') IS FALSE,'no stale presence after third shift');

-- Exercise the granted RPC paths under a synthetic signed-in role.
SET ROLE authenticated;
SELECT test.ok(test.compat_present('2026-12-25 17:59') IS TRUE,'manager sees the active shift');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('flow-aru'),'2026-12-01')) x
 WHERE x->>'employee_id'=test.id('flow-night')::text AND x->>'status'='closed' AND (x->>'seconds')::numeric=28800),'overnight shift stays intact');
SELECT set_config('request.jwt.claim.sub',test.id('flow-foreign')::text,false);
SELECT test.denied($q$SELECT test.compat_present('2026-12-25 17:59')$q$,'foreign manager cannot inspect CCTV');
SELECT test.denied($q$SELECT public.cms_staff_actual_month(test.id('flow-aru'),'2026-12-01')$q$,'foreign manager cannot inspect hours');
SELECT set_config('request.jwt.claim.sub',test.id('flow-reception')::text,false);
SELECT test.denied($q$SELECT test.compat_present('2026-12-25 17:59')$q$,'reception cannot inspect CCTV');
SELECT test.denied($q$SELECT public.cms_staff_actual_month(test.id('flow-aru'),'2026-12-01')$q$,'reception cannot inspect monthly hours');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('flow-manager')::text,false);
