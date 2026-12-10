CREATE FUNCTION people_private.clock_now() RETURNS timestamptz LANGUAGE sql VOLATILE SET search_path=pg_catalog,pg_temp AS $$ SELECT clock_timestamp() $$;
CREATE TABLE people_private.operations(
 actor_id uuid NOT NULL REFERENCES auth.users(id),request_id uuid NOT NULL,fingerprint text NOT NULL,
 result jsonb,recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),PRIMARY KEY(actor_id,request_id));
CREATE TABLE people_private.matters(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL REFERENCES public.casinos(id),
 employee_id uuid NOT NULL REFERENCES public.employees(id),manager_id uuid NOT NULL REFERENCES auth.users(id),
 hr_id uuid NOT NULL REFERENCES auth.users(id),subject_snapshot jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN('queued','fact_review','explanation_requested','awaiting_explanation','explanation_received','refusal_recorded','no_response_recorded','hearing_scheduled','hearing_held','decision_review','decided','decision_served','closed','cancelled')),
 version integer NOT NULL DEFAULT 1,hearing_required boolean NOT NULL DEFAULT false,
 response_due timestamptz,action_due_at timestamptz,current_hearing_id uuid,proposed_decision_id uuid,accepted_decision_id uuid,
 reopened_at timestamptz,closed_at timestamptz,created_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 created_by uuid NOT NULL REFERENCES auth.users(id),unrelated_rationale text);
ALTER TABLE people_private.cases ADD COLUMN matter_id uuid REFERENCES people_private.matters(id);
-- Preserve legacy cases and their original source; no inferred misconduct or service.
INSERT INTO people_private.matters(id,casino_id,employee_id,manager_id,hr_id,subject_snapshot,state,created_at,created_by)
SELECT c.id,c.casino_id,c.employee_id,c.manager_id,c.hr_id,
 jsonb_build_object('employee_id',e.id,'full_name',e.full_name,'department',e.department,'position',e.position),
 CASE WHEN c.state='queued' THEN 'queued' ELSE 'fact_review' END,c.created_at,c.created_by
FROM people_private.cases c JOIN public.employees e ON e.id=c.employee_id;
UPDATE people_private.cases SET matter_id=id;
ALTER TABLE people_private.cases ALTER COLUMN matter_id SET NOT NULL;
CREATE TABLE people_private.workflow_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 kind text NOT NULL,actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 data jsonb NOT NULL,after_projection jsonb NOT NULL,version integer NOT NULL,request_id uuid,
 UNIQUE(matter_id,version));
INSERT INTO people_private.workflow_events(matter_id,kind,actor_id,recorded_at,data,after_projection,version)
SELECT id,'legacy_imported',created_by,created_at,'{}'::jsonb,to_jsonb(m),version FROM people_private.matters m;
CREATE TABLE people_private.matter_referrals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 forum text NOT NULL CHECK(forum IN('CMA','Court')),reference text NOT NULL CHECK(length(trim(reference))>0),
 referred_at timestamptz NOT NULL,actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
INSERT INTO people_private.matter_referrals(matter_id,forum,reference,referred_at,actor_id,recorded_at)
SELECT c.matter_id,'CMA',r.reference,r.recorded_at,r.recorded_by,r.recorded_at
FROM people_private.external_referrals r JOIN people_private.cases c ON c.casino_id=r.casino_id AND c.incident_id=r.incident_id AND c.employee_id=r.employee_id;
CREATE TABLE people_private.files(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 category text NOT NULL CHECK(category IN('incident_evidence','service_scan','explanation_signed','hearing_record','consent')),
 filename text NOT NULL,mime text NOT NULL CHECK(mime IN('application/pdf','image/jpeg','image/png')),
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 5242880),sha256 text NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.documents(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 kind text NOT NULL CHECK(kind IN('incident_report','explanation_request','employee_explanation','hearing_notice','hearing_record_outcome','written_warning','final_warning')),
 version integer NOT NULL,payload jsonb NOT NULL,sha256 text NOT NULL,issued_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 actor_id uuid NOT NULL REFERENCES auth.users(id),supersedes_id uuid REFERENCES people_private.documents(id),correction_reason text,
 UNIQUE(matter_id,kind,version),CHECK(supersedes_id IS NULL OR coalesce(length(trim(correction_reason)),0)>0));
