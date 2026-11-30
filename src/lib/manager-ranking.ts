export interface RankingDay {
  casino_id: string;
  business_date: string;
  live: number;
  slots: number;
  managers: { id: string; name: string; shift: string }[];
}
export interface RankingRow { id: string; name: string; days: number; live: number; slots: number; total: number }

/** Night (N) and Middle (M) managers share a closed day's result: both present = 50/50, one shift only = 100%. */
export function rankManagers(days: RankingDay[]): RankingRow[] {
  const acc = new Map<string, RankingRow>();
  for (const day of days) {
    const groups = ["N", "M"]
      .map((s) => day.managers.filter((m) => m.shift === s))
      .filter((g) => g.length > 0);
    for (const group of groups) {
      const share = 1 / groups.length / group.length;
      for (const m of group) {
        const row = acc.get(m.id) ?? { id: m.id, name: m.name, days: 0, live: 0, slots: 0, total: 0 };
        row.days += 1;
        row.live += Number(day.live) * share;
        row.slots += Number(day.slots) * share;
        row.total = row.live + row.slots;
        acc.set(m.id, row);
      }
    }
  }
  return [...acc.values()].sort((a, b) => b.total - a.total);
}
