# Arusha Hikvision — one Employee ID

Prepared candidate only. Not deployed. No live database or terminal changes.

## User-facing format

There is one business identifier: **Employee ID**.
It is the existing stored Staff Master number, preserved as an exact string.
The employee card, staff-card table and former-employees list all use that label.
The terminal receives exactly the same Employee ID. No second terminal number,
alias, shortened UUID, stripped zeros, removed hyphens or numeric conversion.

The assignment form validates the visible exact value. It does not silently trim or
uppercase it. Current storage allows 1–24 characters matching
^[A-Z0-9][A-Z0-9_-]{0,23}$. For new Arusha IDs the form limits input to
uppercase letters and digits, the shared format used by Staff Master and the
verified firmware. Existing stored IDs are displayed verbatim.
If the actual firmware does not accept an ID, preflight reports
unsupported_employee_id. It never invents a replacement identifier.
Any real correction must be made once in the authoritative Staff Master with
collision/history review, not through a terminal-only workaround.

## Existing storage, not a new parallel registry

The authoritative Employee ID already lives in people_private.hr_numbers.employee_no
(0074_hr_month.sql). Its legacy SQL column/RPC names are retained to avoid breaking
working history, permissions and integrations. No additional business-number table
or synchronization scheme is introduced.

public.employees.id is the existing UUID foreign key used by attendance/payroll.
A transfer creates a new assignment row (0079_staff_mobility.sql), while
assignment_moves.person retains the original person's root UUID.
These are internal relational keys, not alternate Employee IDs shown to staff.
The current assignment must be verified against that root before linking terminal
events; do not change payroll/session foreign keys to a display number.

staffMasterIdentity takes a minimal assignment and its stored ID and emits:
- employee_id: the one business Employee ID;
- assignment_id: the hidden UUID used by existing attendance RPCs;
- casino/status fields needed for active-roster filtering.

It deliberately drops names, bank details and every other unneeded HR field.
Any future production adapter must translate the one Employee ID to the verified
current assignment before calling an existing UUID-based RPC. Renaming a legacy
SQL column is unnecessary for this behavior and is not part of this candidate.

## Preflight and technical links

Run: node tools/hikvision-offline/preflight.test.mjs

The module is offline: no network, filesystem, database or terminal writes.
It returns aggregate counts and local exceptions, never import authorization.
Inputs require the complete terminal inventory and the verified exact model/build:
DS-K1T342MFWX-E1, V4.48.40 build 260629.

roster rows contain employee_id and assignment_id; there is no employee_no or
terminal_employee_id field in the canonical contract. Existing technical bindings
contain casino_id, terminal_id, person_id, assignment_id and the same employee_id.
Supplying alternate legacy identifier fields to a binding is rejected.
Bindings only attach an ID to existing internal keys; staff do not choose or manage
another number.

An unused compatible ID becomes candidate_create_only. A future enrollment worker
can record its technical binding automatically after verified creation with that
same ID. Existing people are never overwritten. Existing unlinked terminal records,
duplicate IDs, changed assignments/IDs and missing mapped records are held for
identity checks; these exceptions do not justify generating another number.
Reuse existing verified bindings that still match. Keep binding history on a transfer.
A transferred employee with a missing number is held rather than assigned a second
number. Verify the person's existing ID before implementing automatic carry-forward.

Names and ID-only enrollment payloads are outside this ID preflight. Name encoding,
name length, exact native ID capabilities and create-only behavior must be checked
against the actual authenticated firmware before preparing enrollment.

## Synthetic test mode

syntheticSession accepts only explicitly synthetic fixtures and bindings, in memory.
It contains no production callback, persistence or promotion API.
Business events use only employee_id, occurred_at and action; source_event_id and
the synthetic marker provide test/delivery metadata. Additional properties are rejected.

Check In -> start
Break Out -> temporary_exit
Break In -> return
Check Out -> end

Snapshots mark test facts excluded_from_payroll. Actual isolation comes from having
no connection to any CMS database or live attendance/payroll sink.
Never forward test facts to the deployed terminal_apply function: it creates real sessions.
No UI or physical terminal test is implied by the offline runner.

Validation: 26 meaningful synthetic checks passed. They cover one ID across the
projection, preflight and four events; rejected alternate terminal numbers; zero/hyphen
preservation; transfer lineage; collisions; incomplete inventory; no overwrites;
replay/conflict; invalid dates/order and extra payload rejection.

## Read-only aggregate readiness

No live aggregate query was run. Available Supabase projects were not confirmed as
Custom CMS Arusha; no unrelated database was queried. No personnel list was requested.
After validating the ARU database/schema, run the following through the existing
authorized read-only path, binding $1 to the verified Arusha casino UUID:

```sql
BEGIN READ ONLY;
WITH active AS (
 SELECT e.id, n.employee_no AS employee_id
 FROM public.employees e
 LEFT JOIN people_private.hr_numbers n
   ON n.employee_id=e.id AND n.casino_id=e.casino_id
 WHERE e.casino_id=$1 AND e.deleted_at IS NULL AND e.moved_out_at IS NULL
   AND e.payroll_status='active'
   AND (e.termination_date IS NULL OR
     e.termination_date>(CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Dar_es_Salaam')::date)
)
SELECT count(*) AS active_assignments,
 count(*) FILTER (WHERE employee_id IS NULL) AS missing_employee_id,
 count(*) FILTER (WHERE employee_id ~ '^0') AS leading_zero,
 count(*) FILTER (WHERE position('-' in employee_id)>0) AS hyphen,
 count(*) FILTER (WHERE position('_' in employee_id)>0) AS underscore,
 count(*) FILTER (WHERE employee_id ~ '^[0-9]+$') AS digits_only,
 max(char_length(employee_id)) AS max_id_length,
 (SELECT count(*) FROM (
   SELECT employee_id FROM active WHERE employee_id IS NOT NULL
   GROUP BY employee_id HAVING count(*)>1
 ) d) AS duplicate_ids
FROM active;
ROLLBACK;
```

Counts do not establish firmware compatibility or terminal identity matches.
Generic manuals do not prove installed firmware capabilities; the synthetic profile
is only a fixture. USB import must use the device's supported format, never arbitrary Excel.
Before deployment: verify exact destination, current source/inventory, approved test
identity without door actuation, Reception manual fallback and test isolation.
No biometrics, real cards/PINs, access grants, doors, payroll, CCTV or PBX changes.