CREATE TABLE people_private.document_access(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),document_id uuid NOT NULL REFERENCES people_private.documents(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),kind text NOT NULL CHECK(kind IN('view','print_requested','download_response_prepared')),
 recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.file_access(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),file_id uuid NOT NULL REFERENCES people_private.files(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),kind text NOT NULL DEFAULT 'download_response_prepared',
 request_id uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.services(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),document_id uuid NOT NULL REFERENCES people_private.documents(id),
 occurred_at timestamptz NOT NULL,served_by text NOT NULL CHECK(length(trim(served_by))>0),
 method text NOT NULL CHECK(method IN('signed','refused')),signature_attested boolean NOT NULL,
 witness_name text,scan_id uuid NOT NULL REFERENCES people_private.files(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 supersedes_id uuid REFERENCES people_private.services(id),correction_reason text,
 CHECK((method='signed' AND signature_attested) OR (method='refused' AND coalesce(length(trim(witness_name)),0)>0)),
 CHECK(supersedes_id IS NULL OR coalesce(length(trim(correction_reason)),0)>0));
CREATE TABLE people_private.explanations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 kind text NOT NULL CHECK(kind IN('signed','refused','no_response')),occurred_at timestamptz NOT NULL,
 note text NOT NULL CHECK(length(trim(note))>0),file_id uuid REFERENCES people_private.files(id),witness_name text,
 employee_signature_attested boolean NOT NULL DEFAULT false,manager_receipt_only boolean NOT NULL DEFAULT false,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 CHECK(kind<>'signed' OR (file_id IS NOT NULL AND employee_signature_attested AND manager_receipt_only)),
 CHECK(kind<>'refused' OR coalesce(length(trim(witness_name)),0)>0));
CREATE TABLE people_private.hearings(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 hearing_at timestamptz NOT NULL,place text NOT NULL,chair_id uuid NOT NULL REFERENCES auth.users(id),
 independence_declared boolean NOT NULL CHECK(independence_declared),
 representative_kind text NOT NULL CHECK(representative_kind IN('fellow_employee','trade_union','declined')),
 representative_name text,understood_language text NOT NULL,
 notice_id uuid NOT NULL REFERENCES people_private.documents(id) DEFERRABLE INITIALLY DEFERRED,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.short_notice_reviews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),hearing_id uuid NOT NULL REFERENCES people_private.hearings(id),
 note text NOT NULL,consent_file_id uuid NOT NULL REFERENCES people_private.files(id),employee_agreement_attested boolean NOT NULL CHECK(employee_agreement_attested),
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.hearing_records(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),hearing_id uuid NOT NULL UNIQUE REFERENCES people_private.hearings(id),
 occurred_at timestamptz NOT NULL,minutes text NOT NULL CHECK(length(trim(minutes))>0),employee_response text NOT NULL,
 representative_record text NOT NULL,file_id uuid NOT NULL REFERENCES people_private.files(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.meeting_records(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 occurred_at timestamptz NOT NULL,note text NOT NULL,representative_offered boolean NOT NULL CHECK(representative_offered),
 employee_opportunity_attested boolean NOT NULL CHECK(employee_opportunity_attested),
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.decisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 outcome text NOT NULL CHECK(outcome IN('no_action','counselling','written_warning','final_warning','other_recorded_action')),
 findings jsonb NOT NULL CHECK(jsonb_typeof(findings)='array' AND jsonb_array_length(findings)>0),
 reasons text NOT NULL CHECK(length(trim(reasons))>0),challenge_route text NOT NULL,challenge_deadline text NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.decision_reviews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),decision_id uuid NOT NULL REFERENCES people_private.decisions(id),
 kind text NOT NULL CHECK(kind IN('accepted','rejected','superseded')),review_order bigint GENERATED ALWAYS AS IDENTITY,note text NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.policies(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL REFERENCES public.casinos(id),version integer NOT NULL,
 written_months integer NOT NULL DEFAULT 6 CHECK(written_months BETWEEN 1 AND 24),
 final_months integer NOT NULL DEFAULT 6 CHECK(final_months BETWEEN 1 AND 24),
 preparation_hours integer NOT NULL DEFAULT 48 CHECK(preparation_hours>=48),
 retention_days integer CHECK(retention_days>=180),source_reference text NOT NULL,review_note text NOT NULL,
 reviewed_by uuid NOT NULL REFERENCES auth.users(id),reviewed_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
 UNIQUE(casino_id,version));
CREATE TABLE people_private.warnings(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),matter_id uuid NOT NULL REFERENCES people_private.matters(id),
 decision_id uuid NOT NULL UNIQUE REFERENCES people_private.decisions(id),kind text NOT NULL CHECK(kind IN('written_warning','final_warning')),
 issued_on date NOT NULL,expires_on date NOT NULL CHECK(expires_on>issued_on),
 policy_id uuid NOT NULL REFERENCES people_private.policies(id),document_id uuid NOT NULL REFERENCES people_private.documents(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE TABLE people_private.warning_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),warning_id uuid NOT NULL REFERENCES people_private.warnings(id),
 kind text NOT NULL CHECK(kind='withdrawn'),reason text NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now());
