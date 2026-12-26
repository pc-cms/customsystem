# HR handover compatibility — isolated TEST passed, deployment on HOLD

Base release 1.3.837. Reproduce with `node tests/sql/hr_staff_shift_flow/run.mjs --compatibility`. The runner uses a temporary in-memory PGlite database and synthetic employee, role and site fixtures.

| Observation (EAT) | Before (2e121c9) | Candidate |
| --- | --- | --- |
| Dec 24, 09:00 arrival without exit | Review | Review, null exit and null duration |
| Dec 25, 09:00–18:00 | Review | Closed, 32,400 seconds |
| Dec 26, 09:00–12:00 | Review | Closed, 10,800 seconds |
| Confirmed hours available for reconciliation | 0 | 12 |
| CCTV at Dec 26, 15:00 | Present | Absent |

The monthly classifier uses the recorded rollover time solely to bound overlap with subsequent shifts. Only a real end can yield a closed duration. CCTV ignores retired presence from the handover onward. Both RPCs retain their original role, site and visibility checks. No change to pay formulas, external screens or shift policy.

The regression calls the real SQL functions including `cms_cctv_options`. It checks presence before and after exits, an overnight interval, authenticated-role access with synthetic claims, cross-site and reception denial. A real delayed Dec 24 exit at 18:00 restores that day's nine hours exactly once, giving 21 hours across all three shifts. Replaying it has no effect.

The new definition guards use the release SQL from 0076 and 0126 reconstructed in isolated TEST. The migration snapshots both functions for before-use rollback. Changed definitions abort the transaction. Recovery after recorded use remains forward-only. No live database was queried or modified.

The seven focused HR suites plus month and CCTV model tests passed (99 tests). A deployed TEST with independent credentials and database has not been verified. Before deployment, confirm target isolation, migration ledger and function definitions. Keep #108 draft. No production release.
