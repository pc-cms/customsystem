-- Disposable fixture only. Requires synthetic people schema through 0074 and 0076.
SELECT test.ok(NOT EXISTS(SELECT FROM people_private.cctv_sites),'install leaves all sites off');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_cctv_write(uuid,text,jsonb,uuid)','execute'),'no anonymous writes');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.cctv_log','select,insert,update,delete'),'no direct audit access');
INSERT INTO people_private.cctv_sites VALUES(test.id('aru'),true);
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) VALUES
 (test.id('synthetic1'),test.id('aru'),'Synthetic A','Pit','Dealer',0),
 (test.id('synthetic2'),test.id('aru'),'Synthetic B','Pit','Inspector',0);
CREATE FUNCTION test.report_payload() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
 SELECT jsonb_build_object('type',(SELECT id FROM people_private.cctv_types WHERE casino_id=test.id('aru') AND area='game' AND label='Wrong payout'),
 'area','game','kind','Incident','description','Test report','at','2026-10-12T00:10','manager',test.id('manager'),
 'people',jsonb_build_array(jsonb_build_object('id',test.id('synthetic1'),'duty','Dealer'),jsonb_build_object('id',test.id('synthetic2'),'duty','Inspector')))
$$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SELECT test.denied($q$SELECT public.cms_cctv_options(test.id('aru'),'2026-10-11')$q$,'reception cannot read CCTV');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,false);
SELECT test.ok(jsonb_array_length(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'staff')>=2,'staff options');
SELECT test.denied($q$SELECT public.cms_cctv_options(test.id('other'),'2026-10-11')$q$,'foreign site denied');
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Add type','{"area":"floor","label":"Custom"}',test.id('badtype'))$q$,'super admin only');
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Record',jsonb_set(test.report_payload(),'{people,0,id}',to_jsonb(test.id('foreign_employee'))),test.id('badsite'))$q$,'foreign subject denied');
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Record',test.report_payload()||'{"table":"missing"}',test.id('badtable'))$q$,'unknown table denied');
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Record',test.report_payload()||'{"photo":"other"}',test.id('badphoto'))$q$,'foreign photo denied');
SELECT public.cms_cctv_write(test.id('aru'),'Record',test.report_payload(),test.id('newreport'));
SELECT public.cms_cctv_write(test.id('aru'),'Record',test.report_payload(),test.id('newreport'));
SELECT test.ok(jsonb_array_length(public.cms_cctv_feed(test.id('aru'),'2026-10-11','2026-10-12'))=2,'one report two participants, replay safe, overnight EAT');
SELECT test.ok(jsonb_array_length(public.cms_cctv_feed(test.id('aru'),'2026-10-12','2026-10-13'))=0,'excluded next operations day');
RESET ROLE;
CREATE FUNCTION test.review_data() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$SELECT jsonb_build_object('id',incident_id,'employee',employee_id,'version',seq::text,'reason','Test reason') FROM people_private.cctv_log WHERE employee_id=test.id('synthetic1') ORDER BY seq ASC LIMIT 1$$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('manager2')::text,false);
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Coaching',test.review_data(),test.id('foreignMgr'))$q$,'other manager denied');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT public.cms_cctv_write(test.id('aru'),'No violation',test.review_data(),test.id('review'));
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Coaching',test.review_data(),test.id('staleReview'))$q$,'stale review denied');
SELECT test.denied($q$SELECT public.cms_case_open_v2(test.id('aru'),(test.review_data()->>'id')::uuid,test.id('synthetic1'),test.id('manager'),test.id('hr'),test.id('closedLink'))$q$,'closed review cannot be escalated through legacy journal');
SELECT public.cms_case_open_v2(test.id('aru'),(test.review_data()->>'id')::uuid,test.id('synthetic2'),test.id('manager'),test.id('hr'),test.id('linked'));
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_feed(test.id('aru'),'2026-10-11','2026-10-12')) t WHERE t->>'state'='Case linked' AND t->>'matter' IS NOT NULL),'linked matter and original ID');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT test.ok(public.cms_cctv_feed(test.id('aru'),'2026-10-01','2026-11-01',test.id('synthetic1'))#>>'{0,state}'='No violation','HR scoped, separate outcomes');
SELECT test.ok(public.cms_cctv_feed(test.id('aru'),'2026-10-01','2026-11-01',test.id('synthetic1'))#>>'{0,facts}' IS NULL,'no raw facts in HR profile');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
SELECT public.cms_cctv_write(test.id('aru'),'Add type','{"area":"floor","label":"Custom"}',test.id('goodtype'));
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'types') t WHERE t->>'label'='Custom'),'catalogue visible');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM public.incidents WHERE incident='Test report'),'only one source row');

CREATE FUNCTION test.latest_review() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
 SELECT jsonb_build_object('id',incident_id,'employee',employee_id,'version',seq::text,'reason','Fixture response')
 FROM people_private.cctv_log WHERE employee_id=test.id('synthetic1') ORDER BY seq DESC LIMIT 1
$$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
SELECT public.cms_cctv_write(test.id('aru'),'Archive',t,test.id('archive'))
 FROM jsonb_array_elements(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'types') t WHERE t->>'label'='Custom';
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'types') t WHERE t->>'label'='Custom' AND NOT (t->>'active')::boolean),'retire type');
SELECT public.cms_cctv_write(test.id('aru'),'Restore',t,test.id('restore'))
 FROM jsonb_array_elements(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'types') t WHERE t->>'label'='Custom';
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'types') t WHERE t->>'label'='Custom' AND (t->>'active')::boolean),'restore type');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,false);
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_options(test.id('aru'),'2026-10-11')->'staff') s WHERE s->>'number' IS NOT NULL OR s->>'present' IS NOT NULL),'surveillance cannot read staff attendance or HR numbers');
SELECT public.cms_cctv_write(test.id('aru'),'Record',test.report_payload()||'{"kind":"Observation"}',test.id('secondreport'));
SELECT test.ok((SELECT test.latest_review()->>'id'<>test.review_data()->>'id'),'new observation gets separate source');
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT public.cms_cctv_write(test.id('aru'),'Clarification requested',test.latest_review(),test.id('clarify'));
SELECT test.denied($q$SELECT public.cms_cctv_write(test.id('aru'),'Clarified',test.latest_review(),test.id('wrongAuthor'))$q$,'only author responds');
SELECT set_config('request.jwt.claim.sub',test.id('cctv')::text,false);
SELECT public.cms_cctv_write(test.id('aru'),'Clarified',test.latest_review(),test.id('reply'));
SELECT set_config('request.jwt.claim.sub',test.id('manager')::text,false);
SELECT public.cms_cctv_write(test.id('aru'),'Coaching',test.latest_review(),test.id('coach'));
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_cctv_feed(test.id('aru'),'2026-10-11','2026-10-12')) r WHERE r->>'state'='Coaching' AND jsonb_array_length(r->'history')=4 AND r->>'matter' IS NULL),'clarification and coaching audit without creating a case');
RESET ROLE;
UPDATE people_private.cctv_sites SET enabled=false WHERE casino_id=test.id('aru');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
SELECT test.denied($q$SELECT public.cms_cctv_options(test.id('aru'),'2026-10-11')$q$,'disabled workspace blocks all roles');
RESET ROLE;
SELECT test.ok((SELECT count(*)=2 FROM people_private.cctv_reports),'disabling keeps originals');
