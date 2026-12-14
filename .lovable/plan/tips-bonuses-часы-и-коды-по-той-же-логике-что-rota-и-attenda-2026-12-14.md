# Tips & Bonuses: часы и коды по той же логике, что Rota и Attendance (Live Game)

## Что сейчас не совпадает (проверено в коде и в базе)

Weekly Bonus и Monthly Tips читают те же записи Rota и Attendance, что и Live Game, и обновляются при их изменении. Но считают их по своим, более старым правилам:

1. Пит-боссы. В Tips & Bonuses часы пит-босса не берутся из Attendance, а подменяются фиксированными: M / SW / E / D = 11, N / EN = 8. В настройках кодов сейчас N = 10 ч в Аруше и 9 ч в Додоме, поэтому у пит-боссов в Tips часы расходятся с Attendance.
2. Ввод кода в ячейку. В Attendance код смены превращается в часы по настроенным кодам казино и подразделения (dealers / pit bosses). В Tips & Bonuses используется старая встроенная таблица (M = 11, N = 8, T = 6), а новые коды (например SUN, NN) не принимаются вовсе.
3. Что считается сменой. В Attendance код из Rota считается рабочим только если он рабочий в настройках кодов. В Tips & Bonuses любой код из Rota, включая выходные и отключённые, подсвечивается как запланированная смена.
4. Цвета кодов. Rota и Attendance используют общий подбор цветов (включая новые коды), Tips & Bonuses — старый фиксированный список.

## Что изменится

Вкладки Weekly Bonus и Monthly Tips:

- Часы каждого сотрудника, включая пит-боссов, = ровно то, что записано в Attendance. Фиксированная подмена 11 / 8 убирается.
- Ввод кода в ячейку работает как в Attendance: часы берутся из настроенных кодов этого казино и подразделения; новые коды принимаются; старые встроенные значения остаются только там, где код не настроен, и для дат до 01/09/2026 (как в Attendance).
- Запланированной сменой считается только рабочий код из Rota — по тому же правилу, что в Attendance.
- Цвета кодов — общие с Rota и Attendance.
- Monthly Tips: для участников не из Live Game (Staff) те же правила применяются с кодами их подразделения.

После этого любое изменение часов в Attendance, кода в Rota или часов кода в настройках отражается в Tips & Bonuses так же, как в Attendance.

## Что не меняется

- Записи Attendance и Rota не переписываются. Если часы кода изменили в настройках, уже записанные в Attendance часы остаются прежними — так же, как на странице Attendance.
- Закрытые (Locked) недели и периоды: расчёт пит-боссов остаётся прежним (11 / 8), чтобы выплаченные суммы не поменялись задним числом. Новое правило действует для незакрытых периодов.
- Extra, Bonus, коэффициенты категорий, сумма пула, округление, печать.
- Tips (ledger), Live Lottery, Slot Lottery.

## Technical details

- `src/lib/attendance-code.ts`: добавить чистую функцию расчёта часов дня для Tips (`tipsDayHours(parsed, shift, { isPitBoss, legacyPitBossRule })`), `pitBossHours` используется только при `legacyPitBossRule` (locked period).
- `src/pages/WeeklyBonus.tsx`, `src/pages/MonthlyTips.tsx`:
  - `useUnitHoursMaps(activeCasino.id, "pit")` → карта по `dealers` / `pit_bosses`; для Staff-участников Monthly Tips — карта их department/unit (как в `Staff.tsx`).
  - `normalizeAttInput(raw, date >= SHIFT_CODES_FROM ? codeHours : undefined)`.
  - `isScheduled = isWorkingRotaCode(shift, codeHours)`.
  - цвета через `getShiftColor` из `src/lib/shift-colors.ts`.
  - `legacyPitBossRule = locked`.
- Тесты в `src/test/`: пит-босс N с Attendance 10 → 10 ч в открытом периоде и 8 ч в закрытом; ввод `N` при настроенных 10 ч → `10`; ненастроенный код → прежнее поведение; нерабочий код Rota не считается сменой.
- Проверка: тесты, сборка, сравнение часов одного пит-босса и одного дилера в Attendance и в Weekly Bonus / Monthly Tips за текущий открытый период (только чтение).
- AGENTS.md: одно правило — Tips & Bonuses берёт часы из Attendance и коды из shift codes через общие helpers; locked периоды сохраняют старое правило пит-боссов.
