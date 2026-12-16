DO $$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='people_private.recruit_allowed(uuid,uuid,boolean)'::regprocedure) IS DISTINCT FROM '7ceef5146cca6a3d23ec448ed71073f2' OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.cms_candidates(uuid,text,jsonb)'::regprocedure) IS DISTINCT FROM 'e8ba8dc933023d7a6c37f03f2c55da7d' OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.cms_recruit_worker(text,jsonb)'::regprocedure) IS DISTINCT FROM '742c51cbd745373eee66ebb14e651476' THEN RAISE EXCEPTION 'Recruitment source changed. Rebase.'; END IF; END $$;
-- Only primary-site managers with Staff Master write access can manage mail.
SET LOCAL lock_timeout='3s';
ALTER TABLE people_private.recruit_sites ADD COLUMN awaiting_first_login boolean NOT NULL DEFAULT false;
CREATE FUNCTION people_private.primary_staff_site(c uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.profiles WHERE user_id=u AND casino_id=c AND disabled_at IS NULL)
$$;
REVOKE ALL ON FUNCTION people_private.primary_staff_site(uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION people_private.city_manager(c uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.primary_staff_site(c,u) AND people_private.role_is(u,ARRAY['manager'])
 AND EXISTS(SELECT FROM public.effective_module_perms(u) WHERE module_key='staff_master' AND can_view AND can_write)
$$;
REVOKE ALL ON FUNCTION people_private.city_manager(uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION people_private.inbox_operator(c uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.recruit_allowed(c,u,true) OR people_private.city_manager(c,u)
$$;
REVOKE ALL ON FUNCTION people_private.inbox_operator(uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION people_private.pending_aru(c uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.casinos WHERE id=c AND slug='arusha')
 AND NOT EXISTS(SELECT FROM people_private.recruit_snapshot WHERE casino_id=c)
$$;
REVOKE ALL ON FUNCTION people_private.pending_aru(uuid) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_recruit_inbox(p_casino uuid,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c uuid:=p_casino; u uuid:=auth.uid(); s people_private.recruit_sites; city text; t uuid; domain_name text;
BEGIN
 IF NOT people_private.city_manager(c,u) THEN RAISE EXCEPTION 'City manager required' USING ERRCODE='42501'; END IF;
 SELECT slug INTO STRICT city FROM public.casinos WHERE id=c AND slug IN ('arusha','dodoma','mbeya','mwanza');
 -- The service separately verifies the Google account against the trusted site origin.
 IF city='mwanza' AND p_action='Connect' AND NOT EXISTS (SELECT FROM people_private.recruit_sites WHERE casino_id=c) THEN
   SELECT split_part(rs.mailbox,'@',2) INTO STRICT domain_name
   FROM people_private.recruit_sites rs JOIN public.casinos a ON a.id=rs.casino_id
   WHERE a.slug='arusha' AND split_part(rs.mailbox,'@',1)='hr.'||a.slug;
   IF nullif(domain_name,'') IS NULL THEN RAISE EXCEPTION 'Site unavailable'; END IF;
   -- First use only. An explicitly disabled site stays disabled.
   INSERT INTO people_private.recruit_sites(casino_id,mailbox,since,awaiting_first_login)
   VALUES(c,'hr.'||city||'@'||domain_name,now(),true) ON CONFLICT(casino_id) DO NOTHING;
 END IF;
 SELECT * INTO s FROM people_private.recruit_sites WHERE casino_id=c FOR UPDATE;
 IF (s.enabled IS FALSE AND NOT s.awaiting_first_login) OR (s.casino_id IS NULL AND NOT (p_action='Status' AND city='mwanza'))
    OR split_part(s.mailbox,'@',1) <> ('hr.'||city) THEN RAISE EXCEPTION 'Site unavailable'; END IF;
 IF p_action='Status' THEN
   RETURN jsonb_build_object('connected',s.sealed IS NOT NULL AND people_private.inbox_operator(c,s.operator_id),
    'failed',coalesce(s.failed,false),'last',s.last_success,'pending',people_private.pending_aru(c));
 ELSIF p_action='Connect' THEN
   IF people_private.pending_aru(c) OR (s.sealed IS NOT NULL AND people_private.inbox_operator(c,s.operator_id))
      THEN RAISE EXCEPTION 'Check transfer or connection'; END IF;
   t:=gen_random_uuid();
 ELSIF p_action IS DISTINCT FROM 'Disconnect' THEN RAISE EXCEPTION 'Invalid operation';
 END IF;
 UPDATE people_private.recruit_sites SET ticket=t,expires=CASE WHEN t IS NOT NULL THEN now()+interval '10 minutes' END,
   operator_id=u,generation=gen_random_uuid(),sealed=NULL,cursor_token=NULL,failed=false WHERE casino_id=c AND (enabled OR awaiting_first_login);
 INSERT INTO people_private.recruit_log(casino_id,actor,action) VALUES(c,u,p_action);
 RETURN jsonb_build_object('ticket',t);
END $$;
REVOKE ALL ON FUNCTION public.cms_recruit_inbox(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_recruit_inbox(uuid,text) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.recruit_allowed(c uuid,u uuid,w boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(u IS NOT NULL AND people_private.primary_staff_site(c,u)
 AND (people_private.role_is(u,ARRAY['super_admin']) OR (people_private.role_is(u,ARRAY['hr']) AND EXISTS (
 SELECT FROM public.effective_module_perms(u) p WHERE module_key='staff_master' AND can_view AND (NOT w OR can_write)
 AND day_horizon::text='all'))) AND EXISTS(SELECT FROM people_private.recruit_sites WHERE casino_id=c AND enabled),false)
$$;
REVOKE ALL ON FUNCTION people_private.recruit_allowed(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_candidates(p_casino uuid,p_action text,p_data jsonb DEFAULT '{}')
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
 RETURN jsonb_build_object('mailbox',s.mailbox,'pending',people_private.pending_aru(c),'connected',s.sealed IS NOT NULL AND people_private.inbox_operator(c,s.operator_id),'since',s.since,'last',s.last_success,'failed',s.failed,
 'write',people_private.recruit_allowed(c,u,true),'rows',coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY z.last DESC,z.ref DESC) FROM (
 SELECT b.id,b.ref,b.hrm_number,b.fields->>'name' AS name,b.fields->>'phone' AS phone,b.fields->>'email' AS email,b.employee_id,b.review,
 min(m.received) AS first,max(m.received) AS last,count(DISTINCT m.id) AS sources,
 jsonb_agg(jsonb_build_object('position',ap.position,'stage',ap.stage) ORDER BY m.received DESC,ap.position) AS jobs
 FROM people_private.recruits b JOIN people_private.recruit_sources m ON m.candidate=b.id AND m.casino_id=c
 JOIN people_private.applications ap ON ap.source_id=m.id WHERE b.casino_id=c GROUP BY b.id) z),'[]'));
 ELSIF a IN ('Connect','Disconnect') THEN
 IF a='Connect' AND (people_private.pending_aru(c) OR (s.sealed IS NOT NULL AND people_private.inbox_operator(c,s.operator_id))) THEN RAISE EXCEPTION 'Check transfer or connection'; END IF;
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
CREATE OR REPLACE FUNCTION public.cms_recruit_worker(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE d jsonb:=p_data;a text:=p_action;s people_private.recruit_sites;
BEGIN
 IF a='Sites' THEN RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('site',casino_id,'generation',generation,'mailbox',mailbox,'since',since,'sealed',sealed,'cursor',cursor_token)) FROM people_private.recruit_sites WHERE enabled AND sealed IS NOT NULL AND people_private.inbox_operator(casino_id,operator_id)),'[]'); END IF;
 IF a IN ('Begin','Finish') THEN
 SELECT * INTO STRICT s FROM people_private.recruit_sites WHERE (enabled OR awaiting_first_login) AND ticket=(d->>'ticket')::uuid AND expires>now() FOR UPDATE;
 ELSE
 SELECT * INTO STRICT s FROM people_private.recruit_sites WHERE enabled AND casino_id=(d->>'site')::uuid AND generation=(d->>'generation')::uuid AND sealed IS NOT NULL FOR UPDATE;
 END IF;
 IF NOT people_private.inbox_operator(s.casino_id,s.operator_id) THEN RAISE EXCEPTION 'Connection unavailable'; END IF;
 IF a='Begin' THEN RETURN jsonb_build_object('site',s.casino_id,'mailbox',s.mailbox,'generation',s.generation,'manager',NOT people_private.recruit_allowed(s.casino_id,s.operator_id,true)); END IF;
 IF s.mailbox IS DISTINCT FROM lower(d->>'mailbox') THEN RAISE EXCEPTION 'Wrong inbox'; END IF;
 IF a IN ('Seen','Import') AND EXISTS (SELECT FROM people_private.recruit_snapshot WHERE casino_id=s.casino_id AND receipts ? (d->>'key')) THEN
 IF a='Seen' THEN RETURN 'true'; END IF;
 RETURN jsonb_build_object('duplicate',true);
 END IF;
 IF a='Seen' THEN RETURN to_jsonb(EXISTS(SELECT FROM people_private.recruit_sources WHERE casino_id=s.casino_id AND source='Gmail' AND external_id=d->>'key')); END IF;
 IF a='Finish' AND length(d->>'sealed')>30 THEN
 UPDATE people_private.recruit_sites SET enabled=true,awaiting_first_login=false,sealed=d->>'sealed',ticket=NULL,expires=NULL WHERE casino_id=s.casino_id;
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
