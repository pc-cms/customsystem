-- Arusha only. One signed snapshot, no changes to employees, legacy intake or mailbox state.
SET LOCAL lock_timeout='4s';
--> statement-breakpoint
CREATE TABLE people_private.aru_intake_parts (
 batch text not null, f bigint not null, n int not null,
 payload bytea not null, created timestamptz not null default clock_timestamp(),
 primary key(batch,f,n), check (octet_length(payload) between 1 and 393216),
 check (f>=0 and n between 0 and 90 and length(batch)=64)
);
--> statement-breakpoint
ALTER TABLE people_private.aru_intake_parts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.aru_intake_parts FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION public.cms_aru_snapshot(op text,b text,fid bigint,part int,content text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,people_private,pg_temp AS $proc$
DECLARE
 c uuid; s recruit_sites; previous text; chunk bytea; packet jsonb; a jsonb; x jsonb; j jsonb;
 root jsonb:='{}'; src jsonb:='{}'; apps jsonb:='{}'; docs jsonb:='{}'; receipts jsonb;
 uid uuid; sid uuid; k text; result jsonb; size_bytes bigint:=0; stamp text;
BEGIN
 IF b IS NULL OR b !~ '^[0-9a-f]{64}$' OR op IS NULL OR op NOT IN ('put','verify','commit','clear') THEN RAISE EXCEPTION 'invalid batch'; END IF;
 SELECT id INTO STRICT c FROM public.casinos WHERE slug='arusha';
 SELECT * INTO STRICT s FROM recruit_sites WHERE casino_id=c FOR UPDATE;
 IF op='put' AND part=0 AND fid=0 THEN DELETE FROM aru_intake_parts WHERE created<now()-interval '24 hours'; END IF;
 IF op='clear' THEN DELETE FROM aru_intake_parts WHERE batch=b; RETURN '{"cleared":true}'::jsonb; END IF;
 SELECT fingerprint INTO previous FROM recruit_snapshot WHERE casino_id=c;
 IF FOUND THEN
  IF previous=b THEN RETURN '{"state":"already_imported"}'::jsonb; END IF;
  RAISE EXCEPTION 'another snapshot exists';
 END IF;
 IF NOT s.enabled OR s.sealed IS NOT NULL OR s.ticket IS NOT NULL OR
 EXISTS(SELECT FROM recruits WHERE casino_id=c) OR EXISTS(SELECT FROM recruit_sources WHERE casino_id=c) THEN
  RAISE EXCEPTION 'city no longer empty or available';
 END IF;
 IF op='put' THEN
   IF part>=90 OR length(content)>524288 THEN RAISE EXCEPTION 'oversize'; END IF;
   chunk:=decode(content,'base64');
   INSERT INTO aru_intake_parts(batch,f,n,payload) VALUES(b,fid,part,chunk)
     ON CONFLICT(batch,f,n) DO NOTHING;
   IF NOT EXISTS(SELECT FROM aru_intake_parts WHERE batch=b AND f=fid AND n=part AND payload=chunk) THEN RAISE EXCEPTION 'conflicting duplicate'; END IF;
   RETURN jsonb_build_object('sha',encode(sha256(chunk),'hex'));
 END IF;
 IF op='commit' AND NOT EXISTS(SELECT FROM aru_intake_parts WHERE batch=b AND f=0 AND n=90 AND payload=decode(b,'hex') AND created>now()-interval '30 minutes') THEN RAISE EXCEPTION 'rehearsal required'; END IF;
 SELECT string_agg(payload,''::bytea ORDER BY n) INTO chunk FROM aru_intake_parts WHERE batch=b AND f=0 AND n<90;
 IF encode(sha256(chunk),'hex') IS DISTINCT FROM b THEN RAISE EXCEPTION 'invalid manifest'; END IF;
 packet:=convert_from(chunk,'utf8')::jsonb; a:=packet->'archive';
 IF packet->>'city' IS DISTINCT FROM 'arusha' OR jsonb_typeof(a->'candidates') IS DISTINCT FROM 'array'
 OR coalesce(jsonb_array_length(a->'messages'),0)<1 OR coalesce(jsonb_array_length(packet->'active'),0)<1
 OR EXISTS(SELECT FROM jsonb_each(a) z, lateral jsonb_array_elements(z.value) t WHERE t ? 'branch_id' AND t->>'branch_id' IS DISTINCT FROM 'ARU')
 OR EXISTS(SELECT FROM jsonb_array_elements(a->'messages') m WHERE lower(m->>'mailbox') IS DISTINCT FROM s.mailbox OR coalesce((m->>'synthetic')::boolean,true) OR coalesce((m->>'received_at')::timestamptz,'-infinity')<s.since OR nullif(m->>'gmail_id','') IS NULL)
 THEN RAISE EXCEPTION 'scope'; END IF;
 SELECT jsonb_object_agg(m->>'gmail_id',m->'id') INTO receipts FROM jsonb_array_elements(a->'messages') m;
 IF (SELECT count(*) FROM jsonb_object_keys(receipts))<>jsonb_array_length(a->'messages') THEN RAISE EXCEPTION 'mail identity'; END IF;
 BEGIN
  FOR x IN SELECT * FROM jsonb_array_elements(packet->'active') LOOP
   INSERT INTO recruits(casino_id,fields,review,hrm_number,legacy_sender)
    VALUES(c,x->'fields',(x->>'review')::boolean,(x->>'id')::bigint,
      EXISTS(SELECT FROM jsonb_array_elements(a->'candidate_fields') y WHERE y->>'candidate_id'=x->>'id' AND y->>'field'='email' AND y->>'source_type'='email-sender'))
    RETURNING id INTO uid;
   root:=root||jsonb_build_object(x->>'id',uid);
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(a->'candidates') LOOP
    k:=x->>'id'; uid:=(root->>(packet->'roots'->>k))::uuid;
    IF uid IS NULL THEN RAISE EXCEPTION 'unknown candidate'; END IF;
    root:=root||jsonb_build_object(k,uid);
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(packet->'sources') LOOP
   k:=(x->>'message_id')||'/'||(x->>'candidate_id');
   INSERT INTO recruit_sources(casino_id,candidate,source,external_id,received,observations)
    VALUES(c,(root->>(x->>'candidate_id'))::uuid,'Arusha HRM',k,(x->>'received')::timestamptz,jsonb_build_object('HRM',x->>'candidate_id')) RETURNING id INTO sid;
   src:=src||jsonb_build_object(k,sid);
   FOR j IN SELECT * FROM jsonb_array_elements(x->'apps') LOOP
    INSERT INTO applications(source_id,position,stage,legacy_id,interview_at)
      VALUES(sid,j->>'title',j->>'stage',(j->>'id')::bigint,(j->>'interview')::timestamptz) RETURNING id INTO uid;
    apps:=apps||jsonb_build_object(j->>'id',uid);
   END LOOP;
   FOR j IN SELECT * FROM jsonb_array_elements(x->'docs') LOOP
    IF (j->>'file')::bigint<=0 OR (a->'documents'->((j->>'file')::int-1)->>'id') IS DISTINCT FROM j->>'id' OR (a->'documents'->((j->>'file')::int-1)->>'sha256') IS DISTINCT FROM j->>'sha256' OR (a->'documents'->((j->>'file')::int-1)->>'candidate_id') IS DISTINCT FROM x->>'candidate_id' OR (a->'documents'->((j->>'file')::int-1)->>'message_id') IS DISTINCT FROM x->>'message_id' THEN RAISE EXCEPTION 'invalid file id'; END IF;
    SELECT string_agg(payload,''::bytea ORDER BY n) INTO chunk FROM aru_intake_parts WHERE batch=b AND f=(j->>'file')::bigint;
    IF chunk IS NULL OR encode(sha256(chunk),'hex') IS DISTINCT FROM j->>'sha256' THEN RAISE EXCEPTION 'attachment checksum'; END IF;
    INSERT INTO recruit_docs(source_id,kind,payload) VALUES(sid,j->>'kind',chunk) RETURNING id,encode(sha256(payload),'hex') INTO uid,stamp;
    IF stamp IS DISTINCT FROM j->>'sha256' THEN RAISE EXCEPTION 'write mismatch'; END IF;
    docs:=docs||jsonb_build_object(j->>'id',uid); size_bytes:=size_bytes+octet_length(chunk);
   END LOOP;
  END LOOP;
  INSERT INTO recruit_log(casino_id,candidate,event_time,action,details)
   SELECT c,(root->>(e->>'root'))::uuid,(e->>'at')::timestamptz,e->>'action',jsonb_strip_nulls(jsonb_build_object('hrm',e->'id','note',e->'note')) FROM jsonb_array_elements(packet->'events') e;
  IF EXISTS(SELECT FROM recruit_log WHERE casino_id=c AND details ? 'hrm' AND candidate IS NULL) THEN RAISE EXCEPTION 'invalid history'; END IF;
  result:=jsonb_build_object('people',(SELECT count(*) FROM recruits WHERE casino_id=c),
    'sources',(SELECT count(*) FROM recruit_sources WHERE casino_id=c),
    'applications',(SELECT count(*) FROM applications u JOIN recruit_sources r ON r.id=u.source_id WHERE r.casino_id=c),
    'documents',(SELECT count(*) FROM recruit_docs d JOIN recruit_sources r ON r.id=d.source_id WHERE r.casino_id=c),
    'bytes',size_bytes,'events',jsonb_array_length(packet->'events'),'mail',jsonb_array_length(a->'messages'));
  IF result IS DISTINCT FROM packet->'totals'
    OR (SELECT count(*) FROM recruit_log WHERE casino_id=c AND candidate IS NOT NULL)<>jsonb_array_length(packet->'events')
    OR (SELECT count(*) FROM jsonb_object_keys(docs))<>jsonb_array_length(a->'documents')
    OR (SELECT count(*) FROM jsonb_object_keys(apps))<>jsonb_array_length(a->'applications')
    OR (SELECT count(*) FROM jsonb_object_keys(root))<>jsonb_array_length(a->'candidates') THEN RAISE EXCEPTION 'totals'; END IF;
  INSERT INTO recruit_snapshot(casino_id,fingerprint,archive,links,receipts) VALUES(c,b,a,jsonb_build_object('people',root,'sources',src,'applications',apps,'documents',docs),receipts);
  IF op='verify' THEN RAISE EXCEPTION USING ERRCODE='ZHR01',MESSAGE='dry run'; END IF;
 EXCEPTION WHEN SQLSTATE 'ZHR01' THEN
   IF op<>'verify' THEN RAISE; END IF;
   INSERT INTO aru_intake_parts(batch,f,n,payload) VALUES(b,0,90,decode(b,'hex')) ON CONFLICT(batch,f,n) DO UPDATE SET created=clock_timestamp();
   RETURN result||'{"state":"verified_rolled_back"}'::jsonb;
 END;
 DELETE FROM aru_intake_parts WHERE batch=b;
 RETURN result||'{"state":"committed"}'::jsonb;
END $proc$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_aru_snapshot(text,text,bigint,int,text) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_aru_snapshot(text,text,bigint,int,text) TO service_role;

