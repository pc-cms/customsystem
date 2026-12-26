-- Owner-only, BEFORE first use. Run transactionally through the supported runner.
-- Once there are any new audit records, retain history and use a forward fix instead.
DO $$ BEGIN
 IF EXISTS(SELECT FROM people_private.staff_session_rollovers) OR EXISTS(SELECT FROM people_private.staff_plan_changes)
   OR EXISTS(SELECT FROM people_private.sessions WHERE state='incomplete')
   THEN RAISE EXCEPTION 'HR shift flow already used; forward recovery required'; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT * FROM hr_shift_flow_recovery_0130.functions LOOP EXECUTE r.definition; END LOOP;
END $$;
DROP FUNCTION public.cms_staff_missing_action(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,timestamptz,uuid,text);
DROP FUNCTION public.cms_staff_plan_options(uuid,uuid,text,date);
DROP FUNCTION people_private.staff_prepare_start(uuid,uuid,timestamptz,jsonb,uuid,text);
DROP TABLE people_private.staff_plan_changes;
DROP TABLE people_private.staff_session_rollovers;
DROP INDEX people_private.staff_one_open_session;
ALTER TABLE people_private.sessions DROP CONSTRAINT sessions_state_check;
DO $$ DECLARE r record; BEGIN
 SELECT * INTO STRICT r FROM hr_shift_flow_recovery_0130.metadata;
 EXECUTE r.index_definition;
 EXECUTE 'ALTER TABLE people_private.sessions ADD CONSTRAINT sessions_state_check '||r.constraint_definition;
END $$;
-- Recovery schema and migration ledger remain as evidence; never delete journal entries.
