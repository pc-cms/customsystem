# Dodoma December 2026 payroll review

Prepared 17 December 2026. Target: HR/Finance acceptance on 22 December EAT, before salary use on 23 December. This is a code review and synthetic verification, **not payroll approval or a deployment**.

## Findings and changes

| Request | Evidence in main | Proposed behaviour |
|---|---|---|
| NSSF double deduction | `0058_payroll_formula_guide.sql` computes `ROUND(gross × employee_pct/100) × multiplier`, default multiplier 2, while employer_pct is separately charged to company. Default10/10 therefore charges employee20 and employer10. | Apply employee_pct once; keep employer_pct separate. Keep configured split; support10/10,5/15,0/20. Reject employee>10 or combined<20. Retire legacy multiplier for employee deductions. No data backfill. |
| Public Holiday earnings invisible | Entries grid and on-screen payslip omit earned amount. Printed slip already has it. Settings saves omit holiday_multiplier, resetting it to DB default. | Show earned amount, days/hours on both payslips and amount in grid/totals; preserve and display configured holiday multiplier. |
| Working days from Rota | Refresh counts positive monthly Attendance hours. Missing days only explicit A; blank is already not A. Existing holiday/off-day/night formulas depend on those inputs. | Keep existing source until HR decides. Add read-only full-month Rota/Attendance/approved-leave comparison. It never posts salary. Missing plan cannot distinguish off-day from incomplete Rota; flag for review. |
| Department "and" | Staff Master already has editable Department, new employee department, and department-specific positions; Payroll already has a Department filter. | Add visible Department column in payroll; do not invent the unfinished request after "and". New department taxonomy needs HR specification if requested. |
| Bank details | Profile has a masked primary account; payroll grid has no editor. Existing RLS also permits managers to read raw banks. Existing snapshots do not follow changes to master bank data. | Mask in grid; explicit editor saves primary bank and only selected draft snapshot atomically; no pay recalculation. Require exact local HR/Finance role. Managers and admin-only users receive redacted salary rows through a guarded RPC; raw bank tables/export are restricted. |

## Calculation and access safeguards

- Migration0099 changes function definitions/defaults/RLS and adds an empty manual-input map. It does not update salary amounts, existing rates, existing bank values, or statuses. UI and migration must release together.
- Refresh locks period, requires draft and local HR/Finance, preserves subsequent explicit manual changes to PH days/hours, off days/hours and missing days. Existing pre-migration corrections have no reliable provenance: HR must capture/review them **before the first refresh**. There is no automatic reset of overrides in this change.
- Bank edit locks period and employee, validates local active assignment, updates only chosen draft, and audits employee ID without account values. Other periods retain their payment snapshots. It does not validate ownership with a bank; HR must verify employee instruction. Ordinary admin-only access does not grant bank access; database service owners remain privileged infrastructure principals.
- Rota comparison uses existing `cms_hr_month` and its permission/history/pilot limits. If a whole month is unavailable it reports that limitation. It never interprets no check-in as absence. Plan hours are tentative; recorded manual hours including zero override the preview. Approved leave remains a separate paid/unpaid decision. N/EN is explicitly labelled, not a claim that all custom night codes are covered.
- Repeated draft refresh must preserve one loan-payment ledger row per due loan and the same financial result. Approved/paid/locked refresh and bank edits are rejected.
- Bank export uses net_salary unchanged; NSSF export separates employee/employer columns; printed payslip lists one employee deduction and a separate employer liability.

## Official sources checked

