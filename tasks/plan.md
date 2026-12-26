# HR Staff / Check-in / Corrections — TEST only

Base release: 087cdb809 / 1.3.835 / PR106. Current PROD journal0129; candidate0130.

## Current owner scope
HR Staff / Check-in / Corrections only. Do not alter external Attendance/Rota screens, their navigation, tables, schedule behavior or general components affecting them. HR Cancel / Change Shift / Manual Check-in remain in scope with existing authorization and locks. No PROD rows, employee positions, payroll, Finance, Incidents, terminal or IBM changes. Prepare a draft PR for coordinated acceptance, no release.

## Direction
Product: operational HR desk for authorised managers and HR.
Character: compact, calm, factual.
World: existing graphite CMS with restrained gold selection.
Moments: identify a missing arrival; select one contextual action; save once; inspect retained history.
Signature: persistent Staff header and compact row-local action editor.

## Slices and acceptance
1. Inspect installed functions and actual shift configuration. Reproduce the stale open-session failure on synthetic data.
2. Keep old unknown checkout/break as Incomplete; accept a new non-overlapping confirmed plan. No fabricated exit or loss of original fact. Resolve delayed end by source time, preserve native dedup, manual/card parity and employee locks.
3. One Actions menu in Not Check-in; inline Cancel / Change / Manual fields; one reason and Save. Cancellation is distinct from absence. Configured replacement/code, permission, conflict, audit and freeze checks.
4. Shared navigation only inside HR Staff. Corrections is a tab and history remains accessible; preserve existing URLs and embedded entry points.
5. Focused UI/model tests, isolated standard migration/replay/recovery, meaningful review/mutation check, TEST preview and draft PR.

## Actual boundaries
- Existing HR code has07:00, but no new cutoff is introduced. Ambiguous unplanned sessions need the authoritative per-site rule; do not infer it from Progressive or calendar midnight.
- Real before/after desktop/mobile screenshots are not verified: independent browser is owned by the audit session and cached1.3.834; cloud CUA cannot reach executor loopback. Synthetic preview builds, but is not a live acceptance claim.
- All exploratory external Attendance/Rota changes were removed per15:09 instruction.
