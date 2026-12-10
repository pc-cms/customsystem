
-- Card issue/revoke uses an idempotent command boundary.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false); SET ROLE authenticated;
INSERT INTO test.results VALUES('card_v2',public.cms_staff_card_manage_v2(test.id('aru'),test.id('informalemp'),'issue','SYNTHETIC-V2-CARD','Synthetic enrollment',test.id('card-v2-issue')));
SELECT test.ok(public.cms_staff_card_manage_v2(test.id('aru'),test.id('informalemp'),'issue','SYNTHETIC-V2-CARD','Synthetic enrollment',test.id('card-v2-issue'))=(SELECT v FROM test.results WHERE k='card_v2'),'lost card-management reply replays same card');
SELECT public.cms_staff_card_manage_v2(test.id('aru'),test.id('informalemp'),'revoke',NULL,'Synthetic lost card',test.id('card-v2-revoke'));
SELECT public.cms_staff_card_manage_v2(test.id('aru'),test.id('informalemp'),'revoke',NULL,'Synthetic lost card',test.id('card-v2-revoke'));
SELECT test.reject($q$SELECT public.cms_staff_card_manage(test.id('aru'),test.id('informalemp'),'issue','BAD-LEGACY','Synthetic legacy')$q$,'permission denied','legacy non-idempotent card mutation is closed');
RESET ROLE;
SELECT test.ok((SELECT count(*)=2 FROM people_private.card_events WHERE card_id=(SELECT (v->>'card_id')::uuid FROM test.results WHERE k='card_v2')),'replayed issue and revoke keep exactly one event each');
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,false); SET ROLE authenticated;
SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='short'),'decision_propose','{"outcome":"written_warning","findings":[{"allegation":"Synthetic allegation","finding":"confirmed","reason":"Synthetic corroborated evidence"}],"reasons":"Synthetic human reasons","challenge_route":"Synthetic appeal","challenge_deadline":"Reviewed policy","response_considered":true,"no_inference_from_silence":true}');
RESET ROLE;
CREATE OR REPLACE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT '2027-08-03T09:00:00Z'::timestamptz $$;
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false); SET ROLE authenticated;
INSERT INTO test.results VALUES('shortoutcome',test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='short'),'decision_accept','{"review_note":"Synthetic independent review on later day"}'));
SELECT test.ok((public.cms_case_document_access((SELECT (v->>'document_id')::uuid FROM test.results WHERE k='shortoutcome'),'view')->'payload'->'content'->'hearing_record'->>'minutes')='Synthetic minutes','outcome snapshot includes actual hearing minutes and independent chair');
SELECT test.reject($q$SELECT test.command((SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='short'),'warning_issue','{"issued_on":"2027-08-02","improvement":"Synthetic improvement"}')$q$,'must follow the decision','warning issue cannot predate independent HR acceptance');
RESET ROLE;
