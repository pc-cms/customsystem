-- All files, people, signatures and dates below are synthetic fixtures, never real employees.
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT '2027-01-27T09:00:00Z'::timestamptz $$;
INSERT INTO public.employees(id,casino_id,full_name,department,position) VALUES
(test.id('p2employee'),test.id('aru'),'Synthetic Case Employee','Floor','Bartender'),
(test.id('p2employee2'),test.id('aru'),'Synthetic Other Case','Floor','Cashier');
INSERT INTO public.incidents(id,casino_id,incident,employees,points,created_at,incident_date,incident_time) SELECT s."id"::uuid,s."casino_id"::uuid,s."incident"::text,s."employees"::text,s."points"::integer,s."created_at"::timestamp with time zone,CURRENT_DATE,time '09:00' FROM (VALUES
(test.id('p2incident'),test.id('aru'),'Observed synthetic fact','unconfirmed source label',99,people_private.clock_now()),
(test.id('p2incident2'),test.id('aru'),'Related synthetic source','unconfirmed source label',99,people_private.clock_now()),
(test.id('p2incident3'),test.id('aru'),'Other synthetic matter','unconfirmed source label',0,people_private.clock_now())) AS s(id,casino_id,incident,employees,points,created_at);
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
INSERT INTO test.results VALUES('open',public.cms_case_open_v2(test.id('aru'),test.id('p2incident'),test.id('p2employee'),test.id('manager'),test.id('hr'),test.id('p2open')));
INSERT INTO test.results VALUES('linked',public.cms_case_open_v2(test.id('aru'),test.id('p2incident2'),test.id('p2employee'),test.id('manager'),test.id('hr'),test.id('p2link'),(SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open')));
SELECT test.ok((SELECT v->>'matter_id' FROM test.results WHERE k='open')=(SELECT v->>'matter_id' FROM test.results WHERE k='linked'),'related incidents share one canonical matter');
SELECT test.reject($q$SELECT public.cms_case_open(test.id('aru'),test.id('p2incident3'),test.id('p2employee2'),test.id('manager'),test.id('hr'),test.id('oldpath'))$q$,'permission denied','legacy mutation endpoint is closed');
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'begin_review','{"note":"Synthetic review"}');
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'facts_review','{"facts":"Synthetic factual check","allegations":"Alleged synthetic conduct","rule_reference":"Synthetic procedure v1","evidence_review":"Synthetic records only","hearing_required":true}');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'warning_issue','{"issued_on":"2027-01-27","improvement":"Synthetic"}')$q$,'Accepted decision required','warning cannot precede a human accepted decision');
INSERT INTO test.results SELECT 'request',test.command((v->>'matter_id')::uuid,'document_prepare','{"kind":"explanation_request","response_due":"2027-01-29T09:00:00Z","allegations":"Synthetic allegation","evidence_access":"Synthetic private review room","understood_language":"Kiswahili"}') FROM test.results WHERE k='open';
SELECT public.cms_case_document_access((SELECT (v->>'document_id')::uuid FROM test.results WHERE k='request'),'print_requested');
SELECT test.ok((public.cms_case_detail_v2((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'))->'matter'->>'state')='explanation_requested','printing does not serve the explanation request');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'explanation_record','{"kind":"refused","occurred_at":"2027-01-27T09:00:00Z","note":"Synthetic refusal","witness_name":"Synthetic witness"}')$q$,'Actual service','explanation stage needs actual service');
INSERT INTO test.results SELECT 'scan',test.command((v->>'matter_id')::uuid,'file_upload','{"category":"service_scan","filename":"synthetic.pdf","mime":"application/pdf","base64":"JVBERi0xLjcKc3ludGhldGlj"}') FROM test.results WHERE k='open';
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'file_upload','{"category":"service_scan","filename":"bad.html","mime":"application/pdf","base64":"PGh0bWw+"}')$q$,'signature','HTML cannot masquerade as permitted PDF');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'service_record',jsonb_build_object('document_id',(SELECT v->>'document_id' FROM test.results WHERE k='request'),'occurred_at','2027-01-27T09:00:00Z','served_by','Synthetic manager','method','refused','scan_id',(SELECT v->>'file_id' FROM test.results WHERE k='scan')))$q$,'check constraint','refused receipt requires a witness');
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'service_record',
 jsonb_build_object('document_id',(SELECT v->>'document_id' FROM test.results WHERE k='request'),'occurred_at','2027-01-27T09:00:00Z','served_by','Synthetic manager','method','signed','signature_attested',true,'scan_id',(SELECT v->>'file_id' FROM test.results WHERE k='scan')));
