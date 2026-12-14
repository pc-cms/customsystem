# HR month pilot

Base 85728978. This draft reuses the actual-hours migration and SQL scenarios from PR #8. Do not apply two versions of 0073. The existing department rosters, people roles, guest flow and authentication remain in place.

## What to try on the synthetic fixture

- Open /staff/master for the searchable directory. The employee opens as a full page. All fields keeps the existing editor. A permanent number is assigned once by an authorized HR operator, unique within the casino. It is separate from card IDs and terminal mappings.
- Open /attendance/monthly. Compare Summary, Plan, Actual and Difference. Filter by department, name and Needs review. Select an employee to inspect event source and corrections. Export includes the filtered summary, days and events. The legacy sheet remains the payroll input. Manual overrides are separate from event corrections. Import checks exact names, duplicate cells, bounds and existing manual overrides before the first write. The existing per-cell writer is not a batch transaction. After an interrupted import, refresh and reconcile before retrying.
- A session belongs to the EAT date of its first effective check-in. Temporary exits are listed separately. Only closed, valid intervals add to actual hours. A day with an unresolved shift has no final difference. Monthly difference sums comparable days only. Late and sick counts use recorded codes. Neither a missing punch nor a difference establishes misconduct.
- Leave uses manager review then HR approval, with a reason and append-only steps. Approved calendar dates appear in the grid. Chargeable days are entered separately and checked against the master balance less approved annual requests. Do not manually debit the same days again in Staff Master. Published shifts are never overwritten. The weekly Rota preview is for Super Admin only. Draft edits are discarded when leaving it and do not recalculate published hours.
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
2. Use the authenticated Drizzle runner in a disposable staging database first, then the approved CMS database. Run 0073, 0074 and 0075 in order with both opt-ins initially absent or disabled. Never include staging/hikvision.sql. Keep VITE_HIKVISION_STAGING unset. Check no change in existing events, payroll amounts, approved policies or published rosters. Compare grants and test anonymous, Reception, HR, management, restricted history, cross-site and Super Admin access. Do not broaden privileges to make a test pass.
3. Verify existing guest and manual/card staff paths, all-fields editor and legacy sheet with flags off. The directory, policy default, sheet input checks and payroll comparison are UI changes visible without the pilot. Verify trusted role access to payroll refresh and existing master data before deployment. Do not use production personnel as test records.
4. Enable people_private.staff_actual_sites only for the verified pilot casino with reception_staff already enabled. Verify capabilities and read-only entry points and another disabled location. Keep people_private.payroll_pilot independent and off until Finance reconciles a synthetic draft, reopening, locking, reversal, loan limits and authorized actors. Verify physical card reader, printer and any new terminal separately. No unattended terminal enrollment or paid generation.
5. Roll back by disabling both site flags and restoring the previous UI. Keep all leave, number and correction history. Do not drop 0073 dependencies under 0074. The 0073 rollback file is for the isolated pre-0074 test only. For SQL regressions restore reviewed function definitions in a forward migration, preserving later work. Flags do not undo draft monetary changes. Stop approvals and reconcile any affected drafts against the audited pre-refresh snapshot with Finance before reopening.
