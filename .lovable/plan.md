# Payroll: match the Formula Guide in all branches

## What was confirmed in the live data

- Removed employees leave a payroll month only when someone presses Refresh. Six draft months still hold 25 removed employees (Arusha May 2, June 3, August 3; Dodoma August 6; Mbeya August 6, September 5), plus 2 rows in Mbeya August whose employee no longer exists at all.
- Night allowance is calculated, but night hours are taken from attendance hours instead of night shifts x 10 (Dodoma September: 217 night shifts show 2 532 hours instead of 2 170).
- Mbeya shows zero night allowance, SDL and WCF because every Mbeya employee has a basic salary of 0 in Staff Master. Dodoma August shows zero because that draft was never refreshed.
- TIN and NSSF No already exist as editable columns in Staff Master and print on salary slips, but are not visible on the payroll month screen. Filled in: Dodoma 55 and 54 of 62; Mbeya and Mwanza none.
- WCF is 1% in every branch; the guide says 0.5%. The Taxes panel label "WCF 1%" is fixed text.
- Holiday pay, off-day pay, NSSF and the PAYE table all differ from the guide (PAYE second band is 9% with 22 500 / 70 500 / 130 500 carried forward; the guide has 8% with 20 000 / 68 000 / 128 000).

## Changes

### 1. Removed employees (draft months only)
- When an employee is removed in Staff Master, their rows disappear at once from every draft payroll month, with an entry in the payroll audit log.
- Refresh also drops rows whose employee no longer exists, and employees terminated before the month began.
- One-time cleanup of the 27 rows listed above.
- Approved, paid and locked months are not touched. Dodoma September keeps its six removed people unless it is reverted to draft.

### 2. Formulas, as in the guide, for all four branches

| Item | New rule |
|---|---|
| Public Holiday Earned | Basic / 26 x holidays worked x 2 |
| Night hours | night shifts x 10 |
| Night Allowance | Basic / 195 x 5% x night hours (unchanged) |
| Off Days Earned | Basic / 26 x off days worked |
| Gross | Basic + Holiday + Night + Off Days |
| NSSF (employee) | ROUND(Gross x 10%) x 2 |
| Taxable Pay | Gross - NSSF |
| PAYE | 0 / 8% over 270 000 / 20 000 + 20% over 520 000 / 68 000 + 25% over 760 000 / 128 000 + 30% over 1 000 000 |
| SDL | Gross x 3.5% (unchanged) |
| WCF | Gross x 0.5% |
| Net Pay | Gross - NSSF - PAYE - Cash Shortage - Advances - Missing Days |

Consequences to be aware of before approving:
- NSSF as written in the guide deducts 20% of gross from the employee. The separate employer NSSF figure (10%) is not in the guide and stays as it is.
- The guide has no GEPF deduction, so GEPF is set to 0% in all branches (Dodoma already has 0% from 16/09). Arusha, Mbeya and Mwanza net pay rises accordingly.
- Missing Days stays Basic / 26 x days. Staff loan instalments, GEPF loan, pro-rata for mid-month joiners and overtime (only where switched on) are not in the guide and keep working as today.

### 3. Payroll month screen
- Add read-only TIN and NSSF No columns next to the employee name, taken from Staff Master.
- Replace the "Hrs Hol" and "OD Hrs" inputs with an "Off Days" input, since pay is now per day.
- Taxes panel labels show the real rates from Payroll Settings (so "WCF 0.5%").
- SDL and WCF totals stay in the totals line and Taxes panel, calculated on gross.

### 4. Recalculation
- All six draft months are recalculated under the new rules straight away.
- Approved, paid and locked months keep their stored figures. If such a month is later reverted to draft, refreshed or edited, it recalculates under the guide.
- Dodoma August still needs Refresh pressed by a signed-in HR or manager to pull in attendance; Mbeya needs basic salaries entered in Staff Master.

## Technical details

- Migration:
  - `compute_payroll_entry`: new holiday/off-day/NSSF/taxable/net formulas; `night_allowance_hours := night_days x night_hours_per_day`; GEPF stays setting-driven.
  - `payroll_settings`: add `holiday_multiplier numeric default 2`; use `off_day_multiplier` for off days. No new settings inputs.
  - `payroll_refresh_period`: extend the removal step (orphans, terminated before period start); stop writing night hours from attendance.
  - New trigger on `employees` (after update of `deleted_at`, after delete) removing entries in `status = 'draft'` periods and writing `payroll_audit_log`.
- Data (guarded updates): `payroll_settings` in all rows `wcf_pct = 0.5`, `gepf_pct = 0`, `off_day_multiplier = 1`; `payroll_paye_brackets` rates and base tax to guide values; delete the 27 draft rows; touch draft entries to recompute.
- Frontend: `src/pages/payroll/PayrollPeriodPage.tsx` (columns, inputs, labels), `src/hooks/use-payroll.ts` types if needed. `src/lib/payroll-exports.ts` unchanged.
- Tests: `tests/sql/payroll_guide/run.sh` on throwaway local PostgreSQL with the guide's formulas as expected values (holiday, night, off days, NSSF, each PAYE band, WCF, net; removal from draft but not from approved).
- Update the "Payroll hours-only" memory: night allowance is no longer 0, guide rules apply to all branches.
- Verification: read back one Dodoma employee per PAYE band against a hand calculation from the guide; confirm draft row counts and that Dodoma September is byte-for-byte unchanged.

## Report after the changes

Once everything is applied and checked, write a plain-language report for the payroll team (in the chat, in Russian and ready to forward), listing for each of the reported issues:
- what was wrong and what was changed;
- where to check it in the program: the exact screen, month and column (Payroll month screen, Taxes panel, Staff Master, Payroll Settings), with one worked example per formula from a real Dodoma employee;
- what staff still need to do themselves (press Refresh on Dodoma August, enter Mbeya basic salaries, fill in TIN and NSSF No for Arusha, Mbeya and Mwanza, revert Dodoma September to draft if it should follow the guide);
- what was not verified on screen under a real account.
