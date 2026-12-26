INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) SELECT test.id('flow-'||r),test.id('flow-aru'),'Synthetic '||r,'Office','IT',0 FROM unnest(ARRAY['change','replacement','cancel'])r;
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) SELECT test.id('flow-'||r||'2026-12-26'),test.id('flow-aru'),test.id('flow-'||r),'2026-12-26','D',test.id('flow-manager') FROM unnest(ARRAY['change','cancel'])r;
INSERT INTO public.role_module_defaults(role,module_key,can_view,can_write,day_horizon) VALUES('manager','staff_rota',true,true,'all') ON CONFLICT(role,module_key) DO UPDATE SET can_write=true;
CREATE FUNCTION test.missing(who text,act text,at timestamptz DEFAULT NULL,replacement text DEFAULT NULL,code text DEFAULT NULL,request_name text DEFAULT 'once') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p record; BEGIN SELECT * INTO p FROM people_private.plans(test.id('flow-aru'),'2026-12-26') WHERE employee_id=test.id('flow-'||who);
 RETURN public.cms_staff_missing_action(test.id('flow-aru'),p.employee_id,p.plan_key,p.plan_date,p.starts_at,p.ends_at,act,'Verified actual source',test.id(request_name),at,CASE WHEN replacement IS NOT NULL THEN test.id('flow-'||replacement) END,code);END $$;
