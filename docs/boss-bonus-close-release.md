# Company Report bonus close release

## Migration order

| Order | Journal tag | Journal timestamp |
|---|---|---:|
| Current production baseline | `0120_graphics_slots_final_cashdesk` | `1797723847975` |
| Company bonuses | `0121_boss_bonus_month_close` | `1797851428000` |
| Payroll, in its own subsequent release | `0122_payroll_refresh_recompute` | `1797851429000` |

Payroll PR #80 is still a draft. Rebase it onto the released bonus commit before applying it. Rename `0121_payroll_refresh_recompute.sql` to `0122_payroll_refresh_recompute.sql`, change its journal index/tag and the path in `tests/sql/payroll_review/refresh-legacy-nssf.mjs`, and keep its timestamp and SQL unchanged. The Payroll SQL SHA-256 remains `783f1ac014f9992b65eab19020f7066eaf7255d9690483e094ac07b2b4b7f776`. The bonus release contains no Payroll migration.

## Production installation and rollback

Use the existing Lovable Cloud Drizzle migrator from this exact release. First verify that the maximum applied journal timestamp/hash are `1797723847975` and `6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d`. Verify a current recoverable database backup or point-in-time restore with the Cloud operator before applying. Do not use the SQL query connector to install tracked DDL. Verify index 121's SQL hash `05c9c022c9cff7e2210ba33eba8a2d70082967c962b0fe156bb3f507f63ca88f` in the installed ledger and confirm the authorized Company Report reads only a complete group after release. Check the live functions without closing a real month.

The Cloud Backups view showed an automatic snapshot from 22 December 2026 at 06:24:26 UTC. This is evidence of an existing snapshot, not a verified fresh restore point for this deployment. The operator must confirm the release-time point before applying.

The pre-release backup is the restore point if release verification fails before production closes resume. If a real period has already been closed under the new policy, preserve that snapshot and its audit history. A rollback must not erase later approvals or payments. Handle that case through Finance and the database operator before restoring or applying a corrective migration.

## Close behavior

The existing `fin_close_month_report` authorization and snapshot write are the only path. From December 2026 a site's first close uses full-period Table plus cash desk Slot less canonical actual Total Expenses for Managers. The Office basis additionally includes signed Card Balance from the same closed-day snapshot. Both bases are stored independently, and Bar and Other Income stay in the existing accounting report. The separate Unplanned register is not separately deducted, including expense/wallet aliases. Prior legacy snapshots stay on their original policy even if explicitly reopened. `fin_month_finance` reads the saved manager amount and retains audited overrides, including zero.

A company amount is written once per completed revision of the four active branch closes. If a branch reopens, the old revision stays in history and is no longer shown as the current freeze. The Company Report only returns an active group amount when its authorized selection includes all four branches. The migration adds no payment, collection, real close, historical update or backfill.

The isolated test loads the actual pre-change Finance functions, applies the checked-in journal from synthetic baseline 0120, tests replay and verifies restore from an isolated pre-upgrade backup. It also checks the future Payroll journal ordering without executing its SQL when `PAYROLL_REVIEW_REF` identifies the locally fetched PR head.

## Rehearsal

The tested runtime was Drizzle ORM 0.45.4 with PGlite 0.3.14 in a disposable database. The test expects both packages to be resolvable from the checkout. With the Payroll draft fetched locally, run:

```sh
PAYROLL_REVIEW_REF=2fe5992f7c86b7c12cfe5b7526c5d9be4d3284ca node tests/sql/boss_bonus_close/run.mjs
```

The journal check is read-only with respect to Payroll. The synthetic rollback exercise injects a failure after the bonus DDL, verifies the transaction restores the legacy function definitions and ledger, and separately opens the pre-upgrade backup to verify its definitions and snapshots.
