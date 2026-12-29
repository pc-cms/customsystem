-- Additive template, before first use only. Preserve audit and use forward recovery after use.
DO $$ BEGIN IF EXISTS(SELECT FROM people_private.staff_journal_edits) THEN RAISE EXCEPTION 'Journal used; forward recovery required'; END IF; END $$;
DROP FUNCTION public.cms_staff_day_checkout(uuid,uuid,date,timestamptz,text,text,uuid);
DROP FUNCTION public.cms_staff_day_journal(uuid,date,integer);
DROP FUNCTION people_private.staff_journal_access(uuid,boolean);
DROP FUNCTION people_private.staff_journal_sessions(uuid,date);
DROP TABLE people_private.staff_journal_edits;
