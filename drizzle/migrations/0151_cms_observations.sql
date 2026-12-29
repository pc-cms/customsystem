-- Number this migration only after reconciling the deployed journal with the release.
-- Share report progress with local roles. Original facts and evidence keep their existing access.
CREATE OR REPLACE FUNCTION public.cms_observations(
  p_casino uuid, p_pending boolean, p_from date, p_until date, p_image uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  can_review boolean := coalesce(people_private.report_allowed(p_casino,actor,'manager'),false);
BEGIN
  IF actor IS NULL OR NOT coalesce(
    people_private.aru_incident_flow_enabled(p_casino)
    AND people_private.local_scope(actor,p_casino)
    AND (
      people_private.role_is(actor,ARRAY['super_admin'])
      OR (people_private.role_is(actor,ARRAY['surveillance','manager','hr'])
          AND EXISTS (
            SELECT FROM public.effective_module_perms(actor)
            WHERE can_view AND day_horizon::text='all'
              AND (module_key='incidents' OR (module_key='disciplinary_cases' AND people_private.role_is(actor,ARRAY['hr'])))
          ))
    ),false)
  THEN RAISE insufficient_privilege; END IF;

  IF p_pending IS NULL OR p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until)
     OR p_until<=p_from OR p_until>p_from+93
  THEN RAISE EXCEPTION 'Invalid report period'; END IF;

  IF p_image IS NOT NULL THEN
    RETURN (SELECT payload->'image' FROM people_private.observations
            WHERE casino_id=p_casino AND id=p_image AND (can_review OR author=actor));
  END IF;

  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id,'at',o.payload->>'at',
    'facts',CASE WHEN can_review OR o.author=actor THEN o.payload->>'description' END,
    'area',o.payload->>'area','table',o.payload->>'table','manager',o.payload->>'manager_label',
    'author',pr.display_name,'type',ct.label,
    'photo',(can_review OR o.author=actor) AND nullif(o.payload->>'image','') IS NOT NULL,
    'staff',(SELECT string_agg(e.full_name,', ') FROM jsonb_array_elements(o.payload->'people') a
      JOIN public.employees e ON e.id=(a->>'id')::uuid AND e.casino_id=p_casino),
    'decision',o.decision,'incident',o.incident_id,'canDecide',can_review AND o.author<>actor AND o.decision IS NULL)
    ORDER BY (o.payload->>'at')::timestamp DESC,o.submitted_at DESC,o.id),'[]'::jsonb)
    FROM people_private.observations o LEFT JOIN public.profiles pr ON pr.user_id=o.author
    LEFT JOIN people_private.cctv_types ct ON ct.id=(o.payload->>'type')::uuid AND ct.casino_id=p_casino
    WHERE o.casino_id=p_casino AND
      (CASE WHEN p_pending THEN o.decision IS NULL ELSE (o.payload->>'at')::date>=p_from AND (o.payload->>'at')::date<p_until END));
END $$;
