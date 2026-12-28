/** Cash is already signed in Transactions. Collections and CAPEX are excluded here. */
export function currentBalance(
  table: number,
  slots: number,
  entry?: { transactions_total: number | null; expenses_total: number | null },
) {
  if (
    !entry ||
    entry.transactions_total == null ||
    entry.expenses_total == null
  )
    return null;
  const inputs = [
    table,
    slots,
    Number(entry.transactions_total),
    Number(entry.expenses_total),
  ];
  return inputs.every(Number.isFinite)
    ? table + slots + inputs[2] - inputs[3]
    : null;
}
export function cardTotal(
  rows: { existing?: { players_card_balance?: number | null } | null }[],
) {
  return rows.reduce(
    (sum, r) => sum + Number(r.existing?.players_card_balance ?? 0),
    0,
  );
}
