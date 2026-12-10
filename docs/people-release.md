# People workflow release 1.3.769

Reception gains a separate staff roster and explicit RFID actions. Incidents can be linked to assigned disciplinary matters without duplicating the incident. Access is scoped on the server by casino and role. There is no payroll integration or automatic employment decision.

## Installation

Keep the existing Lovable GitHub connection. Review this branch and PR before merging. Apply journal entries 0060–0064 through the existing Drizzle migrator, never as unrecorded SQL. The migrator owns one transaction; lock and statement timeouts are bounded. Replaying the journal is a no-op. No existing incident, employee, roster or visitor row is migrated or changed. The new private flags table starts empty, so both modules remain disabled at every casino. The public build flag only makes the gated UI available.

Confirm a current recoverable database backup/PITR with the responsible owner before production migration. Preserve the existing main SHA, migration ledger and current deployment reference. This repository does not assert that a production backup has been verified.

After installation, verify new migration hashes, private-table RLS, RPC execution permissions, empty flags, and a normal guest Reception flow. Enable only the intended casino flags in a separate audited configuration change after checks; the shared database is not an Arusha-only database. Assign an existing HR operator and an independent hearing chair through the existing scoped accounts. Do not grant broad roles to Reception.

## Operation

Reception: select casino, open Reception, use Staff attendance. Bind a personal staff card to an existing employee. Select Start shift, Temporary exit, Return, or End shift explicitly before scanning; a scan never blindly toggles status. Planned roster and observed attendance are separate. Lost cards must be revoked and reissued. Offline/manual facts require an explicit reason and independent confirmation; unknown actual times remain unknown. Corrections append events instead of rewriting facts.

Disciplinary workflow: open Incidents, link the existing incident, choose the responsible manager and HR. Prepare the English A4 explanation request, record actual service and proof separately, receive the employee explanation or record refusal, arrange a hearing when required with preparation time, representative and independent chair. Record reasoned human findings and independent HR acceptance, then service and closure. A warning is issued only for a human decision; its individual expiry is policy-controlled from its issue date. Printing or uploading never proves service. Absence of explanation never proves guilt. External CMA/court referral blocks continued disciplinary action. Restricted history is retained; expiry does not delete it.

Evidence is private and downloads are audited. There is no employee email sending, fine, deduction, automatic dismissal, biometric or default PIN flow. No migration assigns blame to an incoming incident.

## Validation

Synthetic PostgreSQL 17.11: 124 workflow/authorization/roster/correction/dashboard assertions. Actual drizzle-orm/postgres-js migrator: five journal entries installed once, replay unchanged, an injected third-migration failure rolled back all new DDL and ledger entries (7 assertions). Application TypeScript, module lint and production Vite build passed. Twenty feature UI tests cover documents, workflow, guest isolation and multiple casino branding. All 273 repository tests passed with a 30-second per-test timeout (needed for source scanning on Windows bind mounts).

Run npm ci, then npm test -- --testTimeout=30000. For synthetic SQL checks with Docker available, run node scripts/people-release-sql-test.mjs. The test starts a disposable network-isolated tmpfs database, uses only synthetic fixtures, reports to a temporary directory and removes its own container. It does not connect to production.

A pre-existing TV test expected an obsolete manager prefix; its assertion now matches the unchanged current component, still checks all styles and excludes monthly display. Existing generated virtual database columns are excluded from eight Cage row types; these are type-only changes. The lockfile is aligned with the existing manifest so npm ci works; existing core React, Supabase, Vite, TypeScript and Vitest versions remain pinned.

## Onsite acceptance and rollback

Using approved test staff and guest cards on the actual Reception PC: verify a guest card cannot register staff attendance; test each explicit staff action, duplicate scan, lost/revoked card, temporary exit/return and independent manual correction. Verify a Reception account cannot open disciplinary evidence or another casino. Test a manager and separate HR through the real entry points without publishing real records.

Print a short and multipage document on actual A4 paper: correct casino header and Incident ID, margins, signatures, page breaks and no clipped content. Virtual print checks do not replace physical reader or printer acceptance.

Rollback first disables both private flags for the affected casinos. Restore the prior frontend deployment through the normal publishing path; preserve new records and evidence. Do not delete the private schema or erase history. Use the independently verified backup recovery procedure only for database recovery; a code revert does not restore a database. Never force-push or disconnect Git sync to roll back.