SELECT set_config('request.jwt.claim.sub',test.id('flow-manager')::text,false);
-- Helper stays invoker; private metadata is resolved here only in the isolated fixture.
SELECT test.ok(test.missing('manual','manual','2026-12-26T11:35:00+03:00',NULL,NULL,'manual-save')->>'session_id' IS NOT NULL,'manual check-in saves the actual time in one audited operation');
SELECT test.ok((SELECT plan_snapshot->>'plan_key'='staff:'||test.id('flow-manual2026-12-26')::text FROM people_private.sessions WHERE employee_id=test.id('flow-manual')),'manual arrival linked to verified planned shift');
SELECT test.ok((SELECT effective_opened_at='2026-12-26T11:35:00+03:00' FROM people_private.staff_projections p JOIN people_private.sessions s ON s.id=p.session_id WHERE s.employee_id=test.id('flow-manual')),'actual arrival is not substituted with planned time');
SELECT test.ok((SELECT count(*)=1 FROM people_private.staff_corrections WHERE employee_id=test.id('flow-manual')),'one reason has one correction audit record');
SELECT test.ok((SELECT count(*)=1 FROM people_private.staff_correction_reviews),'authorised single save includes one atomic review, no second approver UI');
SELECT test.denied($q$SELECT test.missing('manual','manual','2026-12-26T11:36:00+03:00',NULL,NULL,'manual-conflict')$q$,'existing arrival cannot be duplicated');
SELECT test.ok(test.missing('cancel','cancelled',NULL,NULL,NULL,'cancel-save')->>'decision'='cancelled','cancel is not absence');
SELECT test.ok((SELECT count(*)=1 FROM people_private.staff_shift_decisions WHERE decision='cancelled'),'cancel decision persisted separately from attendance');
INSERT INTO public.rota_locks VALUES(test.id('flow-aru'),'office','2026-12-01');
SELECT test.denied($q$SELECT test.missing('change','change',NULL,'replacement','N','locked-change')$q$,'frozen Rota denied without disabling freeze');
SELECT test.ok((SELECT count(*)=0 FROM people_private.staff_plan_changes),'rejected change does not create an audit success');
DELETE FROM public.rota_locks;
SELECT test.denied($q$SELECT test.missing('change','change',NULL,'replacement','UNKNOWN','bad-code')$q$,'unknown shift code denied');
INSERT INTO public.shift_codes(casino_id,department,code,start_time,end_time,is_working,hours) VALUES(test.id('flow-aru'),'office','EM','01:00','07:00',true,6);
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by) VALUES(test.id('flow-overlap'),test.id('flow-aru'),test.id('flow-replacement'),'2026-12-27','EM',test.id('flow-manager'));
SELECT test.denied($q$SELECT test.missing('change','change',NULL,'replacement','N','overlap-change')$q$,'overnight replacement cannot overlap the next assignment');
SELECT test.ok((SELECT employee_id=test.id('flow-change') FROM public.staff_rota WHERE id=test.id('flow-change2026-12-26')),'overlap rejection rolls back the assignment');
DELETE FROM public.staff_rota WHERE id=test.id('flow-overlap');
UPDATE public.role_module_defaults SET can_write=false WHERE role='manager' AND module_key='staff_rota';
SELECT test.denied($q$SELECT test.missing('change','change',NULL,'replacement','N','readonly-change')$q$,'HR role alone cannot bypass module write permission');
UPDATE public.role_module_defaults SET can_write=true WHERE role='manager' AND module_key='staff_rota';
SELECT test.ok(test.missing('change','change',NULL,'replacement','N','change-save')->>'action'='change','replacement and configured shift save once');
SELECT test.ok((SELECT employee_id=test.id('flow-replacement') AND shift='N' FROM public.staff_rota WHERE id=test.id('flow-change2026-12-26')),'replacement changes assignment only');
SELECT test.ok((SELECT count(*)=1 AND bool_and(before_plan->>'employee_id'=test.id('flow-change')::text AND after_plan->>'employee_id'=test.id('flow-replacement')::text AND actor_id=test.id('flow-manager') AND reason='Verified actual source') FROM people_private.staff_plan_changes),'before after actor reason retained');
SELECT test.ok((SELECT count(*)=0 FROM people_private.aru_hikvision_facts WHERE employee_id IN(test.id('flow-cancel'),test.id('flow-change'),test.id('flow-replacement'))),'rota actions never manufacture attendance');
SELECT set_config('request.jwt.claim.sub',test.id('flow-reception')::text,false);
SET ROLE authenticated;
SELECT test.denied($q$SELECT public.cms_staff_plan_options(test.id('flow-aru'),test.id('flow-replacement'),'staff:'||test.id('flow-change2026-12-26')::text,'2026-12-26')$q$,'reception cannot access manager shift action');
RESET ROLE;
SELECT test.ok(NOT has_table_privilege('authenticated','people_private.staff_plan_changes','INSERT'),'private plan audit not writable directly');
SELECT test.ok(NOT has_function_privilege('anon','public.cms_staff_missing_action(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,timestamptz,uuid,text)','EXECUTE'),'anonymous action denied');
-- Additional entry paths must use the same lifecycle; no device-only fix.
SELECT set_config('request.jwt.claim.sub',test.id('flow-manager')::text,false);
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) SELECT test.id('flow-'||r),test.id('flow-aru'),'Synthetic '||r,'Office','IT',0 FROM unnest(ARRAY['manual-old','card-old'])r;
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
 SELECT test.id('flow-'||r||d::text),test.id('flow-aru'),test.id('flow-'||r),d,'D',test.id('flow-manager') FROM unnest(ARRAY['manual-old','card-old'])r CROSS JOIN unnest(ARRAY['2026-12-25'::date,'2026-12-26'::date])d;
DO $$ DECLARE who text; saved jsonb; BEGIN
 FOREACH who IN ARRAY ARRAY['manual-old','card-old'] LOOP
  saved:=public.cms_staff_correction_save(test.id('flow-aru'),test.id('flow-'||who),NULL,'[{"operation":"append_manual","event_kind":"start","occurred_at":"2026-12-25T09:00:00+03:00"}]','Verified previous arrival','Synthetic source',test.id('old-'||who),NULL);
  UPDATE people_private.sessions SET plan_snapshot=(SELECT to_jsonb(p) FROM people_private.plans(test.id('flow-aru'),'2026-12-25') p WHERE p.employee_id=test.id('flow-'||who)) WHERE id=(saved->>'session_id')::uuid;
 END LOOP;