CREATE FUNCTION people_private.op_begin(u uuid,r uuid,name text,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f text; old people_private.operations;
BEGIN
 IF r IS NULL THEN RAISE EXCEPTION 'Request UUID required'; END IF;
 f:=encode(sha256(convert_to(jsonb_build_array(name,payload)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('people-op:'||u::text||r::text,0));
 SELECT * INTO old FROM people_private.operations WHERE actor_id=u AND request_id=r;
 IF FOUND THEN
  IF old.fingerprint<>f THEN RAISE EXCEPTION 'Idempotency key payload mismatch'; END IF;
  RETURN old.result;
 END IF;
 INSERT INTO people_private.operations(actor_id,request_id,fingerprint) VALUES(u,r,f);
 RETURN NULL;
END $$;
CREATE FUNCTION people_private.op_finish(u uuid,r uuid,result_json jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN UPDATE people_private.operations SET result=result_json WHERE actor_id=u AND request_id=r AND result IS NULL; RETURN result_json; END $$;
CREATE FUNCTION people_private.matter_authorize(m uuid,write_access boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; x people_private.matters;
BEGIN
 SELECT * INTO x FROM people_private.matters WHERE id=m;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.authorize(x.casino_id,'cases');
 IF u<>x.manager_id AND u<>x.hr_id AND NOT people_private.role_is(u,ARRAY['hr','super_admin'])
 AND NOT EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m AND chair_id=u) THEN
  RAISE EXCEPTION 'Matter unavailable' USING ERRCODE='42501';
 END IF;
 IF write_access AND EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m) THEN
  RAISE EXCEPTION 'ELRA 37(6): referred matter cannot commence or continue';
 END IF;
 RETURN u;
END $$;
CREATE FUNCTION people_private.require_text(data jsonb,k text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v text:=nullif(trim(data->>k),'');
BEGIN IF v IS NULL THEN RAISE EXCEPTION 'Required field: %',k; END IF; RETURN v; END $$;
CREATE FUNCTION people_private.file_check(m uuid,f uuid,category_required text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM people_private.files WHERE id=f AND matter_id=m AND (category_required IS NULL OR category=category_required)) THEN RAISE EXCEPTION 'Private file unavailable for this matter'; END IF;
END $$;
CREATE FUNCTION people_private.new_document(m uuid,k text,content jsonb,u uuid,supersedes uuid DEFAULT NULL,reason text DEFAULT NULL,forced_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x people_private.matters; payload_json jsonb; v integer; doc uuid:=coalesce(forced_id,gen_random_uuid()); brand jsonb;
BEGIN
 SELECT * INTO x FROM people_private.matters WHERE id=m;
 SELECT coalesce(max(version),0)+1 INTO v FROM people_private.documents WHERE matter_id=m AND kind=k;
 IF v>1 AND (supersedes IS NULL OR nullif(trim(reason),'') IS NULL OR NOT EXISTS(
  SELECT 1 FROM people_private.documents WHERE id=supersedes AND matter_id=m AND kind=k AND version=v-1)) THEN RAISE EXCEPTION 'Document replacement requires previous version and correction reason'; END IF;
 SELECT jsonb_build_object('name',c.name,'logo_url',coalesce(c.logo_url,CASE lower(c.slug) WHEN 'mwanza' THEN '/mwanza-premier-logo.png' WHEN 'arusha' THEN '/arusha-premier-logo.svg' WHEN 'dodoma' THEN '/arusha-premier-logo.svg' WHEN 'mbeya' THEN '/arusha-premier-logo.svg' ELSE NULL END)) INTO brand FROM public.casinos c WHERE c.id=x.casino_id;
 payload_json:=jsonb_build_object('matter_id',m,'kind',k,'version',v,'issued_at',people_private.clock_now(),
 'employee',x.subject_snapshot,'branding',brand,'incidents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',incident_id,'snapshot',source_snapshot) ORDER BY created_at,id) FROM people_private.cases WHERE matter_id=m),'[]'::jsonb),
 'participants',jsonb_build_object('manager_name',(SELECT display_name FROM public.profiles WHERE user_id=x.manager_id),'hr_name',(SELECT display_name FROM public.profiles WHERE user_id=x.hr_id),'prepared_by',(SELECT display_name FROM public.profiles WHERE user_id=u)),
 'fact_review',(SELECT data FROM people_private.workflow_events WHERE matter_id=m AND kind='facts_review' ORDER BY version DESC LIMIT 1),
 'content',content||jsonb_build_object('chair_name',(SELECT p.display_name FROM public.profiles p WHERE p.user_id=coalesce((content->>'chair_id')::uuid,(SELECT chair_id FROM people_private.hearings WHERE id=x.current_hearing_id))),'hearing_record',(SELECT to_jsonb(r)-'file_id'-'actor_id'-'id'-'hearing_id' FROM people_private.hearing_records r WHERE r.hearing_id=x.current_hearing_id ORDER BY r.recorded_at DESC LIMIT 1)),'receipt_notice','Printing, uploading and downloading do not record service. Receipt is not admission.','template_version','people-v2');
 INSERT INTO people_private.documents(id,matter_id,kind,version,payload,sha256,actor_id,supersedes_id,correction_reason)
 VALUES(doc,m,k,v,payload_json,encode(sha256(convert_to(payload_json::text,'UTF8')),'hex'),u,supersedes,reason);
 RETURN doc;
END $$;
CREATE FUNCTION people_private.current_service(d uuid) RETURNS people_private.services
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s FROM people_private.services s WHERE s.document_id=d AND NOT EXISTS(SELECT 1 FROM people_private.services n WHERE n.supersedes_id=s.id) ORDER BY s.recorded_at DESC,s.id DESC LIMIT 1;
$$;
CREATE FUNCTION public.cms_case_open_v2(p_casino uuid,p_incident uuid,p_employee uuid,p_manager uuid,p_hr uuid,p_request uuid,p_matter uuid DEFAULT NULL,p_unrelated_rationale text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; replay jsonb; x people_private.matters; existing people_private.cases; src jsonb; subject jsonb; cid uuid;
BEGIN
 u:=people_private.authorize(p_casino,'intake');
 replay:=people_private.op_begin(u,p_request,'open_v2',jsonb_build_array(p_casino,p_incident,p_employee,p_manager,p_hr,p_matter,p_unrelated_rationale));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('people-subject:'||p_casino::text||p_employee::text,0));
 SELECT * INTO existing FROM people_private.cases WHERE casino_id=p_casino AND incident_id=p_incident AND employee_id=p_employee;
 IF FOUND THEN
  IF existing.manager_id<>p_manager OR existing.hr_id<>p_hr OR (p_matter IS NOT NULL AND existing.matter_id<>p_matter) THEN RAISE EXCEPTION 'Existing link has different assignment'; END IF;
  PERFORM people_private.matter_authorize(existing.matter_id,true);
  RETURN people_private.op_finish(u,p_request,jsonb_build_object('case_id',existing.id,'matter_id',existing.matter_id));
 END IF;
 SELECT to_jsonb(i) INTO src FROM public.incidents i WHERE i.id=p_incident AND i.casino_id=p_casino;
 SELECT jsonb_build_object('employee_id',e.id,'full_name',e.full_name,'department',e.department,'position',e.position) INTO subject FROM public.employees e WHERE e.id=p_employee AND e.casino_id=p_casino AND e.deleted_at IS NULL;
 IF src IS NULL OR subject IS NULL THEN RAISE EXCEPTION 'Incident or employee unavailable'; END IF;
 IF NOT people_private.local_scope(p_manager,p_casino) OR NOT people_private.role_is(p_manager,ARRAY['manager','super_admin'])
 OR NOT people_private.local_scope(p_hr,p_casino) OR NOT people_private.role_is(p_hr,ARRAY['hr','super_admin']) THEN RAISE EXCEPTION 'Local manager and HR controller required'; END IF;
 IF p_matter IS NOT NULL THEN
  PERFORM people_private.matter_authorize(p_matter,true);
  SELECT * INTO x FROM people_private.matters WHERE id=p_matter FOR UPDATE;
  IF x.casino_id<>p_casino OR x.employee_id<>p_employee OR x.manager_id<>p_manager OR x.hr_id<>p_hr OR x.state NOT IN('queued','fact_review') THEN RAISE EXCEPTION 'Matter identity, assignment or stage does not permit another incident'; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM people_private.matters WHERE casino_id=p_casino AND employee_id=p_employee AND state NOT IN('closed','cancelled'))
   OR EXISTS(SELECT 1 FROM people_private.matters a JOIN people_private.matter_referrals b ON b.matter_id=a.id WHERE a.casino_id=p_casino AND a.employee_id=p_employee) THEN
   IF NOT people_private.role_is(u,ARRAY['hr','super_admin']) OR nullif(trim(p_unrelated_rationale),'') IS NULL THEN RAISE EXCEPTION 'Existing or referred matter: select the related matter, or obtain documented HR/legal review that this is unrelated'; END IF;
  END IF;
  INSERT INTO people_private.matters(casino_id,employee_id,manager_id,hr_id,subject_snapshot,created_by,unrelated_rationale)
  VALUES(p_casino,p_employee,p_manager,p_hr,subject,u,p_unrelated_rationale) RETURNING * INTO x;
 END IF;
 INSERT INTO people_private.cases(casino_id,incident_id,employee_id,manager_id,hr_id,source_snapshot,created_by,request_id,matter_id,created_at)
 VALUES(p_casino,p_incident,p_employee,p_manager,p_hr,src,u,p_request,x.id,people_private.clock_now()) RETURNING id INTO cid;
 -- Adding a source is an explicit revision, not a new disciplinary process.
 IF EXISTS(SELECT 1 FROM people_private.workflow_events WHERE matter_id=x.id) THEN
  UPDATE people_private.matters SET version=version+1 WHERE id=x.id RETURNING * INTO x;
 END IF;
 INSERT INTO people_private.workflow_events(matter_id,kind,actor_id,data,after_projection,version,request_id)
 VALUES(x.id,'incident_linked',u,jsonb_build_object('incident_id',p_incident,'unrelated_rationale',p_unrelated_rationale),to_jsonb(x),x.version,p_request);
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('case_id',cid,'matter_id',x.id,'version',x.version));
END $$;
CREATE FUNCTION public.cms_case_inbox_v2(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'full_name',m.subject_snapshot->>'full_name','department',m.subject_snapshot->>'department',
 'employee_id',m.employee_id,'state',m.state,'version',m.version,'manager_id',m.manager_id,'hr_id',m.hr_id,'created_at',m.created_at,
 'incident_ids',(SELECT jsonb_agg(incident_id ORDER BY created_at,id) FROM people_private.cases WHERE matter_id=m.id),
 'referred',EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=m.id)) ORDER BY m.created_at)
 FROM people_private.matters m WHERE m.casino_id=p_casino AND (m.manager_id=u OR m.hr_id=u OR people_private.role_is(u,ARRAY['hr','super_admin'])
 OR EXISTS(SELECT 1 FROM people_private.hearings WHERE matter_id=m.id AND chair_id=u))),'[]'::jsonb);
