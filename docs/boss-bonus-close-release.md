# Company Report bonus close release

## Migration order

| Order | Journal tag | Journal timestamp |
|---|---|---:|
| Current production baseline | 0120_graphics_slots_final_cashdesk | 1797723847975 |
| Hikvision | 0121_aru_hikvision_cloud_push | 1797851427000 |
| Check-in | 0122_staff_shift_decisions | 1797851427001 |
| Company bonuses | 0123_boss_bonus_month_close | 1797851428000 |
| Payroll | 0124_payroll_refresh_recompute | 1797851429000 |

## Production installation and rollback

Use the authorized transactional Drizzle runner and confirm a current recoverable database backup before applying migrations. If releasing this stage separately, verify the applied journal ends at 0122. Confirm the installed 0123 SQL hash against the release manifest and verify that the authorized Company Report reads only a complete group. Inspect the live functions without closing a real month.

The Cloud Backups view showed an automatic snapshot from 22 December 2026 at 06:24:26 UTC. This is evidence of an existing snapshot, not a verified fresh restore point for this deployment. The operator must confirm the release-time point before applying.

The pre-release backup is the restore point if release verification fails before production closes resume. If a real period has already been closed under the new policy, preserve that snapshot and its audit history. A rollback must not erase later approvals or payments. Handle that case through Finance and the database operator before restoring or applying a corrective migration.

## Close behavior

The existing `fin_close_month_report` authorization and snapshot write are the only path. From December 2026 a site's first close uses full-period Table plus cash desk Slot less canonical actual Total Expenses for Managers. The Office basis additionally includes signed Card Balance from the same closed-day snapshot. Both bases are stored independently, and Bar and Other Income stay in the existing accounting report. The separate Unplanned register is not separately deducted, including expense/wallet aliases. Prior legacy snapshots stay on their original policy even if explicitly reopened. `fin_month_finance` reads the saved manager amount and retains audited overrides, including zero.

A company amount is written once per completed revision of the four active branch closes. If a branch reopens, the old revision stays in history and is no longer shown as the current freeze. The Company Report only returns an active group amount when its authorized selection includes all four branches. The migration adds no payment, collection, real close, historical update or backfill.

The isolated test loads the actual pre-change Finance functions, applies the checked-in journal from synthetic baseline 0122, tests replay and verifies restore from an isolated pre-upgrade backup.

## Rehearsal

The tested runtime was Drizzle ORM 0.45.4 with PGlite 0.3.14 in a disposable database. The test expects both packages to be resolvable from the checkout. Run in this stage checkout:

```sh
node tests/sql/boss_bonus_close/run.mjs
```

The journal check is read-only with respect to Payroll. The synthetic rollback exercise injects a failure after the bonus DDL, verifies the transaction restores the legacy function definitions and ledger, and separately opens the pre-upgrade backup to verify its definitions and snapshots.
