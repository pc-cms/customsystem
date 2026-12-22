# Arusha Hikvision device authentication and secure provisioning

The provisioned hostname for this rollout is `hik.arusha.casinosystem.app`. Its Cloudflare Worker is in probe mode. The published function serves an empty 503 to an empty POST and the frontend CMS remains separate. A request with authentication sent to the public probe path is rejected by the Worker. Do not switch this hostname to live mode during credential validation.

## Verify without reading or writing attendance

1. Run `python3 -B deploy/arusha-hikvision-cloud/probe_auth.py` from the approved Arusha network. It sends two empty POSTs to the public API hostname. Expect an empty 503 with the Supabase execution and regional headers. An intentionally invalid fixture credential should get an empty 403 at the Worker and never reach CMS.
2. Validate Basic authentication on the isolated handler with `deno test supabase/functions/hikvision-events/handler.test.ts`. The password is generated in memory. Wrong Basic returns 401 with a challenge and correct Basic with an empty body returns 400 before persistence. The persistence function is never called. The existing `receiver.test.mjs` checks that an IBM submission and a push in either order produce one canonical fact, while a push receipt independently records delivery by the direct path.
3. If the authorized CMS owner schedules a brief **cloud test** of the disabled setup, keep the Worker in probe mode and the device unconfigured. Verify that the push RPC and credential store are still absent and that `ARU_HIKVISION_PUSH_RPC_KEY` has not been configured. In **More → Secrets → Add secret**, enter a temporary password generated in the approved vault under `ARU_HIKVISION_HTTP_PASSWORD` and matching observed test region `eu-central-1` under `ARU_HIKVISION_APPROVED_REGION`. Leave the RPC key, serial and cutoff unset. Test only empty POSTs directly to the CMS origin using `probe_auth.py --synthetic-basic`. It prompts without echo or logging the fixture value and pins the HTTPS function origin. The expected sequence is 401 with Basic challenge without credentials, then 400 with valid fixture credentials and an empty body. If the deployed runtime still returns 503 after a secret change, stop and confirm secret propagation with the provider. Do not run an additional Build for this check. Remove the fixture settings when done and recheck the 503 directly and through the public probe.

The isolated check authenticates the request without testing or enabling acceptance of attendance records. Do not enter the eventual device password into this test or pass it in a URL, command argument, shell history, message, or log.

## Production binding after authorization

The approved operator enters values via the project secret store. The terminal and CMS share one unique Basic password for the existing Arusha physical device. The key used between the Edge Function and the CMS database is different and stays off the terminal and Worker.

| Setting | Secure provisioning |
|---|---|
| `ARU_HIKVISION_HTTP_PASSWORD` | Generate a unique random ASCII password in the approved vault, within the function's 20–96 character range. Confirm the installed terminal accepts its length. Enter only in the CMS Secrets form and the terminal HTTPS notification configuration using username `aru-hikvision`. |
| `ARU_HIKVISION_PUSH_RPC_KEY` | Generate an independent 32-byte random value in the vault, encoded as 64 lowercase hexadecimal characters. Store the raw value only as a CMS secret. Bind the SHA-256 of its **ASCII hex text** in `people_private.aru_hikvision_push_credentials.key_hash` after the tracked migration is installed. |
| `ARU_HIKVISION_TERMINAL_SERIAL` | Confirm the device serial against the existing active ARU source through the approved alias. Match the same CMS source used by IBM rather than creating another source. |
| `ARU_HIKVISION_CUTOVER_EAT` | Use the existing source's exact cutoff at whole-second precision with `+03:00`. |
| `ARU_HIKVISION_APPROVED_REGION` | Set only to the execution region approved for this processing path. It must match the Worker pin and the runtime’s reported region. |

The credential table stores one hash for the existing source ID and is private. The release operator should bind it using a parameterized transaction from the approved migration/administration path and check that exactly one ARU source matched and that its CMS cutoff matches. Return only the match count and Boolean checks. Preserve previous credentials during rotation only in the approved vault and rotate the push key independently of IBM. The database rejects use of the old IBM API key on the new push RPC. The public Edge origin is protected by Basic and the internal RPC credential. The Cloudflare IP allowlist restricts the Worker address. If a policy requires the raw origin itself to be inaccessible to other networks, verify an origin-side control before enabling live operation.

For On-Prem, keep the URL `https://hik.arusha.casinosystem.app/api/hikvision/events`, HTTPS with trusted TLS, Basic login `aru-hikvision`, and an image-free JSON/XML attendance notification. Leave IBM and Reception in service until the real live push and exact EAT-day serial reconciliation both pass. During the staged check, do not enter this URL into a terminal on a profile that sends real attendance data.

## Region and data approval

The Lovable Custom CMS panel under **More → Database → Manage → Settings** shows **Europe (Paris)** for the database. The empty request through the public API hostname confirms the function executes in **eu-central-1**. Cloudflare TLS termination, Worker execution and logging restrictions for live traffic must be confirmed from Cloudflare Regional Services, not inferred from the Supabase response header.

Verify the controller responsible for Arusha attendance, its DPO, PDPC registration coverage, and any required cross-border approval for the specific provider and data flow. The four proposed fields are employee identifier, timestamp in EAT, attendance action and native event serial. They remain linked to staff. Keep fingerprint templates, photos, names and access-only payloads out of the transfer. Verify the firmware actually omits those fields and attachments before accepting real payloads. Confirm the access and retention policy for review items.

- [Lovable Secrets](https://docs.lovable.dev/features/secrets)
- [Supabase regional execution](https://supabase.com/docs/guides/functions/regional-invocation)
- [Cloudflare Regional Services](https://developers.cloudflare.com/data-localization/regional-services/)
- [PDPC registration](https://pdpc.go.tz/services/registration/)
- [PDPC cross-border transfer permit](https://pdpc.go.tz/services/cross-border-data-transfer-permit/)
