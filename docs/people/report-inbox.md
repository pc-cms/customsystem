# Report review pilot

This branch is for local and staging review only. It adds no active site, mailbox, policy, sanction, terminal or payroll change. The deployment base must contain the 0076 guards and the management roster tables. Compare the function bodies of cms_cctv_feed and cctv_guard_link with the release target before merging. Rebase and recheck the journal number against any newer migrations.

## Operator checklist

1. Take a restorable snapshot in the target test environment. Apply 0091 through the migration runner in a transaction. Empty report_rules leaves the feature off. Do not run the disposable test fixtures on a CMS database.
2. In staging, verify the existing People and CCTV switches and check actual application role grants with local test accounts. Read-only photo access requires a scoped, active Pit, shift manager, manager, surveillance or executive account with incidents read permission and all-days history. HR requires all-days incident visibility and all-days disciplinary case read/write rights. The existing super admin exception still requires local scope. Narrower ACLs fail closed. No raw object URLs are returned.
3. Match each active management_people manager to the correct authorized local auth user in people_private.report_rota_users by verified IDs. Never match display names. Verify the table and employee night shifts, site CCTV assignment, absence marks and 11:00 EAT cutoff against the site. The assignment is a snapshot at submission. For an ambiguous, missing or inactive owner HR assigns a local replacement in the inbox before linking. Reassignment records a reason and preserves the due time. Post-link changes to the responsible case manager require existing case governance and are not reassigned by this pilot.
4. Supply the site-approved manager_window and hr_window intervals on people_private.report_rules. Require the authority file for suspension tracking unless the site has approved an exception. Separate HR review remains mandatory. Existing disciplinary policy and decision controls remain authoritative. Obtain approval for photo retention, access, size and backup volume before live use.
5. Use a staging build with VITE_CCTV_REPORT_INBOX=true and the existing People build enabled. Verify the application is updated before enabling report_rules for one test site. Do not mix old photo uploaders and the new route. The trigger refuses legacy photo paths on new routed submissions. Earlier reports, journal entries, images and decisions stay on their original paths. Only new structured Staff reports with identified participants are routed. No historical reclassification.
6. Exercise all three roles and denied roles on staging before release. Validate actual private image display, the day-horizon policy, direct URL access, Rota handover, document branding and the signed file workflow. Test a blank inbox as well as pending, reassigned and completed rows. Test on a physical phone and printer. No production activation was requested.

### Operational behavior

- An incident has one task per named participant. The server selects the manager on duty at the incident time using the most recent matching start, including overnight shifts. The selected participant plan end takes precedence, followed by the city CCTV night slot ending at 06:00 EAT, then the operating day ending at 11:00 EAT. Verify these site assumptions before rollout. A late report is immediately visible if its boundary has passed. The deadline runs from that boundary, so it may already be overdue.
- Tasks persist in PostgreSQL at intake. Access is released by the database clock. Open inboxes poll every 30 seconds. No per-report send, background credentials, email or cron dependency. This uses scheduled ends, not a live early checkout signal.
- Make Action records one proposed route, actor, reason and revision. HR opens the canonical case on review. A prior open matter requires explicit HR review under the existing case rules. No automatic grouping. An HR reviewer must not claim another case as unrelated to bypass a hold. Refer a suspected duplicate to the controller instead. A recorded referral on the linked matter blocks subsequent action.
- Suspension records an authorized period and evidence only. The assigned manager receives Next Action at the recorded end. This is a new revision of the task on the same report and case. The previous route and dates remain in History. Access control, pay and employment status are unchanged.
- Existing case functions own document revisions, service and refusal, signed replies, hearings, decisions, warnings, closure and external holds. A routing choice is never proof, issuance, service or an employment decision. Missing replies are not admissions.
- The new photo is a JPEG derivative produced by the CMS compressor, limited to 1.5 MB, private to the source and accessed by an audited RPC. Retain the forensic original under the approved evidence procedure. No footage or real records in the test set.

### Matrix provenance

The selected working archive Plixor_Arusha_All_Working_Files.zip contains 03_Incident_Matrix.xlsx, SHA-256 f81adc671d10f638d0f9528ef34b6960ffa2f4e6640ac74a1a02360feecbbfb0. The Matrix sheet has 30 distinct IDs dated 14 December. Topics and Evidence each have 42 rows after headings. Intake has 25. None establishes the approved 48-code edition. No original archive or case records were imported.

