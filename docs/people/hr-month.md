# HR month pilot

Base 85728978. This draft reuses the actual-hours migration and SQL scenarios from PR #8. Do not apply two versions of 0073. The existing department rosters, people roles, guest flow and authentication remain in place.

## What to try on the synthetic fixture

- Open /staff/master for the searchable directory. The employee opens as a full page. All fields keeps the existing editor. A permanent number is assigned once by an authorized HR operator, unique within the casino. It is separate from card IDs and terminal mappings.
- Open /attendance/monthly. Compare Summary, Plan, Actual and Difference. Filter by department, name and Needs review. Select an employee to inspect event source and corrections. Export includes the filtered summary, days and events. The legacy sheet remains the payroll input. Manual overrides are separate from event corrections. Import checks exact names, duplicate cells, bounds and existing manual overrides before the first write. The existing per-cell writer is not a batch transaction. After an interrupted import, refresh and reconcile before retrying.
- A session belongs to the EAT date of its first effective check-in. Temporary exits are listed separately. Only closed, valid intervals add to actual hours. A day with an unresolved shift has no final difference. Monthly difference sums comparable days only. Late and sick counts use recorded codes. Neither a missing punch nor a difference establishes misconduct.
- Leave uses manager review then HR approval, with a reason and append-only steps. Approved calendar dates appear in the grid. Chargeable days are entered separately and checked against the master balance less approved annual requests. Do not manually debit the same days again in Staff Master. Published shifts are never overwritten. The weekly Rota preview is for Super Admin only. Draft edits update the preview total only. Copy before switching month, then paste into the draft. Values stay in component memory for the same operator and casino. Current-month rules are used at the destination. Leaving the page discards the draft.
- Attendance issues are distinct from disciplinary warnings. For a new policy the form suggests manual retention review in 365 days. Existing policies still load their saved values. A reviewer must record the approved source and rationale per location. No auto-deletion.
- Payroll validation compares deductions with issued advances only. The optional payroll pilot reconciles a draft during refresh, clears stale amounts after a reversal, caps loan payments and rejects ambiguous allocations. It does not trigger recalculation on installation.

## Reproduce in an isolated test environment

Run with the repository dependencies, Docker and local approved images. Use synthetic data only.

```sh
node scripts/people-release-sql-test.mjs --actual --hr
node scripts/hr-payroll-test.mjs
npx --no-install tsc --noEmit -p tsconfig.app.json
npx --no-install vitest run --testTimeout=30000
npx --no-install vite build
npx --no-install vite build --config vite.hr.config.ts
node scripts/hr-browser.cjs
```

The last check needs Playwright and WebKit in the test environment. It serves only local fixture files and intercepts requests. It renders the real monthly component and directory with a synthetic shell and mocked hooks, not a live login. The fixture does not implement database writes, spreadsheet I/O or physical readers. Never publish .hr-browser or the staging device script.

## Release gates

1. Compare deployed revision, Drizzle journal through 0072, active functions, grants, location assignments, day horizons and backup restore point with the approved baseline. Check for later migrations, concurrent payroll edits and previous installation of PR #8. Stop on drift. Save the previous app artifact and exact function definitions in the authorized release system. Restore-test a backup before rollout.
2. Use the authenticated Drizzle runner in a disposable staging database first, then the approved CMS database. Run 0073, 0074 and 0075 in order with both opt-ins initially absent or disabled. Never include anything from staging/. Keep VITE_HIKVISION_STAGING unset. Check no change in existing events, payroll amounts, approved policies or published rosters. Compare grants and test anonymous, Reception, HR, management, restricted history, cross-site and Super Admin access. Do not broaden privileges to make a test pass.
3. Verify existing guest and manual/card staff paths, all-fields editor and legacy sheet with flags off. The directory, policy default, sheet input checks and payroll comparison are UI changes visible without the pilot. Verify trusted role access to payroll refresh and existing master data before deployment. Do not use production personnel as test records.
4. Enable people_private.staff_actual_sites only for the verified pilot casino with reception_staff already enabled. Verify capabilities and read-only entry points and another disabled location. Keep people_private.payroll_pilot independent and off until Finance reconciles a synthetic draft, reopening, locking, reversal, loan limits and authorized actors. Verify physical card reader, printer and any new terminal separately. No unattended terminal enrollment or paid generation.
5. Roll back by disabling both site flags and restoring the previous UI. Keep all leave, number and correction history. Do not drop 0073 dependencies under 0074. The 0073 rollback file is for the isolated pre-0074 test only. For SQL regressions restore reviewed function definitions in a forward migration, preserving later work. Flags do not undo draft monetary changes. Stop approvals and reconcile any affected drafts against the audited pre-refresh snapshot with Finance before reopening.

