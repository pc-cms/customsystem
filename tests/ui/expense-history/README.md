# Expense History scroll regression

Run from repository root after npm ci:

    node tests/ui/expense-history/run.cjs

Uses only localhost and synthetic records, blocking all external browser requests.
CHROMIUM_PATH may select an already installed Chromium; Windows defaults to installed Chrome.
The optional local history-qa-deps directory pins react-virtual3.13.24/core3.14.0 to the production lockfile when shared dependencies differ.

The actual ExpenseHistoryTable, SmartTable, DateRangePresets and AppLayout scroll classes are used.
Month contains510 distinct records from1–30December2026. The test collects only fully visible rows below the sticky header, not overscan nodes. The final natural wheel over main checks the mobile outer-page scroll edge.
Checks Day17, Week68, all510 print rows, themes dark/light and widths1440/393, and no page horizontal overflow.
--phone-light runs only that scenario. --baseline expects an unreachable long list and is for controlled CSS mutation checks only.
The test includes no real account, employee, note, financial amount or API request.
