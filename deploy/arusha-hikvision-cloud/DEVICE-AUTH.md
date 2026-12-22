# Hikvision device authentication and provisioning

The deployed Arusha route remains in probe mode. The published Edge Function is the earlier locked revision. This draft adds no production routes, credentials or attendance. The new code and schema both need the supported release path before auth-only checks.

## Per-site settings

Use one instance of worker.mjs per exact API hostname. Set HIKVISION_HOST, HIKVISION_PROJECT_ORIGIN and HIKVISION_REGION to that host, its verified project origin and approved execution region. Use a separate write-only Cloudflare Worker secret HIKVISION_GATEWAY_KEY for each hostname. Disable credential and request body logging at the provider. The Worker overwrites the internal scope headers. IP address stays outside device authorization and routing.

In the CMS Edge environment set HIKVISION_APPROVED_REGION and HIKVISION_PUSH_MODE. Leave mode unset for a locked deployment. Use auth-only for empty credential checks or live for approved ingestion. The Edge Function uses its own injected SUPABASE_URL. Per-site database gates still apply when a single project serves several locations.

In an authorized, parameterized administrative transaction:

1. Verify the casino and site flags. Match the canonical source_id against the physical terminal serial and existing cutoff. Reuse the ARU source used by IBM. For another city, provision one source in the same registry with its own cutoff and pilot mapping. Check that the match count is one. Keep identifiers and credentials out of operator output.
2. Write the API hostname and casino ID to people_private.hikvision_push_routes. Generate the site's unique gateway key as 32 random bytes represented by 64 lowercase hex characters. Store SHA-256 of the ASCII hex text in gateway_key_hash. Keep cleartext only in the approved vault and its Worker secret. Leave enabled and accept_events false at first.
3. Bind the unique device username and a distinct random 20–96-character ASCII Basic password to the matched source_id in people_private.aru_hikvision_push_credentials. Store SHA-256 of the ASCII password in key_hash. Enter the cleartext only in the approved vault and that terminal when live is authorized. Check firmware password length first. The IBM key is separate.
4. For synthetic tests use short-lived fixture credentials, a scoped route with enabled true and accept_events false, Edge mode auth-only and Worker HIKVISION_MODE=auth-only. If an existing site already uses Edge mode live, the test site's auth-only Worker marks the empty request as a probe. The site still returns 204 for valid credentials while its database blocks all event writes.

In probe mode, run python3 -B deploy/arusha-hikvision-cloud/probe_auth.py --site arusha. Expect an empty 503 with CMS execution and region headers. Invented credentials receive 403 from the probe Worker. During auth-only mode use --synthetic-basic --username with the fixture username to confirm 401 without Basic and 204 for a valid empty POST. The script prompts for its temporary password without echo. Revoke the synthetic credentials afterwards.

Set the site's accept_events true and Worker to live after approval. Rotate a device by replacing only its own password hash. Revoke with revoked_at. Roll back by setting accept_events false or disabling the route and returning the Worker to probe. Keep IBM credentials, sources and canonical records. Rotate the site's gateway secret and database hash during a planned probe-mode pause.

## Region and data readiness

The CMS database settings showed Europe (Paris). The existing ARU probe confirmed Edge execution in eu-central-1. Verify Cloudflare TLS termination, processing and logging settings separately. Confirm applicable live transfer approval and controller requirements for each site. Confirm the actual unit sends employee identifier, timestamp with EAT offset, attendance action and native serial in the allowed metadata part. Locally confirm Content-Disposition name and the absence of a filename or any extra part before enabling public traffic. Keep photos, names, PINs, fingerprint templates and other access-only events off the wire. Confirm retention and role access for private review items.

[Lovable Secrets](https://docs.lovable.dev/features/secrets), [Supabase regional invocation](https://supabase.com/docs/guides/functions/regional-invocation), [Cloudflare Regional Services](https://developers.cloudflare.com/data-localization/regional-services/), [PDPC cross-border transfer permit](https://pdpc.go.tz/services/cross-border-data-transfer-permit/).
