# HR attendance actions, candidate 1.3.833

Manager, Shift Manager, Finance Manager, General Manager, Boss, Super Admin and HR receive the HR navigation and locally scoped read access. The normal module, site and account checks still apply. Existing per-user permission overrides remain in the permission matrix. Financial write permissions use their existing guards.

The Check-out profile accepts an actual EAT date/time. Choosing Illness or another departure reason saves the exit and its explanation in one transaction. An authorised operator can save a correction in one step. The existing proposal/review records retain the author, previous value, new value and reason. The device's four action types stay unchanged.

Visit is an operator action in the staff profile. It can classify an existing open presence session or record a newly observed visit at the current server time. A new visit does not reclassify a previous completed working shift. Visit records remain visible in attendance and contribute zero worked hours. Recording illness preserves actual intervals and the explanation. Sick-leave entitlement and payment use the existing HR process.

Departments can be created or renamed from Employee List > Manage departments. Selecting a department shows its current members. Employment > Department changes the assignment within the existing Rota group. The existing audit log records these changes.

## Validation

- 100 targeted Vitest tests covering the normal Staff route, all seven operator roles, Check-out, observed visits, departments, monthly aggregation and existing corrections.
- TypeScript with `tsc --noEmit -p tsconfig.app.json`.
- Production build with Vite.
- `node tests/sql/hr_attendance_actions/run.mjs` uses an in-memory PGlite database and synthetic identities only. It exercises the normal Drizzle migrator, replay, recovery before use, changed-definition preflight failure, direct save and replay, chronological validation, unchanged original facts, annotation history, future-time rejection and scoped access.

## Installation

The synced release baseline is `288066510bc7457ad344870e0fc563e97bbd76f8` on `release/arusha-hr-1.3.818`. The production Drizzle maximum timestamp checked during preparation is `1797983688696` with 127 ledger rows. The pending entry is 0126. Verify the latest repository and database again immediately before installation.

Apply 0126 using the project's supported migration runner. The migration checks exact definitions of every function it replaces and retains those definitions and the role-default configuration in a private recovery schema. A mismatch aborts the migration transaction. The migration creates new append-only annotation structures and scoped read policies. It does not run a financial calculation or change existing attendance records during installation.

Publish the UI only after installation succeeds. Verify the installed ledger and function definitions, then read the four production hosts to confirm their delivered version. Real attendance and payroll must not be used for smoke-test writes.

One owner-approved Lovable run spent 2.1 credits during preflight and added the missing pg@8.16.3 dependency before the PR was synced. It applied no HR migration and performed no publication. That dependency is preserved. A further paid run requires separate owner approval. The supported connector explicitly prohibits installing DDL directly into a Drizzle-managed project through its SQL query tool.

## Recovery

`rollback-before-use.sql` is for an installation failure before annotation use. It restores the captured function definitions and role defaults, removes the new read policies and revokes the new entry points. It preserves all existing facts and history. It refuses recovery if an annotation exists because reverting visit semantics could count a visit as work. After use, apply a forward fix. Do not remove or forge migration ledger rows.

## Photo request

The read-only Arusha check found 61 employees with device facts, including 4 without a profile photo. None of these four has an existing object in their employee-photos folder. The known Windows SSH alias was unavailable and the documented alternate SSH route was rejected. No authenticated terminal browser session was found. No real profile photo was downloaded, transferred or uploaded in this preparation.
