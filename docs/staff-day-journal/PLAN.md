# Staff day journal TEST
Base92bd0e64 /1.3.853. Separate branch feat/staff-business-day-journal. No release lock or numbered migration reserved.

- Read: existing 07:00 EAT day, immutable events/effective projections, existing 0130 classifier/CCTV fix and 0135 handover, 0147/0152/0154 scopes.
- Add Staff-only day journal RPC + UI, current/previous/next navigation, every session separately, explicit missing checkout and source times.
- Add narrowly guarded missing/incorrect checkout correction for current and two preceding business days. Reuse existing atomic correction writer, fingerprint, employee lock and audit; add business-day before/after audit metadata. No raw punch mutation.
- Do not alter Guest/Player Tracking, Rota/Attendance screens, Payroll, current release branch/package or installed consumers. A migration template remains unnumbered until release coordinator assigns the next free slot after0155.
- Synthetic boundary, overnight, multiple shift, stale/missing end, concurrent edit, replay, overlap, role/site, audit and consumer-regression checks. UI fixture only, then approval for authenticated TEST; no PROD.
