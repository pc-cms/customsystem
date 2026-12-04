/**
 * Manager bonus shown on Dashboard TV → Report.
 * Closed month: the bonus fixed in Office at month close (manual override included).
 * Open month: approximation, 5% of max(0, Result − Estimated Expenses).
 */
export function bossManagerBonus(result: number, estimated: number, closedMonthBonus: number | null | undefined): number {
  if (closedMonthBonus != null && Number.isFinite(Number(closedMonthBonus))) return Number(closedMonthBonus);
  return Math.max(0, (result || 0) - (estimated || 0)) * 0.05;
}
