// Only Office → Transactions Add uses this window. Finance edit permissions
// and all other modules keep their original rules.
type Range = { from: string; to: string };
export function managerTransactionWindow(
  range: Range, workday: string, monthOpen: boolean, monthClosed: boolean,
) {
  if (monthClosed || range.from > workday) return null;
  if (monthOpen) return { min: range.from, max: range.to < workday ? range.to : workday };
  // Preserve the existing current-day permission, without granting historical
  // posting while the opening/closure status is unavailable.
  if (range.from <= workday && workday <= range.to) return { min: workday, max: workday };
  return null;
}

export function managerTransactionDateAllowed(date: string, window: {min:string;max:string}|null) {
  return !!window && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date >= window.min && date <= window.max;
}
