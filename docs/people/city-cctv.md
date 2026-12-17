# Shared CCTV inbox · Arusha release review

Draft change based on 0091/0092. No site is enabled by this migration. Do not merge or apply the SQL as a way of previewing it.

## What changes

* New report keeps the standing list. The name describes duty in the original record. It never authorizes a user, chooses a recipient or rewrites the rota. Each subject gets a single task visible immediately to eligible local managers. An open browser polls every 30 seconds. A successful action records the authenticated reviewer under a row lock and version check.
* Use the incident's stored business_date. The deployed business_date_of convention keeps exactly 07:00:00 EAT on the previous day and advances at 07:00:01. Carry-over stays visible. HR has no queue deadline. A suspension follow-up is released at the recorded end without transferring the case or its private records. The case procedure and payroll are unchanged.
* HR Inbox → Review past reports preserves the original journal and also reads later unstructured Arusha entries without a report, case or task. It merges by source ID after normal row checks. Supplemental rows display the original outcome and have no link action. No backfill, copying or reopening. Use the all-links filter to include linked records.
* Legacy images use authenticated Storage downloads with object URLs revoked on unmount. Existing signed links may remain valid until expiry. The restrictive storage policy also requires the original report to be readable, one matching source, local scope and existing permitted role/module access. It affects the shared incident-photos bucket even with routing off. The newer report evidence RPC and signed HR document permissions remain separate.

## Before release

1. Check the target revision, 0091 functions, migration slot, journal and deployment transaction support. Save the prior build and verified restore point, Storage policies and site settings. Snapshot aggregate counts and source identifiers privately. No raw media in logs.
2. Verify private bucket, anonymous denial, object names including any encoded paths, missing/ambiguous references, actual RLS and role permissions across sites on an approved staging copy. Test allowed, denied, other casino, restricted-day, direct attachment access and staff switch. Wait for pre-existing signed URLs to expire before certifying isolation. Stop on regressions.
3. Verify the original business day function and trigger, zero pre-existing routed tasks for the target, active CCTV and disciplinary gates, manager and independent HR write rights, and the approved catalog if configured. Never seed lab codes. The old manager resolver is independent of city mode.
4. After approval, install 0093 transactionally with routing disabled. Verify privileges, prior HR archive plus supplements, counts and photo ACL. Deploy a compatible frontend with VITE_CCTV_REPORT_INBOX=true and existing people UI gates. Confirm both old and new frontend paths before activation. Only for the verified ARU casino ID set report_rules shared_city=true, manager_window=NULL, hr_window=NULL, require_suspension_file=true, enabled=true, preserving catalog. Do not change any other site.
5. Read back the site configuration. Smoke /incidents and /people/cases?view=inbox with authorized sessions, using isolated subjects for any writes. Check manager handover, HR, proof and private documents. Reconcile unchanged history, other sites and prior workflows. No actual employee actions as tests.

## Stop or roll back

Set only the affected report_rules.enabled to false, invalidate clients and confirm new routing has stopped. Retain tasks, cases, events and attachments. Coordinate outstanding work with HR before restoring a prior compatible build. Never set shared_city=false on active city tasks. Do not restore broad photo access. If storage checks fail, keep the bucket private and fail closed while correcting the specific policy. The routing switch does not reverse storage or archive code.

## Local verification

Run node node_modules/vite/bin/vite.js build --config tests/report-inbox/vite.ts then node tests/report-inbox/run.cjs with PG_BIN set to a trusted local PostgreSQL bin directory and CHROME_PATH pointing at Chrome. The runner initializes a fresh loopback database, applies 0091 and 0093 twice, uses synthetic identities and intercepts browser requests locally. Run only in a disposable environment. The UI uses production components with test adapters for session, historical pagination and blob transport. SQL tests exercise record and file access separately. The test is not a live Supabase Storage or user-session test.
