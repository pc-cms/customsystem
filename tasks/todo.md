# HR Staff / Attendance checklist
- [x] Read requested engineering/design/QA skills and current release baseline
- [x] Create isolated branch from current release
- [x] Identify installed open-session / new-plan rejection and actual HR desk boundary
- [x] Capture synthetic Staff desktop/mobile before/after UI and map HR navigation/rights (external Attendance excluded)
- [x] Add failing synthetic regression for new shift after open shift/break
- [x] Implement audited server rollover and safe delayed/dedup behavior
- [x] Implement compact row-local Actions and permitted shift correction
- [x] Apply scoped HR Staff navigation pattern (external Attendance/Rota excluded by latest instruction)
- [x] Run migration apply/replay/rollback and permission/audit tests
- [x] Run synthetic UI desktop/mobile/keyboard tests and screenshots
- [x] Review, mutation check, TEST/PR and technical handoff

Verified: 83 focused UI/model tests; isolated SQL install/replay/recovery, source/clock/order and permissions; tsc and production build passed; mutation detected and restored.

Unfinished acceptance: authenticated deployed TEST check; authoritative per-site HR rule for unplanned arrivals without a configured interval. Synthetic Chrome before/after screenshots and one-save interactions are verified. Keep draft, no release.

Latest boundary: external Attendance/Rota files restored to base. Shared Staff navigation remains disabled on their routes exactly as before.


## Independent review follow-up — HOLD
- [x] Integrate release1.3.837 and retain PR107 row-action/accessibility behavior without rewriting history.
- [x] Reproduce next closed shifts incorrectly Review and stale CCTV presence with exact existing consumer logic.
- [x] Re-run 83 HR UI tests and isolated apply/replay/drift/recovery.
- [ ] Obtain exact scope for two backend consumer compatibility changes described in compatibility-hold.md; current HR-only scope forbids them.
- [ ] Make compatibility gate green, then authenticated deployed TEST acceptance. No release.
