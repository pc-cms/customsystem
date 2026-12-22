-- Direct Hikvision push starts disabled. No sites or credentials are provisioned here.
CREATE TABLE people_private.hikvision_push_routes (
    hostname text PRIMARY KEY CHECK (hostname IN (
        'hik.arusha.casinosystem.app', 'hik.dodoma.casinosystem.app',
        'hik.mbeya.casinosystem.app', 'hik.mwanza.casinosystem.app'
    )),
    casino_id uuid UNIQUE NOT NULL REFERENCES public.casinos(id),
    gateway_key_hash bytea UNIQUE NOT NULL CHECK (octet_length(gateway_key_hash) = 32),
    enabled boolean NOT NULL DEFAULT false,
    accept_events boolean NOT NULL DEFAULT false,
    revoked_at timestamptz
);
--> statement-breakpoint
ALTER TABLE people_private.hikvision_push_routes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON people_private.hikvision_push_routes FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TABLE people_private.aru_hikvision_push_credentials (
    source_id uuid PRIMARY KEY REFERENCES people_private.aru_hikvision_source(source_id),
    device_username text UNIQUE NOT NULL CHECK (device_username ~ '^[a-z0-9][a-z0-9_-]{2,47}$'),
    key_hash bytea UNIQUE NOT NULL CHECK (octet_length(key_hash) = 32),
    revoked_at timestamptz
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
CREATE FUNCTION public.cms_hikvision_push(
    p_hostname text, p_device_username text, p_event jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    source people_private.aru_hikvision_source;
    request_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
    gateway_key text := request_headers->>'x-hikvision-gateway-key';
    device_key text := request_headers->>'x-hikvision-device-key';
    accept_events boolean;
    event_id text;
    fingerprint_hash bytea;
    existing people_private.aru_hikvision_push_receipts;
    result text;
BEGIN
    IF gateway_key IS NULL OR gateway_key !~ '^[a-f0-9]{64}$'
       OR device_key IS NULL OR device_key !~ '^[A-Za-z0-9_-]{20,96}$'
       OR device_key = gateway_key
       OR p_device_username IS NULL OR p_device_username !~ '^[a-z0-9][a-z0-9_-]{2,47}$'
       OR p_hostname IS NULL OR length(p_hostname) > 63 THEN
        RETURN '{"status":"unauthorized"}'::jsonb;
    END IF;

    SELECT h.* INTO source
    FROM people_private.hikvision_push_routes r
    JOIN public.casinos c ON c.id = r.casino_id
    JOIN people_private.aru_hikvision_source h ON h.casino_id = c.id
    JOIN people_private.aru_hikvision_push_credentials k ON k.source_id = h.source_id
    JOIN people_private.flags f ON f.casino_id = c.id AND f.reception_staff
    JOIN people_private.staff_actual_sites a ON a.casino_id = c.id AND a.enabled
    WHERE r.hostname = p_hostname
      AND r.hostname = CASE c.code
          WHEN 'ARU' THEN 'hik.arusha.casinosystem.app'
          WHEN 'DOD' THEN 'hik.dodoma.casinosystem.app'
          WHEN 'MBY' THEN 'hik.mbeya.casinosystem.app'
          WHEN 'MWZ' THEN 'hik.mwanza.casinosystem.app'
      END
      AND r.enabled AND r.revoked_at IS NULL
      AND r.gateway_key_hash = sha256(convert_to(gateway_key, 'UTF8'))
      AND h.enabled
      AND k.device_username = p_device_username AND k.revoked_at IS NULL
      AND k.key_hash = sha256(convert_to(device_key, 'UTF8'))
    FOR SHARE OF r, h, k, f, a;

    IF NOT FOUND THEN
        RETURN '{"status":"unauthorized"}'::jsonb;
    END IF;
    -- A scoped authentication check acquires no receipt and never invokes attendance logic.
    IF p_event IS NULL THEN
        RETURN '{"status":"ready"}'::jsonb;
    END IF;
    SELECT r.accept_events INTO accept_events
    FROM people_private.hikvision_push_routes r WHERE r.hostname = p_hostname;
    IF NOT accept_events THEN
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

    result := people_private.aru_hikvision_record(source, p_event, source.first_live_at)->>'status';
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
REVOKE ALL ON FUNCTION public.cms_hikvision_push(text,text,jsonb) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_hikvision_push(text,text,jsonb) TO anon;
