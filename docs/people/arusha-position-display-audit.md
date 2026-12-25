# Arusha position display audit — 26 December 2026

Status: PROD 1.3.834 verified read-only; candidate 1.3.835 prepared for the owner-authorized publication.

## Verified evidence
- Exact Arusha employee IDs were compared with role history from before the 25 December 09:58–10:01 UTC name-update window: 51 records, zero position differences, zero missing prior histories.
- Current Pit positions: 10 Dealer, 7 Inspector, 15 Trainee, 3 Pit Boss, 1 Trainer. Seventeen Inspector/Trainee records have no stored dealer_category.
- Live Employee List, profile, editable Position field, and Live Game Rota retain the saved positions. Live Break List incorrectly displays D for sampled Inspector/Trainee records.
- Cause: mapEmployeeToDealer in use-dealers.ts defaults a missing dealer_category to dealer. BreaklistGrid renders that derived category, rather than the saved position.
- Existing category-null role-history records predate the name change, including 21 December. Role history has no actor column; no matching employee change actions were found in activity_logs. No person is attributed to the category clearing.

## Minimal fix
Use the existing deriveCategory helper for shared missing-category mapping and the live Arusha Break List display and category sorting. Preserve unknown-position fallback, other sites, report view, roster exclusions, photos, and table-role assignments. Do not write employee fields or role history.

## Checks
- New regression fails on the base (Arusha shows D instead of I), then passes with the fix.
- Thirty partial-save, category-mapping and Break List integration tests pass, including other sites, report view, Training/Pit Boss exclusion, and table assignments.
- TypeScript app check and git diff --check pass.
- All DB operations in this audit are SELECT. No proven incorrect position was found. The owner then authorized repair of derived card fields to match the saved position; take a private minimal DB snapshot and verify protected fields in the repair transaction.

## Operator route
HR > Staff > Employee List > employee > Edit employee > Position. Changes were not submitted during verification.

## Next step / limitations
The owner explicitly authorized publication and card repair. Existing-employee upserts now send only supplied fields: photo-only saves previously reset category, Pit Boss flag, and other omitted fields. Names/photo/position are preserved during derived-role repair. No Lovable Build or paid operation was started. No official project-index update was possible: the Drive connector requires a connection link_id unavailable in this task; this private technical card is the handoff copy. Do not place employee records in the company project index.
