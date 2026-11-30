import { useMemo, useState } from "react";
import { SmartTable, type ColumnDef } from "@/components/ui/smart-table";
import { useManagerRanking } from "@/hooks/use-manager-ranking";
import { rankManagers, type RankingRow } from "@/lib/manager-ranking";
import { formatMoneyFull } from "@/lib/format-money";
import type { CasinoRef } from "@/hooks/use-boss-monthly-report";

const money = (n: number) => (
  <span className={n < 0 ? "cms-amount-negative" : "cms-amount-positive"}>{formatMoneyFull(Math.round(n))}</span>
);

interface Props { casinos: CasinoRef[]; year: number; month: number }

export function ManagerRankingPanel({ casinos, year, month }: Props) {
  const [casinoFilter, setCasinoFilter] = useState<string>("all");
  const ids = useMemo(
    () => (casinoFilter === "all" ? casinos.map((c) => c.id) : [casinoFilter]),
    [casinos, casinoFilter],
  );
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const { data = [], isLoading } = useManagerRanking(ids, from, to, true);
  const rows = useMemo(() => rankManagers(data), [data]);

  const columns: ColumnDef<RankingRow>[] = [
    { key: "rank", header: "#", type: "int", accessor: (_r, i) => i + 1 },
    { key: "name", header: "Manager", type: "name", accessor: (r) => r.name, sortValue: (r) => r.name },
    { key: "days", header: "Shifts", type: "int", accessor: (r) => r.days, sortValue: (r) => r.days },
    { key: "total", header: "Total", type: "money", accessor: (r) => money(r.total), sortValue: (r) => r.total },
    { key: "avg", header: "Avg / Day", type: "money", accessor: (r) => money(r.days ? r.total / r.days : 0), sortValue: (r) => (r.days ? r.total / r.days : 0) },
    { key: "live", header: "Live Game", type: "money", accessor: (r) => money(r.live), sortValue: (r) => r.live },
    { key: "drop", header: "Drop", type: "money", accessor: (r) => formatMoneyFull(Math.round(r.drop)), sortValue: (r) => r.drop },
    { key: "hold", header: "Hold %", type: "money", accessor: (r) => (r.hold == null ? "·" : `${r.hold.toFixed(1)}%`), sortValue: (r) => r.hold ?? -Infinity },
    { key: "slots", header: "Slots", type: "money", accessor: (r) => money(r.slots), sortValue: (r) => r.slots },
  ];

  return (
    <section className="mt-6 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider">Manager Ranking</h2>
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
      <SmartTable data={rows} columns={columns} rowKey={(r) => r.id} loading={isLoading} empty="·" />
    </section>
  );
}
