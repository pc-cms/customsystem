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


/** Sum only stored, finalized cashier variances. Missing is not a zero. */
export type ClosedVariance = { amount: number | null; missing: number };
export const emptyClosedVariance = (): ClosedVariance => ({ amount: null, missing: 0 });

export function addClosedVariance(
  total: ClosedVariance,
  row: { status: string; balance: number | null },
  businessDate: string,
): ClosedVariance {
  // The new Day Closing reconciliation starts with December 2026.
  if (businessDate < "2026-12-01" || row.status !== "closed") return total;
  if (row.balance == null || !Number.isFinite(Number(row.balance))) {
    return { ...total, missing: total.missing + 1 };
  }
  return { amount: (total.amount ?? 0) + Number(row.balance), missing: total.missing };
}

export function sumClosedVariances(values: ClosedVariance[]): ClosedVariance {
  return values.reduce<ClosedVariance>((a, v) => ({
    amount: v.amount == null ? a.amount : (a.amount ?? 0) + v.amount,
    missing: a.missing + v.missing,
  }), emptyClosedVariance());
}

/** Editing requires a successful aggregate load for the selected casino/month. */
export function canEditWithDayAggregates(loaded: boolean, failed: boolean): boolean {
  return loaded && !failed;
}

/** Persisted records and lock state must be current for the same scope. */
export function dayClosingScopeKey(site: string | null | undefined, year: number, month: number) {
  return `${site}:${year}:${month}`;
}
export type DayClosingLoad = { loaded: boolean; fetching: boolean; failed: boolean };
export function canEditWithDayClosingSources(...sources: DayClosingLoad[]) {
  return sources.every(s => s.loaded && !s.fetching && !s.failed);
}
