/** Return the day number only when the business date belongs to the displayed month. */
export function currentBusinessDayInMonth(month: string, businessToday: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessToday);
  if (!match || `${match[1]}-${match[2]}` !== month) return null;

  const day = Number(match[3]);
  const daysInMonth = new Date(Number(match[1]), Number(match[2]), 0).getDate();
  return day >= 1 && day <= daysInMonth ? day : null;
}

/** A continuous vertical strip that leaves the shift code's own colours readable. */
export const ROTA_CURRENT_DAY_CELL = "schedule-today bg-primary/15 border-x-2 border-primary/60";
export const ROTA_CURRENT_DAY_HEADER = "schedule-today bg-primary/30 border-x-2 border-t-2 border-primary/70";
