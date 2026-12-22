# CMS release capture and pre-use recovery

The four application migrations use the project's existing Lovable managed Drizzle runner. The single comment-only provider marker triggers the staged files. The provider owns the marker timestamp and all ledger writes. Each stage verifies the previous applied file's SHA-256, and the captured catalog shape, without a fixed timestamp. The capture, stage attestations and seal explicitly require one PostgreSQL transaction. A partial or drifting application fails closed.

| Stage | Objects |
|---|---|
| 0121 | Adds three private Hikvision tables with RLS, an index, and the scoped push RPC. Captures four existing routine definitions and row-revision fingerprints in a new owner-only schema. |
| 0122 | Adds one private Check-in decisions table with its indexes, identity and append-only trigger, and three scoped routines. |
| 0123 | Adds the private Office bonus table and three private routines. Updates the existing Finance close, reopen and Company Report routines. |
| 0124 | Updates compute_payroll_entry in place, verifies unchanged Finance and Payroll rows and empty new tables, and seals the captured recovery metadata. |

The recovery schema contains definitions, ACL/owner metadata and a digest of PostgreSQL tuple revisions for the two guard tables. No business values, employee identifiers, authentication data or credentials are copied. Captured legacy definitions were checked against the live fingerprints before the release.

Run node tests/sql/cms-release-train.mjs to rehearse the exact four-file apply, a provider marker with independent times, and rollback. The isolated application rejects wrong hashes and altered RLS before later stages and replays with no changes. The component fixtures exercise the same application SQL against domain-specific catalogs. The joint test covers all recovery and dependency statements.

The released database uses the canonical Drizzle ledger. reverse-before-use.sql is only a candidate for a separately reviewed tracked corrective migration. It restores the four saved definitions in place, then removes the unused release objects in reverse dependency order. It refuses if the tail, new objects, existing Finance or Payroll row revisions or permissions have changed. It never edits past applied rows of either migration ledger. Supply the observed comment-only marker's hash through cms.release_marker_sha256 if it was appended by Lovable. The normal marker verification must already have established that it had no SQL effects. If real activity occurs, retain the records and use a forward correction. Keep app rollback and Edge deployment rollback separate from database recovery.
