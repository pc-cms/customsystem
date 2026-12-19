CREATE FUNCTION public.cms_staff_breaks(p_casino uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 observed_at timestamptz := statement_timestamp();
 business_date date := ((observed_at AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours')::date;
 day_start timestamptz := (business_date + time '07:00') AT TIME ZONE 'Africa/Dar_es_Salaam';
 result jsonb;
BEGIN
 PERFORM people_private.authorize(p_casino, 'presence');

 WITH sessions AS MATERIALIZED (
  SELECT s.id, s.employee_id, p.state, p.effective_opened_at, p.effective_last_event_at, s.opened_at
  FROM people_private.sessions s
  JOIN people_private.staff_projections p ON p.session_id = s.id
  WHERE s.casino_id = p_casino AND NOT p.voided
    AND (s.state <> 'ended' OR p.effective_last_event_at >= day_start OR p.last_recorded_at >= day_start)
 ), events AS (
  SELECT s.employee_id, s.state, s.opened_at, e.kind, e.method, e.occurred_at, e.recorded_at,
   lead(e.kind) OVER event_order AS next_kind,
   lead(e.occurred_at) OVER event_order AS next_at,
   lead(e.recorded_at) OVER event_order AS next_recorded_at
  FROM sessions s
  CROSS JOIN LATERAL people_private.staff_effective(s.id) e
  WINDOW event_order AS (PARTITION BY s.id ORDER BY e.ledger_order)
 ), breaks AS (
  SELECT employee_id, occurred_at AS start_at, next_at AS end_at,
   CASE
    WHEN occurred_at IS NULL OR occurred_at > observed_at THEN 'review'
    WHEN next_kind = 'return' AND next_at BETWEEN occurred_at AND observed_at THEN 'complete'
    WHEN next_kind IS NULL AND state = 'away' AND opened_at >= observed_at - interval '24 hours' THEN 'open'
    ELSE 'review'
   END AS status
  FROM events
  -- The device mapping identifies a break. A generic manual temporary exit does not.
  WHERE kind = 'temporary_exit' AND method = 'hikvision'
    AND (coalesce(next_at, next_recorded_at, occurred_at, recorded_at) >= day_start
         OR (next_kind IS NULL AND state = 'away'))
 ), planned AS (
  SELECT b.employee_id,
   (business_date + CASE WHEN slot.at < time '07:00' THEN 1 ELSE 0 END + slot.at)
       AT TIME ZONE 'Africa/Dar_es_Salaam' AS start_at
  FROM public.breaklist b
  CROSS JOIN LATERAL (
   SELECT CASE WHEN b.time_slot ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$' THEN b.time_slot::time END AS at
  ) slot
  WHERE b.casino_id = p_casino AND b.date = business_date AND b.role = 'BR' AND slot.at IS NOT NULL
 ), break_rows AS (
  SELECT employee_id, jsonb_agg(jsonb_build_object('start_at',start_at,'end_at',end_at,'status',status)
    ORDER BY start_at NULLS LAST) AS breaks
  FROM breaks GROUP BY employee_id
 ), plans AS (
  SELECT employee_id, jsonb_agg(jsonb_build_object('start_at',start_at,'end_at',start_at + interval '20 minutes')
   ORDER BY start_at) AS planned
  FROM planned GROUP BY employee_id
 ), current_visit AS (
  SELECT DISTINCT ON (employee_id) employee_id, state
  FROM sessions
  WHERE effective_last_event_at BETWEEN day_start AND observed_at
     OR (state <> 'ended' AND effective_opened_at BETWEEN day_start AND observed_at)
  ORDER BY employee_id, (state <> 'ended') DESC, effective_last_event_at DESC NULLS LAST, id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'name', e.full_name, 'department', e.department, 'position', e.position,
    'presence', v.state, 'breaks', coalesce(r.breaks,'[]'::jsonb), 'planned', coalesce(p.planned,'[]'::jsonb)
   ) ORDER BY e.full_name, e.id), '[]'::jsonb)
 INTO result
 FROM public.employees e
 LEFT JOIN break_rows r ON r.employee_id = e.id
 LEFT JOIN plans p ON p.employee_id = e.id
 LEFT JOIN current_visit v ON v.employee_id = e.id
 WHERE e.casino_id = p_casino AND e.deleted_at IS NULL AND (r.employee_id IS NOT NULL OR p.employee_id IS NOT NULL);

 RETURN jsonb_build_object('business_date',business_date,'observed_at',observed_at,'people',result);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_breaks(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cms_staff_breaks(uuid) TO authenticated;
