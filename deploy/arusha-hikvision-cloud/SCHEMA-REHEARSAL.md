# Arusha Hikvision isolated installation rehearsal

## Minimum change

`receiver.sql` adds two private tables, their constraints and an index, and the single `public.cms_aru_hikvision_push(text,timestamptz,jsonb)` RPC. It provisions no keys or sources, changes no existing writer and makes no attendance entries. Its SHA-256 is `07341cd79be7e71e3cebd02d4aa3fbf0d20925f7dbfc15bdc6d700ab4572b2f9`.

| Stage | Exact requirements |
|---|---|
| Basic-only synthetic rehearsal | Temporary synthetic `ARU_HIKVISION_HTTP_PASSWORD` plus matching `ARU_HIKVISION_APPROVED_REGION` in the isolated runtime. The existing endpoint guard checks both before parsing. An empty request proves 401 without credentials and 400 with correct Basic. There is no RPC call. Keep the public Worker in probe mode and leave the CMS RPC key, serial, cutoff, and live hardware unset. |
| Schema installed, writer disabled | Exactly the staged `receiver.sql`, applied and recorded by the supported Drizzle runner. No active credential row, no production secret changes, no production attendance test. |
| Scoped credential after release authorization | Use the existing ARU source with its exact terminal serial and cutoff, both validated in the binding transaction. Store the separate random RPC key in Lovable Secrets and only its SHA-256 (of the ASCII hex text) in the private credential table. The terminal keeps a different Basic password. |

[Device authentication runbook](DEVICE-AUTH.md).

## Separate journal order

The production baseline was verified at `0120_graphics_slots_final_cashdesk` with `created_at=1797723847975` and hash `6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d`. Both draft PRs currently claim index 121. The installed ledger has neither. The rehearsal creates the following **temporary** journal entry. The shared journal is untouched.

| Slot if Hikvision is released first | Tag | Timestamp |
|---|---|---:|
| 121 | `0121_aru_hikvision_cloud_push` | `1797851427000` |
| 122, reserved for a separate release | Finance close candidate from PR #93 | `1797851428000` |
| 123, reserved for a separate release | Payroll candidate from PR #80 | `1797851429000` |

Use this ordering only after the release owner reserves the slots and checks the other pending migrations again. The Finance and Payroll owners would rebase their own journal indices and snapshot references after Hikvision lands. Preserve their checked SQL and timestamps. If a different migration reaches production first, recalculate the slot and rerun the rehearsal against that baseline. Drizzle uses the highest applied timestamp. Installing Hikvision at 123 now with a higher timestamp would cause the two pending entries to be skipped when applied later.

## Recovery and exact installation gate

Confirm a current, restorable provider backup for the same CMS project and compare the ledger and source hash before any production change. Use the project operator's authorized transactional Drizzle route for the checked SQL and exact journal timestamp. The Lovable SQL query connector is for read-only verification here. A generic one-off DDL or a launcher that assigns its own unknown journal timestamp is not equivalent. The currently connected Supabase management account does not own this Lovable-managed project.

If no approved no-cost runner can apply only this migration at the reviewed timestamp, the release owner needs to provide that runner or separately approve one scoped Lovable Build attempt limited to the confirmed backup, the approved journal and this SQL. A provider-managed operation that cannot guarantee exact targeting and journaling should stop at preflight. No publication, Finance, Payroll, live event, source provisioning, or second Build belongs to that scope.

In an operational pause, keep the Worker in probe mode and revoke only the new push binding. Retain the original IBM credential and the canonical fact history. Do not restore an earlier production snapshot over real updates. Recovery after a committed deployment follows the operator's approved restore or corrective migration process.

## Run in isolation

```sh
node deploy/arusha-hikvision-cloud/receiver.test.mjs
deno test --allow-net=127.0.0.1 --allow-read --allow-write --allow-run=openssl \
  deploy/arusha-hikvision-cloud/auth-transport.test.ts
```

The database test uses PGlite 0.3.14 and Drizzle 0.45.4. It seeds the released ledger through 0120 in a synthetic fixture, creates a temporary journal containing only Hikvision and tests actual Drizzle application and no-op replay. It restores an isolated backup, rolls back an injected failure after DDL, binds an ephemeral key only to the exact synthetic ARU source and cutoff, verifies IBM dedup in both orders, forces a receipt failure to prove atomic rollback, and revokes only the push key. Neither of the pending migrations is loaded. The TLS check generates an ephemeral certificate and password and listens only on loopback. It sends empty requests and asserts zero persistence calls.
