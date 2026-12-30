import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ExpenseHistoryTable } from "@/components/expenses/ExpenseHistoryTable";
import { DateRangePresets, type DatePreset } from "@/components/ui/date-range-presets";
import "@/index.css";
import "@/components/layout/desktop.css";
const rows = Array.from({ length: 510 }, (_, i) => ({ id: i + 1, date: "2026-12-" + String(Math.floor(i / 17) + 1).padStart(2, "0"), amount: 100 }));
document.documentElement.classList.toggle("dark", new URLSearchParams(location.search).get("theme") === "dark");
function App() {
    const [period, setPeriod] = useState({ preset: "day" as DatePreset, from: "2026-12-30", to: "2026-12-30" });
    const selected = rows.filter(r => r.date >= period.from && r.date <= period.to);
    return <div className="flex h-screen overflow-hidden"><div className="flex-1 min-w-0 flex flex-col overflow-hidden relative"><main data-standard data-page="/expenses" className="flex-1 min-h-0 overflow-y-auto"><div className="expenses-workspace p-4"><h1>Expenses synthetic scroll QA</h1><section className="cms-panel"><div className="flex flex-wrap p-2 gap-2"><h3>History · {selected.length} records</h3><DateRangePresets className="max-md:grid max-md:grid-cols-[auto_1fr_auto] max-md:w-full [&>div]:flex-wrap max-md:[&>div:first-of-type]:justify-center max-md:[&>div:last-child:not(:first-of-type)]:col-span-full max-md:[&>div>button]:px-2" {...period} onChange={setPeriod}/></div><ExpenseHistoryTable label="Expense history" casinoName="Synthetic" from={period.from} to={period.to} data={selected} rowKey={r => r.id} sort={{ key: "date", dir: "desc" }} columns={[{ key: "date", header: "Business date", accessor: r => r.date, sortValue: r => r.date, type: "date" }, { key: "description", header: "Description", accessor: r => <span data-expense-id={r.id}>Synthetic expense {r.id}</span> }, { key: "amount", header: "Amount", accessor: r => r.amount, type: "money" }]} footerRows={[{ key: "total", cell: (_, i) => i === 0 ? "Total Expenses" : i === 2 ? selected.length * 100 : null }]}/></section></div></main></div></div>;
}
;
createRoot(document.getElementById("root")!).render(<App />);
