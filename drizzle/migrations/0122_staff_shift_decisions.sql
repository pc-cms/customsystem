-- Check-in decisions are operational, per planned shift, and append-only.
-- Apply only after the separate Hikvision 0121 release.
-- Monthly attendance codes and device/event intake retain their existing writers.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';

--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NULL THEN
    RAISE EXCEPTION 'Apply Check-in slot 0122 through the tracked Drizzle runner';
  END IF;
  IF NOT EXISTS (
    SELECT FROM (
      SELECT hash, created_at FROM drizzle.__drizzle_migrations
      ORDER BY created_at DESC, id DESC LIMIT 1
    ) latest
    WHERE latest.created_at = 1797851427000
      AND latest.hash = '07341cd79be7e71e3cebd02d4aa3fbf0d20925f7dbfc15bdc6d700ab4572b2f9'
  ) THEN
    RAISE EXCEPTION 'Check-in slot 0122 requires the exact applied Hikvision slot 0121; reconcile the release journal first';
  END IF;
END $$;

--> statement-breakpoint
CREATE TABLE people_private.staff_shift_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  employee_id uuid NOT NULL REFERENCES public.employees(id),
  plan_key text NOT NULL,
  plan_date date NOT NULL,
  business_date date NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  full_name text NOT NULL,
  department text NOT NULL,
  shift_code text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('absent', 'cancelled', 'withdrawn')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now()
);
--> statement-breakpoint
CREATE INDEX staff_shift_decisions_latest ON people_private.staff_shift_decisions
  (casino_id, employee_id, plan_key, starts_at, ends_at, sequence DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_sessions_employee_lookup ON people_private.sessions (casino_id, employee_id);
--> statement-breakpoint
ALTER TABLE people_private.staff_shift_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.staff_shift_decisions FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TRIGGER staff_shift_decisions_immutable
  BEFORE UPDATE OR DELETE ON people_private.staff_shift_decisions
  FOR EACH ROW EXECUTE FUNCTION people_private.immutable();

--> statement-breakpoint
CREATE FUNCTION people_private.shift_decision_check_in(
  site uuid, employee uuid, key text, shift_start timestamptz, shift_end timestamptz
) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM people_private.sessions s
    LEFT JOIN people_private.staff_projections p ON p.session_id = s.id
    WHERE s.casino_id = site AND s.employee_id = employee
      AND (
        (NOT p.voided AND (
          (s.plan_snapshot->>'plan_key' = key AND p.event_count > 0)
          OR (p.effective_opened_at >= shift_start - interval '1 hour' AND p.effective_opened_at < shift_end)
        ))
        OR EXISTS (
          SELECT FROM people_private.aru_hikvision_facts f
          WHERE f.session_id = s.id AND f.kind = 'start'
            AND (s.plan_snapshot->>'plan_key' = key
              OR (f.occurred_at >= shift_start - interval '1 hour' AND f.occurred_at < shift_end))
        )
      )
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.shift_decision_check_in(uuid,uuid,text,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated;

--> statement-breakpoint
CREATE FUNCTION public.cms_staff_shift_decisions(p_casino uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := people_private.authorize(p_casino,'presence');
  can_decide boolean := people_private.role_is(actor, ARRAY['manager','hr','super_admin']);
  observed timestamptz := people_private.clock_now();
  business_day date := ((observed AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours')::date;
  records jsonb;
BEGIN
  WITH latest AS (
    SELECT DISTINCT ON (d.employee_id,d.plan_key,d.starts_at,d.ends_at) d.*
    FROM people_private.staff_shift_decisions d
    WHERE d.casino_id = p_casino
    ORDER BY d.employee_id,d.plan_key,d.starts_at,d.ends_at,d.sequence DESC
  ), statuses AS (
    SELECT d.*, CASE
      WHEN d.decision <> 'withdrawn' AND people_private.shift_decision_check_in(
        d.casino_id,d.employee_id,d.plan_key,d.starts_at,d.ends_at)
      THEN 'review' ELSE d.decision END AS status
    FROM latest d
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'employee_id', d.employee_id, 'plan_key', d.plan_key,
    'plan_date', d.plan_date, 'business_date', d.business_date,
    'starts_at', d.starts_at, 'ends_at', d.ends_at, 'full_name', d.full_name,
    'department', d.department, 'shift_code', d.shift_code, 'decision', d.decision,
    'status', d.status, 'recorded_at', d.recorded_at,
    'reason', CASE WHEN can_decide THEN d.reason END
  ) ORDER BY (d.status='review') DESC, d.recorded_at DESC, d.sequence DESC),'[]'::jsonb)
  INTO records FROM statuses d
  WHERE d.business_date = business_day OR d.status = 'review'
     OR (d.decision <> 'withdrawn' AND d.ends_at > observed);
  RETURN jsonb_build_object('can_decide',can_decide,'rows',records);
END
$$;

--> statement-breakpoint
CREATE FUNCTION public.cms_staff_shift_decide(
  p_casino uuid, p_employee uuid, p_plan_key text, p_plan_date date,
  p_starts_at timestamptz, p_ends_at timestamptz,
  p_decision text, p_reason text, p_request uuid, p_previous uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := people_private.authorize(p_casino,'presence');
  observed timestamptz;
  business_day date;
  day_start timestamptz;
  replay jsonb;
  previous people_private.staff_shift_decisions;
  current_plan record;
  plan_name text;
  plan_department text;
  plan_code text;
  decision_id uuid;
  reason text := btrim(p_reason);
BEGIN
  IF NOT people_private.role_is(actor,ARRAY['manager','hr','super_admin']) THEN
    RAISE EXCEPTION 'Shift decision permission required' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('absent','cancelled','withdrawn')
     OR reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500
     OR p_employee IS NULL OR p_plan_date IS NULL OR p_starts_at IS NULL OR p_ends_at IS NULL
     OR p_plan_key IS NULL OR p_plan_key !~ '^(staff|pit):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'A planned shift, a valid decision and a reason are required';
  END IF;
  replay := people_private.op_begin(actor,p_request,'staff_shift_decision',jsonb_build_array(
    p_casino,p_employee,p_plan_key,p_plan_date,p_starts_at,p_ends_at,p_decision,reason,p_previous));
  IF replay IS NOT NULL THEN RETURN replay; END IF;
  -- Use the same employee lock as terminal intake, manual check-in and approved corrections.
  PERFORM pg_advisory_xact_lock(hashtextextended('staff:'||p_casino::text||p_employee::text,0));
  observed := people_private.clock_now();
  business_day := ((observed AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours')::date;
  day_start := (business_day + time '07:00') AT TIME ZONE 'Africa/Dar_es_Salaam';
  SELECT d.* INTO previous FROM people_private.staff_shift_decisions d
    WHERE d.casino_id = p_casino AND d.employee_id = p_employee AND d.plan_key = p_plan_key
      AND d.starts_at = p_starts_at AND d.ends_at = p_ends_at
    ORDER BY d.sequence DESC LIMIT 1;
  IF p_decision = 'withdrawn' THEN
    IF previous.id IS NULL OR previous.id IS DISTINCT FROM p_previous
       OR previous.decision = 'withdrawn' OR previous.plan_date <> p_plan_date THEN
      RAISE EXCEPTION 'The shift decision changed. Refresh Check-in and try again.';
    END IF;
    plan_name := previous.full_name;
    plan_department := previous.department;
    plan_code := previous.shift_code;
  ELSE
    IF p_previous IS NOT NULL OR (previous.id IS NOT NULL AND previous.decision <> 'withdrawn') THEN
      RAISE EXCEPTION 'A decision is already recorded for this shift. Refresh Check-in.';
    END IF;
    IF split_part(p_plan_key,':',1) = 'staff' THEN
      PERFORM FROM public.staff_rota r
       WHERE r.id = split_part(p_plan_key,':',2)::uuid AND r.casino_id = p_casino AND r.employee_id = p_employee
       FOR SHARE;
    ELSE
      PERFORM FROM public.pit_rota r
       WHERE r.id = split_part(p_plan_key,':',2)::uuid AND r.casino_id = p_casino AND r.employee_id = p_employee
       FOR SHARE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'This planned shift is no longer available'; END IF;
    SELECT p.* INTO current_plan FROM people_private.plans(p_casino,p_plan_date) p
    WHERE p.plan_key = p_plan_key AND p.employee_id = p_employee;
    IF NOT FOUND OR current_plan.starts_at IS DISTINCT FROM p_starts_at OR current_plan.ends_at IS DISTINCT FROM p_ends_at
       OR p_starts_at > observed OR p_starts_at >= day_start + interval '1 day'
       OR (p_starts_at < day_start AND p_ends_at <= observed) THEN
      RAISE EXCEPTION 'This planned shift changed or is outside the current Check-in day';
    END IF;
    IF p_decision = 'cancelled' AND p_ends_at <= observed THEN
      RAISE EXCEPTION 'This shift already ended. Use Mark absent if the employee did not arrive.';
    END IF;
    IF people_private.shift_decision_check_in(p_casino,p_employee,p_plan_key,p_starts_at,p_ends_at)
       OR EXISTS (SELECT FROM people_private.sessions s
          WHERE s.casino_id = p_casino AND s.employee_id = p_employee AND s.state <> 'ended') THEN
      RAISE EXCEPTION 'Attendance is already recorded. Refresh Check-in and review the actual marks.';
    END IF;
    plan_name := current_plan.full_name;
    plan_department := current_plan.department;
    plan_code := current_plan.shift_code;
  END IF;
  INSERT INTO people_private.staff_shift_decisions(
    casino_id,employee_id,plan_key,plan_date,business_date,starts_at,ends_at,full_name,department,
    shift_code,decision,reason,actor_id
  ) VALUES (
    p_casino,p_employee,p_plan_key,p_plan_date,business_day,p_starts_at,p_ends_at,plan_name,plan_department,
    plan_code,p_decision,reason,actor
  ) RETURNING id INTO decision_id;
  RETURN people_private.op_finish(actor,p_request,jsonb_build_object('id',decision_id,'decision',p_decision));
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_staff_shift_decisions(uuid),
  public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_staff_shift_decisions(uuid),
  public.cms_staff_shift_decide(uuid,uuid,text,date,timestamptz,timestamptz,text,text,uuid,uuid) TO authenticated;
