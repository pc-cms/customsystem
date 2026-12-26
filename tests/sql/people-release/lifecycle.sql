RESET ROLE;
-- @lifecycle
SET LOCAL ROLE authenticated;
SET LOCAL test.stamp='2026-10-14 12:00+03';
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT test.ok(NOT has_function_privilege('anon','public.cms_observation_submit(uuid,jsonb,uuid)','EXECUTE'),'no anonymous intake');
SELECT test.denied($q$SELECT public.cms_report_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('shortcut'))$q$,'CCTV cannot bypass review');
SELECT test.reject($q$SELECT public.cms_observation_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty","image":"YQ=="}',test.id('bad-photo'))$q$,'Invalid JPEG','reject invalid report photo before review');
SELECT set_config('test.before_count',(SELECT count(*)::text FROM public.incidents),true);
SELECT set_config('test.obs',public.cms_observation_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('ob1'))->>'id',true);
SELECT test.denied($q$SELECT public.cms_observation_decide(test.id('aru'),current_setting('test.obs')::uuid,'incident',test.id('self'))$q$,'self escalation denied');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT test.ok(jsonb_array_length(public.cms_observations(test.id('aru'),true,'2026-10-01','2026-11-01'))=1,'manager sees report');
SELECT public.cms_observation_decide(test.id('aru'),current_setting('test.obs')::uuid,'report_only',test.id('keep'));
SELECT test.ok((SELECT count(*)::text FROM public.incidents)=current_setting('test.before_count'),'report alone creates no incident');
SELECT test.denied($q$SELECT public.cms_observation_decide(test.id('aru'),current_setting('test.obs')::uuid,'incident',test.id('decision2'))$q$,'decision final');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT set_config('test.obs',public.cms_observation_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('ob2'))->>'id',true);
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT set_config('test.convert',public.cms_observation_decide(test.id('aru'),current_setting('test.obs')::uuid,'incident',test.id('promote'))->>'incident',true);
SELECT test.ok(public.cms_observation_decide(test.id('aru'),current_setting('test.obs')::uuid,'incident',test.id('promote'))->>'incident'=current_setting('test.convert'),'promotion replay safe');
SELECT test.ok(test.incident_task('manager',current_setting('test.convert')::uuid)->>'stage'='Manager','promoted report enters Manager inbox');
SELECT public.cms_report_submit(test.id('aru'),(test.payload(10)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('manager-direct'));
SELECT test.ok((SELECT count(*) FROM public.incidents)=current_setting('test.before_count')::int+2,'one promoted and one direct incident');
SELECT public.cms_report_step(test.id('aru'),(test.incident_task('manager',current_setting('test.convert')::uuid)->>'id')::uuid,1,
 'Make Action','{"action":"No Action","reason":"No follow-up"}',test.id('manager-end'));
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT public.cms_report_step(test.id('aru'),(test.incident_task('hr',current_setting('test.convert')::uuid)->>'id')::uuid,2,
 'Review','{"reason":"Confirmed"}',test.id('hr-end'));
SELECT test.ok(t->>'stage'='Closed' AND t->>'outcome'='no_action' AND t->>'matter' IS NULL AND t->>'number' IS NULL
 AND t->>'pending'='false' AND t->>'closedAt' IS NOT NULL,'closed incident without matter or case number')
 FROM test.incident_task('hr',current_setting('test.convert')::uuid) t;
SELECT test.ok(test.incident_task('hr',test.id('late-legacy'))->>'number' LIKE 'CASE-%','legacy numbers retained');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
RESET ROLE;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
SELECT test.id(n),test.id('aru'),n,'Floor','Server',0 FROM unnest(ARRAY['direct1','direct2']) n;
SET LOCAL ROLE authenticated;
SELECT set_config('test.case',public.cms_case_direct(test.id('aru'),test.id('direct1'),test.id('manager2'),test.id('hr'),'Facts',test.id('direct-mgr'))->>'matter_id',true);
SELECT test.ok(public.cms_case_numbers(test.id('aru')) ? current_setting('test.case'),'manager direct case numbered');
SELECT test.ok(public.cms_case_detail_v2(current_setting('test.case')::uuid)->'incidents'='[]'::jsonb,'no invented incident');
SELECT test.denied($q$SELECT public.cms_case_direct(test.id('aru'),test.id('direct1'),test.id('manager2'),test.id('hr'),'Again',test.id('repeat'))$q$,'duplicate open case denied');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT public.cms_case_direct(test.id('aru'),test.id('direct2'),test.id('manager2'),test.id('hr'),'Facts',test.id('direct-hr'));
SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT test.denied($q$SELECT public.cms_observations(test.id('aru'),true,'2026-10-01','2026-11-01')$q$,'foreign reports denied');
SELECT test.denied($q$SELECT public.cms_case_direct(test.id('aru'),test.id('direct1'),test.id('foreign'),test.id('hr'),'Facts',test.id('foreign-create'))$q$,'foreign cases denied');

RESET ROLE;
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
VALUES(test.id('lab501'),test.id('aru'),'Synthetic','Pit','Dealer',0);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,true);
SELECT set_config('test.full',public.cms_observation_submit(test.id('aru'),(test.payload(501)-'code'-'catalog')||'{"manager_label":"Duty"}',test.id('full1'))->>'id',true);
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,true);
SELECT public.cms_observation_decide(test.id('aru'),current_setting('test.full')::uuid,'incident',test.id('full2'));
SELECT public.cms_report_step(test.id('aru'),test.task(501),1,'Make Action','{"action":"Schedule Hearing","reason":"Review"}',test.id('full3'));
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT public.cms_report_step(test.id('aru'),test.task(501),2,'Review','{"reason":"Confirmed"}',test.id('full4'));
SELECT test.ok(test.incident_task('hr',test.report(501))->>'number' LIKE 'CASE-%','Report to Incident to numbered Case');
