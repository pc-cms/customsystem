# Direct Hikvision push for Custom CMS

Each terminal uses HTTPS Basic and POSTs image-free JSON or XML, directly or in a single metadata-only multipart part, to its own hostname at the exact path /api/hikvision/events. The Worker proxies directly to /functions/v1/hikvision-events on the configured CMS project.

| Site | CMS code | API hostname | Observed CMS configuration |
|---|---|---|---|
| Arusha | ARU | hik.arusha.casinosystem.app | Cloud primary, one existing source, public probe previously verified |
| Dodoma | DOD | hik.dodoma.casinosystem.app | Cloud primary, no source |
| Mbeya | MBY | hik.mbeya.casinosystem.app | Cloud primary, no source |
| Mwanza | MWZ | hik.mwanza.casinosystem.app | Cloud primary, no source |

The authorized Custom CMS query confirmed all four casino rows, cloud-primary node mode, and enabled Staff Desk and actual-staff flags in the managed project rpehngjvwcnipvkouluu. The client classifies all four public CMS domains as cloud hosts. Verify each site's ingress, approved region and deployed backend from that site's authorized network and the provider before enabling its route. The Worker reads an explicit site origin and can use a separate compatible CMS project if the deployed topology requires it.

Each site uses a unique gateway token and a unique device password. The database binds both credentials to the configured hostname, casino and canonical hardware source. Changing WAN links or CGNAT egress requires no edits to authentication or routing. An approved Browser Integrity Check exception, where necessary, matches the exact API host, path and POST. Keep the other protections enabled. Monitor abuse without logs containing employee identifiers, credentials or request bodies.

The existing CMS writer and IBM use the same source_id and native serialNo namespace. A single transaction commits the attendance outcome and direct receipt before ACK. An identical retry causes no second write and a change to the same source/serial returns 409. The same serial can occur at multiple sites. Failed durability returns 503 so the device can retry. Only the four normalized fields reach the CMS write RPC. The terminal itself must omit photos, names, PINs and biometrics before transfer.

## Native multipart frames

Local diagnostics on the DS-K1T342MFWX-E1 observed native multipart despite choosing JSON in the terminal configuration. Both observations were non-attendance events. The receiver accepts one form-data part named event_log containing UTF-8 JSON or XML, with a correctly closed boundary and no filename or extra headers. The full frame is capped at 16 KiB and part headers at 1 KiB. The Worker forwards only the metadata body and rejects extra parts, attached files, image URLs and biometric fields. The CMS accepts only the canonical four fields for persistence.

The local diagnostic did not retain the part name, presence of a filename parameter or the private payload. Confirm the supported part header shape and image-free attendance envelope locally with a permitted test identity before enabling any public terminal traffic. Collect sanitized shape, sizes and classifications only. Edge rejection cannot prevent the original sender from transmitting a photo to the public Worker.

## Cutover

1. From the site network, verify trusted TLS, an empty 503 in probe mode and an empty 204 with the synthetic device's matching credentials in auth-only mode. A wrong credential gets 401. Verify the function region and database location independently.
2. When the live prerequisites in [Device authentication](DEVICE-AUTH.md) are confirmed, compare the exact eligible native serials for the same EAT day on the terminal, in push receipts and in canonical facts. Count review and conflict cases internally and confirm fresh terminal delivery.
3. Keep IBM active until the exact sets reconcile and a live push demonstrates deduplication. If the firmware only pushes new events, confirm whether it supports native resend or reconcile a complete new EAT day. Pause only the Hikvision Collector after acceptance and retain its queue and cursor for rollback.

[Hikvision integration reference](https://tpp.hikvision.com/solutions/TimeAttendance-Integration).

## Isolated verification

- Run deno test supabase/functions/hikvision-events/handler.test.ts.
- Run node --test deploy/arusha-hikvision-cloud/worker.test.mjs.
- Run the [Drizzle and TLS rehearsals](SCHEMA-REHEARSAL.md).
