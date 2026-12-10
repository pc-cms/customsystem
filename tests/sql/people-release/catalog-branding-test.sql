-- Synthetic snapshot tests: switching location branding cannot rewrite issued documents.
BEGIN;
RESET ROLE;
DO $test$
DECLARE m uuid:=(SELECT (v->>'matter_id')::uuid FROM test.results WHERE k='open'); prior uuid; d uuid; first_doc uuid;
BEGIN
 SELECT id INTO prior FROM people_private.documents WHERE matter_id=m AND kind='incident_report' ORDER BY version DESC LIMIT 1;
 UPDATE public.casinos SET slug='mwanza',logo_url=NULL WHERE id=test.id('aru');
 d:=people_private.new_document(m,'incident_report','{}',test.id('manager'),prior,'Synthetic branding correction');first_doc:=d;
 PERFORM test.ok((SELECT payload->'branding'->>'logo_url'='/mwanza-premier-logo.png' FROM people_private.documents WHERE id=d),'selected location uses existing CMS Mwanza asset');
 prior:=d; UPDATE public.casinos SET slug='synthetic_new',logo_url=NULL WHERE id=test.id('aru');
 d:=people_private.new_document(m,'incident_report','{}',test.id('manager'),prior,'Synthetic unknown location');
 PERFORM test.ok((SELECT payload->'branding'->>'logo_url' IS NULL FROM people_private.documents WHERE id=d),'unconfigured new location does not borrow Arusha logo');
 prior:=d; UPDATE public.casinos SET slug='mwanza',logo_url='/synthetic-configured-logo.svg' WHERE id=test.id('aru');
 d:=people_private.new_document(m,'incident_report','{}',test.id('manager'),prior,'Synthetic configured logo');
 PERFORM test.ok((SELECT payload->'branding'->>'logo_url'='/synthetic-configured-logo.svg' FROM people_private.documents WHERE id=d),'configured location logo overrides known-asset fallback');
 PERFORM test.ok((SELECT payload->'branding'->>'logo_url'='/mwanza-premier-logo.png' FROM people_private.documents WHERE id=first_doc),'issued branding snapshot is immutable after location configuration changes');
END $test$;
ROLLBACK;
