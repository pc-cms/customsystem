-- Apply in a transaction to the verified Arusha CMS database. No source is installed or enabled here.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';

--> statement-breakpoint
CREATE TABLE people_private.aru_hikvision_source (
    collector_user uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
    casino_id uuid NOT NULL UNIQUE REFERENCES public.casinos(id) ON DELETE RESTRICT,
    terminal_serial text NOT NULL UNIQUE CHECK (length(terminal_serial) BETWEEN 1 AND 128),
    first_live_at timestamptz NOT NULL,
    pilot_employee_id text NOT NULL CHECK (length(pilot_employee_id) BETWEEN 1 AND 64),
    enabled boolean NOT NULL DEFAULT false
);

--> statement-breakpoint
CREATE TABLE people_private.aru_hikvision_facts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    collector_user uuid NOT NULL REFERENCES people_private.aru_hikvision_source(collector_user),
    source_event_id text NOT NULL,
    employee_no text NOT NULL,
    employee_id uuid NOT NULL REFERENCES public.employees(id),
    session_id uuid NOT NULL REFERENCES people_private.sessions(id),
    kind text NOT NULL CHECK (kind IN ('start', 'temporary_exit', 'return', 'end')),
    occurred_at timestamptz NOT NULL,
    replaces_manual_start_id uuid UNIQUE REFERENCES people_private.presence_events(id)
        CHECK (replaces_manual_start_id IS NULL OR kind = 'start'),
    recorded_at timestamptz NOT NULL DEFAULT people_private.clock_now(),
    ledger_order bigint NOT NULL DEFAULT nextval('people_private.staff_ledger_order'),
    UNIQUE (collector_user, source_event_id),
    UNIQUE (session_id, occurred_at, kind)
);
--> statement-breakpoint
CREATE INDEX aru_hikvision_facts_session_order ON people_private.aru_hikvision_facts (session_id, ledger_order);

--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_source ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_facts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.aru_hikvision_source, people_private.aru_hikvision_facts FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON people_private.aru_hikvision_facts
FOR EACH ROW EXECUTE FUNCTION people_private.immutable();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION people_private.staff_effective(s uuid) RETURNS TABLE(
 event_id uuid,kind text,occurred_at timestamptz,recorded_at timestamptz,ledger_order bigint,method text,corrected boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH base AS(
 SELECT e.id,e.kind,e.recorded_at AS original_time,e.recorded_at,o.ledger_order,
    CASE WHEN e.method='manual_observation' THEN 'manual_observation' ELSE 'rfid_unverified' END::text AS method
 FROM people_private.presence_events e JOIN people_private.staff_original_order o ON o.event_id=e.id
 WHERE e.session_id=s AND NOT EXISTS (
    SELECT FROM people_private.aru_hikvision_facts h
    WHERE h.session_id=s AND h.replaces_manual_start_id=e.id
 )
 UNION ALL SELECT e.id,e.kind,e.occurred_at,e.recorded_at,e.ledger_order,'manual_confirmed_record' FROM people_private.staff_manual_events e WHERE e.session_id=s
 UNION ALL SELECT h.id,h.kind,h.occurred_at,h.recorded_at,h.ledger_order,'hikvision'::text FROM people_private.aru_hikvision_facts h WHERE h.session_id=s
 )
 SELECT b.id,b.kind,CASE WHEN c.change IS NOT NULL THEN (c.change->>'occurred_at')::timestamptz ELSE b.original_time END,
 b.recorded_at,b.ledger_order,b.method,c.change IS NOT NULL
 FROM base b LEFT JOIN LATERAL(
 SELECT item AS change FROM people_private.staff_corrections p
 JOIN people_private.staff_correction_reviews r ON r.proposal_id=p.id AND r.approved
 CROSS JOIN LATERAL jsonb_array_elements(p.changes) item
 WHERE coalesce(p.session_id,p.prospective_session_id)=s AND item->>'target_event_id'=b.id::text
 ORDER BY r.review_order DESC LIMIT 1
 ) c ON true
 WHERE coalesce(c.change->>'operation','')<>'void' ORDER BY b.ledger_order;
$$;


-- A dedicated Auth identity with no CMS staff privileges is authorized by this exact source row.
-- A null event checks binding and cutover without creating attendance.
--> statement-breakpoint
CREATE FUNCTION public.cms_aru_hikvision_attendance(
    p_event jsonb DEFAULT NULL, p_cutover timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    source people_private.aru_hikvision_source;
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
    SELECT h.* INTO source FROM people_private.aru_hikvision_source h
    JOIN public.casinos c ON c.id = h.casino_id AND c.code = 'ARU'
    JOIN people_private.flags f ON f.casino_id = h.casino_id AND f.reception_staff
    JOIN people_private.staff_actual_sites a ON a.casino_id = h.casino_id AND a.enabled
    WHERE h.collector_user = auth.uid()
      AND NOT EXISTS (SELECT FROM public.user_roles r WHERE r.user_id = h.collector_user)
      AND NOT EXISTS (SELECT FROM public.user_casino_access a WHERE a.user_id = h.collector_user)
      AND NOT EXISTS (SELECT FROM public.profiles p WHERE p.user_id = h.collector_user)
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
    WHERE collector_user = source.collector_user AND source_event_id = source_event;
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
        collector_user, source_event_id, employee_no, employee_id, session_id, kind, occurred_at, replaces_manual_start_id
    ) VALUES (source.collector_user, source_event, number, emp, shift.id, action, mark, replaced_start);
    PERFORM people_private.staff_reproject(shift.id);
    RETURN '{"status":"accepted"}'::jsonb;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_aru_hikvision_attendance(jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_aru_hikvision_attendance(jsonb, timestamptz) TO authenticated;
