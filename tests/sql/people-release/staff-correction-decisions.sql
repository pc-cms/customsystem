-- Run only after the people-release fixtures and 0116 on an isolated PostgreSQL.
DO $$ BEGIN IF to_regprocedure('test.id(text)') IS NULL THEN RAISE EXCEPTION 'Synthetic fixtures required'; END IF; END $$;
BEGIN;
UPDATE people_private.flags SET reception_staff=true WHERE casino_id=test.id('other');
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary)
SELECT test.id(a),test.id(site),'Synthetic correction employee','Floor','Staff',0
FROM (VALUES ('newcor-manager','aru'),('newcor-finance','aru'),('newcor-hr','aru'),
             ('newcor-admin','aru'),('newcor-elsewhere','other')) e(a,site);
INSERT INTO people_private.staff_corrections(
 id,casino_id,employee_id,prospective_session_id,changes,reason,source_reference,base_fingerprint,actor_id
)
SELECT test.id(a||'-proposal'),test.id(site),test.id(a),test.id(a||'-session'),
 '[{"operation":"append_manual","event_kind":"start","occurred_at":null}]', 'Synthetic missing mark','Synthetic source','new',test.id(actor)
FROM (VALUES ('newcor-manager','aru','manager'),('newcor-finance','aru','reception'),
             ('newcor-hr','aru','hr'),('newcor-admin','aru','admin'),
             ('newcor-elsewhere','other','foreign')) e(a,site,actor);

INSERT INTO people_private.sessions(id,casino_id,employee_id,state,unplanned_reason)
VALUES(test.id('unrelated-decision-fixture'),test.id('aru'),test.id('employee'),'ended','Synthetic unrelated fixture');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_staff_correction_review(uuid,boolean,boolean,text,uuid)','EXECUTE'),'anonymous callers cannot decide');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,true);
SELECT test.ok((public.cms_staff_correction_context(test.id('aru'),NULL)->>'can_review_own')::boolean,'locally scoped manager can decide their own proposal');
SELECT public.cms_staff_correction_review(test.id('newcor-manager-proposal'),true,true,'Synthetic checked evidence',test.id('newcor-manager-action'));
SELECT test.denied($q$SELECT public.cms_staff_correction_review(test.id('newcor-elsewhere-proposal'),true,true,'Synthetic',gen_random_uuid())$q$,'manager cannot decide in a casino without access');

SELECT set_config('request.jwt.claim.sub',test.id('finance')::text,true);
SELECT test.ok((public.cms_people_capabilities(test.id('aru'))->>'staff_corrections')::boolean
 AND NOT (public.cms_people_capabilities(test.id('aru'))->>'presence')::boolean,'Finance gets decisions only');
SELECT test.ok((public.cms_staff_correction_context(test.id('aru'),NULL)->>'can_review')::boolean
 AND jsonb_array_length(public.cms_staff_correction_context(test.id('aru'),NULL)->'sessions')=0,'Finance receives correction context without the staff desk');
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_correction_context(test.id('aru'),NULL)->'employees') e WHERE e->>'id'=test.id('employee')::text
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_correction_context(test.id('aru'),NULL)->'proposals') p WHERE p->>'employee_id'=e->>'id')),'Finance receives only staff linked to corrections');
SELECT test.denied($q$SELECT public.cms_staff_checkin_desk(test.id('aru'))$q$,'Finance cannot open the operational Check-in desk');
SELECT test.denied($q$SELECT public.cms_staff_correction_context(test.id('aru'),test.id('unrelated-decision-fixture'))$q$,'Finance cannot open a session outside the correction evidence');
SELECT test.denied($q$SELECT public.cms_staff_correction_context(test.id('other'),NULL)$q$,'Finance cannot read corrections from another casino');
SELECT test.denied($q$SELECT public.cms_staff_correction_propose(test.id('aru'),test.id('employee'),NULL,'[]','Reason','Source',gen_random_uuid())$q$,'Finance cannot create corrections');
SELECT public.cms_staff_correction_review(test.id('newcor-finance-proposal'),false,false,'Synthetic rejection',test.id('newcor-finance-action'));
SELECT public.cms_staff_correction_review(test.id('newcor-finance-proposal'),false,false,'Synthetic rejection',test.id('newcor-finance-action'));

SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,true);
SELECT test.denied($q$SELECT public.cms_staff_correction_review(test.id('newcor-hr-proposal'),true,true,'Synthetic',gen_random_uuid())$q$,'Reception cannot decide');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,true);
SELECT test.reject($q$SELECT public.cms_staff_correction_review(test.id('newcor-hr-proposal'),true,false,'Synthetic',gen_random_uuid())$q$,'confirm the actual source','approval still requires confirmation of the source');
SELECT public.cms_staff_correction_review(test.id('newcor-hr-proposal'),true,true,'Synthetic checked evidence',test.id('newcor-hr-action'));

SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,true);
SELECT public.cms_staff_correction_review(test.id('newcor-admin-proposal'),true,true,'Synthetic checked evidence',test.id('newcor-admin-action'));

SELECT set_config('request.jwt.claim.sub',test.id('foreign')::text,true);
SELECT public.cms_staff_correction_review(test.id('newcor-elsewhere-proposal'),true,true,'Synthetic checked evidence',test.id('newcor-elsewhere-action'));
RESET ROLE;
SELECT test.ok((SELECT count(*)=5 FROM people_private.staff_correction_reviews r
 WHERE r.proposal_id IN (
  test.id('newcor-manager-proposal'),test.id('newcor-finance-proposal'),test.id('newcor-hr-proposal'),
  test.id('newcor-admin-proposal'),test.id('newcor-elsewhere-proposal'))),'one audited decision per request across two casinos');
SELECT test.ok(EXISTS(SELECT FROM people_private.staff_correction_reviews r JOIN people_private.staff_corrections p ON p.id=r.proposal_id
 WHERE p.id=test.id('newcor-finance-proposal') AND p.actor_id=test.id('reception') AND r.actor_id=test.id('finance') AND NOT r.approved)
 AND NOT EXISTS(SELECT FROM people_private.sessions WHERE id=test.id('newcor-finance-session')),'rejection preserves proposal author and leaves attendance unchanged');
ROLLBACK;
