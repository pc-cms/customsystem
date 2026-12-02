# Аруша: резервы за ноябрь 2026 через Cash TZS

## Что будет сделано

Дата всех записей: 30/11/2026. Кошелёк: Cash TZS (Аруша). Ноябрь в Аруше открыт, поэтому записи пройдут без снятия блокировок.

### Шаг 1. Расходы (12 записей, источник Office, без ручного апрувала)

| # | Категория | Сумма, TZS |
|---|---|---|
| 1 | EGT & Novomatic (incl 18% VAT) | 15 694 000,00 |
| 2 | GB Gaming Licence & Application | 5 400 000,00 |
| 3 | Hall Rent (7 320 $ × 2 600) | 19 032 000,00 |
| 4 | OSHA and medical examination | 300 000,00 |
| 5 | COSOTA | 84 000,00 |
| 6 | Annual Audit Report & Lawyer | 312 500,00 |
| 7 | Security | 212 400,00 |
| 8 | Service Levy (0.3% from Casino Profit) | 420 000,00 |
| 9 | SDL Tax (3.5% from Gross) | 1 034 346,56 |
| 10 | PAYE Tax | 1 544 689,63 |
| 11 | NSSF Tax (Pension Fund 20%) | 5 910 549,00 |
| 12 | WCF Tax (0.5% from Gross Salary) | 147 763,79 |
| | Итого | 50 092 248,98 |

Hall Rent записывается в TZS по курсу USD на 30/11 (2 600), так как деньги идут с кошелька Cash TZS. В описании расхода будет указано "7 320 USD x 2 600".

### Шаг 2. Приход в Transactions (12 записей, той же датой, тот же кошелёк)

На каждую строку расхода - отдельный приход на ту же сумму, тип Other, с пометкой:

- Money from November 2026: EGT
- Money from November 2026: GB Licence & Application
- Money from November 2026: Hall Rent
- Money from November 2026: OSHA
- Money from November 2026: COSOTA
- Money from November 2026: Annual Audit
- Money from November 2026: Security
- Money from November 2026: Service Levy
- Money from November 2026: SDL
- Money from November 2026: PAYE
- Money from November 2026: NSSF
- Money from November 2026: WCF

Итого приход: 50 092 248,98 TZS.

### Шаг 3. Проверка

- В кошельке Cash TZS за 30/11 появилось 12 списаний и 12 поступлений, сумма движений равна нулю.
- Остаток Cash TZS и Variance за ноябрь до и после совпадают.
- Расходы видны в ноябрьском отчёте в своих категориях.

## Результат

Расходы на 50 092 248,98 TZS попадают в ноябрь, деньги остаются в кошельке и числятся как приход "Money from November 2026". Баланс и Variance не меняются.

## Технические детали

- Расходы: вставка в `expenses` (casino Arusha, wallet Cash TZS, source office, business_date 2026-11-30, fin_category_id из списка выше) - как в прошлый раз с Salary; office-расходы авто-апрувятся триггером и создают строки в `fin_wallet_tx`.
- Приход: вставка в `fin_other_incomes` (source `other`, currency TZS, fx_rate 1, note из списка); триггер `tg_foi_mirror_wallet_tx` создаёт зеркальные строки кошелька. Так же записаны прошлые "From depositary ..." приходы.
- Перед вставкой снять остаток кошелька и Variance (`fin_balance_snapshot`) для сверки после.
- Код приложения и схема не меняются.
