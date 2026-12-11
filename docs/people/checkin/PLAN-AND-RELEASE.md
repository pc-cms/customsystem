# Guest-style staff check-in · 1.3.772 candidate

Status: prepared in an isolated export of main a256a5c02b8984f1626ea219875d8188b1870b0c. Not installed or published. No Lovable generation credits used for this work. Shared working tree/index and existing Git connection are preserved.

## Requested flow

- Reception > Staff and the dedicated Staff Check-in page show a guest-style row list: current Staff Master photo, name, department/position, shift colour, IN / TEMP OUT / OUT / EXPECTED, and actual In/Out times. Department, name, status and today's/all-staff filters apply. No tile grid.
- Tap Check-in to open the staff profile (large photo and known details). Confirm directly in manual mode, or choose Use staff card and match the personal card before confirming the explicit action. Card use is OPTIONAL. No mandatory-card policy is introduced in this release.
- Check-out, temporary exit and return are explicit, separate actions. The server stores the confirmation timestamp. Checkout retains original entry and every movement; multiple visits remain in history. Wrong-person/revoked/guest cards cannot confirm the selected employee. Unknown historical times remain unknown.
- Today's rota is a normal table, grouped by department and ordered by planned time/name, with employee, shift code/colour, roster date, planned hours and current staff status (an employee state, not per-shift attendance). Full day is the default; now/next/earlier/missing-hours views are available. Night shifts retain their original date and next-day ending.
- Manager/HR card registration and independently reviewed retrospective corrections remain available. Existing disciplinary, payroll and guest workflows keep their established APIs and permissions.

## Existing data and boundaries

Staff Master supplies identity, department, position and photo reference. The existing SignedImage path signs the private employee-photos object with the operator's normal session. The requested photo bucket's SELECT policy already includes Reception; no storage policy changes are proposed. References are checked against the employee's own folder; stored URL query tokens are stripped; invalid/missing photos use a placeholder and do not block manual check-in. No employee profile, HR document or real photo was read to build/test this release.

The new cms_staff_checkin_desk read-only RPC delegates role/location/flag authorization to the existing cms_staff_board_v2, adds only operational profile fields and today's/open attendance facts, and returns no payroll, tax, NSSF, contact or disciplinary material. It includes ended visits and all relevant sessions rather than the old correction selector's 200-session limit. Existing card lookup stays light; manual/card recording RPCs and append-only facts are reused unchanged.

## Tests

- SQL: 176 assertions, synthetic only, including actual entry/checkout, unchanged original entry, temporary exit/return, retry, unknown times, overnight visits, >200 sessions, role/location/off-flag restrictions, photo identity and token stripping.
- Real Drizzle driver: install/replay/atomic marker failure tested from a 69-row baseline to 71 rows. Four enabled location flags and all 32 private RLS tables are preserved. 10 assertions passed; see drizzle-summary.json and drizzle-results.log.
- TypeScript, zero-warning people lint, all 302 application tests (49 people tests), browser build and production build passed. Compact results are recorded in checks.json and app-summary.json; the full local run remains in ui-results.json. The browser sample uses synthetic portraits and in-memory services with connect-src none; it cannot access production authentication, staff, guests or private storage.
- Browser review confirmed manual entry/exit, retained timestamps, read-only card lookup followed by explicit optional-card confirmation, department filtering, photo profiles and row rota/night shifts. The 390px profile layout was checked and the temporary viewport reset. See browser-review.json.
- Real operator sign-in, the physical RFID reader in this module, physical A4 printing and independent licensed on-prem installations remain onsite checks. No simulated scan is counted as a hardware test.

## Rollout

1. Review the isolated feature branch/PR and confirm main, version and live ledger still match the inspected baseline. Check the normal backup/PITR panel; do not restore production as a test.
2. Install prepared 0068 unchanged through the normal recorded Drizzle/platform path, with ONE no-op 0069 apply marker if required by the platform. Expected live ledger: 69+2=71. Never use raw query_database DDL or fabricate journal rows. The owner approved one additional install-only pass; it completed at 1.5 credits (overall 5.8), with no UI generation or second installer call.
3. Check new RPC signature/search_path/owner-mode/grants, delegated authorization, journal hashes, private table protections and all four existing enabled flags using metadata only. The migration adds a read API and is compatible with the published 1.3.771 UI; it does not alter existing writers or facts.
4. Recheck the generated commit/types, merge the checked PR and publish using the same connected project. Verify 1.3.772 on all four existing casino origins. Keep guest check-in as the Reception default.
5. Have an authorised operator perform the onsite checklist. If a defect appears, disable the affected location's staff flag and revert the frontend to the previous checked release. Retain all immutable facts, private history and installed schema; use a forward fix rather than dropping data or rewriting the ledger.

## Onsite acceptance

1. Update the app and sign in normally as Reception. Match an existing employee/photo; planned shifts and actual states must remain separate. Confirm an ordinary check-in with NO card. Confirm visible saved server time; check-out retains both times.
2. Exercise temporary exit -> return more than once -> end. Reopen the profile and inspect the separate events. A forgotten/earlier checkout uses a reasoned independently reviewed correction; never invent the time.
3. Match a separately identified test staff card, then confirm the explicit action. Wrong employee, guest and revoked cards must fail. Scan alone must not toggle state. Check reader focus/suffix settings, duplicate scans, uncertain-response retry and disconnect/reconnect with the physical reader.
4. Compare today's rota rows and department/unit-specific shift hours, including a night shift across midnight. OUT must mean a recorded checkout; EXPECTED is only the rota.
5. Verify guest Reception default/search/check-in/checkout and the normal Manager/HR routes under real existing accounts. Print an existing A4 document on the physical printer; this UI change does not change print templates or service recording.

Pre-install wording check: one employee with a completed morning shift and a future evening shift retains the same current OUT state on both rota rows. The column is explicitly Current staff status, with a caption explaining the employee scope. Existing writers and shift semantics are unchanged; the synthetic case is covered by the rota integration test.

Installed verification: exact0068 Git blob SHA256 matches the live ledger, and the prepared function body matches deployed metadata. Existing board/manual/card lookup bodies also match their prepared migrations; the live authorization chain enforces active account, allowed role, casino scope and flag. Ledger71,32 private RLS tables, no direct client private-schema/table access and all4 enabled flags were verified without staff/guest/HR row reads. Actual0069 install/replay/atomic-error rollback passed10 checks using canonical Git SQL bytes. TypeScript, people lint, all302 application tests and browser/production builds passed against the installed commit. See INSTALL.json, installed-checks.json, source-verification.json and production-postinstall.json.
