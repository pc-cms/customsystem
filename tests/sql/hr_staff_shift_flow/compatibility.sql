-- Release-consumer regression; synthetic facts only. Expected RED while external
-- actual-month/CCTV contracts do not understand administrative handover.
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
