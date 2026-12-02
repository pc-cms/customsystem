/**
 * Date-only helpers for the lottery reports. Everything works on plain
 * "YYYY-MM-DD" strings through UTC arithmetic, so the browser timezone can
 * never shift a period boundary. "Today" must come from getBusinessDate().
 */

/** Slot Lottery week: Wednesday → Tuesday. */
export const SLOT_WEEK_START = 3;
/** Live week: Friday → Thursday. */
export const LIVE_WEEK_START = 5;

export const isIsoDate = (s: unknown): s is string => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

export const addDaysIso = (iso: string, n: number): string => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** 0 = Sunday … 6 = Saturday. */
export const weekdayOfIso = (iso: string): number => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** Inclusive day count between two dates (same day = 1). */
export const daysInclusive = (fromIso: string, toIso: string): number => {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000) + 1;
};

/** First day of the week (starting on `startWeekday`) that contains `iso`. */
export const weekStartOnOrBefore = (iso: string, startWeekday: number): string =>
  addDaysIso(iso, -((weekdayOfIso(iso) - startWeekday + 7) % 7));

/** Start of the newest week whose seven days are all before `todayIso`. */
export const latestCompleteWeekStart = (todayIso: string, startWeekday: number): string =>
  addDaysIso(weekStartOnOrBefore(todayIso, startWeekday), -7);
