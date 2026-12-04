CREATE FUNCTION public.day_shift_managers(_casino_id uuid, _from date, _to date)
RETURNS TABLE(business_date date, managers jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_casino_scope(auth.uid(), _casino_id) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;
  RETURN QUERY
  SELECT r.date,
         jsonb_agg(DISTINCT jsonb_build_object('id', p.id, 'name', p.name, 'shift', r.shift))
  FROM management_rota r
  JOIN management_slots s ON s.id = r.slot_id AND s.block = 'casino' AND s.casino_id = _casino_id
  JOIN management_people p ON p.id = s.person_id
  WHERE r.date BETWEEN _from AND _to AND r.shift IN ('N', 'M')
    AND NOT EXISTS (SELECT 1 FROM management_attendance a
                    WHERE a.slot_id = r.slot_id AND a.date = r.date AND a.value IN ('A', 'L', 'S'))
  GROUP BY r.date;
END $$;
REVOKE EXECUTE ON FUNCTION public.day_shift_managers(uuid, date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.day_shift_managers(uuid, date, date) TO authenticated, service_role;