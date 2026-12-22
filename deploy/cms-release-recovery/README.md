# Scoped recovery for Custom CMS 0121–0124

This candidate adds a database-local recovery envelope around frozen release 5bde86d9582c9367f8e8cdcaaef48dc411a1161a. The four migration files, hashes and journal timestamps remain unchanged. The scripts require an authorized release runner that holds the same PostgreSQL connection and transaction for capture, migration, readback and seal.

## Exact scope

| Stage | Database objects affected | Recovery |
|---|---|---|
| 0121 | Three new tables people_private.hikvision_push_routes, people_private.aru_hikvision_push_credentials and people_private.aru_hikvision_push_receipts, their indexes/constraints and public.cms_hikvision_push | Drop the new objects only while the tables are empty. The original IBM/attendance writer remains installed. |
| 0122 | New people_private.staff_shift_decisions table, owned identity, append-only trigger and index, public.cms_staff_shift_decisions, public.cms_staff_shift_decide, people_private.shift_decision_check_in, and staff_sessions_employee_lookup on the existing sessions table | Remove the new objects only while the decisions table is empty. Refuse the capture if the sessions index already exists. |
| 0123 | Three new private functions and office_close_snapshots in new boss_bonus_private schema, plus replacements of public.fin_close_month_report, public.fin_reopen_month_report and public.boss_monthly_report | Restore the three prior definitions with their grants and ownership. Remove the new empty snapshot table and schema. |
| 0124 | Replacement of public.compute_payroll_entry | Restore the prior trigger function definition in place. The trigger and Refresh RPC retain their pre-existing identity and privileges. |
| Journal | Four new records in drizzle.__drizzle_migrations | Remove only the exact approved tail in the guarded reverse transaction. The recovery schema retains the approved identities and reversal timestamp. |

The migrations install definitions and structures without backfilling attendance, financial or payroll rows. An operational close, refresh, terminal activation or Check-in action after installation changes that boundary. The scoped reverse is for an unused release. Previously accepted records stay intact.

## Transaction and rollback

1. Confirm the managed project, locked Hikvision routing, 0120 ledger and function fingerprints from the [Build runbook](../../docs/cms-one-build-runbook.md). The production read confirmed owner access to all four routines and the absence of the bonus schema and Check-in index.
2. The authorized runner acquires the locks in capture.sql before storing four definitions, owner/ACL/comment and row-revision fingerprints for fin_month_report_snapshots and payroll_entries. The fingerprints use only tuple system metadata. The owner-only recovery schema holds no business field values, employee identifiers, authentication data, credential hashes or event payloads.
3. The same transaction applies the four unchanged tracked entries in order. It runs seal.sql before COMMIT. The seal verifies the transaction ID, exact journal tail, unchanged existing rows, empty new tables, changed routine definitions and unchanged privileges. On error the runner rolls back the entire transaction.
4. Keep the existing published frontend and Hikvision probe during post-release verification. A separately authorized reverse can run reverse-before-use.sql in a transaction only while the exact ledger tail and guarded revisions still match. It locks the relevant tables and uses restrictive drops. A changed row or external dependency stops the reversal. If the feature has processed records, preserve them and use a reviewed forward correction.

This scope does not capture the provider's Edge Function deployment, frontend Publish or Cloudflare configuration. Retain their previously verified deployment references. A failed function deployment after database commit requires readback and a decision on the unused-only reverse.

## Verification and remaining provider requirement

Run node tests/sql/cms-release-train.mjs. The synthetic PostgreSQL rehearsal uses the four real SQL files parsed from the Drizzle journal. It validates staged and joint application, no-op replay, a wrong predecessor, failure after the seal, exact targeted reversal, access controls and refusal after same-row-count Finance or Payroll mutations.

The Lovable SQL connector is read-only for operational work on this tracked Drizzle repository. The available managed Lovable migration action previously reported that it generates its own timestamp. No supported capability is confirmed that preserves these four journal timestamps and wraps capture plus seal in one transaction. A PostgreSQL role's permissions do not establish the supported release path. Hold the single paid Build until Lovable or the database operator confirms that exact workflow, or until the operator provides an authorized runner with transactional before/after support. A managed migration with a different timestamp fails the 0122 predecessor check.
