# Arusha Hikvision direct cloud receiver

Target request is `POST https://arusha.casinosystem.app/api/hikvision/events`. The target route is pending. It terminates HTTPS in the approved regional CMS ingress and dispatches the exact path to the project’s `hikvision-events` Edge Function, with no site relay. The backend is the existing Lovable-managed Supabase project `rpehngjvwcnipvkouluu`. The function forwards an allowlist of employee number, actual EAT timestamp, attendance action and native serial. It rejects multipart and does not send or retain photos, names, PINs or fingerprint templates.

## Host and region

- The existing DNS-only A record sends requests to the Lovable frontend. This model provides no DNS path override. Lovable’s public custom-domain documentation assigns the whole hostname to the published site and does not document path-based mapping to an Edge Function. Publishing the SPA cannot create an API route. A Cloudflare 1010 means the request matched a browser-signature protection. Confirm the policy owner using the Ray ID and the original device request time. Changing the device signature is not part of the solution.
- Prefer an owner-supported Lovable ingress rule matching host `arusha.casinosystem.app`, method `POST` and exact path `/api/hikvision/events`. The upstream service path is `/functions/v1/hikvision-events`, with the approved region pinned through the provider’s `x-region` header or `forceFunctionRegion` query parameter. Do not use a redirect. Keep the CMS frontend and its existing protection in place.
- A Cloudflare Worker route needs a proxied hostname. With the present DNS-only record it cannot intercept this path. It is an option only if the domain owner confirms that this proxy mode is supported for the Lovable origin and has existing approved regional TLS termination and processing covering the data. If an owner-confirmed Browser Integrity Check exception is required, scope it to the exact host, path and POST, with the verified terminal egress restriction where available. Keep the rest of the zone’s protections. The narrowly scoped rule shape, after verifying the site’s public egress from the original terminal Ray or the approved Arusha gateway, is:

  ```text
  (http.host eq "arusha.casinosystem.app"
   and http.request.uri.path eq "/api/hikvision/events"
   and http.request.method eq "POST"
   and ip.src eq <verified-terminal-egress-address>)
  ```

  Apply only at the boundary whose Security Event identifies the specific block. A rule in an unproxied customer zone does not change an upstream Lovable policy. Keep this rule out of production while the route and execution region are unverified. Do not enable a global Worker as a substitute for regional ingress.
- An anonymous probe of the upstream project returned 404 `Requested function was not found`. The `x-sb-edge-region` on any response is diagnostic, not proof of the database region or permission to process live events there. Confirm that the TLS ingress, Edge Function execution and database are in the approved locations. The function checks `SB_REGION` against `ARU_HIKVISION_APPROVED_REGION` before reading a request. The separate authorization must cover the four attendance fields even when pictures are disabled.
- Deploy only through the supported migration and function tooling for this specific CMS project. The connected standard Supabase account does not include this Lovable-managed project. The Lovable deploy connector publishes the app and does not provide a regional route or the Drizzle/Edge installation interface. There is no verified execution path from the currently authorized tools. The schema is tracked at `drizzle/migrations/0121_aru_hikvision_cloud_push.sql`. Apply it through the approved Drizzle path only after the release and recovery preflight. Do not apply it from the SQL editor or substitute another project.

Provider documentation: [Lovable custom domains](https://docs.lovable.dev/features/custom-domain), [Cloudflare 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/), [Cloudflare routes](https://developers.cloudflare.com/workers/configuration/routing/routes/), [regional TLS processing](https://developers.cloudflare.com/data-localization/regional-services/), [Supabase regional invocation](https://supabase.com/docs/guides/functions/regional-invocation).

## Device binding

The appliance sends HTTP Basic over trusted TLS with username `aru-hikvision`. Its random password is configured as `ARU_HIKVISION_HTTP_PASSWORD`, with 20–96 ASCII letters, digits, underscores or hyphens. Use image-free JSON or XML. Require a valid `EventNotificationAlert` for `AccessControllerEvent`, an EAT `dateTime`, and nested `employeeNoString`, `attendanceStatus`, and `serialNo`. Use the four explicit attendance actions. The same hardware serial and approved cutoff used by the existing source go in `ARU_HIKVISION_TERMINAL_SERIAL` and `ARU_HIKVISION_CUTOVER_EAT`.

Provision a separate 64-hex `ARU_HIKVISION_PUSH_RPC_KEY` in the project’s secret store. Bind its SHA-256 hash in the private push credentials table to the existing Arusha source ID. Keep the appliance’s Basic password, the push RPC key and the existing IBM device key separate. The IBM key cannot create a push receipt. Both writers invoke the same CMS writer. The canonical DB fact key remains unique on source ID and native event serial. A copy arriving through IBM or the terminal never causes a second attendance fact. The database commits the fact or review result and the push receipt in one transaction. Unconfirmed persistence returns 503, so the device can retry. Successful receipts retain serial, event time, outcome and fingerprint; only review or conflict rows need the four normalized fields retained for authorized review.

## Cutover and current-day completeness

1. Run on an isolated synthetic project or fixture first, including TLS, Basic, approved region, exact host path, original event timestamp, replay, and unchanged attendance on duplicate. Validate the exact image-free envelope and trusted TLS on the model’s installed firmware before live enablement.
2. After authorization for real marks, compare today’s EAT set of eligible native serials on the terminal against the private push-receipt set and against the canonical fact set. Compare exact sets and review/conflict counts internally. Graph displayed hours or totals alone cannot prove completeness. The receipt is independent of IBM having already created the fact. Record the agreement and confirm a fresh terminal-origin live push end to end. Keep the IBM collector in service while results remain incomplete.
3. Hikvision’s existing ISAPI event search is a read operation. It is not evidence that enabling HTTP Notifications can replay events created earlier in the day. Confirm firmware-native historical resend to a notification host with vendor documentation and an isolated device fixture before using it. If the firmware only pushes new events and cannot natively resend, report current-day completeness as unproven and keep IBM running. The next complete EAT day may serve as the validation window only with the existing decision maker’s acceptance. Do not manufacture events, import them from a site relay, or insert data directly.
4. Only after the exact-set reconciliation and live deduplication pass, pause the Hikvision collector service on IBM reversibly. Leave the other IBM services and Reception workflow in service. Keep its queue and cursor for rollback.

[Hikvision integration reference](https://tpp.hikvision.com/solutions/TimeAttendance-Integration).

## Synthetic tests

Run `deno test supabase/functions/hikvision-events/handler.test.ts`. Run `node deploy/arusha-hikvision-cloud/receiver.test.mjs` with `@electric-sql/pglite@0.3.14` available to exercise the checked-in receiver with synthetic data only. No network or production service is contacted by either test.
