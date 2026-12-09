/**
 * LotteryPrint — the printed Name + Tickets list shared by Live and Slot
 * Lottery. Always ONE A4 landscape sheet (scoped named page in index.css),
 * white with light-blue headings. The number of columns and the text size are
 * chosen so that every row fits on the sheet and every name is printed in
 * full. Zero-ticket rows are never printed.
 */
import PrintPortal from "@/components/cage/PrintPortal";

const BLUE_BG = "#dbeafe";
const BLUE_LINE = "#93c5fd";

/** A4 landscape minus the 8mm page margin on every side. */
const SHEET_W_MM = 281;
const SHEET_H_MM = 194;
/** Title band, its margin and a safety allowance so the sheet never spills over. */
const HEADER_MM = 20;
const COLUMN_GAP_MM = 4;
const CELL_PAD_MM = 1.2;
const PX_PER_MM = 96 / 25.4;
const MAX_FONT_PX = 12.5;
const MAX_ROW_MM = 8.4;
const MAX_COLUMNS = 12;
/** Width reserved for the Tickets column, in text sizes. */
const TICKETS_EM = 4.6;

export interface LotteryPrintRow {
  key: string;
  name: string;
  tickets: number;
}

export interface LotteryPrintLayout {
  columns: number;
  rowsPerColumn: number;
  rowMm: number;
  fontPx: number;
}

/** Approximate printed width of a name in Arial, in text sizes. */
const nameWidthEm = (name: string): number => {
  let em = 0;
  for (const ch of name) {
    if (ch === " ") em += 0.3;
    else if (/[MWmw@]/.test(ch)) em += 0.92;
    else if (/[A-Z0-9]/.test(ch)) em += 0.72;
    else if (/[iljtfIr.,'’-]/.test(ch)) em += 0.34;
    else em += 0.58;
  }
  return em;
};

/**
 * Pick the column count that keeps the whole list on one sheet with the
 * largest text: more columns give taller rows but less room for long names.
 */
export const layoutLotteryPrint = (names: string[]): LotteryPrintLayout => {
  const count = Math.max(1, names.length);
  const widestEm = names.reduce((m, n) => Math.max(m, nameWidthEm(n)), nameWidthEm("Name"));
  const bodyMm = SHEET_H_MM - HEADER_MM;
  let best: LotteryPrintLayout | null = null;
  for (let columns = 1; columns <= MAX_COLUMNS; columns++) {
    const rowsPerColumn = Math.ceil(count / columns);
    const rowMm = Math.min(MAX_ROW_MM, bodyMm / (rowsPerColumn + 1));
    const columnMm = (SHEET_W_MM - COLUMN_GAP_MM * (columns - 1)) / columns;
    const byHeight = (rowMm * PX_PER_MM) / 1.3;
    const byWidth = ((columnMm - CELL_PAD_MM * 4) * PX_PER_MM) / (widestEm * 1.04 + TICKETS_EM);
    const fontPx = Math.min(MAX_FONT_PX, byHeight, byWidth);
    if (!best || fontPx > best.fontPx + 0.01) best = { columns, rowsPerColumn, rowMm, fontPx };
  }
  return best!;
};

/** Split rows into columns, filling each column top to bottom before the next. */
export const splitLotteryPrintColumns = <T,>(rows: T[], rowsPerColumn: number): T[][] => {
  const columns: T[][] = [];
  for (let i = 0; i < rows.length; i += rowsPerColumn) columns.push(rows.slice(i, i + rowsPerColumn));
  return columns;
};

const Column = ({ rows, layout }: { rows: LotteryPrintRow[]; layout: LotteryPrintLayout }) => {
  const cell: React.CSSProperties = {
    padding: `0 ${CELL_PAD_MM}mm`, height: `${layout.rowMm}mm`, verticalAlign: "middle",
    lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden",
  };
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: `${layout.fontPx}px` }}>
      <thead>
        <tr style={{ background: BLUE_BG }}>
          <th style={{ ...cell, textAlign: "left", fontWeight: 700, borderBottom: `1px solid ${BLUE_LINE}` }}>Name</th>
          <th style={{ ...cell, textAlign: "right", fontWeight: 700, width: `${TICKETS_EM}em`, borderBottom: `1px solid ${BLUE_LINE}` }}>Tickets</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} style={{ borderBottom: "1px solid #e5e7eb" }}>
            <td style={cell}>{r.name}</td>
            <td style={{ ...cell, textAlign: "right", fontWeight: 700, fontFamily: "monospace" }}>{r.tickets}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

interface LotteryPrintProps {
  title: string;
  casinoName: string;
  periodLabel: string;
  /** "Final — all days closed", "Historical calculation" or "Not final — …": printed with the list. */
  statusLabel?: string;
  rows: LotteryPrintRow[];
}

/** The sheet itself, without the print portal. */
export const LotteryPrintSheet = ({ title, casinoName, periodLabel, statusLabel, rows }: LotteryPrintProps) => {
  const printable = rows.filter((r) => r.tickets >= 1);
  const totalTickets = printable.reduce((s, r) => s + r.tickets, 0);
  const layout = layoutLotteryPrint(printable.map((r) => r.name));
  const columns = splitLotteryPrintColumns(printable, layout.rowsPerColumn);
  return (
    <div className="lottery-print-area" style={{ background: "#fff", fontFamily: "Arial, Helvetica, sans-serif" }}>
      <div
        className="lottery-print-page"
        style={{ height: `${SHEET_H_MM - 2}mm`, overflow: "hidden", breakInside: "avoid" }}
      >
        <div
          style={{
            display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "4mm",
            background: BLUE_BG, border: `1px solid ${BLUE_LINE}`, borderRadius: "2mm",
            padding: "2mm 4mm", marginBottom: "2.5mm",
          }}
        >
          <div style={{ fontSize: "16px", fontWeight: 700 }}>
            {title}{casinoName ? ` — ${casinoName}` : ""}
            {statusLabel && (
              <div style={{ fontSize: "10.5px", fontWeight: 400, marginTop: "0.6mm" }}>{statusLabel}</div>
            )}
          </div>
          <div style={{ fontSize: "12px", textAlign: "right" }}>
            {periodLabel} · Total tickets: <b>{totalTickets}</b>
          </div>
        </div>
        <div style={{ display: "flex", gap: `${COLUMN_GAP_MM}mm`, alignItems: "flex-start" }}>
          {Array.from({ length: layout.columns }, (_, i) => (
            <div key={i} style={{ flex: 1, minWidth: 0 }}>
              {columns[i]?.length ? <Column rows={columns[i]} layout={layout} /> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const LotteryPrint = (props: LotteryPrintProps) => (
  <PrintPortal>
    <LotteryPrintSheet {...props} />
  </PrintPortal>
);