The previous workspace in PR #22 (e42510c) stores the stable staff or Pit plan_key. The test reads back the same key on an overnight submission. PR #24 (99d1272) preserves the historical cutoff 2026-12-15T19:24:19.165553Z and its independent ACL check. The new route adds no historical copy. The report ID remains the original public.incidents ID. One selected person has one task and, after HR review, one case. A repeat release or Next Action does not append another incident.

**Owner decision needed before release.** The legacy queue has No violation and Coaching. Neither is among the five approved Manager Inbox actions. A neutral observation must remain open for clarification unless the owner authorizes a no-action closure. Never select a warning merely to empty the inbox. No such closure was added.

Once the exact approved edition is provided, a migration operator can call people_private.register_report_matrix(version, source, rows_json) with a reviewed nonempty JSON array of code, label and explanation strings, confirm a count and checksum against the signed edition, then set report_rules.catalog to that version. Reusing a version or duplicate code fails. Never update an old edition in place. The browser cannot import a catalog. The report stores the selected edition and code. No code triggers sanctions.

### Rollback

Stop new intake during the switch. Capture open report IDs and versions for authorized handover. Set enabled=false only on the affected report_rules row. Disable the build flag and return to the reviewed previous bundle if required. Preserve the migration, inbox tasks, private evidence, audit history and links. Linked matters remain in Cases. Unfinished routed tasks cannot be processed through the old queue. Re-enable the scoped flag with the matching build to resume those tasks. Do not drop tables, delete records, reset deadlines or restore an old database over live changes.

## Repeatable lab

From the repository root with dependencies installed, set PG_BIN to a trusted local PostgreSQL bin directory and CHROME_PATH to an installed Chrome executable. The runner initializes a new random, password-protected loopback cluster and stops it on exit. It accepts no live connection string. Synthetic clusters remain in the OS temporary directory.

```sh
node node_modules/vite/bin/vite.js build --config tests/report-inbox/vite.ts
node tests/report-inbox/run.cjs
node node_modules/vitest/vitest.mjs run src/components/hr src/components/people src/pages/hr --maxWorkers=3 --minWorkers=1
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.app.json
```

The Chrome test uses the CMS CctvWorkspace and DisciplinaryCasesPage under /incidents and /people/cases. A test adapter replaces login, the network, the unrelated public journal and the PostgREST transport. Calls use the real migration functions under the authenticated database role with synthetic identities. The ACL fixture models explicit allow and deny. This is not a hosted session or a production permission audit. Evidence is generated under dist-report-lab as manager.png, phone.png, hr.png, hr-phone.png and print.pdf.

The lab used PostgreSQL 19 beta on Windows. It tested migration replay, 199 existing assertions and 52 additional assertions, plus two independent writers on one revision. Browser checks include 1366×768 and 390×844, keyboard expansion, Escape, modal image decoding, one report with five participants, all five manager routes, five separate HR links, case grounds, private upload and suspension follow-up. The actual explanation request was prepared by the SQL fixture and previewed through the document UI. A browser PDF was generated after the audited print request, with delivery still unset. The direct case URL denied Pit access. Requests made using known file IDs denied direct signed document download to Pit, CCTV and the other site. HR with appropriate permissions could retrieve it. Raw photo and document reads were denied. Removing the incidents permission blocked HR photo and inbox access. New photos and signed documents have no public file URL. Hosted PostgREST, legacy storage URLs and real accounts were not exercised. Full signature, hearing, warning and closure paths rely on the existing SQL regression scenarios and were not each manually completed in a browser.

## Draft for staff after activation

**Subject — CCTV Reports and follow-up in CMS**

Team,

**CCTV** — Open CCTV Reports → New report. Enter the event time in EAT, select the people and shift, describe what you observed and attach the photo. Submit once. Keep the Report ID. Delivery happens at the shift or operating-day boundary.

**Managers** — Open CCTV Reports → Manager Inbox. Expand the report and check the evidence. Select one action, add your reasons and click Make Action. For a neutral observation, leave it open and ask HR for guidance. Record the actual conversation time for a verbal warning. Check Next Action after an approved suspension period.

**HR** — Open Cases → CCTV inbox → HR Inbox. Check unassigned and overdue reports first. Verify the facts and existing matters before opening a case. Use Documents to print and Attachments for signed copies. Record actual delivery or refusal separately. For hearings, record the notice, hearing record and outcome. Respect any CMA or court hold.

A report or a missing response does not establish guilt. Never use the inbox to change pay or access. Keep evidence in CMS.

Thank you.
