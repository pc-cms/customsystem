# Compatibility HOLD — release 1.3.837

Base integration: release `25226266314d610e0a515f8d505d41dc95fb16c7`. Merge retains PR107's single row action, accessible employee-specific action label and Staff-table fixes. It also retains already released Office changes unchanged; this task adds no Office changes. The merge does not rewrite either parent history.

## Reproduced blocking evidence

Run `node tests/sql/hr_staff_shift_flow/run.mjs --compatibility`. This is an intentionally red acceptance gate, not a passing test.

Synthetic sequence in EAT:

- Dec24 09:00 real start, no checkout.
- Dec25 09:00 real start; 18:00 real checkout: confirmed 9 h.
- Dec26 09:00 real start; 12:00 real checkout: confirmed 3 h.
- Observation Dec26 15:00. Native IDs 101–105; no invented event.

Current candidate plus unchanged release consumers returns all three sessions as Review, `seconds=null`, including the two correctly ended sessions. The exact current CCTV presence predicate returns true after both later shifts ended. Existing closed-only hour consumption would see **0 instead of 12 confirmed hours**.

The gate checks all four failures before returning nonzero. Ordinary HR UI tests (83) and isolated migration apply/replay/before-use rollback still pass; they do not supersede this red compatibility gate.

## Why an HR-only state substitution cannot fix it

`people_private.cms_staff_actual_month_before_0126` (installed by 0126, spans/checked query) derives prior interval end from the immutable effective ledger's last event: a non-end is infinity, independently of session state or an added administrative flag. Any later start is therefore Review. Merely changing state/projection from incomplete to ended still leaves infinity and makes source/state validation disagree. Setting projection voided would remove the old factual record from consumers. Supplying an effective end would invent a checkout. Neither is acceptable.

`public.cms_cctv_options` (0076) uses `state <> 'ended'` plus last real mark start/return, and does not understand administrative retirement. It therefore continues to report old incomplete presence. Altering `staff_effective` globally to hide/replace the real fact would affect all readers and violate evidence preservation.

No data-only representation can simultaneously satisfy these unchanged predicates and preserve an unknown checkout. This is a concrete cross-module dependency, not a UI limitation.

## Minimum separately scoped compatibility change required

1. Update only the actual-month backend interval classifier to recognise immutable administrative handover metadata separately from factual checkout. Bound overlap exclusion at the verified next-start boundary for handover purposes only; retain unknown old end and original events, flag the old session for HR review. Correctly ended later sessions must retain exact real 9 h / 3 h. Do not calculate a duration for the unknown old interval or change Payroll formulas/files.
2. Update only the CCTV backend presence predicate to exclude administratively retired sessions after that handover boundary, while preserving historical source-time presence and current authorisation.
3. Snapshot/preflight the two additional definitions, extend isolated same-day/night/delayed/replay/permissions tests and before-use recovery. Do not edit old migration files. No screen/Rota/Payroll/Incidents changes.

These two consumer changes have **not** been implemented: the owner's latest scope expressly forbids modifying external consumers without precise agreement. Keep #108 draft/HOLD; do not install migration0130 or deploy this backend candidate. Missing/unplanned Rota still needs review; no 07:00 policy is introduced.

## Verification boundary

The candidate journal still follows release0129 with0130. Local apply/replay/drift/rollback rehearsal was repeated on the integrated code. Function baselines are the earlier authorised read-only installed definitions; no new PROD fingerprint read or authenticated deployed TEST acceptance is claimed in this follow-up. PROD remains untouched.
