# HR Staff shift flow — TEST candidate

Base: `release/arusha-hr-1.3.818`, integrated through `25226266314d610e0a515f8d505d41dc95fb16c7` (1.3.837). Original implementation started at 1.3.835 / PR106.

**HOLD:** isolated consumer checks passed. Authenticated deployed TEST acceptance is pending. See [compatibility-hold.md](compatibility-hold.md). Ordinary passing HR tests do not establish release readiness.

## Confirmed defect

Read-only inspection of the installed `people_private.aru_hikvision_record` showed that a new planned arrival is compared with the only open session, then rejected as `review_plan` when its plan key differs. Manual and card entry paths also reject any open session. The one-open-session unique index enforces this globally. A synthetic regression against the exact installed function fails at “next planned shift is not blocked by missing checkout”.

The HR list additionally excluded a missing planned shift whenever the employee had *any* presence, even when it belonged to the earlier shift. This is separate from backend rejection.

## Candidate behavior

- A later, non-overlapping **configured plan** can supersede an earlier open session. The earlier session becomes **Incomplete**, with no invented end event or time. Source events remain immutable.
- A private append-only rollover record retains prior state, source-time anchor, original event fingerprint, next plan, actor/system and recording time. Authorised HR can inspect its metadata through the existing correction context.
- Manual, card and canonical Hikvision writes share the same employee lock and handover helper. Native source/event-ID dedup is retained. Delayed actual checkout resolves the earlier session by source time, without ending the newer one.
- Same-shift repeats, conflicting replay, invalid/future timestamps and ambiguous old arrivals remain rejected or held for review. Out-of-order starts do not reopen history.
- Not Check-in has one Actions menu. Manual arrival opens one inline form with actual EAT time, Reason and Save. Cancel and Absent remain separate decisions. Change Shift uses a configured code and eligible replacement, with permission/conflict/freeze checks and immutable before/after audit.
- Explicit HR actions keep the existing authorised one-save correction workflow. No second approver is introduced. Existing source evidence is retained independently of the single user-entered reason.
- The Staff header stays across Employee List, Check-in and Corrections. Corrections is a tab; an embedded entry point retains its shortcut only when that shared tab is absent.
- Incomplete records remain available in the existing HR correction workflow, with original facts and actor/system history.

## Strict latest scope

**No changes** to `/attendance/*`, `/rota/*`, their table layouts, filters, navigation, sorting or calculation screens. Earlier exploratory changes to `AttendanceMonthly`, `HrMonth` and external schedule navigation were removed after the owner's 15:09 instruction. No change to `people_private.plans`, configured shifts, positions, employee profile fields, payroll formulas, month close, Incidents screens, terminal settings or IBM mode. The approved compatibility work changes only the monthly interval classifier and CCTV presence predicate in candidate migration 0130.

The explicit HR **Change Shift action** writes the selected assignment through the current freeze rules; it does not change Rota screen behavior or disable locks. A frozen assignment is refused with the existing authorised Rota correction workflow as the next step.

## HR map and coordination

| Entry | Current route / rights boundary | This candidate |
|---|---|---|
| Employee List, candidates, former staff | `/staff/master` with existing views and licence/module checks | Preserve routes and capabilities; shared Staff navigation only |
| Check-in / Not Check-in | `/people/staff`; existing site-scoped presence access; HR operator for decisions | One Actions menu and row-local editor; preserve real source time |
| Corrections / Incomplete | `/people/staff/corrections`; direct-save capability and site authorization remain server-controlled | Full tab, one authorised save, retained event/audit history |
| HR Attendance | `/attendance/monthly` | Unchanged after latest scope restriction; reported reset/overflow issues are deferred |
| Department Attendance / Rota | `/attendance/{unit}`, `/rota/{unit}` | Unchanged; no shared component style changes affecting these screens |
| Payroll | `/payroll/*`, advances | Unchanged; no amounts, refresh, payout or access expansion |
| Incidents / Cases / warnings | Existing incident/case routes and role-specific lanes | Unchanged; separate owner required for any redesign |