END $$;
SELECT public.cms_staff_manual_record(test.id('flow-aru'),test.id('flow-manual-old'),'start','Synthetic desk',test.id('manual-new-day'),'staff:'||test.id('flow-manual-old2026-12-26')::text,NULL);
SELECT test.ok((SELECT count(*)=2 AND count(*) FILTER(WHERE state='incomplete')=1 AND count(*) FILTER(WHERE state='inside')=1 FROM people_private.sessions WHERE employee_id=test.id('flow-manual-old')),'manual current arrival also preserves the old incomplete shift');
INSERT INTO people_private.cards(casino_id,employee_id,uid_digest,issued_by) VALUES(test.id('flow-aru'),test.id('flow-card-old'),encode(sha256(convert_to(test.id('flow-aru')::text||':SYNTHETIC-CARD','UTF8')),'hex'),test.id('flow-manager'));
SELECT public.cms_staff_presence_record(test.id('flow-aru'),'SYNTHETIC-CARD','start','Synthetic card desk',test.id('card-new-day'),'staff:'||test.id('flow-card-old2026-12-26')::text,NULL);
SELECT test.ok((SELECT count(*)=2 AND count(*) FILTER(WHERE state='incomplete')=1 AND count(*) FILTER(WHERE state='inside')=1 FROM people_private.sessions WHERE employee_id=test.id('flow-card-old')),'card arrival uses the same handover guard');
SELECT test.ok(EXISTS(SELECT FROM jsonb_array_elements(public.cms_staff_correction_context(test.id('flow-aru'),NULL)->'sessions') item WHERE item->>'state'='incomplete' AND item#>>'{rollover,actor_name}' IS NOT NULL),'authorised HR history identifies the actor/system and retained incomplete state');
SELECT test.denied($q$UPDATE people_private.staff_session_rollovers SET reason='Changed'$q$,'lifecycle history cannot be rewritten');
SELECT test.denied($q$DELETE FROM people_private.staff_plan_changes$q$,'assignment change history cannot be deleted');

-- A stale, earlier planned presence must not block a new HR decision either.
INSERT INTO public.employees(id,casino_id,full_name,department,position,basic_salary) SELECT test.id('flow-'||r),test.id('flow-aru'),'Synthetic '||r,'Office','IT',0 FROM unnest(ARRAY['cancel-old','change-old','cover-old'])r;
INSERT INTO public.staff_rota(id,casino_id,employee_id,date,shift,created_by)
 SELECT test.id('flow-'||r||d::text),test.id('flow-aru'),test.id('flow-'||r),d,'D',test.id('flow-manager') FROM unnest(ARRAY['cancel-old','change-old'])r CROSS JOIN unnest(ARRAY['2026-12-25'::date,'2026-12-26'::date])d;
DO $$ DECLARE who text; saved jsonb; BEGIN
 FOREACH who IN ARRAY ARRAY['cancel-old','change-old'] LOOP
  saved:=public.cms_staff_correction_save(test.id('flow-aru'),test.id('flow-'||who),NULL,'[{"operation":"append_manual","event_kind":"start","occurred_at":"2026-12-25T09:00:00+03:00"}]','Verified previous arrival','Synthetic source',test.id('old-'||who),NULL);
  UPDATE people_private.sessions SET plan_snapshot=(SELECT to_jsonb(p) FROM people_private.plans(test.id('flow-aru'),'2026-12-25') p WHERE p.employee_id=test.id('flow-'||who)) WHERE id=(saved->>'session_id')::uuid;
 END LOOP;
END $$;
SELECT test.ok(test.missing('cancel-old','cancelled',NULL,NULL,NULL,'cancel-old-new')->>'decision'='cancelled','an earlier planned presence does not block cancellation of the new shift');
SELECT test.ok(test.missing('change-old','change',NULL,'cover-old','D','cover-old-new')->>'action'='change','an earlier non-overlapping presence does not block replacement');
SELECT test.ok((SELECT count(*)=2 AND bool_and(p.event_count=1 AND s.state='inside') FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id=s.id WHERE s.employee_id IN(test.id('flow-cancel-old'),test.id('flow-change-old'))),'HR rota decisions do not invent old checkouts or rewrite their facts');
