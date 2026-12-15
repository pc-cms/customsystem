-- Run only in the disposable test schema, before 0076. Never install this fixture in a CMS.
DO $$ BEGIN
 IF to_regprocedure('test.id(text)') IS NULL OR to_regprocedure('test.ok(boolean,text)') IS NULL THEN
   RAISE EXCEPTION 'Missing disposable people test fixture';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.gaming_tables(casino_id uuid,name text,is_archived boolean);
CREATE SCHEMA IF NOT EXISTS storage; CREATE TABLE IF NOT EXISTS storage.objects(name text,bucket_id text,owner_id text);
UPDATE public.casinos SET code='ARU' WHERE id=test.id('aru');
CREATE OR REPLACE FUNCTION public.effective_module_perms(p_user_id uuid) RETURNS TABLE(module_key text,can_view boolean,can_write boolean,day_horizon public.day_horizon)
 LANGUAGE sql AS $$ SELECT k,true,true,'all'::public.day_horizon FROM unnest(ARRAY['staff_master','disciplinary_cases','incidents','staff_presence']) k $$;
