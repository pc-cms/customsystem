-- Disabled until an administrator provisions a dedicated, city-specific recruitment inbox.
SET LOCAL lock_timeout='3s';
CREATE TABLE people_private.recruit_sites(
 casino_id uuid PRIMARY KEY REFERENCES public.casinos, enabled boolean NOT NULL DEFAULT false,
 mailbox text NOT NULL UNIQUE CHECK(mailbox=lower(trim(mailbox)) and position('@' in mailbox)>1),
 since timestamptz NOT NULL CHECK(isfinite(since)), ticket uuid UNIQUE, expires timestamptz,
 operator_id uuid REFERENCES auth.users, generation uuid NOT NULL DEFAULT gen_random_uuid(),
 sealed text, cursor_token text, last_success timestamptz, last_attempt timestamptz, failed boolean NOT NULL DEFAULT false
);
CREATE TABLE people_private.recruits(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), casino_id uuid NOT NULL REFERENCES people_private.recruit_sites,
 hrm_number bigint,legacy_sender boolean NOT NULL DEFAULT false, UNIQUE(casino_id,hrm_number),ref bigint GENERATED ALWAYS AS IDENTITY, fields jsonb NOT NULL, employee_id uuid UNIQUE REFERENCES public.employees,
 revision int NOT NULL DEFAULT 1, review boolean NOT NULL DEFAULT true, UNIQUE(casino_id,id)
);
CREATE TABLE people_private.recruit_sources(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),casino_id uuid NOT NULL,candidate uuid NOT NULL,source text NOT NULL,external_id text NOT NULL,
 received timestamptz NOT NULL,reply_to text,observations jsonb NOT NULL,
 UNIQUE(casino_id,source,external_id),FOREIGN KEY(casino_id,candidate) REFERENCES people_private.recruits(casino_id,id)
);
CREATE TABLE people_private.recruit_docs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_id uuid NOT NULL REFERENCES people_private.recruit_sources,
 kind text NOT NULL CHECK(kind IN ('pdf','docx','txt','png','jpg','bin')), payload bytea NOT NULL CHECK(octet_length(payload) BETWEEN 1 AND 33554432)
);
CREATE TABLE people_private.applications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_id uuid NOT NULL REFERENCES people_private.recruit_sources,
 position text NOT NULL CHECK(length(position) BETWEEN 1 AND 100),stage text NOT NULL DEFAULT 'New' CHECK(stage IN
 ('New','Reviewed','First Response','Interview Invited','Interview Scheduled','Waiting List','Not Suitable','Internship Started')),
 legacy_id bigint, interview_at timestamptz, UNIQUE(source_id,legacy_id)
);
CREATE UNIQUE INDEX recruit_new_position ON people_private.applications(source_id,position) WHERE legacy_id IS NULL;
CREATE TABLE people_private.recruit_snapshot(
 casino_id uuid PRIMARY KEY REFERENCES people_private.recruit_sites,
 imported_at timestamptz NOT NULL DEFAULT now(), fingerprint text NOT NULL,
 archive jsonb NOT NULL, links jsonb NOT NULL, receipts jsonb NOT NULL
);
CREATE TABLE people_private.recruit_log(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,casino_id uuid NOT NULL REFERENCES public.casinos,
 actor uuid, event_time timestamptz DEFAULT now(), action text NOT NULL,candidate uuid,details jsonb
);
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['recruit_snapshot','recruit_sites','recruits','recruit_sources','recruit_docs','applications','recruit_log'] LOOP
 EXECUTE format('ALTER TABLE people_private.%I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('REVOKE ALL ON people_private.%I FROM PUBLIC,anon,authenticated',tab);
 END LOOP;
END $$;
CREATE INDEX recruit_sources_person ON people_private.recruit_sources(casino_id,candidate,received);
CREATE INDEX recruit_doc_source ON people_private.recruit_docs(source_id);
CREATE INDEX recruit_log_subject ON people_private.recruit_log(casino_id,candidate,event_time);
--> statement-breakpoint
CREATE FUNCTION people_private.recruit_allowed(c uuid,u uuid,w boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(u IS NOT NULL AND people_private.local_scope(u,c)
 AND (people_private.role_is(u,ARRAY['super_admin']) OR (people_private.role_is(u,ARRAY['hr']) AND EXISTS (
 SELECT FROM public.effective_module_perms(u) p WHERE module_key='staff_master' AND can_view AND (NOT w OR can_write)
 AND day_horizon::text='all'))) AND EXISTS(SELECT FROM people_private.recruit_sites WHERE casino_id=c AND enabled),false)
$$;
REVOKE ALL ON FUNCTION people_private.recruit_allowed(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION people_private.recruit_add(c uuid,src text,d jsonb,actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cid uuid; sid uuid; f jsonb:=d->'fields'; doc jsonb; roles jsonb:=d->'positions';
 contact text:=nullif(trim(d->>'reply'),''); eid text:=d->>'key'; ts timestamptz:=(d->>'received')::timestamptz;
 matches uuid[]; found_match boolean:=false; is_review boolean; n int:=0;
BEGIN
 IF src NOT IN ('Gmail','Manual') OR nullif(eid,'') IS NULL OR jsonb_typeof(f) IS DISTINCT FROM 'object'
 OR length(f::text)>60000 OR jsonb_typeof(roles) IS DISTINCT FROM 'array' OR jsonb_array_length(roles)>12 OR NOT isfinite(ts) THEN RAISE EXCEPTION 'Invalid intake'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('applicants:'||c::text,0));
 SELECT candidate INTO cid FROM people_private.recruit_sources WHERE casino_id=c AND source=src AND external_id=eid;
 IF FOUND THEN RETURN jsonb_build_object('id',cid,'duplicate',true); END IF;
 -- A sender address cannot identify a candidate. Never guess a link to staff.
 SELECT array_agg(id) INTO matches FROM people_private.recruits WHERE casino_id=c AND (
 (nullif(trim(f->>'phone'),'') IS NOT NULL AND regexp_replace(fields->>'phone','[ ()-]','','g')=regexp_replace(f->>'phone','[ ()-]','','g')) OR
 (nullif(trim(f->>'email'),'') IS NOT NULL AND lower(trim(fields->>'email'))=lower(trim(f->>'email'))) OR
 (nullif(trim(f->>'name'),'') IS NOT NULL AND lower(trim(fields->>'name'))=lower(trim(f->>'name'))));
 IF src='Gmail' AND cardinality(matches)=1 AND NOT coalesce((d->>'review')::boolean,false) THEN
 SELECT id INTO cid FROM people_private.recruits WHERE casino_id=c AND id=matches[1] AND employee_id IS NULL AND NOT legacy_sender AND NOT review
 AND lower(trim(fields->>'name'))=lower(nullif(trim(f->>'name'),''))
 AND lower(trim(fields->>'email'))=lower(nullif(trim(f->>'email'),''))
 AND regexp_replace(fields->>'phone','[ ()-]','','g')=nullif(regexp_replace(f->>'phone','[ ()-]','','g'),'');
 found_match:=FOUND;
 END IF;
 is_review:=coalesce((d->>'review')::boolean,false) OR nullif(trim(f->>'name'),'') IS NULL OR jsonb_array_length(roles)=0;
 IF NOT found_match THEN
 INSERT INTO people_private.recruits(casino_id,fields,review) VALUES(c,f,is_review OR matches IS NOT NULL OR src='Gmail') RETURNING id INTO cid;
 ELSE
 UPDATE people_private.recruits SET revision=revision+1,review=review OR is_review WHERE id=cid;
 END IF;
 INSERT INTO people_private.recruit_sources(casino_id,candidate,source,external_id,received,reply_to,observations)
 VALUES(c,cid,src,eid,ts,contact,f) RETURNING id INTO sid;
 INSERT INTO people_private.applications(source_id,position)
 SELECT DISTINCT sid,trim(value) FROM jsonb_array_elements_text(CASE WHEN jsonb_array_length(roles)=0 THEN '["Unassigned"]'::jsonb ELSE roles END);
 FOR doc IN SELECT value FROM jsonb_array_elements(d->'docs') LOOP
 n:=n+1; IF n>8 OR octet_length(decode(doc->>'data','base64'))>8388608 OR doc->>'kind'='bin' THEN RAISE EXCEPTION 'Too many documents';END IF;
 INSERT INTO people_private.recruit_docs(source_id,kind,payload) VALUES(sid,doc->>'kind',decode(doc->>'data','base64'));
 END LOOP;
 INSERT INTO people_private.recruit_log(casino_id,actor,action,candidate,details)
 VALUES(c,actor,src,cid,jsonb_build_object('source',sid,'possible',CASE WHEN NOT found_match THEN matches END));
 RETURN jsonb_build_object('id',cid,'duplicate',false);
END $$;
REVOKE ALL ON FUNCTION people_private.recruit_add(uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;

--> statement-breakpoint
CREATE FUNCTION public.cms_candidates(p_casino uuid,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u uuid:=auth.uid(); c uuid:=p_casino; a text:=p_action; d jsonb:=p_data;
 r people_private.recruits; s people_private.recruit_sites; x jsonb; y uuid; note text; ticket_id uuid;
BEGIN
 IF a='enabled' THEN RETURN to_jsonb(people_private.recruit_allowed(c,u,false)); END IF;
 IF NOT people_private.recruit_allowed(c,u,a NOT IN ('List','Profile','Download','Staff')) THEN RAISE EXCEPTION 'HR access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT s FROM people_private.recruit_sites WHERE casino_id=c AND enabled FOR UPDATE;
 IF a='Staff' THEN
 RETURN coalesce((SELECT jsonb_build_object('id',id) FROM people_private.recruits WHERE casino_id=c AND employee_id=(d->>'employee')::uuid),'{}');
 ELSIF a='List' THEN
 RETURN jsonb_build_object('mailbox',s.mailbox,'connected',s.sealed IS NOT NULL AND people_private.recruit_allowed(c,s.operator_id,true),'since',s.since,'last',s.last_success,'failed',s.failed,
 'write',people_private.recruit_allowed(c,u,true),'rows',coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY z.last DESC,z.ref DESC) FROM (
 SELECT b.id,b.ref,b.hrm_number,b.fields->>'name' AS name,b.fields->>'phone' AS phone,b.fields->>'email' AS email,b.employee_id,b.review,
 min(m.received) AS first,max(m.received) AS last,count(DISTINCT m.id) AS sources,
 jsonb_agg(jsonb_build_object('position',ap.position,'stage',ap.stage) ORDER BY m.received DESC,ap.position) AS jobs
 FROM people_private.recruits b JOIN people_private.recruit_sources m ON m.candidate=b.id AND m.casino_id=c
 JOIN people_private.applications ap ON ap.source_id=m.id WHERE b.casino_id=c GROUP BY b.id) z),'[]'));
 ELSIF a IN ('Connect','Disconnect') THEN
 IF a='Connect' THEN ticket_id:=gen_random_uuid(); END IF;
 UPDATE people_private.recruit_sites SET ticket=ticket_id,expires=now()+interval '10 minutes',operator_id=u,
 generation=gen_random_uuid(),sealed=NULL, cursor_token=NULL,failed=false WHERE casino_id=c;
 INSERT INTO people_private.recruit_log(casino_id,actor,action) VALUES(c,u,a);
 RETURN jsonb_build_object('ticket',ticket_id);
 ELSIF a='New' THEN
 IF nullif(trim(d#>>'{fields,name}'),'') IS NULL THEN RAISE EXCEPTION 'Name required'; END IF;
 RETURN people_private.recruit_add(c,'Manual',jsonb_build_object('fields',d->'fields','received',now(),'key',(d->>'key')::uuid,'positions',d->'positions'),u);
 END IF;
 SELECT * INTO STRICT r FROM people_private.recruits WHERE id=(d->>'id')::uuid AND casino_id=c FOR UPDATE;
 IF a='Profile' THEN
 RETURN to_jsonb(r)||jsonb_build_object('applications',(SELECT jsonb_agg(jsonb_build_object('id',ap.id,'stage',ap.stage,'position',ap.position,
 'interview',ap.interview_at,'source',m.source,'received',m.received,'reply',m.reply_to,'observed',m.observations,
 'docs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind)) FROM people_private.recruit_docs f WHERE f.source_id=m.id),'[]'))
 ORDER BY m.received DESC,ap.position)
 FROM people_private.applications ap JOIN people_private.recruit_sources m ON m.id=ap.source_id WHERE m.candidate=r.id AND m.casino_id=c),
 'history',(SELECT jsonb_agg(jsonb_build_object('at',event_time,'action',action,'note',details->>'note','stage',details->>'stage','possible',details->'possible')
 ORDER BY event_time DESC,event_id DESC) FROM people_private.recruit_log WHERE candidate=r.id AND casino_id=c));
 ELSIF a='Download' THEN
 IF coalesce((d->>'offset')::int,0)<0 OR coalesce((d->>'offset')::int,0)%393216<>0 THEN RAISE EXCEPTION 'Invalid offset'; END IF;
 SELECT jsonb_build_object('kind',f.kind,'size',octet_length(f.payload),'data',encode(substring(f.payload FROM 1+coalesce((d->>'offset')::int,0) FOR 393216),'base64')) INTO STRICT x FROM people_private.recruit_docs f
 JOIN people_private.recruit_sources m ON m.id=f.source_id WHERE m.casino_id=c AND m.candidate=r.id AND f.id=(d->>'doc')::uuid AND coalesce((d->>'offset')::int,0)<octet_length(f.payload);
 INSERT INTO people_private.recruit_log(casino_id,actor,action,candidate,details) VALUES(c,u,a,r.id,jsonb_build_object('doc',d->>'doc','offset',coalesce((d->>'offset')::int,0)));
 RETURN x;
 END IF;
 IF r.revision IS DISTINCT FROM (d->>'revision')::int THEN RAISE EXCEPTION 'Profile changed. Refresh first'; END IF;
 IF a='Application' THEN
 UPDATE people_private.applications ap SET stage=d->>'stage',position=trim(d->>'position') FROM people_private.recruit_sources m
 WHERE ap.source_id=m.id AND m.candidate=r.id AND m.casino_id=c AND ap.id=(d->>'application')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Application unavailable'; END IF;
 x:=jsonb_build_object('application',d->>'application','position',d->>'position','stage',d->>'stage');
 ELSIF a='Verify' THEN
 IF jsonb_typeof(d->'fields') IS DISTINCT FROM 'object' OR nullif(trim(d#>>'{fields,name}'),'') IS NULL OR length((d->'fields')::text)>60000 THEN RAISE EXCEPTION 'Check details'; END IF;
 x:=jsonb_build_object('prior',r.fields);
 UPDATE people_private.recruits SET fields=r.fields||(d->'fields'),review=false WHERE id=r.id;
 ELSIF a='Link' THEN
 y:=(d->>'employee')::uuid;
 IF r.review OR r.employee_id IS NOT NULL OR NOT EXISTS(SELECT FROM public.employees WHERE id=y AND casino_id=c AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Verify candidate and local employee'; END IF;
 UPDATE people_private.recruits SET employee_id=y WHERE id=r.id;
 x:=jsonb_build_object('employee',y);
 ELSIF a='Unlink' AND r.employee_id IS NOT NULL THEN
 UPDATE people_private.recruits SET employee_id=NULL WHERE id=r.id;
 x:=jsonb_build_object('employee',r.employee_id);
 ELSIF a='Note' THEN
 note:=trim(d->>'note'); IF coalesce(length(note),0) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Note required'; END IF;
 x:=jsonb_build_object('note',note);
 ELSE RAISE EXCEPTION 'Unknown request'; END IF;
 UPDATE people_private.recruits SET revision=revision+1 WHERE id=r.id;
 INSERT INTO people_private.recruit_log(casino_id,actor,action,candidate,details) VALUES(c,u,a,r.id,x);
 RETURN jsonb_build_object('id',r.id);
END $$;
REVOKE ALL ON FUNCTION public.cms_candidates(uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_candidates(uuid,text,jsonb) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_recruit_worker(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE d jsonb:=p_data;a text:=p_action;s people_private.recruit_sites;
BEGIN
 IF a='Sites' THEN RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('site',casino_id,'generation',generation,'mailbox',mailbox,'since',since,'sealed',sealed,'cursor',cursor_token)) FROM people_private.recruit_sites WHERE enabled AND sealed IS NOT NULL AND people_private.recruit_allowed(casino_id,operator_id,true)),'[]'); END IF;
 IF a IN ('Begin','Finish') THEN
 SELECT * INTO STRICT s FROM people_private.recruit_sites WHERE enabled AND ticket=(d->>'ticket')::uuid AND expires>now() FOR UPDATE;
 ELSE
 SELECT * INTO STRICT s FROM people_private.recruit_sites WHERE enabled AND casino_id=(d->>'site')::uuid AND generation=(d->>'generation')::uuid AND sealed IS NOT NULL FOR UPDATE;
 END IF;
 IF NOT people_private.recruit_allowed(s.casino_id,s.operator_id,true) THEN RAISE EXCEPTION 'Connection unavailable'; END IF;
 IF a='Begin' THEN RETURN jsonb_build_object('site',s.casino_id,'mailbox',s.mailbox,'generation',s.generation); END IF;
 IF s.mailbox IS DISTINCT FROM lower(d->>'mailbox') THEN RAISE EXCEPTION 'Wrong inbox'; END IF;
 IF a IN ('Seen','Import') AND EXISTS (SELECT FROM people_private.recruit_snapshot WHERE casino_id=s.casino_id AND receipts ? (d->>'key')) THEN
 IF a='Seen' THEN RETURN 'true'; END IF;
 RETURN jsonb_build_object('duplicate',true);
 END IF;
 IF a='Seen' THEN RETURN to_jsonb(EXISTS(SELECT FROM people_private.recruit_sources WHERE casino_id=s.casino_id AND source='Gmail' AND external_id=d->>'key')); END IF;
 IF a='Finish' AND length(d->>'sealed')>30 THEN
 UPDATE people_private.recruit_sites SET sealed=d->>'sealed',ticket=NULL,expires=NULL WHERE casino_id=s.casino_id;
 INSERT INTO people_private.recruit_log(casino_id,actor,action) VALUES(s.casino_id,s.operator_id,'Connected');
 ELSIF a='Import' AND (d->>'received')::timestamptz BETWEEN s.since AND now()+interval '5 minutes' THEN
 RETURN people_private.recruit_add(s.casino_id,'Gmail',d,NULL);
 ELSIF a='Page' THEN
 UPDATE people_private.recruit_sites SET cursor_token=d->>'next',last_attempt=now(),last_success=CASE WHEN d->>'next' IS NULL THEN now() ELSE last_success END,failed=false WHERE casino_id=s.casino_id;
 ELSIF a='Failure' THEN
 UPDATE people_private.recruit_sites SET failed=true,last_attempt=now(),cursor_token=NULL WHERE casino_id=s.casino_id;
 ELSE RAISE EXCEPTION 'Rejected'; END IF;
 RETURN 'true';
END $$;
REVOKE ALL ON FUNCTION public.cms_recruit_worker(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cms_recruit_worker(text,jsonb) TO service_role;
