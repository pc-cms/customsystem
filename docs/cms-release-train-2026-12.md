# Custom CMS December release train

The release starts from UI-only PR #101, Git f5b1948f6618b1f83ca383e05727974c735d1f4a, already published on all four casinos as build 1.3.831. Open-month bonus calculations are in that release. Production PostgreSQL remains at 0120. The approval scope is the four stages below.

| Stage | Original PR | Journal timestamp | SQL SHA-256 |
|---|---:|---:|---|
| 0120_graphics_slots_final_cashdesk | Production baseline | 1797723847975 | 6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d |
| 0121_aru_hikvision_cloud_push | #100 | 1797851427000 | b55c3d8a050384f2096292535d7f08ee9d69b6036f90ef31e9b5359ceb23f037 |
| 0122_staff_shift_decisions | #99 | 1797851427001 | 45737a99ca928ef58e8f0e07c9f2ff21a2761a565a8b13539f3ed7669edeb932 |
| 0123_boss_bonus_month_close | #93 | 1797851428000 | 2604bfdc6942842a68d9680bf389b2daf25a0b411ae243028cb33f6e88432f9d |
| 0124_payroll_refresh_recompute | #80 | 1797851429000 | d645c905e4f27c5e061decde181ebe1e7815f9b97a762e90dd3290c00ea57efa |

Each migration requires the predecessor's actual applied hash and verified schema. The four SQL files include private recovery capture and seal guards, and the marker's assigned timestamp is independent. The original PR heads and the published branch are retained. Follow the [one-Build marker runbook](cms-one-build-runbook.md).

## Release gate

Confirm the actual deployed baseline and the old routine definitions. The marker invokes the supported Drizzle runner, which must execute all four staged files atomically. No one-off SQL write or ledger repair is required. The updated backend remains disabled until the separate terminal check.

Finance baseline fingerprints from the production read-only preflight match the earlier reviewed definitions. The PostgreSQL function definition MD5 values were 765fe62551679b37f644e0122ad94f7a for close, 29b5c5643a73ea5196754a110097cf53 for reopen and e879d87e249fffbf00dec5575fb53499 for the report. Payroll production compute and Refresh were dc551ef8ed101f70539313d822cd5336 and 2d73dde6ae298fbabd614d33f5808b24. Refresh already sets the recalculation transaction flag. Recheck before applying any stage.

## Install and verify

Apply 0121–0124 in order with one managed transactional marker. Verify each entry plus the inert marker and the sealed private recovery record. Deploy only hikvision-events with live modes off. Keep IBM active until direct delivery, deduplication and full-day serial reconciliation pass.

Publish the full 1.3.832 frontend after the database and locked route checks. Keep PR #101 as the previous UI release. Verify Check-in role behavior, Finance report reads and Payroll trigger metadata. Run all close and Payroll write scenarios on synthetic data only.

## Rehearsal and recovery

Run node tests/sql/cms-release-train.mjs with PGlite 0.3.14 and Drizzle ORM 0.45.4. The fixture loads the released schema dependencies with synthetic records and seeds the 0120 ledger. It verifies upstream hash rejection, installation in one transaction with independently assigned times, exact replay, unchanged IBM writer, no Finance/Payroll data changes, and rollback of the entire transaction when 0124 fails. Component rehearsals separately exercise the real close/reopen flow and the legacy draft payroll Refresh in synthetic databases.

Before any committed change, a failed transaction should leave the ledger and schema at the prior stage. After a committed installation, compare the exact ledger and use the approved corrective or recovery path. A database restore can discard subsequent authorized work, so coordinate it with the operator before taking that action. Application rollback can switch back to the UI-only build and return Hikvision to locked probe mode with IBM active.