SELECT test.ok((public.cms_case_detail_v2((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'))->'matter'->>'state')='awaiting_explanation','service is recorded separately with private evidence');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'explanation_record','{"kind":"no_response","occurred_at":"2027-01-27T09:00:00Z","note":"Synthetic not yet due"}')$q$,'deadline has not elapsed','missing explanation is not inferred before deadline');
INSERT INTO test.results SELECT 'explanation_file',test.command((v->>'matter_id')::uuid,'file_upload','{"category":"explanation_signed","filename":"synthetic-explanation.pdf","mime":"application/pdf","base64":"JVBERi0xLjcKc3ludGhldGlj"}') FROM test.results WHERE k='open';
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'explanation_record',jsonb_build_object('kind','signed','occurred_at','2027-01-27T09:00:00Z','note','Synthetic explanation','file_id',(SELECT v->>'file_id' FROM test.results WHERE k='explanation_file'),'employee_signature_attested',true,'manager_receipt_only',false))$q$,'check constraint','manager must acknowledge receipt only');
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'explanation_record',
 jsonb_build_object('kind','signed','occurred_at','2027-01-27T09:00:00Z','note','Synthetic explanation','file_id',(SELECT v->>'file_id' FROM test.results WHERE k='explanation_file'),'employee_signature_attested',true,'manager_receipt_only',true));
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'hearing_schedule',jsonb_build_object('hearing_at','2027-01-30T09:00:00Z','place','Synthetic room','chair_id',test.id('manager'),'independence_declared',true,'representative_kind','declined','understood_language','Kiswahili'))$q$,'Independent','assigned investigator cannot be independent chair');
INSERT INTO test.results SELECT 'hearing',test.command((v->>'matter_id')::uuid,'hearing_schedule',
 jsonb_build_object('hearing_at','2027-01-30T09:00:00Z','place','Synthetic room','chair_id',test.id('manager2'),'independence_declared',true,'representative_kind','fellow_employee','representative_name','Synthetic colleague','understood_language','Kiswahili')) FROM test.results WHERE k='open';
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'service_record',
 jsonb_build_object('document_id',(SELECT v->>'document_id' FROM test.results WHERE k='hearing'),'occurred_at','2027-01-27T09:00:00Z','served_by','Synthetic manager','method','refused','witness_name','Synthetic witness','scan_id',(SELECT v->>'file_id' FROM test.results WHERE k='scan')));
INSERT INTO test.results SELECT 'minutes_file',test.command((v->>'matter_id')::uuid,'file_upload','{"category":"hearing_record","filename":"synthetic-minutes.pdf","mime":"application/pdf","base64":"JVBERi0xLjcKc3ludGhldGlj"}') FROM test.results WHERE k='open';
RESET ROLE;
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT '2027-01-30T09:00:00Z'::timestamptz $$;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'hearing_hold',jsonb_build_object('occurred_at','2027-01-30T09:00:00Z','minutes','Synthetic minutes','employee_response','Synthetic response considered','representative_record','Synthetic colleague present','file_id',(SELECT v->>'file_id' FROM test.results WHERE k='minutes_file')))$q$,'Independent chair','investigator cannot record hearing as chair');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,false);
SET ROLE authenticated;
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'hearing_hold',
 jsonb_build_object('occurred_at','2027-01-30T09:00:00Z','minutes','Synthetic minutes','employee_response','Synthetic response considered','representative_record','Synthetic colleague present','file_id',(SELECT v->>'file_id' FROM test.results WHERE k='minutes_file')));
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'decision_propose',
 '{"outcome":"final_warning","findings":[{"allegation":"Synthetic conduct","finding":"confirmed","reason":"Synthetic corroboration, not silence"}],"reasons":"Synthetic human reasons","challenge_route":"Synthetic higher manager","challenge_deadline":"Policy: five working days","response_considered":true,"no_inference_from_silence":true}');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'decision_accept','{"review_note":"Self review"}')$q$,'Different assigned HR','decision-maker cannot accept own proposal');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
