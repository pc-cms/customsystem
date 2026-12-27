import { useIsMobile } from "@/hooks/use-mobile";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import PrintPortal from "@/components/cage/PrintPortal";
import { SmartTable, type SmartTableProps } from "@/components/ui/smart-table";
import { fmtDateOnly } from "@/lib/format-date";

const labels: Record<string, string> = {
  source: "Source",
  category: "Category",
  target: "Target / Player",
  description: "Description",
  status: "Status",
};

type Props<T> = SmartTableProps<T> & { casinoName: string; from: string; to: string };

export function ExpenseHistoryTable<T>({ casinoName, from, to, ...table }: Props<T>) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // Mount every filtered row for the browser snapshot, including rows outside
    // the virtual viewport. Keep the screen table and its scroll position intact.
    const prepare = () => flushSync(() => setPrinting(true));
    const finish = () => setPrinting(false);
    window.addEventListener("beforeprint", prepare);
    window.addEventListener("afterprint", finish);
    return () => {
      window.removeEventListener("beforeprint", prepare);
      window.removeEventListener("afterprint", finish);
    };
  }, []);

  const desktop = !useIsMobile();
  const amount = table.columns.findIndex(col => col.key === "amount" && !col.hidden);
  const summary = amount > 0 && table.footerRows?.length && !table.loading && table.data.length ? (
    <dl aria-label="History totals" className="expense-totals">
      {table.footerRows.map(row => (
        <div key={row.key}>
          <dt>{row.cell(table.columns[0], 0)}</dt>
          <dd>{row.cell(table.columns[amount], amount)}</dd>
        </div>
      ))}
    </dl>
  ) : null;
  return (
    <>
      {!desktop && summary}
      <SmartTable
        {...table}
        totalsAbove={desktop}
        totalsContent={desktop ? summary : undefined}
        footerRows={!desktop && summary ? undefined : table.footerRows}
      />
      <PrintPortal>
        {printing && (
          <section className="expense-history-print hidden print:block">
            <style>{`
              @media print {
                body:has(.expense-history-print) > :not(.cms-print-root:has(.expense-history-print)) { display: none !important; }
                body:has(.expense-history-print) > .cms-print-root { position: static !important; }
                .expense-history-print :is(thead, tfoot) { position: static; }
                .expense-history-print thead { display: table-header-group; }
                .expense-history-print tfoot { display: table-row-group; }
                .expense-history-print tr { break-inside: avoid; }
                .expense-history-print :is(th, td) { padding: 1mm; border-bottom: 1px solid #bbb; }
                .expense-history-print :is(th, td, span, a, div) {
                  font-size: 9pt; line-height: 1.3; white-space: normal; overflow-wrap: anywhere;
                  overflow: visible; max-width: none !important;
                }
                .expense-history-print svg { display: none; }
              }
            `}</style>
            <h1>{casinoName} · Expenses</h1>
            <p>{fmtDateOnly(from)}{from !== to && ` – ${fmtDateOnly(to)}`} · {table.data.length} records</p>
            <SmartTable
              {...table}
              columns={table.columns
                .filter(col => col.key !== "actions")
                .map(col => ({ ...col, header: labels[col.key] ?? col.header }))}
              virtualize={false}
              scroll={false}
              bare
            />
          </section>
        )}
      </PrintPortal>
    </>
  );
}
