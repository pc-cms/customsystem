-- Only on the disposable CMS fixture after the previous regression suites.
CREATE TABLE IF NOT EXISTS public.pos_staff_access(employee_id uuid,is_active boolean);
CREATE TABLE IF NOT EXISTS public.pos_operator_sessions(employee_id uuid,revoked_at timestamptz,expires_at timestamptz);
CREATE TABLE IF NOT EXISTS public.breaklist(employee_id uuid,date date);
CREATE TABLE IF NOT EXISTS public.payroll_entries(employee_id uuid,period_id uuid);
CREATE TABLE IF NOT EXISTS public.payroll_periods(id uuid,status text);
INSERT INTO people_private.mobility_sites VALUES(test.id('aru'),true,true),(test.id('other'),true,true);
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary,termination_date,deleted_at,payroll_status) VALUES
(test.id('move'),test.id('aru'),'Test Move','Floor','Host',89,NULL,NULL,'active'),
(test.id('quit'),test.id('other'),'Test Former','Office','HR',54,current_date-2,now(),'active'),
(test.id('quit2'),test.id('aru'),'Test Left','Pit','Dealer',54,current_date-1,null,'inactive'),
(test.id('notquit'),test.id('aru'),'Test Pending','Pit','Dealer',54,NULL,null,'inactive');
CREATE FUNCTION test.mob(a text,d jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$SELECT public.cms_staff_mobility(test.id('aru'),a,d)$$;
CREATE FUNCTION test.move_input() RETURNS jsonb LANGUAGE SQL SECURITY DEFINER AS $$SELECT jsonb_build_object('employee',id,'version',updated_at,'request',test.id('move-request'),'to',test.id('other')) FROM public.employees WHERE id=test.id('move')$$;
INSERT INTO test.results(k,v) VALUES('mobility-input',test.move_input());
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',test.id('reception')::text,false);
SELECT test.denied($$SELECT test.mob('Former')$$,'Reception denied');
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(test.mob('Former')) x WHERE x->>'name'='Test Former' AND NOT x ?| ARRAY['id','phone','salary','employee','employee_id']),'former from another branch with limited fields');
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(test.mob('Former')) x WHERE x->>'name'='Test Pending'),'inactive alone is insufficient');
SELECT test.denied($$SELECT test.mob('Move',test.move_input())$$,'single site HR cannot move');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
RESET ROLE;
DELETE FROM public.user_casino_access WHERE user_id=test.id('admin') AND casino_id=test.id('other');
SET ROLE authenticated;
SELECT test.denied($$SELECT test.mob('Move',test.move_input())$$,'missing destination scope');
RESET ROLE;
INSERT INTO public.user_casino_access(user_id,casino_id,granted_by) VALUES(test.id('admin'),test.id('other'),test.id('admin'));
INSERT INTO people_private.sessions(id,casino_id,employee_id,plan_snapshot,state) VALUES(test.id('step'),test.id('aru'),test.id('move'),'{}','away');
SET ROLE authenticated;
SELECT test.denied($$SELECT test.mob('Move',test.move_input())$$,'open break blocked');
RESET ROLE;
UPDATE people_private.sessions SET state='ended' WHERE id=test.id('step');
SET ROLE authenticated;
SELECT test.denied($$SELECT test.mob('Move',test.move_input()||'{"version":null}')$$,'stale blocked');
RESET ROLE;
INSERT INTO people_private.cards(casino_id,employee_id,uid_digest,issued_by) VALUES(test.id('aru'),test.id('move'),'demo-badge',test.id('admin'));
SET ROLE authenticated;
SELECT test.denied($$SELECT test.mob('Move',test.move_input())$$,'active card blocked');
RESET ROLE;
UPDATE people_private.cards SET revoked_at=now(),revoked_by=test.id('admin'),revoke_reason='synthetic' WHERE employee_id=test.id('move');
INSERT INTO public.payroll_periods(id,status) VALUES(test.id('draft-no-move'),'draft');
INSERT INTO public.payroll_entries(employee_id,period_id) VALUES(test.id('move'),test.id('draft-no-move'));
SET ROLE authenticated;
SELECT test.denied($$SELECT test.mob('Move',test.move_input())$$,'draft payroll stops transfer');
RESET ROLE;
UPDATE public.payroll_periods SET status='paid' WHERE id=test.id('draft-no-move');
SET ROLE authenticated;
SELECT test.ok(test.mob('Move',test.move_input())->>'done'='true','move accepted');
SELECT test.ok(test.mob('Move',test.move_input())->>'repeat'='true','retry idempotent');
RESET ROLE;
SELECT test.denied($$INSERT INTO people_private.cards(casino_id,employee_id,uid_digest,issued_by) VALUES(test.id('aru'),test.id('move'),'late-card',test.id('admin'))$$,'archived assignment rejects a late card');
SELECT test.denied($$INSERT INTO people_private.sessions(casino_id,employee_id,plan_snapshot,state) VALUES(test.id('aru'),test.id('move'),'{}','inside')$$,'archived assignment rejects a late check-in');
SET ROLE authenticated;
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(test.mob('Former')) x WHERE x->>'name'='Test Move'),'transfer is not a dismissal');
RESET ROLE;
SELECT test.ok((SELECT count(*)=1 FROM public.employees WHERE full_name='Test Move' AND moved_out_at IS NULL AND casino_id=test.id('other') AND basic_salary=89),'one current assignment');
SELECT test.ok(EXISTS(SELECT FROM people_private.sessions s JOIN public.employees e ON e.id=s.employee_id WHERE s.id=test.id('step') AND e.casino_id=test.id('aru') AND e.termination_date IS NULL AND e.deleted_at IS NULL),'old attendance intact');
SELECT test.ok(jsonb_array_length(public.cms_staff_mobility(test.id('other'),'History',jsonb_build_object('employee',(SELECT next_id FROM people_private.assignment_moves WHERE prior=test.id('move'))))->'moves')=1,'history available from destination');
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.assignment_moves','select'),'archive restricted');
-- A second move home must continue the same timeline. A later departure is listed once.
INSERT INTO test.results(k,v) SELECT 'move-back',jsonb_build_object('employee',id,'version',updated_at,'to',test.id('aru'),'request',test.id('move-back')) FROM public.employees WHERE id=(SELECT next_id FROM people_private.assignment_moves WHERE prior=test.id('move'));
SELECT test.ok(public.cms_staff_mobility(test.id('other'),'Move',(SELECT v FROM test.results WHERE k='move-back'))->>'done'='true','return transfer');
SELECT test.ok((SELECT count(*)=2 FROM people_private.assignment_moves WHERE person=test.id('move')),'one identity after return');
SELECT test.ok(jsonb_array_length(test.mob('History',jsonb_build_object('employee',(SELECT next_id FROM people_private.assignment_moves WHERE request=test.id('move-back'))))->'moves')=2,'two former assignments');
UPDATE public.employees SET termination_date=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date,deleted_at=now() WHERE id=(SELECT next_id FROM people_private.assignment_moves WHERE request=test.id('move-back'));
SELECT test.ok((SELECT count(*)=1 FROM jsonb_array_elements(public.cms_staff_mobility(test.id('other'),'Former')) x WHERE x->>'name'='Test Move'),'later departure visible once from other casino');
UPDATE public.employees SET termination_date=null,deleted_at=null WHERE id=(SELECT next_id FROM people_private.assignment_moves WHERE request=test.id('move-back'));
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(test.mob('Former')) x WHERE x->>'name'='Test Move'),'restored employee leaves former list');
SELECT test.denied($$SELECT test.mob('History',jsonb_build_object('employee',test.id('quit')))$$,'foreign profile denied');
UPDATE people_private.mobility_sites SET former=false WHERE casino_id=test.id('other');
SELECT test.ok(NOT EXISTS(SELECT FROM jsonb_array_elements(test.mob('Former')) x WHERE x->>'name'='Test Former'),'disabled branch excluded');
UPDATE people_private.mobility_sites SET former=true WHERE casino_id=test.id('other');
SELECT test.ok(EXISTS(SELECT FROM public.payroll_entries WHERE employee_id=test.id('move') AND period_id=test.id('draft-no-move')),'payroll history stays with its originating assignment');
-- Destination-only job and pay changes. No terms are exposed in former staff or ordinary HR responses.
SELECT set_config('request.jwt.claim.sub',test.id('hr')::text,false);
SELECT test.ok(test.mob('History',jsonb_build_object('employee',test.id('employee')))->>'current' IS NULL,'ordinary HR has no transfer salary');
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary,dealer_category,is_pit_boss)
 SELECT test.id(k),test.id('aru'),k,'Pit','Inspector',770000,'inspector',false FROM unnest(ARRAY['job-only','pay-only','both']) k;
