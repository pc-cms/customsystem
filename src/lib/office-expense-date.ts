// Office expense date policy; not used by cage shifts or existing-row edits.
export function officeExpenseDateBlocked(
  iso: string,
  cap: string,
  window: { from: string; to: string } | null,
  closed: boolean,
  manager: boolean,
  managerDay: string,
  effectiveDay: string,
  open: boolean,
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso > cap ||
      (window && (iso < window.from || iso > window.to)) || closed) return true;
  if (!manager) return false;
  if (iso === managerDay) return effectiveDay !== managerDay;
  return !open;
}
