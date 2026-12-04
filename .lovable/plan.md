# Final Collection, Transactions и менеджер по дням — что сделано и что осталось

## Что уже работает (проверено по коду и базе)

- Dashboard TV → Report: строка **Final Collection** стоит сразу под Collection, вводится вручную (Finance Manager / Super Admin), на Balance не влияет. В базе пока нет ни одной введённой суммы.
- Dashboard TV → Report: строка **Transactions** показывает сумму из Office → Transactions только после закрытия месяца; до закрытия — 0.
- Dashboard TV → Report: таблица **Manager Ranking** — итог по менеджерам (N/M по Management Rota, без отсутствующих по Attendance) за выбранный месяц отчёта. Видна только Boss и Super Admin.

## Чего нет

1. В **Office → Report** под Collections нет строки Final Collection. Сейчас сумму можно ввести только на Dashboard TV.
2. Нет **колонки с менеджером по дням** — есть только суммарная таблица за месяц.
3. Статистику менеджеров нельзя посмотреть **за произвольный период** — только за целый месяц отчёта.

## Что предлагаю сделать

1. **Office → Report**: под Collections добавить строку **Final Collection** с ручным вводом. Сумма одна и та же с Dashboard TV: введённое в Office сразу видно в TV-отчёте, и наоборот. Права на ввод те же (Finance Manager, Super Admin). На Balance, Expected Profit и Cash Position не влияет.
2. **Office → Day Closings**: добавить колонку **Manager** — кто был на смене в этот день (N и M менеджеры по Management Rota, без отмеченных отсутствующими). Только показ, цифры дня не меняются.
3. **Dashboard TV → Manager Ranking**: добавить выбор периода **From / To** (по умолчанию — месяц отчёта) и под итогами таблицу **по дням**: Date, Casino, Manager, Drop, Live Game, Slots.

## Technical details

- Пункт 1: переиспользовать `useBossFinalRows` / `useSetFinalCollection` (RPC `boss_month_final_rows`, `set_month_final_collection`, таблица `fin_month_final_collection`) в `src/pages/finances/FinancesMonthlyReportPage.tsx`; сначала проверить, что права RPC чтения покрывают пользователей Office Report, при необходимости расширить только чтение.
- Пункт 2: новая read-only RPC (SECURITY DEFINER, с проверкой доступа к казино и finance-модулю), возвращающая менеджеров по датам с той же логикой rota/attendance, что `manager_day_ranking`; `manager_day_ranking` остаётся Boss/Super Admin. Колонка в `src/pages/office/DayClosingsTab.tsx`.
- Пункт 3: `manager-ranking-panel.tsx` — состояние from/to, дневная таблица на SmartTable из уже возвращаемых `RankingDay`; RPC не меняется. `rankManagers` не трогаем, тест добавить только на дневные строки, если появится новая логика.
- Отображение only: `boss_monthly_report`, Balance, финансовые RPC и закрытые данные не меняются.

## Открытый выбор

Колонку Manager по дням ставлю в Office → Day Closings и дублирую дневной таблицей на Dashboard TV. Если нужна только в одном месте — скажите, уберу второе.
