/**
 * LotteryPrint — the printed Name + Tickets list shared by Live and Slot
 * Lottery. A4 portrait (scoped named page in index.css), white with light-blue
 * headings, two vertical columns of 28 rows per page; longer lists continue on
 * further pages instead of being clipped. Zero-ticket rows are never printed.
 */
import PrintPortal from "@/components/cage/PrintPortal";

export const PRINT_ROWS_PER_COLUMN = 28;
const ROW_H = "8.4mm";
const BLUE_BG = "#dbeafe";
const BLUE_LINE = "#93c5fd";

export interface LotteryPrintRow {
  key: string;
  name: string;
  tickets: number;
}

/** Split rows into pages of two columns, filling the left column first. */
export const paginateLotteryPrint = <T,>(rows: T[], perColumn = PRINT_ROWS_PER_COLUMN): Array<[T[], T[]]> => {
  const pages: Array<[T[], T[]]> = [];
  for (let i = 0; i < rows.length; i += perColumn * 2) {
    const page = rows.slice(i, i + perColumn * 2);
    const left = Math.min(perColumn, Math.ceil(page.length / 2));
    pages.push([page.slice(0, left), page.slice(left)]);
  }
  return pages;
};

const cell: React.CSSProperties = { padding: "0 3mm", height: ROW_H, verticalAlign: "middle" };

const Column = ({ rows }: { rows: LotteryPrintRow[] }) => (
  <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: "12.5px" }}>
    <thead>
      <tr style={{ background: BLUE_BG }}>
        <th style={{ ...cell, textAlign: "left", fontWeight: 700, borderBottom: `1px solid ${BLUE_LINE}` }}>Name</th>
        <th style={{ ...cell, textAlign: "right", fontWeight: 700, width: "22mm", borderBottom: `1px solid ${BLUE_LINE}` }}>Tickets</th>
      </tr>
    </thead>
    <tbody>
      {rows.map((r) => (
        <tr key={r.key} style={{ borderBottom: "1px solid #e5e7eb" }}>
          <td style={{ ...cell, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</td>
          <td style={{ ...cell, textAlign: "right", fontWeight: 700, fontFamily: "monospace" }}>{r.tickets}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export const LotteryPrint = ({
  title, casinoName, periodLabel, statusLabel, rows,
}: {
  title: string;
  casinoName: string;
  periodLabel: string;
  /** "Final — all days closed", "Historical calculation" or "Not final — …": printed with the list. */
  statusLabel?: string;
  rows: LotteryPrintRow[];
}) => {
  const printable = rows.filter((r) => r.tickets >= 1);
  const totalTickets = printable.reduce((s, r) => s + r.tickets, 0);
  const pages = paginateLotteryPrint(printable);
  return (
    <PrintPortal>
      <div className="lottery-print-area" style={{ background: "#fff", fontFamily: "Arial, Helvetica, sans-serif" }}>
        {pages.map(([left, right], pi) => (
          <div
            key={pi}
            className="lottery-print-page"
            style={{ breakAfter: pi < pages.length - 1 ? "page" : "auto", breakInside: "avoid" }}
          >
            <div
              style={{
                display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "4mm",
                background: BLUE_BG, border: `1px solid ${BLUE_LINE}`, borderRadius: "2mm",
                padding: "2.5mm 4mm", marginBottom: "3mm",
              }}
            >
              <div style={{ fontSize: "17px", fontWeight: 700 }}>
                {title}{casinoName ? ` — ${casinoName}` : ""}
                {statusLabel && (
                  <div style={{ fontSize: "10.5px", fontWeight: 400, marginTop: "0.6mm" }}>{statusLabel}</div>
                )}
              </div>
              <div style={{ fontSize: "12px", textAlign: "right" }}>
                {periodLabel} · Total tickets: <b>{totalTickets}</b>
                {pages.length > 1 ? ` · Page ${pi + 1} of ${pages.length}` : ""}
              </div>
            </div>
            <div style={{ display: "flex", gap: "6mm", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0 }}><Column rows={left} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>{right.length > 0 && <Column rows={right} />}</div>
            </div>
          </div>
        ))}
      </div>
    </PrintPortal>
  );
};
