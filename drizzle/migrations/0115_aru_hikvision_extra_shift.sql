-- Record verified unscheduled starts as Extra Attendance shifts in Arusha.
-- Preserve receipt deduplication, timestamp, device authorization and cutoff.
-- Do not replay old events or write payable hours from the receiver.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.aru_hikvision_record(
    source people_private.aru_hikvision_source, p_event jsonb, p_cutover timestamptz
)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    last_fact people_private.aru_hikvision_facts;
    shift people_private.sessions;
    emp uuid;
    number text;
    action text;
    mark timestamptz;
    local_day date;
    plan jsonb;
    slots int;
    extra_shift boolean;
    source_event text;
    replaced_start uuid;
    zone constant text := 'Africa/Dar_es_Salaam';
BEGIN
    IF p_cutover IS DISTINCT FROM source.first_live_at THEN
        RETURN '{"status":"cutover_changed"}'::jsonb;
    END IF;
    IF NOT source.enabled THEN
        RETURN '{"status":"disabled"}'::jsonb;
    END IF;

    IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    IF NOT (p_event ?& ARRAY['source_event_id','employee_id','occurred_at','action'])
        OR p_event - ARRAY['source_event_id','employee_id','occurred_at','action'] <> '{}'::jsonb
        OR EXISTS (SELECT FROM jsonb_each(p_event) WHERE jsonb_typeof(value) <> 'string')
    THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    number := p_event->>'employee_id';
    source_event := p_event->>'source_event_id';
    action := p_event->>'action';
    IF number = source.pilot_employee_id THEN
        RETURN '{"status":"pilot"}'::jsonb;
    END IF;
    IF number !~ '^[A-Z0-9]{1,24}$' OR source_event !~ '^[0-9]{1,20}$'
        OR action NOT IN ('start','temporary_exit','return','end')
    THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    IF p_event->>'occurred_at' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+]03:00$' THEN
        RETURN '{"status":"review_time"}'::jsonb;
    END IF;
    BEGIN
        mark := (p_event->>'occurred_at')::timestamptz;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
        RETURN '{"status":"review_time"}'::jsonb;
    END;
    IF to_char(mark AT TIME ZONE zone, 'YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' <> p_event->>'occurred_at'
        OR mark > people_private.clock_now()
    THEN
        RETURN '{"status":"review_time"}'::jsonb;
    END IF;
    IF mark < source.first_live_at THEN
        RETURN '{"status":"before_cutover"}'::jsonb;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('aru-hik:' || source.terminal_serial, 0));
    SELECT * INTO last_fact FROM people_private.aru_hikvision_facts
    WHERE source_id = source.source_id AND source_event_id = source_event;
    IF FOUND THEN
        RETURN jsonb_build_object('status', CASE
            WHEN last_fact.employee_no = number AND last_fact.kind = action AND last_fact.occurred_at = mark
            THEN 'duplicate' ELSE 'conflict' END);
    END IF;

    BEGIN
        SELECT e.id INTO STRICT emp FROM people_private.hr_numbers n
        JOIN public.employees e ON e.id = n.employee_id AND e.casino_id = n.casino_id
        WHERE n.casino_id = source.casino_id AND n.employee_no = number
          AND e.deleted_at IS NULL AND e.moved_out_at IS NULL AND e.payroll_status = 'active'
          AND (e.termination_date IS NULL OR e.termination_date >= (mark AT TIME ZONE zone)::date)
        FOR SHARE OF e, n;
    EXCEPTION WHEN no_data_found OR too_many_rows THEN
        RETURN '{"status":"review_mapping"}'::jsonb;
    END;

    PERFORM pg_advisory_xact_lock(hashtextextended('staff:' || source.casino_id::text || emp::text, 0));
    SELECT * INTO shift FROM people_private.sessions
    WHERE casino_id = source.casino_id AND employee_id = emp AND state <> 'ended' FOR UPDATE;
    IF EXISTS (
        SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id = s.id
        WHERE s.casino_id = source.casino_id AND s.employee_id = emp AND NOT p.voided
        AND (
            (p.effective_last_event_at >= mark AND (action <> 'start' OR s.id IS DISTINCT FROM shift.id))
            OR (s.state <> 'ended' AND (p.has_unknown_times OR s.state <> p.state))
        )
    ) THEN
        RETURN '{"status":"review_order"}'::jsonb;
    END IF;
    local_day := (mark AT TIME ZONE zone)::date;
    IF action = 'start' THEN
        IF shift.id IS NOT NULL AND shift.plan_snapshot->>'plan_key' IS NULL THEN
            RETURN '{"status":"review_order"}'::jsonb;
        END IF;
        SELECT count(*), (jsonb_agg(to_jsonb(p))->0) INTO slots, plan
        FROM (SELECT * FROM people_private.plans(source.casino_id, local_day)
              UNION ALL SELECT * FROM people_private.plans(source.casino_id, local_day-1)) p
        WHERE p.employee_id = emp AND mark >= p.starts_at AND mark < p.ends_at;
        IF slots = 0 THEN
            -- Keep the actual mark. Use an upcoming shift only when the eligible plan is unique.
            SELECT count(*), (jsonb_agg(to_jsonb(p))->0) INTO slots, plan
            FROM (SELECT * FROM people_private.plans(source.casino_id, local_day)
                  UNION ALL SELECT * FROM people_private.plans(source.casino_id, local_day+1)) p
            WHERE p.employee_id = emp
              AND p.starts_at > mark AND p.starts_at <= mark + interval '1 hour';
        END IF;
        IF slots > 1 THEN
            RETURN '{"status":"review_plan"}'::jsonb;
        END IF;
        IF slots = 0 THEN
            IF shift.id IS NOT NULL THEN
                RETURN '{"status":"review_order"}'::jsonb;
            END IF;
            plan := jsonb_build_object('work_kind', 'extra', 'shift_code', 'E');
        ELSIF EXISTS (
            SELECT FROM people_private.sessions s JOIN people_private.staff_projections p ON p.session_id = s.id
            WHERE s.casino_id = source.casino_id AND s.employee_id = emp AND NOT p.voided
              AND s.id IS DISTINCT FROM shift.id AND s.plan_snapshot->>'plan_key' = plan->>'plan_key'
        ) OR (shift.id IS NOT NULL AND shift.plan_snapshot->>'plan_key' IS DISTINCT FROM plan->>'plan_key') THEN
            RETURN '{"status":"review_plan"}'::jsonb;
        END IF;
        IF shift.id IS NULL THEN
            INSERT INTO people_private.sessions (casino_id, employee_id, plan_snapshot, state)
            VALUES (source.casino_id, emp, plan, 'inside') RETURNING * INTO shift;
        ELSE
            -- Substitute the one uncorrected Reception start for this planned shift in the projection.
            SELECT e.event_id INTO replaced_start
            FROM people_private.staff_projections p
            CROSS JOIN LATERAL people_private.staff_effective(p.session_id) e
            WHERE p.session_id=shift.id AND p.state='inside' AND p.event_count=1
              AND e.kind='start' AND e.method='manual_observation' AND NOT e.corrected
              AND e.occurred_at >= source.first_live_at
              AND e.occurred_at >= (plan->>'starts_at')::timestamptz - interval '1 hour'
              AND e.occurred_at < (plan->>'ends_at')::timestamptz
              AND NOT EXISTS (
                  SELECT FROM people_private.staff_corrections c
                  WHERE c.session_id=shift.id
                  AND NOT EXISTS (SELECT FROM people_private.staff_correction_reviews r WHERE r.proposal_id=c.id)
              );
            IF replaced_start IS NULL THEN
                RETURN '{"status":"review_order"}'::jsonb;
            END IF;
        END IF;
    ELSIF shift.id IS NULL OR (action = 'return' AND shift.state <> 'away')
        OR (action = 'temporary_exit' AND shift.state <> 'inside')
    THEN
        RETURN '{"status":"review_order"}'::jsonb;
    ELSE
        IF EXISTS (
            SELECT FROM people_private.staff_projections
            WHERE session_id = shift.id AND effective_opened_at < source.first_live_at
        ) THEN
            RETURN '{"status":"review_order"}'::jsonb;
        END IF;
        extra_shift := coalesce(shift.plan_snapshot->>'work_kind' = 'extra', false);
        IF extra_shift THEN
            -- An unscheduled shift may cross midnight. Keep stale sessions for review.
            IF mark > (SELECT effective_opened_at FROM people_private.staff_projections WHERE session_id = shift.id)
                      + interval '24 hours' THEN
                RETURN '{"status":"review_order"}'::jsonb;
            END IF;
        ELSIF local_day > coalesce(
            (shift.plan_snapshot->>'ends_at')::timestamptz AT TIME ZONE zone,
            (SELECT effective_opened_at AT TIME ZONE zone FROM people_private.staff_projections WHERE session_id = shift.id)
        )::date OR EXISTS (
            SELECT FROM (SELECT * FROM people_private.plans(source.casino_id, local_day)
                         UNION ALL SELECT * FROM people_private.plans(source.casino_id, local_day-1)) p
            WHERE p.employee_id = emp AND mark >= p.starts_at AND mark < p.ends_at
              AND p.plan_key IS DISTINCT FROM shift.plan_snapshot->>'plan_key'
        ) THEN
            RETURN '{"status":"review_plan"}'::jsonb;
        END IF;
    END IF;

    INSERT INTO people_private.aru_hikvision_facts (
        source_id, source_event_id, employee_no, employee_id, session_id, kind, occurred_at, replaces_manual_start_id
    ) VALUES (source.source_id, source_event, number, emp, shift.id, action, mark, replaced_start);
    PERFORM people_private.staff_reproject(shift.id);
    RETURN '{"status":"accepted"}'::jsonb;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.attendance_autofill_day(_casino_id uuid,_date date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE facts jsonb; r record; planned numeric; code text; rota_count integer; n integer:=0; changed integer;
BEGIN
 IF auth.uid() IS NULL OR _date>(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date THEN RETURN 0; END IF;
 BEGIN
  facts:=public.cms_staff_actual_month(_casino_id,date_trunc('month',_date)::date);
 EXCEPTION WHEN insufficient_privilege THEN RETURN 0;
 END;
 FOR r IN
  SELECT x->>'employee_id' employee_id,sum((x->>'seconds')::numeric)/3600 hours,count(*) sessions,max(x->>'shift') recorded_shift,
   bool_and(x->>'status'='closed' AND x->>'start_at' IS NOT NULL AND x->>'end_at' IS NOT NULL
    AND (x->>'start_at')::timestamptz<(x->>'end_at')::timestamptz AND (x->>'end_at')::timestamptz<=now()
    AND ((x->>'start_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam')::date=_date
    AND ((x->>'end_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam')::date=_date
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(coalesce(x->'events','[]')) ev WHERE ev->>'kind' IN('temporary_exit','return'))
   ) complete
  FROM jsonb_array_elements(facts) x WHERE (x->>'day')::date=_date GROUP BY x->>'employee_id'
 LOOP
  IF NOT coalesce(r.complete,false) OR r.sessions<>1 OR r.hours IS NULL OR r.hours<=0 OR r.recorded_shift IS NULL THEN CONTINUE; END IF;
  -- Actual device presence does not determine the payable hours for early or extra shifts.
  IF EXISTS (
   SELECT FROM people_private.aru_hikvision_facts f
   JOIN people_private.sessions s ON s.id=f.session_id AND s.casino_id=_casino_id
   JOIN people_private.staff_projections p ON p.session_id=s.id AND NOT p.voided
   WHERE f.employee_id=r.employee_id::uuid AND f.kind='start'
    AND (
     (s.plan_snapshot->>'work_kind'='extra'
      AND (f.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=_date)
     OR (
      ((s.plan_snapshot->>'starts_at')::timestamptz AT TIME ZONE 'Africa/Dar_es_Salaam')::date=_date
      AND f.occurred_at < (s.plan_snapshot->>'starts_at')::timestamptz
     )
    )
  ) THEN CONTINUE; END IF;
  SELECT count(*) INTO rota_count FROM(SELECT p.shift::text FROM public.pit_rota p WHERE p.casino_id=_casino_id AND p.employee_id=r.employee_id::uuid AND p.date=_date UNION ALL SELECT p.shift::text FROM public.staff_rota p WHERE p.casino_id=_casino_id AND p.employee_id=r.employee_id::uuid AND p.date=_date) slots;
  IF rota_count<>1 THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM people_private.hr_leave l WHERE l.casino_id=_casino_id AND l.employee_id=r.employee_id::uuid AND _date BETWEEN l.first_day AND l.last_day
   AND(SELECT a.action FROM people_private.hr_leave_log a WHERE a.request_id=l.id ORDER BY a.step DESC LIMIT 1) IN('Approved','Manager approved')) THEN CONTINUE; END IF;
  planned:=NULL;code:=NULL;
  SELECT sc.hours,rr.shift INTO planned,code FROM public.employees e
   JOIN LATERAL(SELECT p.shift::text shift FROM public.pit_rota p WHERE p.casino_id=_casino_id AND p.employee_id=e.id AND p.date=_date
    UNION ALL SELECT p.shift::text FROM public.staff_rota p WHERE p.casino_id=_casino_id AND p.employee_id=e.id AND p.date=_date)rr ON true
   JOIN LATERAL(SELECT s.hours FROM public.shift_codes s WHERE s.casino_id=_casino_id
    AND s.department=CASE e.department WHEN 'Pit' THEN 'pit' WHEN 'Security' THEN 'security' WHEN 'Office' THEN 'office' ELSE 'floor' END
    AND upper(s.code)=upper(rr.shift) AND s.is_working AND s.hours>0
    AND(s.unit IS NULL OR s.unit=public.employee_unit_key(e.department,e.position,e.is_pit_boss))
    ORDER BY(s.unit IS NOT NULL) DESC LIMIT 1)sc ON true
   WHERE e.id=r.employee_id::uuid AND e.casino_id=_casino_id AND e.deleted_at IS NULL;
  IF planned IS NULL OR planned<>r.hours OR upper(code) IS DISTINCT FROM upper(r.recorded_shift) OR upper(coalesce(code,'')) IN('N','EN') THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM public.attendance_hours h WHERE h.casino_id=_casino_id AND h.employee_id=r.employee_id::uuid AND h.date=_date) THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM public.employees e WHERE e.id=r.employee_id::uuid AND e.department='Pit') THEN
   INSERT INTO public.dealer_attendance(casino_id,employee_id,date,value,recorded_by)
    VALUES(_casino_id,r.employee_id::uuid,_date,trim(to_char(r.hours,'FM999990.##'),'.'),auth.uid())
    ON CONFLICT(casino_id,employee_id,date) DO NOTHING;
  ELSE
   INSERT INTO public.staff_attendance(casino_id,employee_id,date,value,recorded_by)
    VALUES(_casino_id,r.employee_id::uuid,_date,trim(to_char(r.hours,'FM999990.##'),'.'),auth.uid())
    ON CONFLICT(casino_id,employee_id,date) DO NOTHING;
  END IF;
  GET DIAGNOSTICS changed=ROW_COUNT;n:=n+changed;
 END LOOP;
 RETURN n;
END $$;
