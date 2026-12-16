-- Limit existing permissive employee policies. Do not grant additional access.
SET LOCAL lock_timeout='3s';
DO $$ BEGIN IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.employees'::regclass)
THEN RAISE EXCEPTION 'Check employee RLS first'; END IF; END $$;
CREATE FUNCTION public.cms_staff_site_permitted(c uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.local_scope(auth.uid(),c)
$$;
REVOKE ALL ON FUNCTION public.cms_staff_site_permitted(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_site_permitted(uuid) TO authenticated;
CREATE POLICY employees_require_local_site ON public.employees AS RESTRICTIVE FOR ALL TO authenticated
 USING(public.cms_staff_site_permitted(casino_id)) WITH CHECK(public.cms_staff_site_permitted(casino_id));