CREATE FUNCTION test.terms(k text,changes jsonb) RETURNS jsonb LANGUAGE SQL SECURITY DEFINER AS $$
 SELECT jsonb_build_object('employee',id,'version',updated_at,'request',test.id(k||'-token'),'to',test.id('other'),'terms',changes)
 FROM public.employees WHERE id=test.id(k)
$$;
SELECT test.ok(test.mob('History',test.terms('both','{}'))#>>'{current,salary}'='770000','super admin preview');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"position":"Invalid"}'))$$,'unknown job denied');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"salary":""}'))$$,'empty wage denied');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"salary":"-2"}'))$$,'negative denied');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"salary":"5.20"}'))$$,'fraction denied');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"salary":"9223372036854775808"}'))$$,'overflow denied');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"salary":null}'))$$,'null denied');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"position":"Dealer","is_pit_boss":true}'))$$,'client cannot forge category');
SELECT test.ok(test.mob('Move',test.terms('job-only','{"position":"Pit Boss"}'))->>'done'='true','position only');
SELECT test.ok(test.mob('Move',test.terms('pay-only','{"salary":"850000"}'))->>'done'='true','salary only');
SELECT test.ok(test.mob('Move',test.terms('both','{"salary":"900000","position":"Cashier"}'))->>'done'='true','both terms');
SELECT test.ok((SELECT count(*)=3 FROM public.employees WHERE id IN(test.id('job-only'),test.id('pay-only'),test.id('both')) AND position='Inspector' AND basic_salary=770000 AND department='Pit'),'previous terms unchanged');
SELECT test.ok(EXISTS(SELECT FROM public.employees WHERE full_name='job-only' AND casino_id=test.id('other') AND basic_salary=770000 AND position='Pit Boss' AND is_pit_boss AND dealer_category IS NULL),'position only result');
SELECT test.ok(EXISTS(SELECT FROM public.employees WHERE full_name='pay-only' AND casino_id=test.id('other') AND basic_salary=850000 AND position='Inspector' AND dealer_category='inspector' AND NOT is_pit_boss),'pay only result');
SELECT test.ok(EXISTS(SELECT FROM public.employees WHERE full_name='both' AND casino_id=test.id('other') AND basic_salary=900000 AND position='Cashier' AND department='Floor' AND dealer_category IS NULL AND NOT is_pit_boss),'combined result');
SELECT test.ok(EXISTS(SELECT FROM people_private.assignment_moves WHERE prior=test.id('both') AND before_terms->>'salary'='770000' AND after_terms->>'salary'='900000' AND after_terms->>'department'='Floor'),'private before and after');
SELECT test.ok(test.mob('Move',test.terms('both','{"salary":"900000","position":"Cashier"}'))->>'repeat'='true','identical replay');
SELECT test.denied($$SELECT test.mob('Move',test.terms('both','{"salary":"850000","position":"Cashier"}'))$$,'changed replay denied');
SELECT test.ok((SELECT count(*)=1 FROM public.employees WHERE full_name='both' AND casino_id=test.id('other')),'one destination only');
-- Repeated moves, including returns, are a chain of assignments, not a set of branches.
RESET ROLE;
INSERT INTO public.casinos(id,name,code) VALUES(test.id('third'),'Test Central','SYN-C'),(test.id('fourth'),'Test South','SYN-D');
INSERT INTO people_private.mobility_sites SELECT test.id(x),true,true FROM unnest(ARRAY['third','fourth']) x;
INSERT INTO public.user_casino_access(user_id,casino_id,granted_by)
 SELECT test.id('admin'),test.id(x),test.id('admin') FROM unnest(ARRAY['third','fourth']) x;
INSERT INTO public.employees(id,casino_id,full_name,position,department,basic_salary)
 VALUES(test.id('travel'),test.id('aru'),'Synthetic Multi','Cashier','Floor',400000);
SELECT set_config('request.jwt.claim.sub',test.id('admin')::text,false);
DO $loop$
DECLARE
 route text[]:=ARRAY['other','aru','other','third','fourth','aru','third','other','third','aru'];
 current_site uuid:=test.id('aru'); emp uuid:=test.id('travel'); v_target uuid; next_emp uuid;
 payload jsonb; first_payload jsonb; first_version timestamptz; v timestamptz; snap jsonb; expected bigint:=400000;
BEGIN
 FOR i IN 1..100 LOOP
  v_target:=test.id(route[1+((i-1)%cardinality(route))]);
  SELECT updated_at INTO STRICT v FROM public.employees WHERE id=emp;
  payload:=jsonb_build_object('employee',emp,'to',v_target,'request',test.id('travel-'||i),'version',v,
   'terms',CASE WHEN i%5=0 THEN jsonb_build_object('salary',(400000+i)::text,'position',CASE WHEN i%10=0 THEN 'Inspector' ELSE 'Cashier' END) ELSE '{}'::jsonb END);
  IF i=1 THEN first_payload:=payload; first_version:=v; END IF;
  IF i%5=0 THEN expected:=400000+i; END IF;
  IF public.cms_staff_mobility(current_site,'Move',payload)->>'repeat' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Move rejected at %',i; END IF;
  IF public.cms_staff_mobility(current_site,'Move',payload)->>'repeat' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Retry at %',i; END IF;
  SELECT m.next_id INTO STRICT next_emp FROM people_private.assignment_moves m
    WHERE m.person=test.id('travel') AND m.prior=emp AND m.origin=current_site AND m.destination=v_target AND m.move_no=i;
  IF (SELECT count(*) FROM public.employees WHERE full_name='Synthetic Multi' AND moved_out_at IS NULL AND payroll_status='active')<>1
   OR NOT EXISTS(SELECT FROM public.employees WHERE id=next_emp AND casino_id=v_target AND moved_out_at IS NULL AND basic_salary=expected)
   OR EXISTS(SELECT FROM public.employees WHERE full_name='Synthetic Multi' AND (termination_date IS NOT NULL OR deleted_at IS NOT NULL))
   OR EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_mobility(current_site,'Former')) x WHERE x->>'name'='Synthetic Multi')
  THEN RAISE EXCEPTION 'Projection failure at %',i; END IF;
  snap:=public.cms_staff_mobility(v_target,'History',jsonb_build_object('employee',next_emp));
  IF jsonb_array_length(snap->'moves')<>i OR (snap#>>'{moves,0,step}')::int IS DISTINCT FROM i
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(snap->'destinations') x WHERE (x->>'id')::uuid=current_site AND x->>'returning'='true')
    OR (snap#>>'{moves,0,time}') IS DISTINCT FROM (SELECT to_char(happened_at AT TIME ZONE 'Africa/Dar_es_Salaam','HH24:MI') FROM people_private.assignment_moves WHERE next_id=next_emp)
   THEN RAISE EXCEPTION 'History failure at %',i; END IF;
  current_site:=v_target; emp:=next_emp;
 END LOOP;
 PERFORM test.ok(current_site=test.id('aru') AND (SELECT count(*)=100 FROM people_private.assignment_moves WHERE person=test.id('travel')),'100 transfers, 100 immediate retries, one current assignment each time');
 PERFORM test.ok(public.cms_staff_mobility(test.id('aru'),'Move',first_payload)->>'repeat'='true','late retry after returning home');
 PERFORM test.ok((SELECT bool_and((j->>'step')::bigint=101-ord AND NOT j ?| ARRAY['salary','before_terms','after_terms']) FROM jsonb_array_elements(snap->'moves') WITH ORDINALITY t(j,ord)),'entire ordered timeline without pay data');
 PERFORM test.ok((SELECT count(*)=100 FROM public.employees WHERE full_name='Synthetic Multi' AND moved_out_at IS NOT NULL AND payroll_status='inactive'),'every previous assignment archived');
 PERFORM test.ok((SELECT position='Inspector' AND basic_salary=400100 FROM public.employees WHERE id=emp),'latest terms after repeated returns');
 PERFORM test.ok((SELECT basic_salary=400000 AND position='Cashier' FROM public.employees WHERE id=test.id('travel')),'original terms unchanged across returns');
END $loop$;
SELECT test.denied($$SELECT test.mob('Move',jsonb_build_object('employee',test.id('travel'),'to',test.id('other'),'request',test.id('stale-repeat'),'version',(SELECT updated_at FROM public.employees WHERE id=test.id('travel'))))$$,'cannot transfer from stale assignment after returning');
UPDATE public.employees SET termination_date=(clock_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date,deleted_at=now()
 WHERE full_name='Synthetic Multi' AND moved_out_at IS NULL;
SELECT test.ok((SELECT count(*)=1 FROM jsonb_array_elements(public.cms_staff_mobility(test.id('fourth'),'Former')) x WHERE x->>'name'='Synthetic Multi'),'one former entry after 100 transfers');