The new HR section links use the existing permission-filtered menu. They do not grant roles, modules, wider branch access or raw private-table access.

## Migration / recovery

- Actual PROD read-only ledger ends at `0129_apply_pending_incidents_0128`, timestamp `1798159005573`. Incidents 0128/0129 are already occupied; this candidate is **0130_hr_staff_shift_handover**.
- Standard Drizzle transaction: lock timeout, metadata-only snapshot of touched definitions/index/constraint, exact function-definition preflight, private append-only audit tables, lifecycle/index change, new guarded HR RPCs.
- Installation updates no employee/attendance/financial rows. No production migration has been executed for this candidate.
- `rollback-before-use.sql` restores exact definitions and index/constraint **before first use**. If any new rollover/assignment history exists, rollback refuses; use a forward correction instead. Never remove ledger records or erase new audit history.
- Recheck the current release journal and function fingerprints before any coordinated deployment. No paid Build or release is authorised by this TEST result.

## Verification

Commands:

```sh
node tests/sql/hr_staff_shift_flow/run.mjs --baseline # expected regression failure on deployed baseline
node tests/sql/hr_staff_shift_flow/run.mjs --compatibility
npx vitest run src/components/people/StaffMissingActionEditor.test.tsx src/components/people/staff-shift-flow.test.ts src/components/people/staff-shift-decisions.test.tsx src/components/hr/people-menu.test.tsx src/components/people/staff-corrections.test.tsx src/components/people/StaffAttendanceManagement.test.tsx src/components/hr/staff-lists.test.tsx
npx tsc -p tsconfig.app.json --noEmit
npx vite build
```

The isolated SQL suite covers original-fact preservation, old inside/away sessions, night shifts across midnight, delayed checkout, duplicate/conflicting native IDs, invalid/future times, manual and card entry paths, one-save correction audit, cancellation distinct from absence, replacement conflicts, locked Rota, missing write permission, other-site/reception denial, drift rollback, standard Drizzle install/no-op replay, before-use rollback and after-use refusal.

Mutation check: temporarily removed the device handover helper call; the suite failed. The exact original candidate bytes were restored automatically and its hash checked.

## Still required before acceptance

1. **Unplanned / missing Rota:** no new business-day cutoff is invented. The current HR UI/decision code contains 07:00 EAT, but that is not proof of the intended per-site policy. If neither old nor new work has a reliable configured interval, the candidate leaves the ambiguous event in review instead of guessing a checkout or a new day. Confirm the authoritative HR day rule per site before widening automatic handover to this case.
2. **Authenticated TEST acceptance:** real Staff components were subsequently tested in Chrome on a local synthetic-only fixture, against release 1.3.835 before/after at 1920 and 390 px. Manual arrival and replacement each saved once with one reason, no second dialog; keyboard menu and mobile navigation worked. Desktop rows measure 42–43 px with 36 px controls; mobile has no page overflow. Six before/after/inline screenshots are retained in Library. This is synthetic browser evidence, not authenticated acceptance of a deployed TEST backend. The independent cached PROD tab was not taken over.
3. Latest owner scope excludes external Attendance/Rota. Their independently reported overflow, disappearing navigation and filter-reset defects remain in the audit backlog, not this PR.

Keep the PR draft until these acceptance boundaries are resolved. No production readiness claim, release or paid Lovable run is made.

## Browser QA follow-up

The fixture now uses explicit Vite aliases for its synthetic runtime (specific aliases precede `@`) and the actual responsive navigation hook. `HR_FLOW_SOURCE` supports comparison against an owned baseline worktree. All requests remain isolated from CMS. The compact row padding is scoped to HR Not Check-in only.

Windows `npm ci` exposed an existing package/lock mismatch (missing pg 8.16.3); neither manifest nor lock was changed. Temporary dependencies were installed without lifecycle scripts or saving. A Windows repeat of Vitest encountered a native SWC cache ownership restriction; the successful authoritative 83-test run was on the isolated cloud workspace. No cache permissions were weakened.
