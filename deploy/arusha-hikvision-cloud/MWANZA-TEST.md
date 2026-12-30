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
