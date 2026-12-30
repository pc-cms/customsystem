# Mwanza receiver TEST gate

The physical terminal is verified separately. Device-local events do not prove that the receiver accepted attendance or that an event was an attendance mark. This folder does not provision any live credentials, source rows, routes or terminal settings.

Run the new rehearsal on the draft branch from the repository root:

```
deno test deploy/arusha-hikvision-cloud/mwanza-routing.test.ts
```

The draft worker and actual JSON handler run with in-process Requests and a mock exchange. The rehearsal checks auth-only isolation, the four attendance mappings, leading zeros in employee IDs, EAT preservation, same-source replay and conflicting reuse of a serial. For local verification on Node 24 the unused XML dependency was stubbed. Existing worker tests also passed. The in-memory exchange demonstrates the expected receipt contract; it does not prove behavior of the deployed SQL, XML handler, appliance, or production transport.

## Runtime credentials

- For any read or pull agent, provision a Mwanza-specific read-only device login directly into the approved host credential store (for systemd, a per-instance protected credential). Bind it to this terminal's approved certificate, exact serial, and hostname/address. Validate the pin before each request. Do not persist credentials from the one-time identity check or reuse the Arusha collector configuration.
- For the drafted inbound HTTPS path, independently provision a high-entropy Mwanza device credential through the approved receiver setup, plus a separate Mwanza gateway secret in the server-side secret store. Store scoped verification material in the database and derive the site from the registered hostname and canonical source. Use only HTTPS, keep events disabled in the initial rehearsal and leave Arusha/IBM and the direct-push pause unchanged.
- The first deployment decision is a separate MWZ auth-only staging rehearsal on an isolated receiver. Confirm real database guard and no writes for nonempty requests before asking for PROD activation. For eventual activation, verify the latest migration ledger, scope a new source, set an explicit prospective EAT cutoff, accept one observed real mark and check the same source/serial replays without another fact. No historical backfill.

## Disposable PostgreSQL transaction rehearsal

Run `node deploy/arusha-hikvision-cloud/receiver.test.mjs` in a checkout that has the repository-compatible PGlite and Drizzle dependencies. The script creates its own in-memory PostgreSQL-compatible database and seeds only synthetic data. It never accepts a production connection. The Mwanza assertion covers the auth-only gate, rejection after attendance would otherwise be written, rollback of the fact/session/receipt, accepted retry, replay and conflict. The migration rehearsal also checks restore, one install, no-op replay and transactional DDL rollback. The previous 0120 → 0121 fixture measures this draft only; it does not describe the current PROD ledger.

## Runtime credential template (documentation only)

For an approved future Mwanza pull service, create a separate service instance and use a dedicated service account. Do not apply the following template to Arusha. The provisioner supplies the path through the existing host secret-management workflow. There is no password in this example.

```ini
[Service]
LoadCredential=hikvision-device:/run/secure-provisioning/mwanza/hikvision-device
LoadCredential=hikvision-receiver:/run/secure-provisioning/mwanza/hikvision-receiver
```

Read these files from `CREDENTIALS_DIRECTORY` as the dedicated runtime account. Keep the device read credential separate from the scoped CMS receiver credential. Require the specific approved terminal pin and serial independently of credentials. Do not pass secrets as shell arguments, save them in environment files, or log them. No service exists for this template until the operator approves the implementation and credential provisioning. For optional direct HTTPS ingress use the independently scoped gateway and device credential flow above; keep direct push paused until separately authorized.
