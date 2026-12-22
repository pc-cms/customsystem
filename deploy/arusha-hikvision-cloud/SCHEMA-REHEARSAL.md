# Hikvision isolated installation rehearsal

## Minimum change

The migration adds three private tables and the public cms_hikvision_push(text,text,jsonb) RPC. It provisions no routes, sources or keys, changes no existing writer and records no attendance. The checked-in migration SHA-256 is b55c3d8a050384f2096292535d7f08ee9d69b6036f90ef31e9b5359ceb23f037.

The Edge Function and Worker default to locked or probe operation. For an auth-only check, the synthetic binding can authenticate while accept_events remains false. A direct attempt to invoke the RPC with an event also requires the route write gate enabled.

[Device authentication runbook](DEVICE-AUTH.md).

## Separate journal order

The production baseline was verified at `0120_graphics_slots_final_cashdesk` with `created_at=1797723847975` and hash `6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d`. The standalone Hikvision PR registers the next slot. The candidate SQL contains no schema changes from the remaining PRs.

| Release order | Migration | Timestamp |
|---|---|---:|
| 121 | `0121_aru_hikvision_cloud_push` in PR #100 | `1797851427000` |
| 122, separate Check-in release | `0122_staff_shift_decisions` for PR #99 | `1797851427001` |
| 123 and 124, separate releases | Finance close, then Payroll | Assign after checking the applied 0122 ledger. Both timestamps must be strictly greater than their predecessors. |

PR #99 reserves 0122 separately. Its owner should append the Check-in entry after the 0121 Hikvision entry when rebasing on the installed release. Finance and Payroll follow separately once the applied Check-in entry is verified.

Drizzle uses the highest applied timestamp. Do not apply a later migration while earlier journal entries are still pending. If the production ledger moves before release, recompute the order and rerun the rehearsal against the new baseline.

## Recovery and exact installation gate

Use the existing managed Cloud Drizzle marker with all four reviewed migrations in one transaction. See the [joint release runbook](../../docs/cms-one-build-runbook.md). Validate the locked Edge Function with an empty POST. Live terminal enrollment is a separate operation and must retain IBM until reconciliation is complete.

## Run in isolation

```sh
node deploy/arusha-hikvision-cloud/receiver.test.mjs
deno test --allow-net=127.0.0.1 --allow-read --allow-write --allow-run=openssl \
  deploy/arusha-hikvision-cloud/auth-transport.test.ts
```

The database rehearsal seeds the released ledger through 0120, applies the actual tracked SQL, verifies no-op replay and restores an isolated backup. An injected failure rolls back the entire migration. The fixture covers the read-only authentication gate, four independent site bindings, cross-tenant denial, key rotation, revocation, IBM/push identity, serial retries and atomic attendance rollback if the receipt fails. The TLS rehearsal uses a temporary certificate and credentials on loopback and verifies 401/204 with zero writes. The tests use no production database.
