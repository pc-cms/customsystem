# Staff desk and case flow · 1.3.771 candidate

Status: backend installed and independently metadata-verified; final installed-commit TypeScript/production build and actual-marker Drizzle checks passed; frontend publication pending merge. Base main: 5a2912728f2e003c2022de19bfaa0bb745b40b1b. The live 1.3.770 has both blocks enabled in all four existing casino locations. Keep those scopes and the existing Lovable/Git connection.

## User flow

Reception keeps guest check-in as its default. Staff has its own tab and independent module route. Manual: find the existing employee (or tap today's rota card), then tap the actual action now. Card: scan and preview the staff identity, then tap an explicit action. Start, temporary exit, return and end are separate; a scan alone never changes attendance. Known employee/department/shift data is reused. Ordinary manual observations are immediate facts; only retrospective changes require an independent manager/HR review. Unplanned arrival needs a reason. Device labels describe the browser/operator-declared station, not attested hardware.

Today's rota defaults to running shifts, with next/earlier/missing-hours/full-day views and department/name filters. It is separate from recorded presence. Finished night shifts no longer fill the first screen. Manager/HR selects an existing employee to register or revoke a personal card. Unknown card preview carries the scanned value into registration. Guest APIs and guest cards stay separate.

The case inbox shows readable state, assigned manager/HR and one relevant next action. Documents, actual delivery, private attachments and history are separate tabs. Existing incident text, checked facts and a single relevant file can be reused. Actual service time, receipt/refusal, signatures, findings and decision reasons stay explicit human records. A missing explanation does not imply guilt. Warning is only offered as the next required step for an accepted warning outcome. A CMA/court referral blocks continuation.

Monthly reports use the already loaded employee directory and department names; no user needs to type a UUID. Counts for allegations, findings, individual active/expired warnings, overdue actions, hearings and decisions remain separate. Current casino server authorization applies to every request.

## Verification

- 161 SQL assertions, synthetic only, including manual/RFID mixed-source sessions, idempotent retries, cross-location and role denial, append-only facts, guest-card rejection and concurrent manual/RFID arrival.
- 9 real Drizzle driver assertions: 67-row synthetic baseline, pending 0066 plus prospective platform marker, 69 rows after install; replay adds nothing; injected marker failure rolls back RPCs/constraints/ledger atomically; four enabled flags retained.
- Final whole-application run: 296 tests passed, 0 failed, including 43 people-module tests. Full TypeScript, module lint with zero warnings, synthetic browser build and production build passed. Results are in checks.json, ui-results.json and SUMMARY.json.
- Browser review via CUA at normal desktop, 1280x720 and 390px width: readable rota cards, direct manual entry and refreshed count, card identity preview/explicit temporary exit, existing employee card registration, manager inbox, fact-review next step and readable monthly report with existing employee selection. Browser fixtures are in-memory synthetic services; SQL tests independently execute the actual database functions.
- Printing component and print styles are unchanged. Existing A4 virtual-print evidence remains in the prior preflight. Real operator sign-in, physical reader in this module and physical printer are NOT verified by these simulations.
- No production employee/guest/HR records were read or copied for this change. No payroll, real disciplinary decision, email or production flag change was performed during this UX task.

## Installation and rollback

1. Review feature branch/PR and ensure main has not advanced. Preserve the existing Git connection; do not switch to a different repository or reset the shared working tree.
2. Reconfirm current normal backup/PITR availability and owner recovery path. No restore is performed as a test in production.
3. Only after the separately authorised installer pass, use the repository's normal Drizzle/Lovable migration path to install pending 0066 and one no-op platform marker. Do not execute DDL through query_database. The new migration is compatible with the previous UI, preserves all four flags and existing guest flow, and aborts on lock contention. Expected ledger shape after this install is 69 rows, unless a separately reviewed migration changes the baseline.
4. Verify function signatures/search_path/grants, compound event provenance constraint, private RLS, flags and migration hashes by metadata-only queries. No real staff/guest rows needed. A failed install must leave old UI usable; do not publish the new frontend while its RPCs are absent.
5. Merge the checked PR, observe release/build checks and publish 1.3.771 through the existing connected project. Verify the public version/bundle. Existing per-user overrides remain in force. Refresh app/session permission cache through normal update/sign-out/in.
6. In each location, an authorised operator checks the guest check-in default; staff manual observation; explicit card actions; correct rota/unit hours; manager card issue/revoke; independent HR review and private document access. Never create fictional production attendance times or disciplinary findings for testing.
7. If a defect appears, disable affected server feature flag(s) first, return the frontend to the prior checked release, and retain all immutable facts/private history. Do not drop schema, reverse ledger entries or restore a database over newly recorded facts. A new forward fix can restore the UI safely. Re-enable all four locations only after the failed scenario passes.

## Onsite acceptance

- A separately identified test staff card previews the intended test person; no event on scan alone. Start -> temporary exit -> return (repeat) -> end behaves as explicit actions. Repeated scan/request does not duplicate events.
- A guest card is refused by staff attendance and guest check-in still works. A revoked/replaced card is refused. Other-location scope cannot be selected by an unauthorised account.
- Reader unplug/reconnect or lost network shows failure without fabricated success/time; retry of an uncertain same action is idempotent. If the browser/page was closed during an uncertain response, reload the recorded state before attempting a new action.
- Print each document on physical A4 using the existing logo assets; verify clipping, multi-page continuation, signatures/receipt fields and Incident ID. Printing/uploading leaves actual delivery pending.
- Confirm manager, assigned independent HR and hearing chair are distinct where required. Owner still must identify/assign the existing HR account through the normal admin flow; no real-account access assignment was inferred from synthetic tests.

## Remaining release gate

The owner approved one additional installer-only pass. It completed at 1.5 credits; the three passes total 4.3 credits, below the target of 5. The installed commit adds only one no-op marker, its journal/snapshot and 16 generated type lines. Prepared 0066 is unchanged. Independent metadata checks confirm 69 ledger rows, both new RPCs scoped and anon/PUBLIC-denied, 32 private RLS tables without direct client grants, compound provenance constraint and all four enabled location flags. No further generation pass is needed.

Installed commit verification: actual 0067 marker was retested with the real Drizzle driver (9 assertions), TypeScript and production build passed. Runtime source is byte-for-byte the prepared tested source; only generated Supabase type declarations were added by the installer. The test script now accepts both the pre-install synthetic marker and the recorded platform marker for reproducibility.
