# Shared CCTV inbox · Arusha release review

Draft change based on 0091/0092. No site is enabled by this migration. Do not merge or apply the SQL as a way of previewing it.

## What changes

* New report keeps the standing list. The name describes duty in the original record. It never authorizes a user, chooses a recipient or rewrites the rota. Each subject gets a single task visible immediately to eligible local managers. An open browser polls every 30 seconds. A successful action records the authenticated reviewer under a row lock and version check.
* Use the incident's stored business_date. The deployed business_date_of convention keeps exactly 07:00:00 EAT on the previous day and advances at 07:00:01. Carry-over stays visible. HR has no queue deadline. A suspension follow-up is released at the recorded end without transferring the case or its private records. The case procedure and payroll are unchanged.
## Storage scope and release gates

The shared HR Inbox shows only unlinked December 2026 sources from Arusha, using the stored business date. Report IDs are filtered again in the client query under incident RLS. This view is read only. Original journals, linked matters, reports outside December and normal live submission remain separate.

1. Check the target and migration journal, exact SQL revision, transaction support, pre-existing policies, pending migrations and current feature flags. Confirm a recent tested recovery point for the shared database with the responsible owner. A local node export does not satisfy this check. Keep all media in place.
2. Prepare 0093 through the tracked migration runner only. Do not change site configuration or publish the frontend here. Check both original policies against the baseline, zero new policies, zero binding rows, no attachment trigger and no active cutover. Verify the private switch is inaccessible to app roles. The migration still changes the report schema and RPCs. Verify existing workflows while the queue is off.
3. Verify the release operator can manage policies as owner of storage.objects and manage the journal trigger. Use an approved isolated Auth and Storage service with synthetic roles before production activation. Check actual uploads, previews, downloads, old signed links, private HR files and other sites. Confirm no pending uploads span cutover. The existing INSERT rules require a site folder for ordinary uploaders. Never bypass the uploader policy.
4. Review current December references by full key and object UUID against incident, business date and casino. No archive backfill. No previous versions or unlinked objects become bindings. Recheck existing role permissions and unresolved keys. Identified current objects outside December and other locations keep prior access. The enabled restrictive policy can deny unresolved keys in the shared bucket. Stop activation if any legitimate preview would be lost. Never infer location from a date, uploader, file name or shared host.
5. Only the privileged database operator may call the private invoker function in a separate transaction. Confirm the same operator can undo it. Test with ROLLBACK first. The idempotent enable installs two policies, an incident trigger and current December pins, leaving shared routing off. Check the source, case, file, task and policy fingerprints and authorized access before committing. Abort on drift.

```sql
BEGIN;
SELECT people_private.set_aru_photo_guard((SELECT id FROM public.casinos WHERE code='ARU'),true);
-- Inspect the new policies, trigger, bindings, role decisions and queue state here.
ROLLBACK;
```

6. Following a successful dry run and release approval, repeat with a reviewed commit. Recheck readback under authorized sessions and verify the other locations. Use the compatible client with VITE_CCTV_REPORT_INBOX enabled only after those checks. Configure only the verified Arusha rule with shared_city=true, manager_window=NULL, hr_window=NULL, require_suspension_file=true and enabled=true, retaining the catalog. Confirm the original CCTV journal and HR review at /incidents and /people/cases?view=inbox. No synthetic writes to production.

## Stop or roll back

For a queue-only issue, disable the shared Arusha rule. Keep the protected photos and all history. Never change the mode of live tasks. For an approved policy rollback, the same operator can restore the prior, potentially broader Storage rules in one transaction. This also disables shared delivery in Arusha. Reconcile outstanding tasks with HR. A security incident requires containment before restoring broader access. Signed URLs already issued can remain usable until expiry.

```sql
BEGIN;
SELECT people_private.set_aru_photo_guard((SELECT id FROM public.casinos WHERE code='ARU'),false);
-- Check prior policy fingerprints, no ARU trigger, disabled queue and unchanged records.
COMMIT;
```

Rollback preserves bindings for the reviewed objects and keeps all cases and media. Neither operation calls a generation service. Ensure an authorized owner session is available for both operations. Never widen a user's privileges to enable the switch.

## Local verification

Run node node_modules/vite/bin/vite.js build --config tests/report-inbox/vite.ts then node tests/report-inbox/run.cjs with PG_BIN set to a trusted local PostgreSQL bin directory and CHROME_PATH pointing at Chrome. The runner initializes a fresh loopback database, applies 0091 and 0093 twice, uses synthetic identities and intercepts browser requests locally. Run only in a disposable environment. The UI uses production components with synthetic sessions. The test adapter reads archive pages and image bytes under the PostgreSQL authenticated role with the synthetic user ID. It exercises the original storage SELECT rules loaded from repository migrations, with role and folder helpers for the reduced schema. The new queue and case operations call the database functions. The test uses generated images only. It does not run the deployed Supabase HTTP Storage proxy, Auth login, existing signed links, production role mappings or a live CMS.

## Arusha-only regression checks

* Compare the same fourteen synthetic principals across three foreign object paths before and after two migration passes. Check the previous allow and deny results, including another site's HR folder and manager viewer.
* Confirm valid ARU photos for surveillance, HR, manager, shift manager and authorized Pit. Reject Pit without report access, a foreign manager and Reception. Exercise the today-only cutoff, unreadable source row, missing binding, cross-casino collision and conflicting UUID folder. Exercise the legacy modal in isolation for role probes and in the actual HR historical page. Check new photos via /incidents.
* Run the two-manager race, business-day handover and five actions. Verify direct signed-reply access separately from photos. Compare case, task, report-event and evidence counts plus source and file checksums before and after the historical read and reload. An authorized document download can create an audit entry.

* Finance: verify the existing can_finance capability, full incident history, local scope, incident row visibility and prior Storage policy together. The restrictive guard permits that combination. The new permissive policy never grants access from finance capability alone. Test missing capability, missing module access, missing Storage grant, hidden incident, another casino and private HR file denial.

* The release test compares Storage policy signatures and visibility before prepare and after rollback. It checks both month boundaries, rejects a non-owner in both directions, blocks early queue activation and verifies that audit-only paths remain unbound. The synthetic HR browser fixture contains 19 December rows and 273 earlier rows.

Reviewed migration for phase A only, with LF endings. Git blob `10b16557512ba5b450f7b3f99ffc87798b50b053`, SHA-256 `69fcc1c0e93744f96a38992296f50fbe1deabea4b05d7e38abb8b2409ebd13ee`.
