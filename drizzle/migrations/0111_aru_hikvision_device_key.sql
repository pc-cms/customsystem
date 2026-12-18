-- Preserve existing source identity and delivery history. This migration provisions no device.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_source
    DROP CONSTRAINT aru_hikvision_source_collector_user_fkey,
    ADD COLUMN legacy_collector_user uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
    ADD COLUMN device_key_hash bytea UNIQUE CHECK (octet_length(device_key_hash) = 32),
    ADD COLUMN device_key_revoked_at timestamptz;
--> statement-breakpoint
UPDATE people_private.aru_hikvision_source SET legacy_collector_user = collector_user;
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_source RENAME COLUMN collector_user TO source_id;
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_source ALTER COLUMN source_id SET DEFAULT gen_random_uuid();
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_facts RENAME COLUMN collector_user TO source_id;
--> statement-breakpoint
CREATE FUNCTION people_private.aru_hikvision_record(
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
        IF slots <> 1 OR EXISTS (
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
              AND e.occurred_at >= (plan->>'starts_at')::timestamptz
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
        IF local_day > coalesce(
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
REVOKE ALL ON FUNCTION people_private.aru_hikvision_record(people_private.aru_hikvision_source,jsonb,timestamptz)
    FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_aru_hikvision_attendance(
    p_event jsonb DEFAULT NULL, p_cutover timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    source people_private.aru_hikvision_source;
    zone constant text := 'Africa/Dar_es_Salaam';
BEGIN
    SELECT h.* INTO source FROM people_private.aru_hikvision_source h
    JOIN public.casinos c ON c.id = h.casino_id AND c.code = 'ARU'
    JOIN people_private.flags f ON f.casino_id = h.casino_id AND f.reception_staff
    JOIN people_private.staff_actual_sites a ON a.casino_id = h.casino_id AND a.enabled
    WHERE h.legacy_collector_user = auth.uid()
      AND NOT EXISTS (SELECT FROM public.user_roles r WHERE r.user_id = h.legacy_collector_user)
      AND NOT EXISTS (SELECT FROM public.user_casino_access a WHERE a.user_id = h.legacy_collector_user)
      AND NOT EXISTS (SELECT FROM public.profiles p WHERE p.user_id = h.legacy_collector_user)
    FOR SHARE OF h;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Arusha terminal authorization required' USING ERRCODE = '42501';
    END IF;
    IF p_event IS NULL THEN
        RETURN jsonb_build_object(
            'status', CASE WHEN source.enabled THEN 'ready' ELSE 'disabled' END,
            'terminal_serial', source.terminal_serial,
            'first_live_at', to_char(source.first_live_at AT TIME ZONE zone, 'YYYY-MM-DD"T"HH24:MI:SS') || '+03:00'
        );
    END IF;
    RETURN people_private.aru_hikvision_record(source,p_event,p_cutover);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.cms_aru_hikvision_device(
    p_terminal_serial text, p_cutover timestamptz, p_event jsonb DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    source people_private.aru_hikvision_source;
    request_key text := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-hikvision-key';
BEGIN
    IF request_key IS NULL OR request_key !~ '^[0-9a-f]{64}$'
       OR p_terminal_serial IS NULL OR octet_length(p_terminal_serial) NOT BETWEEN 1 AND 128 THEN
        RAISE EXCEPTION 'Arusha device authorization required' USING ERRCODE = '42501';
    END IF;
    SELECT h.* INTO source FROM people_private.aru_hikvision_source h
    JOIN public.casinos c ON c.id=h.casino_id AND c.code='ARU'
    JOIN people_private.flags f ON f.casino_id=h.casino_id AND f.reception_staff
    JOIN people_private.staff_actual_sites a ON a.casino_id=h.casino_id AND a.enabled
    WHERE h.terminal_serial=p_terminal_serial
      AND h.device_key_hash=sha256(convert_to(request_key,'UTF8'))
      AND h.device_key_revoked_at IS NULL
    FOR SHARE OF h;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Arusha device authorization required' USING ERRCODE = '42501';
    END IF;
    IF p_cutover IS DISTINCT FROM source.first_live_at THEN
        RETURN '{"status":"cutover_changed"}'::jsonb;
    END IF;
    IF p_event IS NULL THEN
        RETURN jsonb_build_object('status', CASE WHEN source.enabled THEN 'ready' ELSE 'disabled' END);
    END IF;
    IF octet_length(p_event::text) > 2048 THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    RETURN people_private.aru_hikvision_record(source,p_event,p_cutover);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_aru_hikvision_device(text,timestamptz,jsonb) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_aru_hikvision_device(text,timestamptz,jsonb) TO anon;
