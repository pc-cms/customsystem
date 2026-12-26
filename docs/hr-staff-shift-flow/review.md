# Blocking follow-up review

Release1.3.837 / PR107 integrated without rewriting history. The new consumer regression reproduces 4 failures: two later real closed shifts incorrectly Review, their 12 confirmed hours excluded by closed-only consumers, and stale CCTV presence. See [compatibility-hold.md](compatibility-hold.md). No consumer or Payroll changes were made under the HR-only restriction. HOLD; migration0130 is not approved for TEST deployment or PROD.

# Review — HR Staff candidate

Reviewed the final diff against release087cdb809, not stale main.

Fixed during review:

- The device-only fix was insufficient: manual and card paths now call the same locked handover helper.
- A delayed old start could otherwise recreate active past presence after a newer session: it is now held for review; a real late checkout still resolves the earlier session by source timestamp.
- HR Cancel/Change originally inherited an “any open session” guard. It now checks overlap with the selected plan rather than unrelated earlier planned presence. Assignment replacement also checks its **new** interval against recorded attendance, not just the original interval.
- Frozen Rota and missing module-write permission still reject replacement. No bypass flag is set.
- Incomplete rows originally linked to an Open view that only considered current presence. The correction model now includes historical Incomplete explicitly, without manufacturing presence for it.
- Corrections became a navigation tab; embedded entry points keep a shortcut only when that shared tab is absent.
- Production build generated an unrelated MCP SDK-version diff; it was restored to the base and is excluded.

Evidence:

- 83 focused UI/model tests passed through StaffPresencePage and row forms, including menu/one-save/idempotency/access paths.
- Isolated PGlite/Drizzle suite: exact installed function baseline, observed failure before the fix; plan-based rollover, immutable originals, native dedup, overnight and delayed facts, HR decision/assignment conflicts, all entry paths, audit, permissions and recovery.
- A removed device handover call was detected by the regression; exact candidate bytes restored.
- Re-read all seven touched installed function fingerprints: they still match the saved preflight baseline. No live row changes.
- TypeScript and production build passed. Preview build passed with a synthetic-only data adapter.

Not approved for release:

- Synthetic Chrome desktop/mobile before/after and inline screenshots now verify this candidate against release1.3.835: one reason/save, keyboard Actions menu, responsive navigation, 42–43 px desktop rows and no mobile page overflow. Actual authenticated deployed TEST navigation remains an acceptance step; cached PROD1.3.834 is not used as candidate evidence.
- The authoritative per-site HR boundary for ambiguous **unplanned / missing-Rota** sessions remains unresolved. This candidate deliberately auto-hands-over only when a later configured interval proves the separation, and retains other ambiguous events for review.
- No external Attendance/Rota screen changes. Their audit findings remain deferred by the owner's newest instruction.

No migration, deployment, paid Build, payout, month close, terminal/IBM change or employee/profile/position change was performed.
