# Arusha CCTV reports and private photos

## Scope

The switch is prospective. Only new structured Arusha reports enter the shared queue after activation. There is no backfill, archive classification, object move, URL rewrite or change to a Storage policy. Other casinos retain their existing workflow. Keep the legacy uploader and viewer for those sites.

CCTV chooses a name in New report. The selection is descriptive. The shared Manager Inbox shows each participant immediately without a Rota lookup. An open task stays visible across the business day. Follow the stored business_date and the CMS clock in Africa/Dar_es_Salaam. The last second of the old day is 07:00:00 EAT and the new day starts at 07:00:01. The five management choices record a proposed route and reasons. HR has no fixed deadline. A proposal alone issues no sanction and creates no disciplinary case.

The existing 0091 submit RPC stores one private JPEG with the report and casino in the same transaction. A corrupt selection requires replacement or explicit removal. A lost response can be retried with the same request ID. The photo RPC checks the existing report permissions, site, incident scope and task, then audits each successful read. The browser discards the preview on close. No permanent or signed object URL is issued. Signed HR documents retain separate case checks.

## Deployment gates

1. Confirm the current project, a recent usable recovery point, current app revision, migration journal through 0092, disabled report rules and no existing Arusha routed tasks. Compare live incident SELECT predicates and module grants to the checked scope. Recheck before activation if rules changed. Use only an approved runner with recorded migrations and transactional execution.
2. Install only drizzle/migrations/0093_city_report_inbox.sql, Git blob d3ebbce843793f3a76ae0597e73286d928c12af0, SHA-256 (LF) 429e896a9b9e9255f3edc7d39cf039b38e42c850b4e5cba85763f175545509a0. Discard prior installation instructions. This updates shared RPCs and adds guards with the new city mode off. It does not enable a site. Verify the journal, function definitions, trigger, privileges, existing policies, unchanged task and evidence counts and all flags before continuing.
3. Stage the matching UI with the existing module and site gates. Arusha queries the board for the active site without a global build override. Keep the override unset so other sites retain their prior configuration. Check fresh and already-open forms, report popups and reverse access tests with approved Auth test sessions and synthetic data in an isolated deployment. No production test writes. Refresh old clients before activation. An old binary can still attempt a legacy upload under its original grants. The trigger rejects attaching that URL to a shared report but cannot prevent an orphan upload by an obsolete client. Do not cut over while these clients remain active.
4. After readback and role QA, enable only the verified ARU report rule. Use shared_city=true, enabled=true, both windows NULL, require_suspension_file=true and retain the approved catalog. Confirm company and site scope, no other changed rules, a normal CCTV entry point and both inboxes. Confirm allowed reads and denials without producing real employee actions.
5. To stop, transactionally set enabled=false only on the ARU shared rule through the authorized administration path, confirm the switch, then restore the prior UI build. Queue and private reads stop. Keep all evidence, reports, events, links and tasks. Do not drop the schema, delete objects or change legacy ACLs. Re-enable only after verification.

## Reproduction

Use a disposable local installation with PostgreSQL binaries in PG_BIN and Chrome in CHROME_PATH. Run from the checkout.

    node node_modules/vite/bin/vite.js build --config tests/report-inbox/vite.ts
    node tests/report-inbox/run.cjs
    node node_modules/vitest/vitest.mjs run src/components/people/cctv-model.test.ts src/components/people/cctv-workspace.test.tsx src/components/people/incident-routing.test.ts src/pages/Incidents.preview.test.tsx

The browser lab renders the CMS components at /incidents and /people/cases?view=inbox against local PostgreSQL with synthetic roles and a loopback RPC adapter. It cannot verify hosted Auth sessions, actual object storage or production publication.
