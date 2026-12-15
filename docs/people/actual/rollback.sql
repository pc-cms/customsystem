-- Compensating migration only after checking for later changes and dependencies.
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.cms_people_capabilities(p_casino uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'presence',coalesce(f.reception_staff,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['reception','manager','hr','super_admin']),
  'intake',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino) AND people_private.role_is(auth.uid(),ARRAY['surveillance','manager','hr','super_admin']),
 'cases',coalesce(f.disciplinary_cases,false) AND people_private.local_scope(auth.uid(),p_casino)
   AND people_private.role_is(auth.uid(),ARRAY['manager','hr','super_admin']))
 FROM (SELECT 1) s LEFT JOIN people_private.flags f ON f.casino_id=p_casino;
$$;
DROP FUNCTION IF EXISTS public.cms_staff_actual_month(uuid,date);
DROP FUNCTION IF EXISTS public.cms_staff_actual_desk(uuid);
-- Keep rollout configuration for audit, disabled. Do not remove events.
UPDATE people_private.staff_actual_sites SET enabled=false WHERE enabled;
