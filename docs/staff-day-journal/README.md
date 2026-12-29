# Staff Check-in workday journal — TEST only

Base: release1.3.853, commit92bd0e647c07ed3a7ed2def8a75b34bc04b10607. This branch does not change the release package, migration journal or PROD. Earlier #108 compatibility fixes and ARU no-Rota handover are already present; they are not reimplemented here.

## Behavior and entry point

Staff Check-in → **Day journal** (`/people/staff?view=journal`). Previous/next/Today navigate server-defined 07:00 EAT workdays. Every session is shown separately, including repeated attendance by one person. Shift, full entry/exit timestamp, source events and missing checkout remain visible on the original shift day. A plan's actual configured start anchors its shift day; unplanned work uses the first effective actual arrival. An unknown arrival retains its recorded date explicitly as **Date unconfirmed**, with no journal correction button. Visits remain classified as visits.

A permitted operator can correct checkout today or the two preceding workdays with one actual date/time, one reason and one Save. A departure at06:00 remains in yesterday's22:00 shift after07:00. The Staff-only RPC calls the existing atomic correction save, uses the same employee advisory lock, source fingerprint and idempotent operation ledger. It does not overwrite a device punch. Its append-only audit stores original workday, before/after effective events, actor, reason and recording time. A stale concurrent form, wrong day/site, future or impossible time, overlapping next actual arrival, no-op or duplicate request is rejected or safely replayed.

## Access

No role, grant, RLS policy or existing correction endpoint is modified. Reads and saves use existing `people_private.authorize` / local Staff site scope, plus effective staff_presence read/write and history horizon. The button is server-controlled per interval. Existing HR operator roles remain the same; no new roles or wider casino access. Manager and Finance Manager assigned-site paths are tested; live sign-ins for the latest effective matrix remain acceptance. The new journal does not grant Finance a new foreign Staff site or restrict/change existing correction workflows elsewhere.

## Migration dependency and approval gate

`install.sql` is an **unnumbered additive template**, not a pending Drizzle entry. Current inspected release journal ends0155; **no0156 slot is reserved**. Coordinator must first finish1.3.853, re-read the actual installed ledger and assign the next free monotonic index/timestamp, then test standard Drizzle apply/no-op replay for that final package.

Dependencies: existing sessions/projections/effective facts, 0126 atomic correction API and permission helpers, 0130 handover + monthly/CCTV compatibility, 0135 no-Rota helper and the current1.3.853 site/module policies. New objects are two public Staff RPCs, two private helpers and one private append-only audit table/index/trigger. No old routine is replaced. `rollback.sql` removes only these new objects before use; after audit exists it refuses and requires forward recovery. Never erase the migration ledger or audit. Fresh recovery/preflight and separate release authorization are required before PROD. No Build/credits or deployment occurred.

There is **no new dependency on editing** the old actual-month/CCTV consumers: the isolated test snapshots their definitions and the existing correction writer/plan reader and verifies they remain byte-identical. A later correctly ended8h shift stays closed after correction of the older incomplete shift. Payroll formulas/files, Attendance/Rota screens, Guest Check-in, Player Tracking, Incidents, terminal and IBM are unchanged.

## Evidence

-17 focused UI/model tests passed (new journal7 plus existing handover5 and shift decisions5); TypeScript passed.
-40 new synthetic SQL assertions plus existing handover fixtures:07:00, midnight, yesterday/day-before-yesterday, old and future dates, multiple intervals, missing exit, foreign branch/Reception/read-only denial, Finance path, idempotency, stale fingerprint, overlap, original facts, audit and unchanged consumers.
-Isolated install and before-use rollback passed; after-use rollback refuses with all3 audit records retained.
-Mutation: removing the two-day limit caused the actual third-preceding-day regression to fail; exact SQL restored.
-Production Vite/PWA build passed; generated unrelated MCP SDK diff was excluded.
-Standalone synthetic preview saved as Staff-Day-Journal-TEST.html (no CMS connection). Cloud browser loopback was refused; Library materialization on Windows failed before reserving a directory and was not retried. Browser screenshots remain pending until the independent repository fixture is opened on an available browser. No authenticated deployed TEST or actual role sign-in is claimed.

Run:

```sh
node tests/sql/staff_day_journal/run.mjs
npx vitest run src/components/people/staff-day-journal.test.tsx src/components/people/staff-shift-flow.test.ts src/components/people/staff-shift-decisions.test.tsx
npx tsc -p tsconfig.app.json --noEmit
npx vite --config tests/ui/staff-journal/vite.config.ts
```

The SQL fixture reconstructs the relevant installed Staff definitions and applies0130/0131/0135 on a throwaway PGlite database. It is not a full replay of all155 production migrations or a PROD backup restore. PGlite was installed only into temporary QA tools, not package.json/lockfiles. A final migration wrapper and authenticated TEST acceptance are still required before approval to release.
