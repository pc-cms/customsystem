CREATE FUNCTION public.cms_case_workflow(p_matter uuid,p_action text,p_data jsonb,p_expected_version integer,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; replay jsonb; x people_private.matters; hr boolean; mgr boolean; chair boolean;
 out_json jsonb:='{}'::jsonb; event_data jsonb:=coalesce(p_data,'{}'::jsonb);
 doc people_private.documents; svc people_private.services; old_svc people_private.services;
 hearing people_private.hearings; decision people_private.decisions; policy people_private.policies;
 fid uuid; did uuid; sid uuid; eid uuid; hid uuid; wid uuid; prior uuid;
 occurred timestamptz; when_at timestamptz; deadline timestamptz; raw bytea; mime text; filename text;
 note text; kind text; findings jsonb; issued date; expires date; blocked boolean; latest boolean;
BEGIN
 u:=people_private.matter_authorize(p_matter,false);
 IF p_action IS NULL OR jsonb_typeof(coalesce(p_data,'{}'::jsonb))<>'object' THEN RAISE EXCEPTION 'Invalid workflow command'; END IF;
 IF p_action IN('file_upload','archive_file') AND length(p_data->>'base64')>6990510 THEN RAISE EXCEPTION 'Attachment exceeds 5 MiB'; END IF;
 replay:=people_private.op_begin(u,p_request,'workflow',jsonb_build_array(p_matter,p_action,p_data,p_expected_version));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 SELECT * INTO x FROM people_private.matters WHERE id=p_matter FOR UPDATE;
 IF p_expected_version IS DISTINCT FROM x.version THEN RAISE EXCEPTION 'Matter changed; reload before recording'; END IF;
 hr:=u=x.hr_id OR people_private.role_is(u,ARRAY['super_admin']);
 mgr:=u=x.manager_id;
 chair:=EXISTS(SELECT 1 FROM people_private.hearings WHERE id=x.current_hearing_id AND chair_id=u);
 SELECT EXISTS(SELECT 1 FROM people_private.matter_referrals WHERE matter_id=x.id) INTO blocked;
 IF blocked AND p_action NOT IN('archive_note','archive_file','refer_external') THEN RAISE EXCEPTION 'ELRA 37(6): referred matter cannot commence or continue'; END IF;
 IF x.state IN('closed','cancelled') AND p_action NOT IN('archive_note','archive_file','refer_external','reopen','warning_withdraw') AND NOT(p_action='service_record' AND hr AND p_data->>'supersedes_id' IS NOT NULL) THEN RAISE EXCEPTION 'Matter is closed; an authorized recorded reopening is required'; END IF;

 CASE p_action
 WHEN 'archive_note' THEN
  note:=people_private.require_text(p_data,'note');
 WHEN 'refer_external' THEN
  IF NOT(mgr OR hr) THEN RAISE EXCEPTION 'Assigned manager or HR required'; END IF;
  kind:=people_private.require_text(p_data,'forum'); note:=people_private.require_text(p_data,'reference');
  occurred:=(people_private.require_text(p_data,'referred_at'))::timestamptz;
  IF occurred>people_private.clock_now() THEN RAISE EXCEPTION 'Referral cannot be in the future'; END IF;
  INSERT INTO people_private.matter_referrals(matter_id,forum,reference,referred_at,actor_id)
  VALUES(x.id,kind,note,occurred,u) RETURNING id INTO eid; out_json:=jsonb_build_object('referral_id',eid);
 WHEN 'deadline_set' THEN
  IF NOT(mgr OR hr) THEN RAISE EXCEPTION 'Assigned manager or HR required'; END IF;
  x.action_due_at:=(people_private.require_text(p_data,'due_at'))::timestamptz;
  note:=people_private.require_text(p_data,'reason');
 WHEN 'begin_review' THEN
  IF NOT(mgr OR hr) OR x.state<>'queued' THEN RAISE EXCEPTION 'Assigned manager/HR and queued matter required'; END IF;
  note:=people_private.require_text(p_data,'note'); x.state:='fact_review';
 WHEN 'facts_review' THEN
  IF NOT(mgr OR hr) OR x.state<>'fact_review' THEN RAISE EXCEPTION 'Fact review stage required'; END IF;
  PERFORM people_private.require_text(p_data,'facts');
  PERFORM people_private.require_text(p_data,'allegations');
  PERFORM people_private.require_text(p_data,'rule_reference');
  PERFORM people_private.require_text(p_data,'evidence_review');
  IF NOT(p_data ? 'hearing_required') THEN RAISE EXCEPTION 'Human hearing requirement must be explicit'; END IF;
  x.hearing_required:=(p_data->>'hearing_required')::boolean;
 WHEN 'file_upload','archive_file' THEN
  IF NOT(mgr OR hr OR chair) THEN RAISE EXCEPTION 'Matter participant required'; END IF;
  kind:=people_private.require_text(p_data,'category'); mime:=people_private.require_text(p_data,'mime');
  filename:=regexp_replace(people_private.require_text(p_data,'filename'),'[^A-Za-z0-9._ -]','_','g');
  IF length(filename)>180 THEN RAISE EXCEPTION 'Filename too long'; END IF;
  raw:=decode(people_private.require_text(p_data,'base64'),'base64');
  IF octet_length(raw) NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'Attachment size must be 1 byte to 5 MiB'; END IF;
  IF NOT ((mime='application/pdf' AND substring(raw FROM 1 FOR 5)=convert_to('%PDF-','UTF8'))
   OR (mime='image/png' AND substring(raw FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex'))
   OR (mime='image/jpeg' AND substring(raw FROM 1 FOR 3)=decode('ffd8ff','hex'))) THEN RAISE EXCEPTION 'File signature and permitted MIME do not match'; END IF;
  INSERT INTO people_private.files(matter_id,category,filename,mime,bytes,sha256,actor_id)
  VALUES(x.id,kind,filename,mime,raw,encode(sha256(raw),'hex'),u) RETURNING id INTO fid;
  event_data:=(event_data-'base64')||jsonb_build_object('file_id',fid,'sha256',encode(sha256(raw),'hex'));
  out_json:=jsonb_build_object('file_id',fid,'sha256',encode(sha256(raw),'hex'));
 WHEN 'document_prepare' THEN
  IF NOT(mgr OR hr) THEN RAISE EXCEPTION 'Assigned manager or HR required'; END IF;
  kind:=people_private.require_text(p_data,'kind');
  IF kind NOT IN('incident_report','employee_explanation','explanation_request') THEN RAISE EXCEPTION 'Hearing/outcome/warning documents require their guarded workflow action'; END IF;
  IF kind='incident_report' THEN
   PERFORM people_private.require_text(p_data,'facts'); PERFORM people_private.require_text(p_data,'evidence_review');
  ELSIF kind='explanation_request' THEN
   IF x.state NOT IN('fact_review','explanation_requested','awaiting_explanation') OR NOT EXISTS(
    SELECT 1 FROM people_private.workflow_events e WHERE e.matter_id=x.id AND e.kind='facts_review' AND (x.reopened_at IS NULL OR recorded_at>=x.reopened_at)) THEN RAISE EXCEPTION 'Recorded human fact review required'; END IF;
   deadline:=(people_private.require_text(p_data,'response_due'))::timestamptz;
   IF deadline<=people_private.clock_now() THEN RAISE EXCEPTION 'Explanation deadline must be in the future'; END IF;
   PERFORM people_private.require_text(p_data,'allegations'); PERFORM people_private.require_text(p_data,'evidence_access');
   PERFORM people_private.require_text(p_data,'understood_language');
   x.state:='explanation_requested'; x.response_due:=deadline; x.action_due_at:=deadline;
  END IF;
  did:=people_private.new_document(x.id,kind,p_data,u,(p_data->>'supersedes_id')::uuid,p_data->>'correction_reason');
  out_json:=jsonb_build_object('document_id',did);
 WHEN 'service_record' THEN
  IF NOT(mgr OR hr) THEN RAISE EXCEPTION 'Assigned manager or HR required'; END IF;
  SELECT * INTO doc FROM people_private.documents WHERE id=(p_data->>'document_id')::uuid AND matter_id=x.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document unavailable for this matter'; END IF;
  occurred:=(people_private.require_text(p_data,'occurred_at'))::timestamptz;
  IF occurred>people_private.clock_now() OR occurred<doc.issued_at THEN RAISE EXCEPTION 'Actual service time must be after issue and not in the future'; END IF;
  fid:=(people_private.require_text(p_data,'scan_id'))::uuid; PERFORM people_private.file_check(x.id,fid,'service_scan');
  kind:=people_private.require_text(p_data,'method');
  svc:=people_private.current_service(doc.id); prior:=(p_data->>'supersedes_id')::uuid;
  IF svc.id IS NOT NULL THEN
   IF NOT hr OR u=svc.actor_id OR prior IS DISTINCT FROM svc.id THEN RAISE EXCEPTION 'Service correction requires different HR reviewer and current original record'; END IF;
   PERFORM people_private.require_text(p_data,'correction_reason');
  ELSIF prior IS NOT NULL THEN RAISE EXCEPTION 'No original service record to correct'; END IF;
  INSERT INTO people_private.services(document_id,occurred_at,served_by,method,signature_attested,witness_name,scan_id,actor_id,supersedes_id,correction_reason)
  VALUES(doc.id,occurred,people_private.require_text(p_data,'served_by'),kind,coalesce((p_data->>'signature_attested')::boolean,false),
  nullif(trim(p_data->>'witness_name'),''),fid,u,prior,p_data->>'correction_reason') RETURNING id INTO sid;
  SELECT doc.version=max(version) INTO latest FROM people_private.documents d WHERE d.matter_id=x.id AND d.kind=doc.kind;
  IF latest AND doc.kind='explanation_request' AND x.state IN('explanation_requested','awaiting_explanation') THEN x.state:='awaiting_explanation'; END IF;
  IF latest AND doc.kind='hearing_record_outcome' AND x.accepted_decision_id IS NOT NULL AND x.state='decided' THEN x.state:='decision_served'; END IF;
  out_json:=jsonb_build_object('service_id',sid);
 WHEN 'explanation_record' THEN
  IF NOT mgr THEN RAISE EXCEPTION 'Assigned manager records receipt only'; END IF;
  IF x.state<>'awaiting_explanation' THEN RAISE EXCEPTION 'Actual service of current request required'; END IF;
  SELECT * INTO doc FROM people_private.documents d WHERE d.matter_id=x.id AND d.kind='explanation_request' ORDER BY version DESC LIMIT 1;
  svc:=people_private.current_service(doc.id);
  IF svc.id IS NULL THEN RAISE EXCEPTION 'Current request has not been served'; END IF;
  occurred:=(people_private.require_text(p_data,'occurred_at'))::timestamptz;
  IF occurred<svc.occurred_at OR occurred>people_private.clock_now() THEN RAISE EXCEPTION 'Invalid actual explanation receipt time'; END IF;
  kind:=people_private.require_text(p_data,'kind'); note:=people_private.require_text(p_data,'note');
  fid:=(p_data->>'file_id')::uuid;
  IF kind='signed' THEN PERFORM people_private.file_check(x.id,fid,'explanation_signed');
  ELSIF fid IS NOT NULL THEN PERFORM people_private.file_check(x.id,fid,NULL); END IF;
  IF kind='no_response' AND (x.response_due IS NULL OR people_private.clock_now()<=x.response_due) THEN RAISE EXCEPTION 'Response deadline has not elapsed'; END IF;
  INSERT INTO people_private.explanations(matter_id,kind,occurred_at,note,file_id,witness_name,employee_signature_attested,manager_receipt_only,actor_id)
  VALUES(x.id,kind,occurred,note,fid,p_data->>'witness_name',coalesce((p_data->>'employee_signature_attested')::boolean,false),
  coalesce((p_data->>'manager_receipt_only')::boolean,false),u) RETURNING id INTO eid;
  x.state:=CASE kind WHEN 'signed' THEN 'explanation_received' WHEN 'refused' THEN 'refusal_recorded' ELSE 'no_response_recorded' END;
  x.action_due_at:=NULL; out_json:=jsonb_build_object('explanation_id',eid);
 WHEN 'hearing_schedule' THEN
  IF NOT(mgr OR hr) OR x.state NOT IN('explanation_received','refusal_recorded','no_response_recorded','hearing_scheduled') THEN RAISE EXCEPTION 'Employee response/opportunity stage required before hearing'; END IF;
  when_at:=(people_private.require_text(p_data,'hearing_at'))::timestamptz;
  IF when_at<=people_private.clock_now() THEN RAISE EXCEPTION 'Schedule a future hearing; do not invent a past notice'; END IF;
  hid:=(people_private.require_text(p_data,'chair_id'))::uuid;
  IF hid IN(x.manager_id,x.hr_id,x.employee_id) OR NOT people_private.local_scope(hid,x.casino_id)
   OR NOT people_private.role_is(hid,ARRAY['manager','hr','super_admin'])
   OR EXISTS(SELECT 1 FROM people_private.workflow_events e WHERE e.matter_id=x.id AND e.actor_id=hid AND e.kind IN('facts_review','begin_review','incident_linked'))
   OR EXISTS(SELECT 1 FROM people_private.cases WHERE matter_id=x.id AND source_snapshot->>'created_by'=hid::text)
   OR coalesce((p_data->>'independence_declared')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'Independent, uninvolved local chair required'; END IF;
  kind:=people_private.require_text(p_data,'representative_kind');
  IF kind<>'declined' THEN PERFORM people_private.require_text(p_data,'representative_name'); END IF;
  did:=gen_random_uuid(); eid:=gen_random_uuid();
  INSERT INTO people_private.hearings(id,matter_id,hearing_at,place,chair_id,independence_declared,representative_kind,representative_name,understood_language,notice_id,actor_id)
  VALUES(eid,x.id,when_at,people_private.require_text(p_data,'place'),hid,true,kind,p_data->>'representative_name',
  people_private.require_text(p_data,'understood_language'),did,u);
  SELECT id INTO prior FROM people_private.documents d WHERE d.matter_id=x.id AND d.kind='hearing_notice' ORDER BY version DESC LIMIT 1;
  PERFORM people_private.new_document(x.id,'hearing_notice',p_data||jsonb_build_object('hearing_id',eid,'preparation_hours',48,'rights','Respond, present evidence and be assisted by a fellow employee or trade union representative. No outcome is predetermined.'),u,prior,
   CASE WHEN prior IS NOT NULL THEN people_private.require_text(p_data,'reschedule_reason') ELSE NULL END,did);
  x.current_hearing_id:=eid; x.state:='hearing_scheduled'; x.action_due_at:=when_at; out_json:=jsonb_build_object('hearing_id',eid,'document_id',did);
 WHEN 'short_notice_review' THEN
  IF NOT hr THEN RAISE EXCEPTION 'Assigned HR review required'; END IF;
  SELECT * INTO hearing FROM people_private.hearings WHERE id=x.current_hearing_id;
  IF hearing.id IS NULL OR x.state<>'hearing_scheduled' OR u=hearing.chair_id THEN RAISE EXCEPTION 'Pending hearing and independent HR review required'; END IF;
  fid:=(people_private.require_text(p_data,'consent_file_id'))::uuid; PERFORM people_private.file_check(x.id,fid,'consent');
  INSERT INTO people_private.short_notice_reviews(hearing_id,note,consent_file_id,employee_agreement_attested,actor_id)
  VALUES(hearing.id,people_private.require_text(p_data,'note'),fid,coalesce((p_data->>'employee_agreement_attested')::boolean,false),u);
 WHEN 'hearing_hold' THEN
  SELECT * INTO hearing FROM people_private.hearings WHERE id=x.current_hearing_id;
  IF x.state<>'hearing_scheduled' OR hearing.chair_id IS DISTINCT FROM u THEN RAISE EXCEPTION 'Independent chair must record the hearing'; END IF;
  svc:=people_private.current_service(hearing.notice_id);
  IF svc.id IS NULL THEN RAISE EXCEPTION 'Hearing notice has not actually been served'; END IF;
  occurred:=(people_private.require_text(p_data,'occurred_at'))::timestamptz;
  IF occurred<hearing.hearing_at OR occurred>people_private.clock_now() THEN RAISE EXCEPTION 'Hearing cannot be recorded before scheduled time or in the future'; END IF;
  SELECT * INTO policy FROM people_private.policies WHERE casino_id=x.casino_id ORDER BY version DESC LIMIT 1;
  IF occurred-svc.occurred_at<make_interval(hours=>coalesce(policy.preparation_hours,48))
   AND NOT EXISTS(SELECT 1 FROM people_private.short_notice_reviews WHERE hearing_id=hearing.id) THEN RAISE EXCEPTION 'Preparation under normally 48 hours: explicit HR/legal review and employee agreement evidence required'; END IF;
  fid:=(people_private.require_text(p_data,'file_id'))::uuid; PERFORM people_private.file_check(x.id,fid,'hearing_record');
  INSERT INTO people_private.hearing_records(hearing_id,occurred_at,minutes,employee_response,representative_record,file_id,actor_id)
  VALUES(hearing.id,occurred,people_private.require_text(p_data,'minutes'),people_private.require_text(p_data,'employee_response'),
  people_private.require_text(p_data,'representative_record'),fid,u) RETURNING id INTO eid;
  x.state:='hearing_held'; x.action_due_at:=NULL; out_json:=jsonb_build_object('hearing_record_id',eid);
 WHEN 'informal_meeting' THEN
  IF NOT(mgr OR hr) OR x.hearing_required OR x.state NOT IN('explanation_received','refusal_recorded','no_response_recorded') THEN RAISE EXCEPTION 'Informal route unavailable; hearing or employee opportunity stage required'; END IF;
  occurred:=(people_private.require_text(p_data,'occurred_at'))::timestamptz;
  IF occurred>people_private.clock_now() THEN RAISE EXCEPTION 'Actual meeting cannot be in the future'; END IF;
  INSERT INTO people_private.meeting_records(matter_id,occurred_at,note,representative_offered,employee_opportunity_attested,actor_id)
  VALUES(x.id,occurred,people_private.require_text(p_data,'note'),coalesce((p_data->>'representative_offered')::boolean,false),
  coalesce((p_data->>'employee_opportunity_attested')::boolean,false),u);
  x.state:='decision_review';
 WHEN 'decision_propose' THEN
  IF x.state NOT IN('hearing_held','decision_review') OR (x.current_hearing_id IS NOT NULL AND NOT chair)
   OR (x.current_hearing_id IS NULL AND NOT mgr) THEN RAISE EXCEPTION 'Authorized human decision-maker and completed hearing/meeting required'; END IF;
  IF x.proposed_decision_id IS NOT NULL OR x.accepted_decision_id IS NOT NULL THEN RAISE EXCEPTION 'Review existing proposal or record an authorized reopening'; END IF;
  kind:=people_private.require_text(p_data,'outcome'); findings:=p_data->'findings';
  IF jsonb_typeof(findings) IS DISTINCT FROM 'array' OR jsonb_array_length(findings)=0 THEN RAISE EXCEPTION 'Individual human findings required'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(findings) f WHERE nullif(trim(f->>'allegation'),'') IS NULL OR nullif(trim(f->>'reason'),'') IS NULL
   OR coalesce(f->>'finding','') NOT IN('confirmed','not_established')) THEN RAISE EXCEPTION 'Each allegation needs a finding and reasons'; END IF;
  IF coalesce((p_data->>'response_considered')::boolean,false) IS NOT TRUE OR coalesce((p_data->>'no_inference_from_silence')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'Record consideration of response and no inference of guilt from silence'; END IF;
  IF kind IN('written_warning','final_warning','other_recorded_action') AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(findings) f WHERE f->>'finding'='confirmed') THEN RAISE EXCEPTION 'Adverse outcome needs an established finding'; END IF;
  IF kind='other_recorded_action' AND x.current_hearing_id IS NULL THEN RAISE EXCEPTION 'Formal hearing required for another disciplinary action'; END IF;
  INSERT INTO people_private.decisions(matter_id,outcome,findings,reasons,challenge_route,challenge_deadline,actor_id)
  VALUES(x.id,kind,findings,people_private.require_text(p_data,'reasons'),people_private.require_text(p_data,'challenge_route'),
   people_private.require_text(p_data,'challenge_deadline'),u) RETURNING id INTO eid;
  x.proposed_decision_id:=eid; x.state:='decision_review'; out_json:=jsonb_build_object('decision_id',eid);
 WHEN 'decision_accept','decision_reject' THEN
  SELECT * INTO decision FROM people_private.decisions WHERE id=x.proposed_decision_id;
  IF NOT hr OR decision.id IS NULL OR decision.actor_id=u THEN RAISE EXCEPTION 'Different assigned HR reviewer required'; END IF;
  note:=people_private.require_text(p_data,'review_note');
  INSERT INTO people_private.decision_reviews(decision_id,kind,note,actor_id) VALUES(decision.id,CASE p_action WHEN 'decision_accept' THEN 'accepted' ELSE 'rejected' END,note,u);
  x.proposed_decision_id:=NULL;
  IF p_action='decision_accept' THEN
   x.accepted_decision_id:=decision.id; x.state:='decided'; x.action_due_at:=(p_data->>'service_due_at')::timestamptz;
   SELECT id INTO prior FROM people_private.documents d WHERE d.matter_id=x.id AND d.kind='hearing_record_outcome' ORDER BY version DESC LIMIT 1;
   did:=people_private.new_document(x.id,'hearing_record_outcome',jsonb_build_object('decision',to_jsonb(decision),'hr_review',note,'hearing_id',x.current_hearing_id),u,prior,CASE WHEN prior IS NOT NULL THEN 'Superseding outcome following recorded reopening and human review' END);
   out_json:=jsonb_build_object('decision_id',decision.id,'document_id',did);
  END IF;
 WHEN 'warning_issue' THEN
  IF NOT(mgr OR hr) OR x.state NOT IN('decided','decision_served') THEN RAISE EXCEPTION 'Accepted decision required before warning'; END IF;
  SELECT * INTO decision FROM people_private.decisions WHERE id=x.accepted_decision_id;
  IF decision.outcome NOT IN('written_warning','final_warning') THEN RAISE EXCEPTION 'Accepted outcome does not authorize a warning'; END IF;
  SELECT * INTO policy FROM people_private.policies WHERE casino_id=x.casino_id ORDER BY version DESC LIMIT 1;
  IF policy.id IS NULL THEN RAISE EXCEPTION 'Reviewed warning/retention policy required'; END IF;
  issued:=(people_private.require_text(p_data,'issued_on'))::date;
  IF issued>(people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date OR issued<(SELECT (r.recorded_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date FROM people_private.decision_reviews r WHERE r.decision_id=decision.id AND r.kind='accepted' ORDER BY r.review_order DESC LIMIT 1) THEN RAISE EXCEPTION 'Actual warning issue date must follow the decision and cannot be in the future'; END IF;
  expires:=(issued+make_interval(months=>CASE decision.outcome WHEN 'written_warning' THEN policy.written_months ELSE policy.final_months END))::date;
  SELECT id INTO prior FROM people_private.documents d WHERE d.matter_id=x.id AND d.kind=decision.outcome ORDER BY version DESC LIMIT 1;
  did:=people_private.new_document(x.id,decision.outcome,jsonb_build_object('decision',to_jsonb(decision),'issued_on',issued,'expires_on',expires,'expiry_semantics','Operative until 00:00 EAT on expires_on; history retained','policy_version',policy.version,'improvement',people_private.require_text(p_data,'improvement')),u,prior,CASE WHEN prior IS NOT NULL THEN 'New human decision after recorded reopening' END);
  INSERT INTO people_private.warnings(matter_id,decision_id,kind,issued_on,expires_on,policy_id,document_id,actor_id)
  VALUES(x.id,decision.id,decision.outcome,issued,expires,policy.id,did,u) RETURNING id INTO wid;
  out_json:=jsonb_build_object('warning_id',wid,'document_id',did,'issued_on',issued,'expires_on',expires);
 WHEN 'warning_withdraw' THEN
  SELECT * INTO decision FROM people_private.decisions WHERE id=x.accepted_decision_id;
  SELECT id,actor_id INTO wid,fid FROM people_private.warnings WHERE id=(p_data->>'warning_id')::uuid AND matter_id=x.id;
  IF NOT hr OR wid IS NULL OR u=fid THEN RAISE EXCEPTION 'Different HR reviewer must withdraw a warning'; END IF;
  IF EXISTS(SELECT 1 FROM people_private.warning_events WHERE warning_id=wid) THEN RAISE EXCEPTION 'Warning already withdrawn'; END IF;
  INSERT INTO people_private.warning_events(warning_id,kind,reason,actor_id) VALUES(wid,'withdrawn',people_private.require_text(p_data,'reason'),u);
 WHEN 'close' THEN
  IF NOT(mgr OR hr) OR x.state<>'decision_served' OR x.accepted_decision_id IS NULL THEN RAISE EXCEPTION 'Human decision and actual service required before closure'; END IF;
  SELECT * INTO decision FROM people_private.decisions WHERE id=x.accepted_decision_id;
  IF decision.outcome IN('written_warning','final_warning') AND NOT EXISTS(
   SELECT 1 FROM people_private.warnings w WHERE w.decision_id=decision.id AND (people_private.current_service(w.document_id)).id IS NOT NULL) THEN RAISE EXCEPTION 'Chosen warning must be issued and actually served before closure'; END IF;
  SELECT * INTO policy FROM people_private.policies WHERE casino_id=x.casino_id ORDER BY version DESC LIMIT 1;
  event_data:=event_data||jsonb_build_object('retention_policy_id',policy.id,'retention_review_on',CASE WHEN policy.retention_days IS NOT NULL THEN (people_private.clock_now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date+policy.retention_days END);
  note:=people_private.require_text(p_data,'note'); x.state:='closed'; x.action_due_at:=NULL; x.closed_at:=people_private.clock_now();
 WHEN 'cancel' THEN
  IF NOT hr OR x.accepted_decision_id IS NOT NULL THEN RAISE EXCEPTION 'HR cancellation before accepted decision only; use recorded reopening for a decided matter'; END IF;
  note:=people_private.require_text(p_data,'reason'); x.state:='cancelled'; x.action_due_at:=NULL; x.closed_at:=people_private.clock_now();
 WHEN 'reopen' THEN
  IF NOT hr THEN RAISE EXCEPTION 'Assigned HR reopening required'; END IF;
  note:=people_private.require_text(p_data,'reason');
  IF EXISTS(SELECT 1 FROM people_private.warnings w WHERE matter_id=x.id AND NOT EXISTS(SELECT 1 FROM people_private.warning_events e WHERE e.warning_id=w.id)) THEN RAISE EXCEPTION 'Independently withdraw associated warning before reopening; history is retained'; END IF;
  IF x.accepted_decision_id IS NOT NULL THEN INSERT INTO people_private.decision_reviews(decision_id,kind,note,actor_id) VALUES(x.accepted_decision_id,'superseded',note,u); END IF;
  x.state:='fact_review';x.action_due_at:=NULL;x.reopened_at:=people_private.clock_now();x.closed_at:=NULL;x.response_due:=NULL;
  x.current_hearing_id:=NULL;x.proposed_decision_id:=NULL;x.accepted_decision_id:=NULL;
 ELSE RAISE EXCEPTION 'Unknown workflow action';
 END CASE;
 UPDATE people_private.matters SET state=x.state,version=version+1,hearing_required=x.hearing_required,response_due=x.response_due,action_due_at=x.action_due_at,
 current_hearing_id=x.current_hearing_id,proposed_decision_id=x.proposed_decision_id,accepted_decision_id=x.accepted_decision_id,
 reopened_at=x.reopened_at,closed_at=x.closed_at WHERE id=x.id RETURNING * INTO x;
 INSERT INTO people_private.workflow_events(matter_id,kind,actor_id,data,after_projection,version,request_id)
 VALUES(x.id,p_action,u,event_data,to_jsonb(x),x.version,p_request);
 RETURN people_private.op_finish(u,p_request,out_json||jsonb_build_object('matter_id',x.id,'version',x.version,'state',x.state));
END $$;
CREATE FUNCTION public.cms_people_policy_review(p_casino uuid,p_written_months integer,p_final_months integer,p_preparation_hours integer,p_retention_days integer,p_source text,p_note text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid; replay jsonb; v integer; pid uuid;
BEGIN
 u:=people_private.authorize(p_casino,'cases');
 IF NOT people_private.role_is(u,ARRAY['hr','super_admin']) THEN RAISE EXCEPTION 'Local HR policy reviewer required'; END IF;
 IF nullif(trim(p_source),'') IS NULL OR nullif(trim(p_note),'') IS NULL THEN RAISE EXCEPTION 'Reviewed source and policy rationale required'; END IF;
 replay:=people_private.op_begin(u,p_request,'policy_review',jsonb_build_array(p_casino,p_written_months,p_final_months,p_preparation_hours,p_retention_days,p_source,p_note));
 IF replay IS NOT NULL THEN RETURN replay; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('policy:'||p_casino::text,0));
 SELECT coalesce(max(version),0)+1 INTO v FROM people_private.policies WHERE casino_id=p_casino;
 INSERT INTO people_private.policies(casino_id,version,written_months,final_months,preparation_hours,retention_days,source_reference,review_note,reviewed_by)
 VALUES(p_casino,v,p_written_months,p_final_months,p_preparation_hours,p_retention_days,p_source,p_note,u) RETURNING id INTO pid;
 RETURN people_private.op_finish(u,p_request,jsonb_build_object('id',pid,'version',v));
END $$;
CREATE FUNCTION public.cms_people_policy_get(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM people_private.authorize(p_casino,'cases');
 RETURN (SELECT to_jsonb(p) FROM people_private.policies p WHERE casino_id=p_casino ORDER BY version DESC LIMIT 1);
END $$;
REVOKE ALL ON FUNCTION public.cms_case_workflow(uuid,text,jsonb,integer,uuid),public.cms_people_policy_review(uuid,integer,integer,integer,integer,text,text,uuid),public.cms_people_policy_get(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_case_workflow(uuid,text,jsonb,integer,uuid),public.cms_people_policy_review(uuid,integer,integer,integer,integer,text,text,uuid),public.cms_people_policy_get(uuid) TO authenticated;
