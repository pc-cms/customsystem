export const GRAPHICS_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export type MonthlyGraphics = { m: number; dropTable: number | null; resultTable: number | null; dropSlots: number | null; resultSlots: number | null; headCount: number; uniquePlayers: number; newPlayers: number };
export type TableGraphics = { m: number; tableId: string; name: string | null; game: string | null; drop: number | null; result: number | null };
export type GraphicsData = { monthly: MonthlyGraphics[]; tables: TableGraphics[]; year: number };
export function graphicsHold(drop: number | null, result: number | null): number | null {
  return drop != null && drop > 0 && result != null ? result / drop * 100 : null;
}
export function graphicsSlotsResult(row: { cashdesk_win: number | null; players_card_balance: number | null; slots_result: number | null }, historicalArusha = false): number | null {
  // Saved final CashDesk already includes Out − In; Card Balance is not deducted for Graphics.
  return historicalArusha || row.cashdesk_win == null ? row.slots_result : row.cashdesk_win;
}
export function graphicsSlotsDrop(closing: number | null, manual: number | null): number | null {
  return closing != null && closing !== 0 ? closing : manual ?? closing;
}
export function eatYearMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Africa/Dar_es_Salaam', year: 'numeric', month: 'numeric' }).formatToParts(now);
  return { year: Number(parts.find(p => p.type === 'year')!.value), month: Number(parts.find(p => p.type === 'month')!.value) };
}
export function completedGraphicsMonths(year: number, now = new Date()) {
  const current = eatYearMonth(now);
  return year < current.year ? 12 : year === current.year ? current.month - 1 : 0;
}
export function graphicsPoints(data: MonthlyGraphics[], year: number, now = new Date()) {
  const last = completedGraphicsMonths(year, now);
  return GRAPHICS_MONTHS.map((month, i) => {
    const row = data.find(p => p.m === i + 1);
    const empty = { month, dropTable: null, resultTable: null, dropSlots: null, resultSlots: null, headCount: null, uniquePlayers: null, newPlayers: null, holdSlots: null, holdTable: null };
    return i >= last || !row ? empty : { ...row, month, holdSlots: graphicsHold(row.dropSlots, row.resultSlots), holdTable: graphicsHold(row.dropTable, row.resultTable) };
  });
}
export function graphicsTablePoints(rows: TableGraphics[], year: number, grouping: 'game' | 'table', metric: 'drop' | 'result', now = new Date()) {
  // IDs keep same-named tables distinct; display names never determine identity.
  const groups = new Map<string, string>();
  for (const r of rows) groups.set(grouping === 'game' ? r.game ?? 'Unknown' : r.tableId, grouping === 'game' ? r.game ?? 'Unknown' : r.name ?? 'Unknown');
  const entries = [...groups].sort((a,b) => a[1].localeCompare(b[1], 'en', { numeric: true }));
  const last = completedGraphicsMonths(year, now);
  const points = GRAPHICS_MONTHS.map((month, i) => {
    const point: Record<string, string | number | null> = { month };
    entries.forEach(([id], j) => {
      const values = rows.filter(r => r.m === i + 1 && (grouping === 'game' ? r.game ?? 'Unknown' : r.tableId) === id).map(r => r[metric]).filter((v): v is number => v != null);
      point[`series${j}`] = i < last && values.length ? values.reduce((a,b) => a + b, 0) : null;
    });
    return point;
  });
  return { points, series: entries.map(([,name],i) => ({ key: `series${i}`, name })) };
}
