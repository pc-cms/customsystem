# Custom CMS Lovable marker release

## Before the single Build

- Confirm the Custom CMS project 8c2793b0-47f6-42e5-a6f9-47d14f914eaf and managed PostgreSQL project rpehngjvwcnipvkouluu. Preserve the existing GitHub connection on release/arusha-hr-1.3.818. The published rollback build is PR #101, f5b1948f6618b1f83ca383e05727974c735d1f4a, version 1.3.831.
- Confirm the live Drizzle tip is 0120 and the functions still match the preflight below. The scoped recovery is embedded in the four staged migrations. Fail on baseline drift, any other pending migration, unsupported transaction mechanics or an existing protected approval.
- Verify that the authorized release branch has fast-forwarded to the exact final reviewed source. Supply that immutable commit and the four checked SHA-256 values to the Build.
- The confirmed native method is the project's historical marker workflow. The unchanged 0116 file was installed by the managed runner through comment-only 0117 in commit 6d09d993043253c6ecad550fada6fb485d850e0d. Both live Drizzle hashes match the committed file bytes. Both journals remain platform-owned. Sync supplies staged source. A single managed call applies the pending files plus its inert marker.
- One approved Build message. Save and follow its message and thread IDs. If the result is uncertain, read the existing turn and the actual destination before taking any further action. Do not submit a second Build or use a direct SQL write.

## Scope for the Build

Target this Custom CMS project, at the supplied commit. Preflight reads must confirm the actual last applied Drizzle hash:

| Baseline | Expected value |
|---|---|
| 0120_graphics_slots_final_cashdesk SHA-256 | 6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d |
| public.fin_close_month_report(uuid,integer,integer,text) definition MD5 | 765fe62551679b37f644e0122ad94f7a |
| public.fin_reopen_month_report(uuid,integer,integer,text) definition MD5 | 29b5c5643a73ea5196754a110097cf53 |
| public.boss_monthly_report(uuid[],integer,integer) definition MD5 | e879d87e249fffbf00dec5575fb53499 |
| public.compute_payroll_entry() definition MD5 | dc551ef8ed101f70539313d822cd5336 |
| public.payroll_refresh_period(uuid) definition MD5 | 2d73dde6ae298fbabd614d33f5808b24 |

The recovery schema, push RPC, shift decision RPCs and Office snapshot table must be absent. Confirm exactly four pending files listed in the supplied manifest. Use the standard managed Lovable Drizzle migration tool once with a comment-only marker named apply_pending_cms_0121_0124. Use the SQL comment -- apply pending reviewed CMS 0121 through 0124. The files enforce one shared transaction. Verify the applied four file hashes in order and one inert marker, using the actual recorded marker time. Never insert, update or delete a ledger row manually. If any check fails, stop and report whether anything committed.

Check the private schema has a sealed capture, four routine definitions, four stage attestations, and no reversed timestamp. Verify all new work tables are empty, the legacy IBM writer remains unchanged, and the Finance/Payroll endpoints were never invoked. Use metadata and counts only. No closing or reopening, Payroll Refresh, payment, historical update, backup data export, or manual restoration.

Only after the database readback, deploy hikvision-events from the frozen source, including supabase/functions/_shared/hikvision-envelope.mjs. Keep verify_jwt=false per the committed config. Keep the function disabled with HIKVISION_PUSH_MODE unset, no keys, no real or synthetic event writes, and the public Arusha route in probe mode. Leave Cloudflare, the terminal, IBM and other Edge Functions untouched. Verify the direct and public empty POST responses are 503 and report the actual deployed function ID or source digest. If deployment is unavailable or fails, stop and read back the database. The single authorized Build is never retried. Report any platform approval verbatim and pause for it.

Leave UI publication to the operator, who will verify the four managed journal entries and the disabled endpoint before using the normal Publish / Update. The old 1.3.831 public build remains available until then. Native terminal attendance/minimization and device Basic/TLS are a separate activation gate. Keep IBM collecting.

Report the exact source, all recorded ledger timestamps and hashes, marker contents, recovery seal, deployed-function evidence, remaining work and actual usage when visible.