## Review by original work item

1. Deferred by owner. No changes to the existing role model, HR access rules or legacy Staff Master import. **Do not use Reimport or Wipe existing employees** from All fields. The monthly sheet importer is a different operation.
2. Staff Master opens a full page per profile, including service days, position history from employee_role_history, contract and licence dates, approved annual leave balance, access status and links to the original tools. Staff numbers are permanent and separate from terminal identifiers. Loan and advance summaries use the existing financial hooks for permitted roles. The history only shows records present in the original sources.
3. Use the existing manual or card check-in. A recorded session is matched to its assigned plan key. Late and early intervals are informational. Timings with no reliable slot remain unclassified. Presence is independent of the payroll sheet.
4. Sort monthly summaries or individual dates in Plan / Actual / Difference. A date opens just that day. Open the full month for the employee with All days. In the pilot Corrections form use Search staff and the month input for history outside the latest 200 entries. This path uses the existing scoped monthly ledger and the canonical event and approval writers. The quick list is still bounded.
5. Validate payroll combines the existing checklist with paid advances, loan ledger, dated settings, holiday, off-day, prorata, overtime, bank transfer and recorded-vs-sheet checks. A night comparison uses N / EN and the setting in force, not clock-hour premiums. A tips/bonus source warning compares raw attendance codes with sheet hours. It is not a second calculation of allocations, legacy locked periods, or the separate tips and weekly calendars. Exports cover exceptions and the audit action timeline. No bank files are sent.
6. Super Admin can use Rota preview for Live Game, Floor, Security, Office and Management. The latter keeps its own identities. Shared office slots remain shared. CCTV rows use the existing city assignment and duration. A minimum is an operator-entered scenario, not a staffing rule. Enter two explicit time ranges separated by a slash. Conflicts and invalid codes are highlighted. Only dates inside the loaded month are compared. The published Rota editor and Vacation Planner are untouched.
7. Leave records Annual, Sick and Unpaid requests with review and cancellation history. Calendar display is separate from chargeable days. Approval changes the overlay and available balance, not the payroll sheet or published shifts. Recorded A, L, S and SP remain separate. Review any existing manual leave balance before initializing the pilot.
8. The inbox shows the next action and the actual recorded due date. CMA/court holds suppress the next action. Open HR policy at each site, verify the reviewed source and terms (6 / 6 months, 48 hours, 365 days until manual review), then use the existing HR-authorized save and verify the returned version. Do not invent an approver, trigger automatic deletion or retroactively rewrite warnings. No policy is installed by migration.
9. Staff Master is the overview. Check contract and licence review filters, due unmatched arrivals, late arrivals, pending approvals, cases, and payroll checklist. Renew uses Staff Master's existing Pass Date convention. Confirm licence expiry against the document. Missing data is not evidence of a violation.
10. Lab only. Run the synthetic SQL suite to load the Anviz receiver, common ledger adapter and telemetry in isolation. The registry is empty and promotion disabled by default. Staging alone never updates presence. Only an approved collector can promote a validated staged row or submit a reduced Hikvision event. Reject unverified fields, require stable mapping and source time, and review unknown directions. The test collector records empty_sync only for a successfully completed empty export and failed_sync for a failed one. Absence of a heartbeat is unknown. The Super Admin diagnostics panel is gated by VITE_HIKVISION_STAGING in the lab build. No public collector endpoint and no storage of photos, fingerprints or credentials.

## On-site verification before enabling a device

- Use an authorized non-production environment and synthetic employee. Confirm device ID, site, firmware, configured time zone and clock. Verify photo transfer is disabled. Obtain redacted examples for start, temporary exit, return and final checkout. Never guess mappings for ambiguous codes.
- Compare reader and manual actions on one shift, repeated scans, a revoked staff card and a guest card. Verify guest reception is unaffected. Replay a day file after restarting the collector. Confirm source attribution, one shift, one break, explicit final checkout and no payroll writes. Check a failed export separately from an empty one.
- Print the English A4 fixtures on the target printer. Verify branding, case and incident identifiers, page breaks, receipt lines, last-page identification and no automatic service record. Include a witnessed refusal and an approved correction in staging only.
