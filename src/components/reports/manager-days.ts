import { formatDayManagers, type RankingDay } from "@/lib/manager-ranking";

export type Assignment = RankingDay["managers"];
export type Day = {
  date: string;
  cells: Record<string, { drop: number; result: number }>;
};
export type Group = { label: string; tables: string[] };
export type Figure = {
  label: string;
  manager: string;
  id: string;
  date: string;
  drop: number;
  result: number;
  shifts: number;
  rotaOnly?: number;
};
export const hold = (drop: number, result: number) =>
  drop > 0 ? ((100 * result) / drop).toFixed(1) + "%" : "—";

export type ShiftFact = {
  id: string;
  day: string;
  signer: string | null;
  amount: number | null;
  drop_amount: number;
  closed: boolean;
};
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
export function managerReport(
  days: Day[],
  groups: Group[],
  roster: Map<string, Assignment>,
  manager: string,
  byTable: boolean,
  facts: ShiftFact[] = [],
  ranked = false,
  restricted = false,
  peaks?: Map<string, number>,
) {
  const rows: Figure[] = [],
    ranking = new Map<string, Figure>();
  let shifts = 0, rotaOnly = 0,
    skipped = 0;
  const byDate = new Map<string, ShiftFact[]>();
  for (const f of facts) {
    const list = byDate.get(f.day) ?? [];
    list.push(f);
    byDate.set(f.day, list);
  }
  const parts = groups.flatMap((g) =>
    byTable ? g.tables.map((label) => ({ label, tables: [label] })) : [g],
  );
  for (const day of days) {
    const assigned = roster.get(day.date) ?? [];
    const all = Object.values(day.cells);
    const daily: Figure[] = [];
    for (const part of parts) {
      const cells = part.tables.map((t) => day.cells[t]).filter(Boolean);
      if (!cells.length) continue;
      daily.push({
        date: day.date,
        id: "",
        manager: formatDayManagers(assigned) || "Unassigned",
        label: part.label,
        drop: cells.reduce((n, c) => n + c.drop, 0),
        result: cells.reduce((n, c) => n + c.result, 0),
        shifts: 0,
      });
    }
    if (!ranked && !manager) {
      rows.push(...daily);
      shifts += assigned.length;
      continue;
    }
    const records = byDate.get(day.date) ?? [];
    if (!daily.length) {
      if (records.length && !restricted) skipped++;
      continue;
    }
    // Reconcile the entire day before filtering. Never duplicate an imported day across shifts.
    if (
      !records.length ||
      records.some(
        (f) =>
          !f.closed || f.amount == null || !Number.isFinite(Number(f.amount)),
      ) ||
      Math.abs(
        records.reduce((n, f) => n + Number(f.amount), 0) -
          all.reduce((n, c) => n + c.result, 0),
      ) > 0.005 ||
      (peaks && (!peaks.has(day.date) || Math.abs(
        records.reduce((n, f) => n + Number(f.drop_amount), 0) - peaks.get(day.date)!
      ) > 0.005)) ||
      (records.length > 1 && restricted)
    ) {
      skipped++;
      continue;
    }
    // Only a sole unopposed roster assignment can stand in for a missing signature.
    const inferred = records.length === 1 && !records[0].signer && assigned.length === 1;
    const matches = records.map((f) => inferred ? assigned :
      assigned.filter(
        (a) => f.signer && normalize(a.name) === normalize(f.signer),
      ),
    );
    if (
      matches.some((m) => m.length !== 1) ||
      new Set(matches.map((m) => m[0].id)).size !== records.length
    ) {
      skipped++;
      continue;
    }
    records.forEach((f, i) => {
      const a = matches[i][0];
      if (manager && a.id !== manager) return;
      const row = ranking.get(a.id) ?? {
        label: a.name,
        id: a.id,
        manager: a.name,
        shifts: 0,
        drop: 0,
        result: 0,
        date: "",
      };
      if (inferred) {
        rotaOnly++;
        row.rotaOnly = (row.rotaOnly ?? 0) + 1;
      }
      row.shifts++;
      shifts++;
      const detail =
        restricted && records.length === 1
          ? daily
          : [
              {
                date: day.date,
                label: "All tables · " + a.shift,
                drop: Number(f.drop_amount),
                result: Number(f.amount),
              },
            ];
      for (const d of detail) {
        rows.push({
          ...d,
          id: a.id,
          manager: formatDayManagers([a]) + (inferred ? " · Rota" : ""),
          shifts: 1,
        });
        row.drop += d.drop;
        row.result += d.result;
      }
      ranking.set(a.id, row);
    });
  }
  return { rows, ranking: [...ranking.values()], shifts, skipped, rotaOnly };
}

// Dashboard eligibility is limited to locked days. Reuse Statistics attribution,
// including its reconciliation checks, without allocating Slots to a person.
export function rankManagers(days: RankingDay[], facts: Map<string,ShiftFact[]>) {
  const totals = new Map<string,import("@/lib/manager-ranking").RankingRow>();
  let skipped=0;
  for (const casino of new Set(days.map(d=>d.casino_id))) {
    const site=days.filter(d=>d.casino_id===casino);
    const report=managerReport(site.map(d=>({date:d.business_date,cells:{all:{drop:Number(d.drop),result:Number(d.live)}}})),
      [{label:"Casino",tables:["all"]}],new Map(site.map(d=>[d.business_date,d.managers])),
      "",false,facts.get(casino)??[],true,false,new Map(site.map(d=>[d.business_date,Number(d.drop)])));
    skipped+=report.skipped;
    for(const src of report.ranking){
      const row=totals.get(src.id)??{id:src.id,name:src.manager,days:0,live:0,drop:0,hold:null,casinos:[] as string[],rotaOnly:0};
      row.casinos.push(casino);
      row.live+=src.result;
      row.days+=src.shifts;
      row.rotaOnly+=src.rotaOnly??0;
      row.drop+=src.drop;
      row.hold=row.drop>0?100*row.live/row.drop:null;
      totals.set(src.id,row);
    }
  }
  return {rows:[...totals.values()].sort((a,b)=>b.live-a.live),skipped};
}
