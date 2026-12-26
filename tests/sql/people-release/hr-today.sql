RESET ROLE;
DO $$ BEGIN IF to_regprocedure('test.task(integer)') IS NULL THEN RAISE EXCEPTION 'Lab only'; END IF; END $$;
-- @notes
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.employees TO authenticated;
CREATE POLICY lab_read ON public.employees FOR SELECT TO authenticated USING(true);
-- @today
SELECT test.ok(NOT has_function_privilege('anon','public.cms_hr_today(uuid)','EXECUTE'),'anonymous denied');
UPDATE people_private.flags SET reception_staff=true WHERE casino_id=test.id('aru');
INSERT INTO public.shift_codes(casino_id,department,code,start_time,end_time) VALUES
(test.id('aru'),'pit','D841','07:00','19:00'),(test.id('aru'),'pit','N841','19:00','08:00');
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) VALUES
(test.id('d841'),test.id('aru'),test.id('lab10'),'2026-10-14','D841',test.id('hr')),
(test.id('n841'),test.id('aru'),test.id('lab10'),'2026-10-13','N841',test.id('hr'));
INSERT INTO people_private.sessions(id,casino_id,employee_id,plan_snapshot,state,opened_at,last_event_at)
VALUES(test.id('overnight841'),test.id('aru'),test.id('lab10'),jsonb_build_object('plan_key','staff:'||test.id('n841')),'inside','2026-10-13 19:01+03','2026-10-13 19:01+03');
INSERT INTO people_private.staff_projections(session_id,state,effective_opened_at,last_recorded_at,has_unknown_times,event_count)
VALUES(test.id('overnight841'),'inside','2026-10-13 19:01+03','2026-10-13 19:01+03',false,1);
SET LOCAL ROLE authenticated;
SET LOCAL test.stamp='2026-10-14 06:59+03';
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT test.ok(public.cms_hr_today(test.id('aru'))->>'day'='2026-10-13','previous business day');
SET LOCAL test.stamp='2026-10-14 07:00+03';
SELECT test.ok(public.cms_hr_today(test.id('aru'))->>'day'='2026-10-14','new business day');
SELECT test.ok((SELECT count(*) FILTER(WHERE r->>'status'='In' AND r->>'shift'='Night')=1
 AND count(*) FILTER(WHERE r->>'status'='No check-in' AND r->>'shift'='Day')=1
 FROM jsonb_array_elements(public.cms_hr_today(test.id('aru'))->'rows') r WHERE r->>'name'='Synthetic employee'),'night session cannot cover the following shift');
SELECT test.denied($q$SELECT public.cms_hr_today(test.id('dod'))$q$,'manager cannot read another site');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.ok(public.cms_hr_today(test.id('aru')) ? 'contracts','HR sees contract count');
SELECT test.denied($q$SELECT public.cms_observation_submit(test.id('aru'),'{}',test.id('hr-intake'))$q$,'HR cannot submit CCTV report');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.denied($q$SELECT public.cms_hr_today(test.id('aru'))$q$,'missing employee module');
RESET ROLE;
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid)
RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
LANGUAGE sql AS $$ SELECT k,true,false,'all'::public.day_horizon FROM unnest(ARRAY['employee_playlist','incidents']) k $$;
SET LOCAL ROLE authenticated;
SELECT test.ok(NOT EXISTS(SELECT basic_salary FROM public.employees WHERE casino_id=test.id('aru')),'raw salary denied');
SELECT test.ok(jsonb_array_length(public.cms_hr_cctv_directory(test.id('aru')))>0 AND NOT EXISTS(
 SELECT FROM jsonb_array_elements(public.cms_hr_cctv_directory(test.id('aru'))) e
 WHERE e-ARRAY['id','name','department','position','photo']<>'{}'::jsonb),'limited directory');
SELECT test.denied($q$SELECT public.cms_hr_cctv_directory(test.id('dod'))$q$,'directory site isolation');
SELECT test.ok(NOT public.cms_hr_today(test.id('aru')) ?| ARRAY['corrections','contracts','salary'],'CCTV operational fields only');
SELECT test.denied($q$SELECT public.cms_hr_today(test.id('dod'))$q$,'CCTV cross site denied');
SELECT test.denied($q$SELECT public.cms_staff_board(test.id('aru'))$q$,'CCTV cannot access private staff desk');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.denied($q$SELECT public.cms_hr_today(test.id('aru'))$q$,'reception excluded');
RESET ROLE;
-- @rollback
SELECT test.ok(to_regprocedure('public.cms_hr_today(uuid)') IS NULL,'remove projection');