END $$;
CREATE FUNCTION public.cms_case_detail_v2(p_matter uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; x people_private.matters;
BEGIN
 u:=people_private.matter_authorize(p_matter,false); SELECT * INTO x FROM people_private.matters WHERE id=p_matter;
 RETURN jsonb_build_object('matter',to_jsonb(x),'actor_id',u,
 'server_now',people_private.clock_now(),'can_hr',(u=x.hr_id OR people_private.role_is(u,ARRAY['super_admin'])),
 'incidents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',incident_id,'snapshot',source_snapshot)) FROM people_private.cases WHERE matter_id=x.id),'[]'::jsonb),
 'events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY version) FROM people_private.workflow_events e WHERE matter_id=x.id),'[]'::jsonb),
 'files',coalesce((SELECT jsonb_agg(to_jsonb(f)-'bytes') FROM people_private.files f WHERE matter_id=x.id),'[]'::jsonb),
 'documents',coalesce((SELECT jsonb_agg(to_jsonb(d)-'payload' ORDER BY issued_at,id) FROM people_private.documents d WHERE matter_id=x.id),'[]'::jsonb),
 'services',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.recorded_at,s.id) FROM people_private.services s JOIN people_private.documents d ON d.id=s.document_id WHERE d.matter_id=x.id),'[]'::jsonb),
 'explanations',coalesce((SELECT jsonb_agg(to_jsonb(e)) FROM people_private.explanations e WHERE matter_id=x.id),'[]'::jsonb),
 'hearings',coalesce((SELECT jsonb_agg(to_jsonb(h)) FROM people_private.hearings h WHERE matter_id=x.id),'[]'::jsonb),
 'hearing_records',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM people_private.hearing_records r JOIN people_private.hearings h ON h.id=r.hearing_id WHERE h.matter_id=x.id),'[]'::jsonb),
 'decisions',coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM people_private.decisions d WHERE matter_id=x.id),'[]'::jsonb),
 'decision_reviews',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM people_private.decision_reviews r JOIN people_private.decisions d ON d.id=r.decision_id WHERE d.matter_id=x.id),'[]'::jsonb),
 'warnings',coalesce((SELECT jsonb_agg(to_jsonb(w)||jsonb_build_object('withdrawn',EXISTS(SELECT 1 FROM people_private.warning_events e WHERE e.warning_id=w.id))) FROM people_private.warnings w WHERE matter_id=x.id),'[]'::jsonb),
 'referrals',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM people_private.matter_referrals r WHERE matter_id=x.id),'[]'::jsonb));
