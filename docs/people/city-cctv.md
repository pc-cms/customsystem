# Shared CCTV inbox · Arusha release review

Draft change based on 0091/0092. No site is enabled by this migration. Do not merge or apply the SQL as a way of previewing it.

## What changes

* New report keeps the standing list. The name describes duty in the original record. It never authorizes a user, chooses a recipient or rewrites the rota. Each subject gets a single task visible immediately to eligible local managers. An open browser polls every 30 seconds. A successful action records the authenticated reviewer under a row lock and version check.
* Use the incident's stored business_date. The deployed business_date_of convention keeps exactly 07:00:00 EAT on the previous day and advances at 07:00:01. Carry-over stays visible. HR has no queue deadline. A suspension follow-up is released at the recorded end without transferring the case or its private records. The case procedure and payroll are unchanged.
* HR Inbox → Review past reports preserves the original journal and also reads later unstructured Arusha entries without a report, case or task. It merges by source ID after normal row checks. Supplemental rows display the original outcome and have no link action. No backfill, copying or reopening. Use the all-links filter to include linked records.
* Arusha legacy images use authenticated Storage downloads. Other locations retain the existing signed image component. Previously issued signed links can outlive a policy change.
* Both original SELECT policies stay in place. The new ARU grant requires a unique incident with an explicit ARU casino ID, a local authorized principal and a readable report under caller RLS. The restrictive guard passes through objects identified as another casino without granting access. A matching non-ARU UUID folder can retain the previous policy while awaiting a journal save. Dates alone never grant access. Conflicting, ambiguous and unbound paths fail closed. Nothing rewrites files.
* The guard is installed on the shared bucket and is independent of the queue switch. A deployment must stop if a legitimate object at another casino is unresolved. Verify all paths and the upload-before-save flow first. The city mode trigger rejects configuration for a non-ARU casino.

## Before release

1. Check the target revision, 0091 functions, migration slot, journal and deployment transaction support. Save the prior build and verified restore point, Storage policies and site settings. Snapshot aggregate counts and source identifiers privately. No raw media in logs.
2. Verify private bucket, anonymous denial, object names including any encoded paths, missing/ambiguous references, actual RLS and role permissions across sites on an approved staging copy. Test allowed, denied, other casino, restricted-day, direct attachment access and staff switch. Wait for pre-existing signed URLs to expire before certifying isolation. Stop on regressions.
3. Verify the original business day function and trigger, zero pre-existing routed tasks for the target, active CCTV and disciplinary gates, manager and independent HR write rights, and the approved catalog if configured. Never seed lab codes. The old manager resolver is independent of city mode.
4. After approval, install 0093 transactionally with routing disabled. Verify privileges, prior HR archive plus supplements, counts and photo ACL. Deploy a compatible frontend with VITE_CCTV_REPORT_INBOX=true and existing people UI gates. Confirm both old and new frontend paths before activation. Only for the verified ARU casino ID set report_rules shared_city=true, manager_window=NULL, hr_window=NULL, require_suspension_file=true, enabled=true, preserving catalog. Do not change any other site.
5. Read back the site configuration. Smoke /incidents and /people/cases?view=inbox with authorized sessions, using isolated subjects for any writes. Check manager handover, HR, proof and private documents. Reconcile unchanged history, other sites and prior workflows. No actual employee actions as tests.

## Stop or roll back

Set only the affected report_rules.enabled to false, invalidate clients and confirm new routing has stopped. Retain tasks, cases, events and attachments. Coordinate outstanding work with HR before restoring a prior compatible build. Never set shared_city=false on active city tasks. Do not restore broad photo access. If storage checks fail, keep the bucket private and fail closed while correcting the specific policy. The routing switch does not reverse storage or archive code.

## Local verification

Run node node_modules/vite/bin/vite.js build --config tests/report-inbox/vite.ts then node tests/report-inbox/run.cjs with PG_BIN set to a trusted local PostgreSQL bin directory and CHROME_PATH pointing at Chrome. The runner initializes a fresh loopback database, applies 0091 and 0093 twice, uses synthetic identities and intercepts browser requests locally. Run only in a disposable environment. The UI uses production components with synthetic sessions. The test adapter reads archive pages and image bytes under the PostgreSQL authenticated role with the synthetic user ID. It exercises the original storage SELECT rules loaded from repository migrations, with role and folder helpers for the reduced schema. The new queue and case operations call the database functions. The test uses generated images only. It does not run the deployed Supabase HTTP Storage proxy, Auth login, existing signed links, production role mappings or a live CMS.

## Arusha-only regression checks

* Compare the same nine synthetic principals across three foreign object paths before and after two migration passes. Check the previous allow and deny results, including another site's HR folder and manager viewer.
* Confirm valid ARU photos for surveillance, HR, manager, shift manager and authorized Pit. Reject Pit without report access, a foreign manager and Reception. Exercise the today-only cutoff, unreadable source row, missing binding, cross-casino collision and conflicting UUID folder. Exercise the legacy modal in isolation for role probes and in the actual HR historical page. Check new photos via /incidents.
* Run the two-manager race, business-day handover and five actions. Verify direct signed-reply access separately from photos. Compare case, task, report-event and evidence counts plus source and file checksums before and after the historical read and reload. An authorized document download can create an audit entry.
