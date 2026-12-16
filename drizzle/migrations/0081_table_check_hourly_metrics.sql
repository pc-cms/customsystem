CREATE OR REPLACE FUNCTION public.table_check_hourly_metrics(_casino_id uuid, _business_date date)
RETURNS TABLE(
  time_slot text,
  head_count integer,
  fill numeric,
  credit numeric,
  cutoff_at timestamptz,
  has_check boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start_hour integer;
  v_now_eat timestamp;
  v_current_slot text;
  v_target_hour integer;
BEGIN
  IF auth.uid() IS NULL OR _casino_id IS NULL OR _business_date IS NULL THEN
    RAISE EXCEPTION 'not authenticated or invalid arguments';
  END IF;
  IF NOT public.has_casino_scope(auth.uid(), _casino_id) THEN
    RAISE EXCEPTION 'not allowed';
  END IF;

  v_start_hour := greatest(12, least(20,
    COALESCE(split_part(public.get_effective_live_start(_casino_id, _business_date), ':', 1)::integer, 18)
  ));
  v_now_eat := now() AT TIME ZONE 'Africa/Dar_es_Salaam';

  IF _business_date = public.get_current_business_date(_casino_id) THEN
    IF (extract(hour FROM v_now_eat)::integer = 4 AND extract(minute FROM v_now_eat)::integer >= 50)
       OR extract(hour FROM v_now_eat)::integer IN (5, 6, 7) THEN
      v_current_slot := '06:00';
    ELSE
      v_target_hour := extract(hour FROM v_now_eat)::integer;
      IF extract(minute FROM v_now_eat)::integer >= 50 THEN
        v_target_hour := (v_target_hour + 1) % 24;
      END IF;
      IF v_target_hour >= v_start_hour OR v_target_hour <= 4 THEN
        v_current_slot := lpad(v_target_hour::text, 2, '0') || ':00';
      END IF;
    END IF;
  END IF;

  RETURN QUERY
  WITH slots AS (
    SELECT
      h AS ord,
      lpad((h % 24)::text, 2, '0') || ':00' AS slot
    FROM generate_series(v_start_hour, 30) AS h
  ),
  snapshot_checks AS (
    SELECT mapped.slot, max(mapped.created_at) AS checked_at
    FROM (
      SELECT
        cs.created_at,
        lpad((CASE
          WHEN (extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer = 4
                AND extract(minute FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer >= 50)
               OR extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer IN (5, 6, 7)
            THEN 6
          WHEN extract(minute FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer >= 50
            THEN (extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer + 1) % 24
          ELSE extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer
        END)::text, 2, '0') || ':00' AS slot,
        CASE
          WHEN (extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer = 4
                AND extract(minute FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer >= 50)
               OR extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer IN (5, 6, 7)
            THEN true
          WHEN extract(minute FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer >= 50
            THEN ((extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer + 1) % 24) >= v_start_hour
                 OR ((extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer + 1) % 24) <= 4
          ELSE extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer >= v_start_hour
               OR extract(hour FROM cs.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::integer <= 4
        END AS allowed
      FROM public.chip_snapshots cs
      WHERE cs.casino_id = _casino_id
        AND cs.date = _business_date
        AND cs.location_type = 'table'
    ) mapped
    WHERE mapped.allowed
    GROUP BY mapped.slot
  ),
  tracker_checks AS (
    SELECT
      CASE WHEN tt.time_slot = '05:00' THEN '06:00' ELSE tt.time_slot END AS slot,
      max(tt.created_at) AS checked_at
    FROM public.table_tracker tt
    WHERE tt.casino_id = _casino_id
      AND tt.date = _business_date
    GROUP BY 1
  ),
  cutoffs AS (
    SELECT
      s.ord,
      s.slot,
      COALESCE(sc.checked_at, tc.checked_at) AS saved_check_at,
      CASE
        WHEN COALESCE(sc.checked_at, tc.checked_at) IS NOT NULL
          THEN COALESCE(sc.checked_at, tc.checked_at)
        WHEN s.slot = v_current_slot THEN now()
        ELSE NULL
      END AS effective_cutoff
    FROM slots s
    LEFT JOIN snapshot_checks sc ON sc.slot = s.slot
    LEFT JOIN tracker_checks tc ON tc.slot = s.slot
  )
  SELECT
    c.slot,
    CASE WHEN c.effective_cutoff IS NULL THEN NULL ELSE (
      SELECT count(DISTINCT v.player_id)::integer
      FROM (
        SELECT cv.player_id, cv.checked_in_at, cv.checked_out_at
        FROM public.casino_visits cv
        WHERE cv.casino_id = _casino_id AND cv.date = _business_date
        UNION ALL
        SELECT cva.player_id, cva.checked_in_at, cva.checked_out_at
        FROM public.casino_visits_archive cva
        WHERE cva.casino_id = _casino_id AND cva.date = _business_date
      ) v
      WHERE v.checked_in_at <= c.effective_cutoff
        AND (v.checked_out_at IS NULL OR v.checked_out_at > c.effective_cutoff)
    ) END,
    CASE WHEN c.effective_cutoff IS NULL THEN NULL ELSE COALESCE((
      SELECT sum(ct.amount)
      FROM public.cage_transfers ct
      WHERE ct.casino_id = _casino_id
        AND ct.transfer_type = 'fill'
        AND ct.created_at >= ((_business_date::timestamp + interval '7 hours') AT TIME ZONE 'Africa/Dar_es_Salaam')
        AND ct.created_at < ((_business_date::timestamp + interval '31 hours') AT TIME ZONE 'Africa/Dar_es_Salaam')
        AND ct.created_at <= c.effective_cutoff
    ), 0) END,
    CASE WHEN c.effective_cutoff IS NULL THEN NULL ELSE COALESCE((
      SELECT sum(ct.amount)
      FROM public.cage_transfers ct
      WHERE ct.casino_id = _casino_id
        AND ct.transfer_type = 'credit'
        AND ct.created_at >= ((_business_date::timestamp + interval '7 hours') AT TIME ZONE 'Africa/Dar_es_Salaam')
        AND ct.created_at < ((_business_date::timestamp + interval '31 hours') AT TIME ZONE 'Africa/Dar_es_Salaam')
        AND ct.created_at <= c.effective_cutoff
    ), 0) END,
    c.effective_cutoff,
    c.saved_check_at IS NOT NULL
  FROM cutoffs c
  ORDER BY c.ord;
END
$$;

REVOKE ALL ON FUNCTION public.table_check_hourly_metrics(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.table_check_hourly_metrics(uuid, date) TO authenticated, service_role;