DROP FUNCTION IF EXISTS public.manager_day_ranking(uuid[], date, date);
CREATE FUNCTION public.manager_day_ranking(_casino_ids uuid[], _from date, _to date)
RETURNS TABLE(casino_id uuid, business_date date, live numeric, slots numeric, drop numeric, managers jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.has_role(auth.uid(), 'boss') OR public.has_role(auth.uid(), 'super_admin')) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  RETURN QUERY
  SELECT d.casino_id, d.business_date,
         COALESCE(d.tables_result, 0)::numeric,
         COALESCE(d.slots_result, 0)::numeric,
         COALESCE((SELECT SUM(c.peak) FROM player_day_drop_cache c
                   WHERE c.casino_id = d.casino_id AND c.business_date = d.business_date), 0)::numeric,
         COALESCE((
           SELECT jsonb_agg(DISTINCT jsonb_build_object('id', p.id, 'name', p.name, 'shift', r.shift))
           FROM management_rota r
           JOIN management_slots s ON s.id = r.slot_id AND s.block = 'casino' AND s.casino_id = d.casino_id
           JOIN management_people p ON p.id = s.person_id
           WHERE r.date = d.business_date AND r.shift IN ('N', 'M')
             AND NOT EXISTS (SELECT 1 FROM management_attendance a
                             WHERE a.slot_id = r.slot_id AND a.date = r.date AND a.value IN ('A', 'L', 'S'))
         ), '[]'::jsonb)
  FROM fin_day_closing d
  WHERE d.casino_id = ANY(_casino_ids) AND d.locked_at IS NOT NULL
    AND d.business_date BETWEEN _from AND _to;
END $$;
REVOKE EXECUTE ON FUNCTION public.manager_day_ranking(uuid[], date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.manager_day_ranking(uuid[], date, date) TO authenticated, service_role;