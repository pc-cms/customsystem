# Dodoma payroll review — PR #57

Scope: implementation and synthetic acceptance only. No live migration, payroll approval, real payment, staff message or paid generation has been performed. The initial source was 1.3.804; concurrent main 1.3.810 was integrated separately from Hikvision PR #53.

## Agreed requirements and implemented behaviour

- **NSSF:** Employee and employer shares stay separate. Apply the month-effective configured employee percentage once; retire the legacy employee multiplier 2 that caused double deduction. No existing rate rows or salary amounts are changed by installation. The separate NSSF task is acknowledged; this change does not invent a new split or reopen that decision.
- **Public holidays:** HR maintains holiday dates. Earnings, days and recorded hours are visible in the payroll grid, totals and both payslip views. Settings preserve the holiday multiplier. Existing daily holiday, off-day and night formulas are unchanged; their applicability to partial/overnight work is **not** certified.
- **Attendance:** Rota is the plan; Attendance is fact. HR edits corrections and is responsible for manual payroll inputs. Existing main 0017–0019 autofill inferred hours from Rota alone. The replacement only fills an absent Attendance row from a verified closed, complete, same-EAT-day session matching one published Rota code and its full configured hours. It requires the existing actual-presence capability and permissions. No source/capability, no fact, an open/review session, a break, approved leave conflict, partial hours, a cross-midnight session, N/EN, an unplanned or ambiguous shift creates no automatic paid hours and no A. Existing Attendance rows, including deliberate blank values, and manual hours are retained for HR review. Full actual intervals remain in the existing presence/monthly interface; no paid-break or night policy is inferred.
- **Departments:** Assigned local HR can create and rename department names and select them in an employee card. Each retains one existing operational Rota group. Renaming a department does not rewrite schedules or pay rules; an assigned/default department cannot silently change its Rota group. The directory and payroll show the HR department name. An operational-group change remains a separate existing Staff Master action.
- **Banks:** All four fields (bank name, account number, bank code, branch code) are editable **only in the employee card**, by HR/Finance assigned to that casino. Payroll has display-only bank details, with a masked account. The guarded employee-card RPC atomically updates the primary account and current draft payment snapshots; approved/paid/locked snapshots stay unchanged. Bank-only edits never recalculate salary. Audits contain IDs, no account values. Manager/admin-only salary readers receive redacted bank fields. Sensitive employee/payroll queries are scoped to user/role and excluded from disk persistence; the cache version is changed to discard previous persisted copies.
- **Refresh:** Locks the period and requires a local HR/Finance role and draft status. Subsequent explicit manual holiday/off-day/missing-day corrections survive repeated refresh. Existing pre-installation corrections have no reliable provenance: HR must retain/review those before the first refresh. Repeated refresh retains one loan-payment ledger row and the same financial result. The month closing date is unchanged.

## Synthetic overnight acceptance — financial decision still open

HR defines 25 December as a holiday **in this fixture**. Rota contains 24 December 22:00 → 25 December 03:00 EAT, without a break.

| State | Ordinary hours | Holiday hours | Financial status |
|---|---:|---:|---|
| As of 23 December; no actual Attendance yet |0|0|Plan only; do not create work or absence.|
| After confirmed actual interval |2|3|Hour classification only; no monetary amount asserted.|

The retained daily holiday formula uses basic/working_days × holiday_days × multiplier. It does **not** establish correct pay for 3 holiday hours. This scenario is not financially accepted, and no hourly/night/partial formula or pay-date decision was made. Only the two outstanding HR questions concern treatment of partial/overnight shifts and feasibility of finalising on 1–2 of the following month.

## Official source checks

