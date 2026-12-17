# Arusha Hikvision: offline preflight candidate

Status: preparation only. No production deployment, database migration, terminal enrollment,
network access, secrets, personnel export, role change or payroll integration.
Target reported by Sergey: DS-K1T342MFWX-E1, V4.48.40 build 260629.
The actual device capabilities and authenticated inventory have NOT been read here.

Run the synthetic-only checks:
```sh
node tools/hikvision-offline/preflight.test.mjs
```

## Identity evidence from current main

- src/pages/StaffMaster.tsx: StaffRecords uses useEmployees; keeps the selected casino and excludes moved_out_at.
- src/hooks/use-payroll.ts: useEmployees reads employees with deleted_at IS NULL. The UI's
  Employee/person object id is public.employees.id; there is no separate Staff Master person_id property.
  Do not reuse this broad hook for a preflight export: it also fetches private HR/bank data.
- drizzle/migrations/0074_hr_month.sql: people_private.hr_numbers.employee_id references
  employees.id; employee_no is separate TEXT, unique per casino, maximum 24 characters,
  with stored pattern ^[A-Z0-9][A-Z0-9_-]{0,23}$. Leading zeros and hyphens are allowed.
  cms_hr_number's write path uppercases/trims NEW assignments. Preflight reads exact STORED
  values and never calls that write path or reproduces normalization.
- src/components/hr/Directory.tsx and EmployeeProfile.tsx: cms_hr_number supplies Employee No.
  keyed by employees.id. The UI prop named person does not establish a different identity table.
- drizzle/migrations/0079_staff_mobility.sql: transfer inserts a NEW employees.id, archives
  the previous assignment, and keeps assignment_moves.person as the initial root employees.id.
  The root is resolved through the immediate predecessor, including repeat visits.
  Thus employees.id is stable within an assignment but is not stable across branch transfers.

Source blob SHAs inspected:
- StaffMaster.tsx: 54e272f842ad79534738c04a49a464b49409e163
- use-payroll.ts: 90e81d4f3b895d7e0960e13f0daaf86b40417209
- Directory.tsx: e6a73ad8fbc3193b781d00bc66638fb77c62e4f9
- EmployeeProfile.tsx: f6d1ffc78f05491c0045cfa901ba3122a1d1b287
- 0074_hr_month.sql: 45efd40c2cd981a662edbb2bc497e29ec0a0fe5a
- 0079_staff_mobility.sql: 93c04441daea010dcde759166b932555d5a8af9c

These source definitions do not prove the live site's migration/feature state.

## Mapping contract proposed for integration

Keep four identities separate:
1. person_id: assignment_moves.person, or original employees.id when no transfer exists;
2. employee_id: current assignment's employees.id, used by existing attendance;
3. employee_no: exact TEXT from hr_numbers, nullable until assigned through the existing HR process;
4. terminal_employee_id: exact TEXT accepted by the verified terminal firmware.

A reviewed mapping includes casino_id, terminal_id, person_id, employee_id, employee_no,
terminal_employee_id, reviewer/evidence and its effective interval. Keep history when changing assignments.
Require uniqueness of the active (casino,terminal,person) and (casino,terminal,terminal_employee_id)
bindings and verify that current assignment belongs to that person and casino.
An old assignment mapping is held for explicit review; lineage alone must never rebind access.
Preserve every character. Never cast to number, strip zeroes or hyphens, match names,
substitute a UUID automatically, recycle identifiers or silently generate a new Employee No.

Reuse a reviewed mapping when its assignment and number snapshot still match.
An existing unlinked terminal ID is an exception, not permission to overwrite.
A missing mapped record also needs review, since creating it could restore a deliberately removed person.
An incompatible employee_no needs a reviewed mapping to an unused terminal ID.
Creating a proposed native ID is not implemented, because live capabilities and reservations are unknown.
Name differences require review; this ID-only module cannot establish that an existing name is correct.

## Firmware and import gates

preflight requires complete terminal pagination, exact string IDs, a verified model/build
profile and its evidence. Its synthetic fixture is NOT a statement about firmware limits.
Actual capability limits, character set, leading-zero rule, name encoding/length and
attendance-status values must be read over the verified authorized IBM/LAN path.
A generic manual's limit must not be applied as proof of the installed firmware.
No arbitrary spreadsheet is a supported USB database substitute.

