# Route the disabled Arusha Hikvision receiver

The deployed CMS function is reachable at the HTTPS origin below. A verification POST must have an empty body and no authorization while the app and Worker are in probe mode.

```sh
curl -sS -i --max-time 15 -X POST -H 'Content-Type: application/json' --data '' \
  'https://rpehngjvwcnipvkouluu.supabase.co/functions/v1/hikvision-events?forceFunctionRegion=eu-central-1'
```

The expected origin response is HTTP 503, empty body, `Cache-Control: no-store`, `x-sb-edge-region: eu-central-1` and a present `x-deno-execution-id`. The current public hostname returns HTML for the same empty POST. The origin region header proves runtime placement for this check. It does not prove legal approval, database location, or the location of TLS termination.

## Existing hostname

The live Arusha hostname is a Lovable Website connected by a DNS-only A record. Its existing Domain actions offer no path routing control. The React + Vite release hosts server logic in separate Edge Functions. A Cloudflare Worker Route or redirect cannot run before the origin on an unproxied record.

The supported option retaining the exact hostname requires the approved Lovable proxy-mode conversion. Ask the owner to confirm a safe conversion for this existing active domain. Do not disconnect the existing hostname to discover the process. Lovable's documented proxy setup is **More → Domains → Connect domain → Subdomain → Advanced → Uses Cloudflare or similar proxy**. It gives a proxied CNAME origin and, if required, a corresponding `_cf-custom-hostname` verification TXT. An orange-cloud toggle on the current Lovable A record is not this setup.

For an authorized conversion, save the current DNS and TLS settings. Validate the staging connection, origin TLS, the login screen, app asset and API behavior, then bind the Worker only to `https://arusha.casinosystem.app/api/hikvision/events`. Use the provider-generated DNS values and Full (strict) TLS. Roll back with the previously recorded configuration and remove the Worker route if the CMS regresses. No other route should be attached to this Worker. The exact path accepts HTTPS POST with no query string. The Worker preserves method, bytes, content type and Basic authorization in live mode. It refuses upstream redirects or HTML and passes through a verified 503 with the function execution headers intact.

## Independent API hostname

If main-host cutover is out of scope, use the separate name `hikvision.arusha.casinosystem.app`, which had no public DNS record at review. In **Cloudflare → Workers & Pages → worker → Settings → Domains & Routes → Add → Custom Domain**, bind only that new hostname. Confirm its exact certificate is issued and active. Set `HIKVISION_HOST` to the new name and leave `HIKVISION_MODE=probe`. Use the same `/api/hikvision/events` path. This uses no LAN host and leaves the existing CMS DNS record alone. It requires accepting a different terminal URL.

The already verified Supabase URL above is an immediate way to exercise the disabled receiver with no DNS change, if a separate CMS endpoint is accepted. 307/308 forwarding is not a substitute for either routing option. Although 307 keeps the POST and body, a normal fetch drops Basic authorization across origins, and the original route cannot itself return the function's 503.

## Probe and live gate

Copy the example Wrangler config as a working config, choose only one binding, keep previews disabled and order any safety approvals through the existing Cloudflare account owner. No account plan or regional product should be enabled without authorization. Use the exact host/path/POST check above for the chosen hostname. Use the returned execution ID and request time to correlate with the upstream function logs if available. The function check requires an empty 503 with an upstream execution ID and region header. Verify adjacent paths on the main site still reach the CMS.

Probe mode rejects all nonempty request bodies and any authorization before forwarding. It does not turn on attendance. For live use, the owner must approve the four fields and confirm Cloudflare regional TLS and Worker processing for the chosen hostname, the CMS Edge and database locations, and logging redaction. Regional Services supports Workers when the assigned Regional Hostname covers the request. The existing site egress must be verified from the actual terminal route before filling `HIKVISION_EGRESS_IP`. A scoped exception, if the Ray ID identifies an actual relevant policy, must match the approved host, this exact path, POST and that source IP. Other WAF protections remain in place.

The terminal's Basic password and the CMS push RPC key are separate secrets entered via their approved credential stores. Keep them out of the Worker. The CMS owner binds the push RPC key hash to the existing Arusha source ID, sets the exact hardware serial and live cutoff, and enables the regional Edge handler only after the private database migration is reviewed and installed through the release process. Keep IBM active until direct daily serial reconciliation and live deduplication pass.

Local verification: `node --test deploy/arusha-hikvision-cloud/route/worker.test.mjs`.

- [Lovable proxy mode](https://docs.lovable.dev/features/custom-domain-connect#advanced-use-a-cdn-or-reverse-proxy)
- [Cloudflare Workers routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)
- [Cloudflare Workers custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Cloudflare Regional Services](https://developers.cloudflare.com/data-localization/regional-services/)
