# Hikvision isolated installation rehearsal

## Minimum change

The migration adds three private tables and the public cms_hikvision_push(text,text,jsonb) RPC. It provisions no routes, sources or keys, changes no existing writer and records no attendance. The checked-in migration SHA-256 is e4b4270db38aff93c1c42969f8c6650eda63ecfcdfd6fce44feca9141cff6332.

The Edge Function and Worker default to locked or probe operation. For an auth-only check, the synthetic binding can authenticate while accept_events remains false. A direct attempt to invoke the RPC with an event also requires the route write gate enabled.

[Device authentication runbook](DEVICE-AUTH.md).

## Separate journal order

The production baseline was verified at `0120_graphics_slots_final_cashdesk` with `created_at=1797723847975` and hash `6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d`. The standalone Hikvision PR registers the next slot. The candidate SQL contains no schema changes from the remaining PRs.

| Release order | Migration | Timestamp |
|---|---|---:|
| 121 | `0121_aru_hikvision_cloud_push` in PR #100 | `1797851427000` |
| 122, separate Check-in release | `0122_staff_shift_decisions` for PR #99 | Keep its proposed `1798023600000` if it is still greater than the last applied timestamp |
| 123 and 124, separate releases | Finance close, then Payroll | Assign after checking the applied 0122 ledger. Both timestamps must be strictly greater than their predecessors. |

PR #99 currently proposes `0121_staff_shift_decisions`. Its owner should rebase on the installed Hikvision release, rename the migration and update its index to 122. Keep its release confined to Check-in shift decisions. The previous Finance and Payroll candidate timestamps `1797851428000` and `1797851429000` are below the proposed Check-in timestamp. Their owners must assign new increasing timestamps after the actual Check-in release. This release changes neither branch.

Drizzle uses the highest applied timestamp. Do not apply a later migration while earlier journal entries are still pending. If the production ledger moves before release, recompute the order and rerun the rehearsal against the new baseline.

## Recovery and exact installation gate

Confirm a current, restorable provider backup for the same CMS project and compare the ledger and source hash before any production change. Use the project operator's authorized transactional Drizzle route for the checked SQL and exact journal timestamp. The checked-in Drizzle config expects the authorized `LOVABLE_DB_MIGRATION_URL` in the operator environment. It is not configured in this review environment. The Lovable SQL query connector is for read-only verification here. A generic one-off DDL or a launcher that assigns its own unknown journal timestamp is not equivalent. The currently connected Supabase management account does not own this Lovable-managed project.

If no approved no-cost runner can apply only this migration at the reviewed timestamp, the release owner needs to provide that runner or separately approve one scoped Lovable Build attempt limited to the confirmed backup, the approved journal and this SQL. A provider-managed operation that cannot guarantee exact targeting and journaling should stop at preflight. No publication, Finance, Payroll, live event, source provisioning, or second Build belongs to that scope.

In an operational pause, keep the Worker in probe mode and revoke only the new push binding. Retain the original IBM credential and the canonical fact history. Do not restore an earlier production snapshot over real updates. Recovery after a committed deployment follows the operator's approved restore or corrective migration process.

## Run in isolation

```sh
node deploy/arusha-hikvision-cloud/receiver.test.mjs
deno test --allow-net=127.0.0.1 --allow-read --allow-write --allow-run=openssl \
  deploy/arusha-hikvision-cloud/auth-transport.test.ts
```

The database rehearsal seeds the released ledger through 0120, applies the actual tracked SQL, verifies no-op replay and restores an isolated backup. An injected failure rolls back the entire migration. The fixture covers the read-only authentication gate, four independent site bindings, cross-tenant denial, key rotation, revocation, IBM/push identity, serial retries and atomic attendance rollback if the receipt fails. The TLS rehearsal uses a temporary certificate and credentials on loopback and verifies 401/204 with zero writes. The tests use no production database.