END $$;
CREATE FUNCTION public.cms_case_document_access(p_document uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE d people_private.documents; u uuid;
BEGIN
 SELECT * INTO d FROM people_private.documents WHERE id=p_document;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.matter_authorize(d.matter_id,false);
 IF p_action NOT IN('view','print_requested','download_response_prepared') OR p_action IS NULL THEN RAISE EXCEPTION 'Invalid document access action'; END IF;
 INSERT INTO people_private.document_access(document_id,actor_id,kind) VALUES(d.id,u,p_action);
 RETURN jsonb_build_object('id',d.id,'sha256',d.sha256,'payload',d.payload);
END $$;
CREATE FUNCTION public.cms_case_file_download(p_file uuid,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f people_private.files; u uuid; replay jsonb;
BEGIN
 SELECT * INTO f FROM people_private.files WHERE id=p_file;
 IF NOT FOUND THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
 u:=people_private.matter_authorize(f.matter_id,false);
 replay:=people_private.op_begin(u,p_request,'file_download',jsonb_build_array(p_file));
 IF replay IS NULL THEN
  INSERT INTO people_private.file_access(file_id,actor_id,request_id) VALUES(f.id,u,p_request);
  PERFORM people_private.op_finish(u,p_request,jsonb_build_object('file_id',f.id));
 END IF;
 RETURN jsonb_build_object('id',f.id,'filename',f.filename,'mime',f.mime,'sha256',f.sha256,'base64',encode(f.bytes,'base64'),'audit_semantics','response prepared; physical save not asserted');
END $$;
-- Close legacy mutation paths; phase-1 read endpoints remain scoped and harmless.
REVOKE EXECUTE ON FUNCTION public.cms_case_open(uuid,uuid,uuid,uuid,uuid,uuid),public.cms_case_record(uuid,text,text,integer,uuid),public.cms_matter_refer(uuid,uuid,uuid,text) FROM authenticated;
DO $$
DECLARE t text; f regprocedure;
BEGIN
 FOREACH t IN ARRAY ARRAY['operations','matters','workflow_events','matter_referrals','files','documents','document_access','file_access','services','explanations','hearings','short_notice_reviews','hearing_records','meeting_records','decisions','decision_reviews','policies','warnings','warning_events'] LOOP
  EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON TABLE people_private.%I FROM PUBLIC,anon,authenticated',t);
  IF t NOT IN('operations','matters') THEN EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.%I FOR EACH ROW EXECUTE FUNCTION people_private.immutable()',t); END IF;
 END LOOP;
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN('cms_case_open_v2','cms_case_inbox_v2','cms_case_detail_v2','cms_case_document_access','cms_case_file_download') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f);
 END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA people_private FROM PUBLIC,anon,authenticated;
