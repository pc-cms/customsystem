import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { useManagerRanking } from "@/hooks/use-manager-ranking";
import { rankManagers } from "../reports/manager-days";
import { formatDayManagers, filterRankingDays, type RankingRow, type RankingDay } from "@/lib/manager-ranking";
import { fmtDate } from "@/lib/format-date";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/hooks/use-debounce";
import { formatMoneyFull } from "@/lib/format-money";
import type { CasinoRef } from "@/hooks/use-boss-monthly-report";

const money = (n: number) => (
  <span className={n < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{formatMoneyFull(Math.round(n))}</span>
);

interface Props { casinos: CasinoRef[]; year: number; month: number }

export function ManagerRankingPanel({ casinos, year, month }: Props) {
  const [params, setParams] = useSearchParams();
  const getFilter = (key: string) => params.get(`day_${key}`) || "all";
  const search = params.get("day_search") || "";
  const debouncedSearch = useDebouncedValue(search, 250);
  const setFilter = (key: string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (!value || value === "all") next.delete(`day_${key}`);
    else next.set(`day_${key}`, value);
    return next;
  }, { replace: true });
  const [casinoFilter, setCasinoFilter] = useState<string>("all");
  const ids = useMemo(
    () => (casinoFilter === "all" ? casinos.map((c) => c.id) : [casinoFilter]),
    [casinos, casinoFilter],
  );
  const monthFrom = `${year}-${String(month).padStart(2, "0")}-01`;
  const monthTo = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  // Period defaults to the report month and follows it; From/To narrow or widen it.
  const [range, setRange] = useState<{ key: string; from: string; to: string } | null>(null);
  const monthKey = `${year}-${month}`;
  const from = range?.key === monthKey && range.from ? range.from : monthFrom;
  const to = range?.key === monthKey && range.to ? range.to : monthTo;
  const { data: result, isLoading, isError } = useManagerRanking(ids, from, to, from <= to);
  const data=result?.days??[];
  const {rows,skipped}=useMemo(()=>rankManagers(result?.days??[],result?.facts??new Map()),[result]);
  const managers = useMemo(() => [...new Map(data.flatMap((d) => d.managers).map((m) => [m.id, m])).values()].sort((a, b) => a.name.localeCompare(b.name)), [data]);
  const dayRows = filterRankingDays(data, {
    casino: getFilter("casino"), manager: getFilter("manager"), live: getFilter("live"), slots: getFilter("slots"), search: debouncedSearch,
  }, (id) => casinos.find((c) => c.id === id)?.name || "").sort((a, b) => b.business_date.localeCompare(a.business_date) || a.casino_id.localeCompare(b.casino_id));

  const casinoNames = (ids: string[]) => ids.map((id) => casinos.find((c) => c.id === id)?.name ?? "·").join(", ");
  const columns: ColumnDef<RankingRow>[] = [
    { key: "name", header: "Name", type: "name", accessor: (r) => r.rotaOnly ? r.name+" · Rota "+r.rotaOnly : r.name, sortValue: (r) => r.name },
    { key: "casino", header: "Casino", type: "name", accessor: (r) => casinoNames(r.casinos), sortValue: (r) => casinoNames(r.casinos) },
    { key: "days", header: "Shifts", type: "int", accessor: (r) => r.days, sortValue: (r) => r.days },
    { key: "drop", header: "Casino Drop", type: "money", accessor: (r) => formatMoneyFull(Math.round(r.drop)), sortValue: (r) => r.drop },
    { key: "live", header: "Live Game", type: "money", accessor: (r) => money(r.live), sortValue: (r) => r.live },
    { key: "hold", header: "Casino Hold", type: "money", accessor: (r) => (r.hold == null ? "·" : `${r.hold.toFixed(1)}%`), sortValue: (r) => r.hold ?? -Infinity },
    { key: "avg", header: "AVG Per Shift", type: "money", accessor: (r) => money(r.days ? r.live / r.days : 0), sortValue: (r) => (r.days ? r.live / r.days : 0) },
  ];

  const casinoName = (id: string) => casinos.find((c) => c.id === id)?.name ?? "·";
  const dayColumns: ColumnDef<RankingDay>[] = [
    { key: "date", header: "Date", type: "date", accessor: (r) => fmtDate(r.business_date), sortValue: (r) => r.business_date },
    { key: "casino", header: "Casino", type: "name", accessor: (r) => casinoName(r.casino_id), sortValue: (r) => casinoName(r.casino_id) },
    { key: "manager", header: "Manager", type: "name", accessor: (r) => formatDayManagers(r.managers) || "·", sortValue: (r) => formatDayManagers(r.managers) },
    { key: "drop", header: "Casino Drop", type: "money", accessor: (r) => formatMoneyFull(Math.round(Number(r.drop || 0))), sortValue: (r) => Number(r.drop || 0) },
    { key: "live", header: "Live Game", type: "money", accessor: (r) => money(Number(r.live)), sortValue: (r) => Number(r.live) },
    { key: "slots", header: "Slots", type: "money", accessor: (r) => money(Number(r.slots)), sortValue: (r) => Number(r.slots) },
  ];

  return (
    <section className="mt-6 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider">Manager Ranking</h2>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" aria-label="Ranking from" className="h-8 w-[150px]" value={from} max={to}
              onChange={(e) => setRange({ key: monthKey, from: e.target.value, to })} />
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" aria-label="Ranking to" className="h-8 w-[150px]" value={to} min={from}
              onChange={(e) => setRange({ key: monthKey, from, to: e.target.value })} />
          </label>
        <select
          aria-label="Ranking casino"
          className="h-8 rounded-md border bg-background px-2 text-sm"
          value={casinoFilter}
          onChange={(e) => setCasinoFilter(e.target.value)}
        >
          <option value="all">All</option>
          {casinos.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        </div>
      </div>
      {isError && <p role="alert">Unable to verify shift results.</p>}
      {skipped>0 && <p role="status">Excluded days without a verified match · {skipped}</p>}
      <SmartTable data={rows} columns={columns} rowKey={(r) => r.id} loading={isLoading} empty="·" />
      <h3 className="pt-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">By Day</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Casino
          <select aria-label="By Day casino" className="h-8 rounded-md border bg-background px-2 text-sm text-foreground" value={getFilter("casino")} onChange={(e) => setFilter("casino", e.target.value)}>
            <option value="all">All casinos</option>
            {casinos.filter((c) => ids.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Manager
          <select aria-label="By Day manager" className="h-8 max-w-full rounded-md border bg-background px-2 text-sm text-foreground" value={getFilter("manager")} onChange={(e) => setFilter("manager", e.target.value)}>
            <option value="all">All managers</option>
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        {[{ key: "live", label: "Live Game" }, { key: "slots", label: "Slots" }].map(({ key, label }) => <label key={key} className="flex flex-col gap-1 text-xs text-muted-foreground">{label}
          <select aria-label={`By Day ${label}`} className="h-8 rounded-md border bg-background px-2 text-sm text-foreground" value={getFilter(key)} onChange={(e) => setFilter(key, e.target.value)}>
            <option value="all">All results</option><option value="positive">Positive</option><option value="negative">Negative</option><option value="zero">Zero</option>
          </select>
        </label>)}
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">Search
          <Input aria-label="By Day search" placeholder="Casino or manager" className="h-8 min-w-[160px]" value={search} onChange={(e) => setFilter("search", e.target.value)} />
        </label>
        <Button variant="outline" size="sm" onClick={() => setParams((previous) => {
          const next = new URLSearchParams(previous);
          for (const key of ["casino", "manager", "live", "slots", "search"]) next.delete(`day_${key}`);
          return next;
        }, { replace: true })}>Reset filters</Button>
      </div>
      <SmartTable data={dayRows} columns={dayColumns.map((c) => ({ ...c, ariaSort: params.get("day_sort") === c.key ? (params.get("day_order") === "desc" ? "descending" as const : "ascending" as const) : "none" as const }))}
        sort={params.get("day_sort") ? { key: params.get("day_sort")!, dir: params.get("day_order") === "desc" ? "desc" : "asc" } : null}
        onSortChange={(sort) => setParams((previous) => {
          const next = new URLSearchParams(previous);
          if (sort) { next.set("day_sort", sort.key); next.set("day_order", sort.dir); }
          else { next.delete("day_sort"); next.delete("day_order"); }
          return next;
        }, { replace: true })}
        rowKey={(r) => `${r.casino_id}-${r.business_date}`} loading={isLoading} empty="·" />
    </section>
  );
}