- [NSSF payment of contributions](https://www.nssf.go.tz/index.php/pages/payment-of-contributions): joint contribution20%; employee share no more than10%; documented10/10,5/15 and employer-paid20 arrangements. Actual Dodoma split is not confirmed from live configuration.
- [OAG Employment and Labour Relations Act, Cap366 R.E.2023, section26](https://elibrary.osg.go.tz/server/api/core/bitstreams/e5eadaa6-57ca-4aa5-86e9-a51ca36bf578/content): public-holiday work is paid at double hourly basic wage. Existing guide uses basic/working_days × holiday days × multiplier; this PR deliberately preserves it pending reconciliation of day/hour basis, monthly salary treatment and actual hours. **Visibility is fixed; statutory correctness of that daily formula is not certified.**

## Live verification boundary

Initial checkout was1.3.804 at commit26ee4f1; concurrent main1.3.806 (0c89f68) was subsequently integrated without conflicts. In the requested computer, opening `https://dodoma.casinosystem.app/payroll` redirects to `https://dodoma.casinosystem.app/login`, visibly branded DODOMA with LOGIN/PASSWORD/Sign In. No authenticated HR session or credentials were available. Arusha's existing tab was also at login. No login attempts, live data reads, live config claims, real test entries, approval, deployment, payment, messages to Evaristo or paid tool runs were made.

Consequently the five complaints are reproduced from current source and synthetic fixtures, not certified as the exact deployed Dodoma build. Still required: authenticated local HR read-only walkthrough; deployed version/migration and month-effective settings; holiday calendar; employee/source identity links; full-month Rota/leave capability. Do not assume Arusha pilot features are enabled in Dodoma.

## HR decisions needed before release/payroll acceptance

1. Confirm December's NSSF arrangement and basis against actual month-effective settings; review NSSF/PAYE/net deltas in a **synthetic copy** before any authorised recalculation of a real draft. Decide handling of already signed periods separately.
2. Decide whether to adopt Rota as normal planned days with Attendance exceptions; define who confirms published completeness, sick/unpaid/annual leave, explicit off days, unplanned work, partial shifts and manual adjustments. Missing Rota or Attendance is not evidence of absence.
3. Reconcile holiday day formula to hourly statutory requirement, overnight EAT boundaries and configured holiday calendar. For payroll before23December, decide how future work/holidays later in the month are authorised provisionally and corrected afterward; do not mark future scheduled work as completed.
4. Verify bank instructions through restricted HR/Finance workflow and assign appropriate local roles. Specify a new Department only if existing choices are insufficient; clarify unfinished "and" separately.

## Acceptance sequence

By22December EAT: obtain authenticated read-only Dodoma verification; review above decisions and migration0099 together; run this branch on synthetic clone with actual configuration copied without personal data; compare payroll total, every payslip and bank/NSSF exports before and after two refreshes; record HR/Finance acceptance. A real payroll run/deployment requires a separately authorised operation. Deadline readiness is not confirmed until those steps pass.

## Reproducible checks

- `npm test -- --run` (Vitest fixtures are synthetic).
- `npx tsc -p tsconfig.app.json --noEmit`.
- `npm run build` (local bundle only).
- With PostgreSQL on PATH: `bash tests/sql/payroll_review/run.sh` (or `nix shell nixpkgs#postgresql -c bash tests/sql/payroll_review/run.sh`).
- With `@electric-sql/pglite` available: `node tests/sql/payroll_review/run.mjs`. Alternatively set `PGLITE_MODULE` to its installed absolute `dist/index.js` path. This creates an in-memory PostgreSQL instance only. The runner loads the legacy function then0099, synthetic role policies and assertions; it never accepts a live DB URL. Legacy `payroll_guide/test.sql` documents the superseded doubling and is not an acceptance test for0099.

## Recorded validation on this computer

46 focused Vitest tests passed after integrating1.3.806 (bank masking/roles/editor, exports/payslip, Rota proposal, monthly attendance and navigation). Synthetic SQL assertions passed with PGlite/PostgreSQL17. TypeScript application check and local production bundle passed using an existing local dependency installation; no install credits or deployment used. Full-suite first pass:428 passed,8 failed in three unrelated files; workflow's3 AuthProvider failures reproduce on unmodified26ee4f1. With one worker3 timing failures remained; those3 passed with an explicit30-second limit (repository defaults unchanged).The final focused run had46 passing tests. This is not a green full-suite claim.