The module handles IDs only and returns candidates/exceptions. It never emits an import
payload and always returns import_authorized=false. After read-only reconciliation and a
separate synthetic hardware test, enrollment can be prepared with only name and terminal
Employee ID, create-only, with a recheck immediately before each create. No biometrics,
access grants, door schedules, PINs/cards for real people, payroll fields or name overwrites.

## Test mode with no live payroll path

syntheticSession is a separate in-memory demonstration. It has no production adapter,
database client, network client, persistence or promotion method. All fixtures/maps/events
must carry synthetic=true; this is an input guard, not anonymization or proof that data is synthetic.
Only synthetic fixtures may be used. Snapshot labels exclude facts from payroll, but the actual
isolation guarantee is absence of ANY database or production callback.
Never send its facts to the deployed terminal_apply function, which creates real sessions.

Check In -> start; Break Out -> temporary_exit; Break In -> return; Check Out -> end.
The test runner validates ordering, exact event replay and conflicting replay. Additional
properties, including pictures, are rejected. Test events cannot be promoted to production;
a future collector must use separate read-only/reconciliation and test sinks and explicitly
filter synthetic source/profile IDs before the production boundary.
A real UI test must use a separate synthetic CMS dataset/instance and a terminal test identity
whose physical operation has been verified not to actuate a door. This code does not prove
those hardware conditions or test the real Reception UI.

Validation performed: node 25 synthetic checks passed, 0 failures, no files/database/terminal
writes from the check execution. Cases cover transfer lineage, archived assignments, missing
numbers, zero/hyphen preservation, mapping collisions, complete inventory, stale mappings,
no overwrites, four actions, replay, conflict, invalid dates/order and payload rejection.

## Minimal live aggregate request (proposed, NOT executed)

After confirming the authorized ARU database and installed schema, an operator can use a
read-only transaction to aggregate only existing IDs. Do not use useEmployees or broad RPCs
returning names/bank details/biometrics. Bind $1 to the verified ARU casino UUID, never infer it.
This query reports CMS number shape only; it cannot count terminal conflicts or native
compatibility until the terminal profile and complete inventory are available.

```sql
BEGIN READ ONLY;
WITH active AS (
 SELECT e.id, n.employee_no
 FROM public.employees e
 LEFT JOIN people_private.hr_numbers n
   ON n.employee_id=e.id AND n.casino_id=e.casino_id
 WHERE e.casino_id=$1 AND e.deleted_at IS NULL AND e.moved_out_at IS NULL
   AND e.payroll_status='active'
   AND (e.termination_date IS NULL
        OR e.termination_date>(CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Dar_es_Salaam')::date)
)
SELECT count(*) AS active_assignments,
 count(*) FILTER (WHERE employee_no IS NULL) AS missing_number,
 count(*) FILTER (WHERE employee_no ~ '^0') AS leading_zero,
 count(*) FILTER (WHERE position('-' in employee_no)>0) AS hyphen,
 count(*) FILTER (WHERE position('_' in employee_no)>0) AS underscore,
 count(*) FILTER (WHERE employee_no ~ '^[0-9]+$') AS digits_only,
 max(char_length(employee_no)) AS max_number_length,
 (SELECT count(*) FROM (
    SELECT employee_no FROM active WHERE employee_no IS NOT NULL
    GROUP BY employee_no HAVING count(*)>1
  ) duplicates) AS duplicate_numbers
FROM active;
ROLLBACK;
```

Connector check: the available Supabase connector listed Astra (inactive) and Hapa,
not a confirmed Custom CMS Arusha database. No SQL or personnel read was attempted there.
The IBM route's HTTPS 200/certificate match is parent-reported transport evidence,
not an authenticated API session. Production aggregate counts remain unmeasured.

For a later implementation also verify installed mobility state, complete source/mapping
inventory, event cursor/reset behavior, source identity across reboots, EAT clock,
privacy settings, test sink isolation, manual Reception fallback and create-only enrollment.
This candidate does not enable any of those production operations.
