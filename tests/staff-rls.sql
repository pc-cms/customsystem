-- Disposable test harness only. Never run this file on a live database.
DO $$ BEGIN
 IF to_regprocedure('test.id(text)') IS NULL OR to_regprocedure('test.ok(boolean,text)') IS NULL
 THEN RAISE EXCEPTION 'Missing disposable people test fixture'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT test.ok(EXISTS(SELECT FROM public.employees WHERE casino_id=test.id('aru')),'local staff visible');
SELECT test.ok(NOT EXISTS(SELECT FROM public.employees WHERE casino_id<>test.id('aru')),'other staff hidden');
SELECT test.denied($$UPDATE public.employees SET casino_id=test.id('other') WHERE id=test.id('employee')$$,'no direct reassignment');
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,false);
SELECT test.ok(NOT EXISTS(SELECT FROM public.employees WHERE casino_id=test.id('aru')),'no reverse visibility');
SELECT test.ok(EXISTS(SELECT FROM public.employees WHERE id=test.id('foreign_employee')),'foreign local list');
RESET ROLE;

INSERT INTO public.user_casino_access(user_id,casino_id,granted_by) VALUES(test.id('manager'),test.id('other'),test.id('admin')) ON CONFLICT DO NOTHING;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT test.ok(EXISTS(SELECT FROM public.employees WHERE id=test.id('foreign_employee')),'explicit additional staff grant preserved');
SELECT test.denied($$SELECT public.cms_recruit_inbox(test.id('other'),'Status')$$,'extra grant cannot manage other inbox');
RESET ROLE;
