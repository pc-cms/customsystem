# Attendance за ноябрь: дозаполнение из Rota и единый список департаментов

## Что показала проверка (ноябрь 2026, все 4 казино)

Shift-коды назначены везде: для каждого кода, стоящего в Rota, у каждого казино и подразделения есть свой shift-код. Все рабочие смены из Rota уже перенесены в Attendance часами. Пусто по другим причинам:

1. **Rota за ноябрь вообще не заполнена** — переносить нечего:
   - Аруша: Cash Desk (7 чел.), Security (6), HR (1), Tech (3). В сентябре–октябре Rota у них была.
   - Мванза: весь Floor (Bar, Cash Desk, Housekeeping, Slots), Security, Tech. Rota по этим людям нет с октября.
2. **L (Leave) и O (Off) из Rota не переносятся** — автозаполнение берёт только рабочие коды с часами. За ноябрь это 99 пустых ячеек: Аруша Live Game 44, Додома Live Game 44 и Office 10, Мбея 1, Мванза 1.
3. **Сотрудники без департамента** в Attendance не попадают: Мванза — 7 Unassigned и 1 с пустым департаментом, Мбея — 2 с пустым. Двое из них (FARIDA, MARKDONALD) стоят в Rota Live Game; MARK DONALD и MARKDONALD похожи на дубль.
4. **Удалённые сотрудники с Rota за ноябрь** (уволены в течение месяца, из списков скрыты): Додома — Ramadhan Sadiki (Tech, 20 дней), Regina Hamard Myabaga (Housekeeping, 18); Мбея — Doroth Enock и Fausta Daniel (Cash Desk, по 3 дня).

## Шаг 1. Дозаполнение ноября из Rota (все казино)

- Перед записью проверить, какие значения допускает поле Attendance (L, O) и не закрыт ли ноябрь в Payroll.
- Заполнить только пустые ячейки тем, что стоит в Rota: рабочие коды — часами по shift-коду подразделения, L и O — буквой. Ручные записи не трогать.
- Сотрудникам из п. 3 сначала нужен департамент — см. вопрос ниже; после этого их Rota тоже переносится.
- Сверка после записи: по каждому казино и подразделению число дней в Rota = число заполненных дней в Attendance.
- То, чего в Rota нет (п. 1), не заполняется — эти Rota нужно сначала внести.

## Шаг 2. Чтобы не повторялось

- Автозаполнение при закрытии дня переносит также L и O.
- Проверка: тест на правило «рабочий код → часы, L/O → буква, занятая ячейка не перезаписывается».

## Шаг 3. Единый список департаментов

Сейчас в приложении два разных списка:

- Staff Master и Monthly Attendance: Live Game (Dealers, Pit Bosses) · Floor (Cash Desk, Bar, Housekeeping, Slots, Reception) · Security · Office (HR, Tech) · Unassigned.
- Экраны Rota и Attendance (Floor / Security / Office): старый список — Managers, Security, Cash Desk, Bar, Housekeeping, Slots, Slots (второй раз), Reception, HR, Tech, Driver. Отсюда дубли.
- Должности Attendant и Hostess обе попадают в Slots; Supervisor — в Bar.

Как должно быть — один список везде:

```text
Live Game   Dealers · Pit Bosses
Floor       Cash Desk · Slots · Bar · Housekeeping · Reception
Security    Security
Office      HR · Tech
Management  отдельная Management Rota (без изменений)
```

- Rota и Attendance переводятся на этот же список; Managers, Driver и второй Slots из фильтров и заголовков убираются.
- Должности Attendant и Hostess остаются как есть, но показываются в одной группе Slots.
- Сотрудники без департамента показываются отдельной группой Unassigned, пока им не назначат департамент.

## Технические детали

- Данные: `staff_rota` → `staff_attendance`, `pit_rota` → `dealer_attendance`; часы из `shift_codes` (строка подразделения важнее общей), подразделение — `employee_unit_key`.
- Функция `attendance_autofill_day`: добавить ветку для нерабочих кодов L/O; условие «только пустая ячейка» остаётся.
- Список подразделений: единый источник `src/lib/staff-units.ts`; `DEPARTMENT_LABELS` / `DEPARTMENT_ORDER` в `src/hooks/use-staff.ts` и фильтры в `src/pages/Staff.tsx` перевести на него.

## Нужно ваше решение

- Аруша (Cash Desk, Security, Office) и Мванза (Floor, Security, Tech): Rota за ноябрь нет. Внести её должны на месте, либо пришлите файл — загружу.
- Сотрудники без департамента (Мванза 8, Мбея 2): в какие департаменты их поставить.
- Удалённые в ноябре 4 сотрудника: показывать ли их отработанные дни в Attendance за ноябрь.
