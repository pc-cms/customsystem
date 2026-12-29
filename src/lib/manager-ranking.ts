export interface RankingDay {
  casino_id: string;
  business_date: string;
  live: number;
  slots: number;
  drop: number;
  managers: { id: string; name: string; shift: string }[];
}
export interface RankingRow { id: string; name: string; days: number; live: number; rotaOnly: number; drop: number; hold: number | null; casinos: string[] }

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

/** "Name (N), Name (M)" — Night first, then Middle; one entry per person and shift. */
export function formatDayManagers(managers: { name: string; shift: string }[] | null | undefined): string {
  const order = (s: string) => (s === "N" ? 0 : 1);
  return [...(managers ?? [])]
    .sort((a, b) => order(a.shift) - order(b.shift) || a.name.localeCompare(b.name))
    .map((m) => `${m.name} (${m.shift})`)
    .join(", ");
}
