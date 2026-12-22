-- Staging candidate only. Add to the Drizzle journal after the release owner assigns a slot.
CREATE TABLE people_private.aru_hikvision_push_credentials (
    source_id uuid PRIMARY KEY REFERENCES people_private.aru_hikvision_source(source_id),
    key_hash bytea UNIQUE NOT NULL CHECK (octet_length(key_hash) = 32)
);
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_push_credentials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.aru_hikvision_push_credentials FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TABLE people_private.aru_hikvision_push_receipts (
    source_id uuid NOT NULL REFERENCES people_private.aru_hikvision_source(source_id),
    source_event_id text NOT NULL CHECK (source_event_id ~ '^(0|[1-9][0-9]{0,19})$'),
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint) = 32),
    status text NOT NULL CHECK (status IN (
        'accepted','duplicate','pilot','before_cutover','review_mapping','review_order','review_plan','review_time','conflict'
    )),
    review_event jsonb,
    PRIMARY KEY (source_id, source_event_id)
);
--> statement-breakpoint
CREATE INDEX aru_hikvision_push_receipts_day
    ON people_private.aru_hikvision_push_receipts (source_id, occurred_at);
--> statement-breakpoint
ALTER TABLE people_private.aru_hikvision_push_receipts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.aru_hikvision_push_receipts FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_aru_hikvision_push(
    p_terminal_serial text, p_cutover timestamptz, p_event jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    source people_private.aru_hikvision_source;
    request_key text := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb->>'x-hikvision-key';
    event_id text;
    fingerprint_hash bytea;
    existing people_private.aru_hikvision_push_receipts;
    result text;
BEGIN
    IF request_key IS NULL OR request_key !~ '^[a-f0-9]{64}$'
       OR p_terminal_serial IS NULL OR octet_length(p_terminal_serial) NOT BETWEEN 1 AND 128 THEN
        RAISE EXCEPTION 'Arusha device authorization required' USING ERRCODE = '42501';
    END IF;

    SELECT h.* INTO source FROM people_private.aru_hikvision_source h
    JOIN people_private.aru_hikvision_push_credentials k ON k.source_id = h.source_id
    JOIN public.casinos c ON c.id = h.casino_id AND c.code = 'ARU'
    JOIN people_private.flags f ON f.casino_id = h.casino_id AND f.reception_staff
    JOIN people_private.staff_actual_sites a ON a.casino_id = h.casino_id AND a.enabled
    WHERE h.terminal_serial = p_terminal_serial
      AND k.key_hash = sha256(convert_to(request_key, 'UTF8'))
      AND h.device_key_revoked_at IS NULL
    FOR SHARE OF h, k;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Arusha device authorization required' USING ERRCODE = '42501';
    END IF;
    IF NOT source.enabled OR p_cutover IS DISTINCT FROM source.first_live_at THEN
        RETURN '{"status":"unavailable"}'::jsonb;
    END IF;
    IF jsonb_typeof(p_event) IS DISTINCT FROM 'object'
       OR octet_length(p_event::text) > 2048 THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;
    IF NOT (p_event ?& ARRAY['source_event_id','employee_id','occurred_at','action'])
       OR p_event - ARRAY['source_event_id','employee_id','occurred_at','action'] <> '{}'::jsonb
       OR EXISTS (SELECT FROM jsonb_each(p_event) e WHERE jsonb_typeof(e.value) <> 'string') THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;

    event_id := p_event->>'source_event_id';
    IF event_id !~ '^(0|[1-9][0-9]{0,19})$'
       OR p_event->>'employee_id' !~ '^[A-Z0-9]{1,24}$'
       OR p_event->>'action' NOT IN ('start','temporary_exit','return','end')
       OR p_event->>'occurred_at' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+]03:00$' THEN
        RETURN '{"status":"invalid"}'::jsonb;
    END IF;

    fingerprint_hash := sha256(convert_to(p_event::text, 'UTF8'));
    -- This is the same per-terminal transaction lock as the canonical IBM writer.
    PERFORM pg_advisory_xact_lock(hashtextextended('aru-hik:' || source.terminal_serial, 0));
    SELECT * INTO existing FROM people_private.aru_hikvision_push_receipts
      WHERE source_id = source.source_id AND source_event_id = event_id;
    IF FOUND THEN
        RETURN jsonb_build_object('status', CASE WHEN existing.fingerprint = fingerprint_hash
            THEN existing.status ELSE 'conflict' END);
    END IF;

    result := people_private.aru_hikvision_record(source, p_event, p_cutover)->>'status';
    IF result IS NULL OR result NOT IN (
        'accepted','duplicate','pilot','before_cutover','review_mapping','review_order','review_plan','review_time','conflict'
    ) THEN
        RETURN jsonb_build_object('status', coalesce(result, 'unavailable'));
    END IF;

    INSERT INTO people_private.aru_hikvision_push_receipts
        (source_id, source_event_id, occurred_at, fingerprint, status, review_event)
    VALUES (source.source_id, event_id, (p_event->>'occurred_at')::timestamptz, fingerprint_hash, result,
        CASE WHEN result LIKE 'review_%' OR result = 'conflict' THEN p_event END);
    RETURN jsonb_build_object('status', result);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_aru_hikvision_push(text,timestamptz,jsonb) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_aru_hikvision_push(text,timestamptz,jsonb) TO anon;
