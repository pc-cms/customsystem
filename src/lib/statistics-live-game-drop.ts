/** Statistics / Live Game presentation only. Club Poker buy-ins are raw IN,
 * while the canonical Drop is player-day NEP; this is the approved display adjustment. */
type ClubCacheRow = { business_date: string; in_at_table: number | string | null };
export function clubPokerInByDay(rows: ClubCacheRow[]): Record<string, number> {
  const byDay: Record<string, number> = {};
  for (const row of rows) {
    const value = Number(row.in_at_table);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.business_date) || row.in_at_table == null || !Number.isFinite(value) || value < 0) {
      throw new Error("Club Poker Drop unavailable");
    }
    byDay[row.business_date] = (byDay[row.business_date] ?? 0) + value;
  }
  return byDay;
}

export function statisticsLiveGameDrop(nep: number, clubIn: number): number {
  if (!Number.isFinite(nep) || !Number.isFinite(clubIn) || clubIn < 0 || nep < clubIn) {
    throw new Error("Adjusted Drop unavailable: Club Poker IN exceeds reported Drop");
  }
  return nep - clubIn;
}

/** Preserve existing closed-day scope before attempting adjusted Drop. */
export function closedStatisticsDays<T extends { business_date: string }>(rows: T[], closedDates: string[]): T[] {
  const closed = new Set(closedDates);
  return rows.filter(r => closed.has(r.business_date));
}

