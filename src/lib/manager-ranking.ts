export interface RankingDay {
  casino_id: string;
  business_date: string;
  live: number;
  slots: number;
  drop: number;
  managers: { id: string; name: string; shift: string }[];
}
export interface RankingRow { id: string; name: string; days: number; live: number; slots: number; total: number; drop: number; hold: number | null; casinos: string[] }

/** Presentation-only filters: never remove managers before allocating a day's shares. */
export function filterRankingDays(days: RankingDay[], filters: { casino: string; manager: string; live: string; slots: string; search: string }, casinoName: (id: string) => string): RankingDay[] {
  const search = filters.search.trim().toLocaleLowerCase();
  const matchesResult = (value: number, filter: string) => filter === "positive" ? Number(value) > 0 : filter === "negative" ? Number(value) < 0 : filter === "zero" ? Number(value) === 0 : true;
  return days.filter((day) =>
    (filters.casino === "all" || day.casino_id === filters.casino) &&
    (filters.manager === "all" || day.managers.some((m) => m.id === filters.manager)) &&
    matchesResult(day.live, filters.live) && matchesResult(day.slots, filters.slots) &&
    (!search || `${casinoName(day.casino_id)} ${formatDayManagers(day.managers)}`.toLocaleLowerCase().includes(search)),
  );
}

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
        const row = acc.get(m.id) ?? { id: m.id, name: m.name, days: 0, live: 0, slots: 0, total: 0, drop: 0, hold: null, casinos: [] };
        if (!row.casinos.includes(day.casino_id)) row.casinos.push(day.casino_id);
        row.days += 1;
        row.live += Number(day.live) * share;
        row.slots += Number(day.slots) * share;
        row.drop += Number(day.drop || 0) * share;
        row.total = row.live + row.slots;
        row.hold = row.drop > 0 ? (row.live / row.drop) * 100 : null;
        acc.set(m.id, row);
      }
    }
  }
  return [...acc.values()].sort((a, b) => b.live - a.live);
}

/** "Name (N), Name (M)" — Night first, then Middle; one entry per person and shift. */
export function formatDayManagers(managers: { name: string; shift: string }[] | null | undefined): string {
  const order = (s: string) => (s === "N" ? 0 : 1);
  return [...(managers ?? [])]
    .sort((a, b) => order(a.shift) - order(b.shift) || a.name.localeCompare(b.name))
    .map((m) => `${m.name} (${m.shift})`)
    .join(", ");
}