INSERT INTO test.results SELECT 'accepted',test.command((v->>'matter_id')::uuid,'decision_accept','{"review_note":"Synthetic independent HR review"}') FROM test.results WHERE k='open';
SELECT public.cms_people_policy_review(test.id('aru'),6,6,48,730,'Schedule Guideline 9(2), High Court cited source','Synthetic policy review; six individual calendar months',test.id('policy1'));
SELECT test.ok((public.cms_people_policy_get(test.id('aru'))->>'written_months')::integer=6,'reviewed policy records individual six-month period');
RESET ROLE;
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT '2027-01-31T09:00:00Z'::timestamptz $$;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SET ROLE authenticated;
INSERT INTO test.results SELECT 'warning',test.command((v->>'matter_id')::uuid,'warning_issue','{"issued_on":"2027-01-31","improvement":"Synthetic specified improvement"}') FROM test.results WHERE k='open';
SELECT test.ok((SELECT v->>'expires_on'='2027-07-31' FROM test.results WHERE k='warning'),'final warning expires six calendar months after its own issue date');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'close','{"note":"Not served"}')$q$,'actual service','decision cannot close merely because it was printed or accepted');
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'service_record',
 jsonb_build_object('document_id',(SELECT v->>'document_id' FROM test.results WHERE k='accepted'),'occurred_at','2027-01-31T09:00:00Z','served_by','Synthetic manager','method','signed','signature_attested',true,'scan_id',(SELECT v->>'file_id' FROM test.results WHERE k='scan')));
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'close','{"note":"Warning not served"}')$q$,'actually served','chosen warning needs its separate service record');
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'service_record',
 jsonb_build_object('document_id',(SELECT v->>'document_id' FROM test.results WHERE k='warning'),'occurred_at','2027-01-31T09:00:00Z','served_by','Synthetic manager','method','refused','witness_name','Synthetic witness','scan_id',(SELECT v->>'file_id' FROM test.results WHERE k='scan')));
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'close','{"note":"Synthetic closure after separate actual services"}');
SELECT test.ok((public.cms_case_detail_v2((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'))->'matter'->>'state')='closed','full hearing/outcome/warning workflow closes only after service');
SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='scan'),test.id('download1'));
SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='scan'),test.id('download1'));
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM people_private.file_access WHERE request_id=test.id('download1')),'private download access audited idempotently');
SELECT test.ok((SELECT count(*)=2 FROM people_private.cases WHERE matter_id=(SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open')),'one process retains both original incident links');
SELECT test.reject($q$UPDATE people_private.documents SET payload='{}'$q$,'Append-only','issued document payload cannot be overwritten');
SELECT test.reject($q$DELETE FROM people_private.files$q$,'Append-only','private evidence cannot be silently deleted');
SELECT test.reject($q$UPDATE people_private.services SET occurred_at=clock_timestamp()$q$,'Append-only','actual service facts cannot be overwritten');
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SET ROLE authenticated;
SELECT test.reject($q$SELECT public.cms_case_file_download((SELECT (v->>'file_id')::uuid FROM test.results WHERE k='scan'),test.id('unauth-download'))$q$,'unavailable','Reception cannot retrieve disciplinary attachment bytes');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SET ROLE authenticated;
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'),'reopen','{"reason":"Synthetic correction"}')$q$,'withdraw','reopening preserves warning history and requires explicit withdrawal first');
-- The immutable warning remains; workflow is later tested for referral across all linked sources.
RESET ROLE;
SELECT 'PHASE2 CORE CHECKS PASSED';
