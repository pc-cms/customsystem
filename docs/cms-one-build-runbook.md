# Custom CMS single Build handoff

The frozen app release is Git commit 5bde86d9582c9367f8e8cdcaaef48dc411a1161a, tree 5905e13cf19acbac1403e77b01ebdef91c813ad7, on release-candidate/cms-0124-native. This runbook is a documentation branch. Sync the frozen app commit only when the release gate below passes.

## Before sending

1. Verify that Lovable project 8c2793b0-47f6-42e5-a6f9-47d14f914eaf owns the CMS database rpehngjvwcnipvkouluu. Confirm that the publish target still starts from the public #101 build at f5b1948f6618b1f83ca383e05727974c735d1f4a. Leave the existing frontend available while verifying the backend.
2. At the 10:30 EAT check, confirm a fresh, provider-managed, restorable backup for this database. Record the UTC timestamp, the backup reference if available, its availability in Backups and the operator's accepted recovery point. At the last check, the newest entry was 2026-12-22 06:24:26 UTC. The panel showed Restore controls and no Create backup control. Use the next confirmed recovery point. A data export, existing older backup or untested restore claim does not meet the release gate. Do not restore or export PROD to test the gate.
3. Confirm the latest applied ledger remains 0120 at 1797723847975 with the hash in the prompt, the five released function fingerprints match and the new schema is absent. If the ledger differs, stop and reconcile the actually applied steps and hashes. Keep the Hikvision public route in probe mode and the IBM collector running.
4. Use an authorized no-cost runner if available. It must preserve the tracked journal and deploy the exact standalone Edge Function to this project. If no such route exists, the prior approval covers one Lovable Build in this project after the external recovery and ledger checks. Confirm the supported Lovable workflow can target this project and can use the checked-in transactional migration files without rewriting them or assigning a different clock value. Use only the frozen source. Do not put the database URL, terminal creds or keys in the chat. Preserve the synced branch binding.
5. Record the backup evidence from step 2 and Lovable's synced SHA with the release record. Resolve any existing pending project approval before starting a new turn. Use the prompt below in one Build message. Capture the message ID and thread ID and monitor that turn. If it times out, resolve its outcome by reading the same turn or checking the project message list. Do not send again. Follow provider approval events through the authorized flow. A rejection or partial release ends the single attempt and requires a fresh ledger/Edge readback before any later decision.

The 04:05 EAT terminal-format check is a separate local preflight for live traffic. A disabled backend can ship after the release gate while the terminal check is pending. Only allow a real terminal after confirming its attendance notification has the supported metadata part without filenames or extra attachments, no photo or biometric content, accepted processing terms, device-scoped Basic over trusted TLS, safe routing and test-only credential verification. Keep IBM active until the direct feed, deduplication and full EAT-day serial coverage are confirmed.

## Single Build message

Target the existing Custom CMS Lovable project 8c2793b0-47f6-42e5-a6f9-47d14f914eaf and database rpehngjvwcnipvkouluu. This is the single approved Build. Deploy the reviewed code from Git 5bde86d9582c9367f8e8cdcaaef48dc411a1161a (tree 5905e13cf19acbac1403e77b01ebdef91c813ad7). The published recovery frontend is #101 at f5b1948f6618b1f83ca383e05727974c735d1f4a, version 1.3.831. Keep it public until the operator verifies the new backend for 1.3.832. Use the already configured GitHub sync. Keep the checked-in files and migration journal byte-for-byte. Do not make source edits, add corrective migrations or change the branch or source version.

Start with read-only preflight. Verify the operator-confirmed fresh provider backup belongs to this project and record its UTC timestamp, available status and reference if present. If it cannot be confirmed or the supported runner cannot install these exact tracked files and journal timestamps atomically, stop before transactional DDL and deployment. Verify that 0120_graphics_slots_final_cashdesk is the latest applied migration, with timestamp 1797723847975 and SHA-256 6cbfe82960bc18be2dbd816839d1cb2c2b342ac0b61b31a58e6f85df4758d19d. Compare the actual current function-definition MD5 fingerprints to the table below. Confirm the multi-site Hikvision push RPC, Check-in shift decisions and Office snapshot table are absent. If anything differs, stop and report the observed state. Do not use untracked SQL or insert ledger rows by hand.

| Existing production function | Expected definition MD5 |
|---|---|
| public.fin_close_month_report(uuid,integer,integer,text) | 765fe62551679b37f644e0122ad94f7a |
| public.fin_reopen_month_report(uuid,integer,integer,text) | 29b5c5643a73ea5196754a110097cf53 |
| public.boss_monthly_report(uuid[],integer,integer) | e879d87e249fffbf00dec5575fb53499 |
| public.compute_payroll_entry() | dc551ef8ed101f70539313d822cd5336 |
| public.payroll_refresh_period(uuid) | 2d73dde6ae298fbabd614d33f5808b24 |

After preflight, apply precisely these four journal entries with the supported transactional Drizzle runner. There must be no other pending entries in the run. The Check-in migration verifies the exact applied Hikvision predecessor within the same transaction.

| Order | Journal timestamp | SQL SHA-256 |
|---|---:|---|
| 0121_aru_hikvision_cloud_push | 1797851427000 | e4b4270db38aff93c1c42969f8c6650eda63ecfcdfd6fce44feca9141cff6332 |
| 0122_staff_shift_decisions | 1797851427001 | 4d13bb680c7acf75a2a9777f9632ed8935545eecd848489bd98a79f2a900b8a1 |
| 0123_boss_bonus_month_close | 1797851428000 | 05c9c022c9cff7e2210ba33eba8a2d70082967c962b0fe156bb3f507f63ca88f |
| 0124_payroll_refresh_recompute | 1797851429000 | 783f1ac014f9992b65eab19020f7066eaf7255d9690483e094ac07b2b4b7f776 |

Read back the four journal rows and verify their timestamps and hashes. Check the scoped Hikvision RPC and empty route/device credential tables, the new Check-in decision RPCs, Finance close/reopen/report definitions and Payroll trigger definition. Confirm the existing IBM write path is unchanged. Verify through reads only and do not close/reopen a month, perform any real Payroll Refresh, issue a payment, approve or modify records, change historical snapshots or restore the production database.

Deploy only the hikvision-events Edge Function from the frozen source, bundling handler.ts and the new relative dependency supabase/functions/_shared/hikvision-envelope.mjs. Keep verify_jwt=false as checked in, leave HIKVISION_PUSH_MODE unset so every POST is fail-closed, and retain the approved regional pin at eu-central-1. Leave device credentials and site bindings empty, Cloudflare in probe mode and all terminals and IBM untouched. Do not create secrets, change traffic rules or touch other Edge Functions. Verify an empty POST to the direct function and public Arusha API yields an empty 503 with the expected execution region. Do not send a real attendance payload or a synthetic write to PROD. The operator will run the existing frontend Publish / Update only after independent backend verification.

Report the backup timestamp/reference, source commit, applied journal rows, transaction outcome, deployed function ID/version and the disabled probe status. Include any operation that did not run and any unknown outcome. Capture billing/usage if the provider exposes it. If a step fails, stop within this single Build and report whether anything committed. Do not launch another Build, retry a write of unknown outcome, or restore a backup.