[NSSF contribution guidance](https://www.nssf.go.tz/index.php/pages/payment-of-contributions) distinguishes joint contributions and employee/employer shares. [OAG Employment and Labour Relations Act, Cap 366 R.E.2023, section 26](https://elibrary.osg.go.tz/server/api/core/bitstreams/e5eadaa6-57ca-4aa5-86e9-a51ca36bf578/content) specifies holiday work using an hourly basic-wage basis. These checks support removing duplicate employee deduction and explain why the existing daily holiday formula is not certified for the overnight example. They do not establish the current Dodoma configuration.

## Migration coordination and release boundary

A production read on 17 December 2026 confirmed `0099_jackpot_screen_catalog` (idx 99, timestamp 1797537781323) and main's `0100_apply_pending_0099` marker (idx 100, timestamp 1797541802133). The latest applied ledger row is id 102, hash `430c54a61c84cf7f9cdc09c71464059a8678df3b014c545bcd690a265e369ebf`, matching the marker. Payroll is therefore renumbered to **`0101_payroll_review`, idx 101, timestamp 1797550000000**. Hikvision PR #53 remains independent; its next proposed slot is **idx 102, tag 0102_aru_hikvision_receiver, timestamp 1797550000001**, subject to another fresh ledger/main check. Do not retain its old timestamp. No production write or payroll refresh was made by this verification.

The cloud ledger was read through the connected Custom CMS Lovable database. Dodoma's authenticated HR screens remain unverified: the browser previously showed its branded login page. A database metadata read does not establish HR session access.

Production preflight also confirmed Dodoma's latest setting effective before January 2027: effective 2026-09-16, employee NSSF 10%, employer NSSF 10%, legacy employee multiplier 2, holiday multiplier 2, 195 hours/month and 26 working days. These are configuration values, not individual payroll data. The fix removes the legacy extra employee multiplier without editing these existing settings.

UI, RPCs and migration 0101 must release together. Actual-presence availability, deployed build, month-effective configuration and first-refresh treatment of legacy Attendance/manual inputs remain live acceptance checks. This PR does not enable a presence pilot or alter real permissions/accounts/feature flags.

## Validation and reproducibility

- 75 focused Vitest tests passed on integrated main 1.3.810. Checks cover employee-card bank editing, payroll read-only masking, department creation/edit/assignment, local/foreign roles, directory, monthly attendance, navigation, payslip and NSSF export.
- `PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node tests/sql/payroll_review/run.mjs` runs the synthetic financial/access/Attendance/overnight assertions without a database URL. `bash tests/sql/payroll_review/run.sh` is the equivalent throwaway PostgreSQL runner when PostgreSQL tools are on PATH.
- `node tests/sql/payroll_review/drizzle-replay.mjs` uses a throwaway PostgreSQL cluster and the standard Drizzle postgres-js migrator, seeded with a complete real 0000–0098 hash ledger and minimal synthetic dependency projections. It has no live DB URL option. `PAYROLL_PG_BIN` can point to PostgreSQL binaries.
- Native PostgreSQL startup here is blocked by the environment's Unix-socket policy (`Operation not permitted`); the full postgres-js transport path is not certified. In-process mode (`PGLITE_MODULE` plus optional `DRIZZLE_MODULE`) uses the standard Drizzle/PGlite migrator for payroll 0101 twice. Main's independent 0099 is first bootstrapped from its unchanged SQL/hash via PGlite exec, because that adapter cannot prepare its existing multi-statement chunks. The result records `full_standard_from0098:false` explicitly.
- The in-process first pass ends with 102 real-hash ledger entries through 0101. The second adds none and leaves the ledger, synthetic payroll data, policies, triggers, columns and function definitions unchanged. This is not a live restore or live acceptance substitute.
- Application type check: `npx tsc -p tsconfig.app.json --noEmit`. Local bundle: `npm run build`. Existing local dependencies were used; no paid service or deployment was invoked.
- The earlier full-suite run on 1.3.804 had 428 passes / 8 failures. Three workflow AuthProvider failures reproduced on the unmodified base; residual timing tests passed with 30s limits. That result is not a green full-suite claim for this branch.

## Production installation status

The user authorized production installation. No installation or production payroll recalculation has been performed. The available Lovable SQL connector explicitly prohibits direct DDL for repositories with Drizzle migrations and directs schema changes through its agent. No migration connection is configured on this computer. The agent consumes credits, which remain prohibited by the earlier task instruction; that restriction requires a separate user decision before invoking it. Publishing the frontend alone would leave the new RPCs absent and is therefore held. The updated PR and repeatable synthetic migration evidence are ready for the installation step.
