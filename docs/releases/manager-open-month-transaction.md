# Manager Add Transaction in an open accounting month
Scope: Office → Transactions → Add only. The Manager can add ordinary signed
transactions on dates in their own explicitly opened month up to the current
business day. No changes to Edit, Delete, other Office tabs, Shift Manager,
source classification, FX resolution, accounting postings or historical rows.
Backend denies past not-opened months, closed months, frozen reports, future
dates, out-of-scope wallets and branches, reversal requests, and non-Transactions
sources; existing today, JP and Tips paths are preserved.

Release dependency: draft CAPEX PR #114 reserves migration 0181. This is a
stacked draft against that exact branch, using 0182. Rebase/recheck migration
journal against the actual approved release head before any merge/build.
Do not deploy the draft branch or apply 0182 independently of 0181.

Verification: run the component/date Vitest tests, TypeScript check and
`PGLITE_MODULE=<installed pglite module> node tests/sql/manager_open_month_transaction/run.mjs`.
The SQL fixture applies the original manager INSERT policy and proposed change,
then tests real RLS and the existing wallet mirror trigger with synthetic data.
Before PROD: inspect the effective policy, check the four sites' month statuses,
verify a Manager in TEST, and coordinate the one approved build/release.
No test entries in PROD. Production verification should be read-only.

Rollback: restore the exact previous INSERT policy in
`drizzle/migrations/0164_manager_tips_reconcile.sql` through a new approved
migration, and revert only this UI change. Do not delete ledger entries or edit
existing month status to roll back access. Approved transactions remain audited.
