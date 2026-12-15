# Staff navigation and CCTV workspace · 1.3.784

The Staff strip stays outside the page scroller. It shows routes allowed for the current site, role, license and module grants. Employee List returns HR and Super Admin to the directory. Operations users retain their existing employee list and notes. Reception retains its staff desk and rota. Directory filters live in memory for the current operator and location.

## Staff reports

1. In CCTV Reports choose Live Game, Floor or Other, then New report. Choose the local event time in EAT. Verify the department, table, type, participants, duties and shifts. A single roster match can prefill a slot. A recorded arrival is a hint only and requires attendance access. Identical display labels require identity resolution before selection.
2. Save an observation for information or send an incident to a local manager. One entry in the original journal serves all participants. All records includes earlier entries, with no automatic name matching or backfill.
3. In Queue, select a participant. The assigned manager or Super Admin can request clarification, close without a violation, record coaching or open the existing case workflow with an independent HR controller. The author answers a clarification. Observation review is available from Staff reports. The queue count uses the selected period and counts individual reviews. Change the period to check older items.
4. Analytics groups distinct source IDs by type, shift, department, table or repeated employee and type. A multi-person report can be represented in more than one group. These counts are not findings. Reports use the 11:00 EAT operational boundary. Profile summaries use calendar months and omit photos, narrative and review notes.
5. Super Admin can add, retire and restore site-specific types. The original label is retained. No payroll action, terminal change or notification is triggered by the workspace.

## Release and recovery

- Check the current main revision, database migration ledger, restore point and identity of the target. Keep prior 1.3.783 assets available. Run the HR and people Vitest suites and `node scripts/people-release-sql-test.mjs` in an isolated development environment. The latter needs Docker with the pinned image and runs the test fixture only inside the disposable container.
- Install 0076 using the standard Drizzle migration runner. Verify the journal entry, three authenticated RPCs, private RLS, revoked direct grants, seeded catalogue and zero enabled sites. Never load test fixtures into a hosted database. The application falls back to the original journal when the workspace is unavailable.
- Check the published version and site code. Activate only ARU with the statement below from an authorised administrator connection. Expect one row. Verify the employee list, rota, monthly attendance, cases and reports tabs with allowed accounts. Verify restricted navigation, a read-only queue and the legacy journal. Do not submit fictitious records in production. Only after Arusha passes, repeat separately for MWZ, MBY and DOD, changing the code and checking each result.

```sql
INSERT INTO people_private.cctv_sites(casino_id,enabled)
SELECT id,true FROM public.casinos WHERE code='ARU'
ON CONFLICT(casino_id) DO UPDATE SET enabled=true
RETURNING enabled;
```

If the smoke check fails, stop expansion and disable only the affected location. Check that the original journal opens. Revert the UI release through the normal publication route if necessary. Keep all reports, participant links, evidence and logs. The guard on newly structured reports remains in force. Pause new case links from those reports until service is restored. Existing cases and unstructured source links remain available.

```sql
UPDATE people_private.cctv_sites s SET enabled=false
FROM public.casinos c WHERE c.id=s.casino_id AND c.code='ARU'
RETURNING c.code,s.enabled;
```
