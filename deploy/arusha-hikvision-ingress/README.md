# Arusha CMS Hikvision notification receiver

The receiver runs at the Arusha site. It accepts the terminal’s HTTPS notifications, commits the four-field attendance payload to a private SQLite inbox, and returns HTTP 200 only after that commit. A worker forwards the event to the existing CMS device RPC over HTTPS. A failed delivery remains queued and is retried with the same identifier. There is no new CMS schema or attendance-writing rule.

## Deployment

- The public CMS UI and the Supabase project `rpehngjvwcnipvkouluu` serve different roles. The deployed `cms_aru_hikvision_device` RPC is the canonical ingestion route. The Supabase Edge route `/functions/v1/hikvision-events` is not required by this deployment.
- Use an authorized Linux host in the Arusha site with Python 3.10+, systemd and a host TLS proxy. The proxy and service must share the host network namespace so `127.0.0.1:8789` stays private. The stock CMS Nginx runs in a container and cannot use the host loopback. The supplied configuration is for host Nginx.
- Install `receiver.py` as root-owned `/opt/arusha-hikvision-ingress/receiver.py` and the unit as `/etc/systemd/system/arusha-hikvision-ingress.service`. Put the credential below at `/etc/arusha-hikvision-ingress/ingress.json` with owner root and mode 0600. Supply secrets only through the approved operator channel.
- Bind the supplied Nginx template to the approved Arusha LAN address, TLS name and a free port supported by the terminal. Check host listeners and the site’s port assignments first. The primary Arusha host already uses port 8443 for Progressive TEST. Restrict network access to the terminal and use a certificate the terminal trusts. Validate with `nginx -t` before activating the LAN listener. Do not replace the public CMS frontend vhost. Keep the listener private and enable only after synthetic fixtures pass on the isolated route.
- Run a read-only binding check using the staged credential, for example as the authorized operator with `CREDENTIALS_DIRECTORY=/etc/arusha-hikvision-ingress python3 -I -B /opt/arusha-hikvision-ingress/receiver.py --check`. This calls the device RPC with a null event. Start the systemd unit after it returns ready. An operational pause stops the listener and preserves the inbox. Keep the same protected inbox across restarts and preserve it when recovering the service.
- Confirm that the existing CMS destination is approved for these four attendance fields before enabling real forwarding. The receiver stores neither pictures nor raw alerts. Select image-free delivery at the device. There is no routing of pictures, biometric templates or names to CMS.

The private credential contains these strings:

| Field | Value |
|---|---|
| `http_password` | Separate random password for notification delivery, 20–96 letters, digits, underscores or hyphens |
| `terminal_serial` | Hardware serial of the same existing ARU source used for CMS deduplication |
| `cutover` | Exact existing enabled source cutoff in EAT, to whole seconds |
| `device_key` | Existing 64-hex CMS device key retained in the Arusha approved credential store |
| `publishable_key` | Public API key for the pinned CMS project |

## Handoff to Arusha On-Prem

| Setting | Value |
|---|---|
| Host and URL | `https://<approved-arusha-lan-host>:<approved-port>/api/hikvision/events` |
| Auth | HTTP Basic over trusted HTTPS, username `aru-hikvision`, separate notification password |
| Body | Hikvision `EventNotificationAlert` JSON or XML, no images or multipart |
| Required attendance fields | Top-level `eventType: AccessControllerEvent` and `dateTime`. Nested `AccessControllerEvent` with `employeeNoString`, `attendanceStatus` and native `serialNo`. ISO EAT time at whole-second precision |
| Attendance actions | `checkIn`, `breakOut`, `breakIn`, `checkOut` |

Verify that the installed firmware sends that image-free envelope and a trusted TLS connection. Do not infer attendance from access-only notifications or a missing action. The device should retry on a network failure, disk or inbox failure (503), and rate limit (429). Malformed attendance (400), unsupported body (415) and conflicting reuse of a serial (409) require inspection. A supported event or a matching duplicate returns 200. Non-attendance notifications return 200 without a queue record.

The worker uses the canonical device RPC and forwards the native serial, without a transport prefix. IBM and terminal push must target the same existing CMS source. Two sources would give different deduplication keys. If IBM is still configured for the old dedicated Auth identity, verify that it is bound to this source or update IBM to use the existing device route before enabling concurrent delivery. Leave IBM running until that check is complete. Verify the existing IBM sender’s endpoint and run its read-only source check using the configured credentials on that host. From both transports, the same CMS device RPC must return `ready` for the existing ARU device at the same cutoff with a null event. The old Auth RPC returning ready for some other identity is insufficient. Report the check result and route only. Keep credentials on the hosts.

The inbox limit is 10,000 unprocessed items. Successful delivery clears the normalized payload from the logical row and keeps the serial and fingerprint for retries. CMS mapping, order, plan, timestamp and conflict outcomes remain in the protected inbox for operator review. `--counts` prints status totals using the service state directory. Service logs report only transport health. A terminal replacement or serial counter reset requires a planned source transition, since a reused serial can be ambiguous.

## Isolated verification

Run `python3 -B deploy/arusha-hikvision-ingress/test_receiver.py`. It uses temporary SQLite databases and loopback HTTP with synthetic employee IDs. Check the existing canonical SQL fixtures separately, then confirm HTTPS, the real image-free firmware envelope and the site’s approved CMS egress on the isolated Arusha route. Leave live attendance records out of validation.
