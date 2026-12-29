-- Append to Incidents integration fixture after removing both general assignments.
reset role;
insert into people_private.retained_hr_sites(user_id,casino_id)
 values(test.id('foreign_hr'),test.id('aru'));
set local role authenticated;
select set_config('request.jwt.claim.sub',test.id('foreign_hr')::text,true);
select test.ok(jsonb_array_length(public.cms_observations(test.id('aru'),false,'2026-10-12','2026-10-13'))>0,
 'retained HR can read report progress');
select test.ok(not exists(select from jsonb_array_elements(public.cms_observations(test.id('aru'),false,'2026-10-12','2026-10-13')) i
 where (i->>'canDecide')::boolean or (i->>'photo')::boolean), 'retained HR cannot decide or view Manager evidence');
select test.denied($q$select public.cms_observation_decide(test.id('aru'),current_setting('test.full')::uuid,'incident',test.id('hr-action'))$q$,
 'retained HR cannot promote a report');
reset role;
select test.ok(not people_private.report_allowed(test.id('aru'),test.id('foreign_hr'),'manager'),'foreign Manager stage denied');
select test.ok(people_private.report_allowed(test.id('aru'),test.id('foreign_hr'),'hr'),'foreign HR stage retained');
select test.ok(not people_private.hr_site(test.id('foreign'),test.id('aru')),'no extra membership for another manager');
