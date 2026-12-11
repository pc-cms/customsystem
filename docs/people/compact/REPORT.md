# Compact staff check-in — 1.3.773 candidate

Status: prepared and tested in isolation. Not merged or published. This iteration is limited to design/local verification; publication requires owner approval after reviewing this concrete variant. No paid Lovable pass was used.

The dedicated staff page had duplicate headings and four stacked control rows. It now has one heading beside compact active tabs/time/refresh, and a compact toolbar with search+scan, department/scope and inline status counts. The rota has one compact toolbar. Confirmation opens in a right-side panel while the flat staff list stays mounted behind it; scheduled manual check-in remains two actions. Pending confirmation prevents dismissing the panel. Mobile names wrap and action buttons fit without horizontal scrolling.

The comparison harness mounts the real StaffPresencePage for the new variant and a frozen UI baseline from main76bc9f for the old variant, backed by the exact same synthetic fixture. At1366x768, visible complete rows increased3 to8 and table top moved449px to194px. At390x844, the list container and content both measured331px and the action stayed inside the visible document. A manual check-in through the panel and the row rota were exercised. Browser viewports were reset. See visual-review.json.

TypeScript, zero-warning people lint,302 app tests (49people), browser build and production build passed after the confirmation-panel change. No new dependencies, migrations, database reads/writes, RPC changes, roles, accounting rules or guest-screen changes. This reuses all existing commands, source data and private photos. No real staff/guest/HR rows or normal operator accounts were opened; no physical reader test was performed. Reports: checks.json and app-summary.json.

The tested package will use a scoped branch/PR. Production remains1.3.772 until separately approved publication. A frontend rollback uses that previous checked build and retains attendance facts.
