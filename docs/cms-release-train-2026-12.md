# Custom CMS December release train

The release starts from UI-only PR #101, Git f5b1948f6618b1f83ca383e05727974c735d1f4a, already published on all four casinos as build 1.3.831. Open-month bonus calculations are in that release. Production PostgreSQL remains at 0120. The approval scope is the four stages below.

| Stage | Original PR | Journal timestamp | SQL SHA-256 |
|---|---:|---:|---|
| 0120_graphics_slots_final_cashdesk | Production baseline | 1797723847975 | 6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d |
| 0121_aru_hikvision_cloud_push | #100 | 1797851427000 | e4b4270db38aff93c1c42969f8c6650eda63ecfcdfd6fce44feca9141cff6332 |
| 0122_staff_shift_decisions | #99 | 1797851427001 | 4d13bb680c7acf75a2a9777f9632ed8935545eecd848489bd98a79f2a900b8a1 |
| 0123_boss_bonus_month_close | #93 | 1797851428000 | 05c9c022c9cff7e2210ba33eba8a2d70082967c962b0fe156bb3f507f63ca88f |
| 0124_payroll_refresh_recompute | #80 | 1797851429000 | 783f1ac014f9992b65eab19020f7066eaf7255d9690483e094ac07b2b4b7f776 |

Check-in's predecessor check now requires the multi-site 0121 hash. Finance and Payroll SQL hashes are unchanged from the original reviewed branches. The renamed files have unique indices and preserve their approved increasing timestamps. The original PR branches retain their reviewed changes and history. The dedicated Cloudflare configuration handoff in #98 stays outside the application release.

## Release gate

At the 10:30 EAT recheck, record the latest current restorable provider backup, confirmed CMS project, tracked Git source, and the applied ledger. Abort on drift. The last previously verified backup was 22 December 2026 06:24:26 UTC. The authorized production Drizzle runner requires LOVABLE_DB_MIGRATION_URL or the operator's equivalent approved path. This environment has no such provisioned connection. Only use a separately authorized paid operation if the provider confirms it can preserve the approved journal order and hashes and deploy the exact Edge Function. Lovable project sync and frontend Publish by themselves do not prove successful schema or Edge Function installation.

Finance baseline fingerprints from the production read-only preflight match the earlier reviewed definitions. The PostgreSQL function definition MD5 values were 765fe62551679b37f644e0122ad94f7a for close, 29b5c5643a73ea5196754a110097cf53 for reopen and e879d87e249fffbf00dec5575fb53499 for the report. Payroll production compute and Refresh were dc551ef8ed101f70539313d822cd5336 and 2d73dde6ae298fbabd614d33f5808b24. Refresh already sets the recalculation transaction flag. Recheck before applying any stage.

## Install and verify

Prefer the staged sequence. Apply 0121 through the authorized runner, verify its ledger entry, then deploy only hikvision-events from that revision with live modes off. Confirm empty 503 from the project Edge Function and public ARU route, and no production submissions. The updated Edge Function and Worker accept one bounded JSON/XML metadata part in a multipart frame. Deploy with live modes off. Before public enablement prove the actual attendance envelope locally, including the metadata part name, absence of a filename and attachments, and the correct Basic/TLS behavior. Auth-only, site provisioning and the real terminal cutover are gated separately. Retain IBM until the approved direct path is proven with exact EAT-day serial reconciliation and live deduplication.

Apply and verify 0122 before publishing the full 1.3.832 Check-in UI. Retain PR #101 as the known UI-only recovery build. Check the authenticated manager/HR Check-in entry point and that Reception sees only role-appropriate information. Use synthetic actions on an isolated environment.

Apply 0123 and verify the exact function definitions, snapshot table and read-only Company Report. Check that open-month totals remain correct. Do not close or reopen a real month to verify the release. Apply 0124 and verify the trigger through read-only checks. Finance and HR must use their approved draft checklist before the first real Refresh. Existing approved or paid rows are outside the release.

One apply of all four is supported by the same tested Drizzle transaction when the backup, roles, exact SQL and rollout decisions are agreed for all stages. A stage-by-stage install is equally valid and leaves a clear point to halt. Frontend Publish follows the installed APIs. Enabling real device ingestion and any real Finance or HR operations remain separate.

## Rehearsal and recovery

Run node tests/sql/cms-release-train.mjs with PGlite 0.3.14 and Drizzle ORM 0.45.4. The fixture loads the released schema dependencies with synthetic records and seeds the 0120 ledger. It verifies upstream hash rejection, installation in one transaction and four increments, exact replay, unchanged IBM writer, no Finance/Payroll data changes, and rollback of the entire transaction when 0124 fails. Component rehearsals separately exercise the real close/reopen flow and the legacy draft payroll Refresh in synthetic databases.

Before any committed change, a failed transaction should leave the ledger and schema at the prior stage. After a committed installation, compare the exact ledger and use the approved corrective or recovery path. A database restore can discard subsequent authorized work, so coordinate it with the operator before taking that action. Application rollback can switch back to the UI-only build and return Hikvision to locked probe mode with IBM active.
