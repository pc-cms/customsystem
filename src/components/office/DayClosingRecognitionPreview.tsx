import { formatNumberSpaces } from "@/lib/currency";
import { totalCashdeskRecognition, type RecognitionRow } from "@/lib/day-closing-reconciliation";

const signed = (amount: number) => `${amount > 0 ? "+" : ""}${formatNumberSpaces(amount)}`;

/** Explicitly read-only: render an approved-for-preview, checked manifest, never post it. */
export function DayClosingRecognitionPreview({ rows }: { rows: RecognitionRow[] }) {
  const total = totalCashdeskRecognition(rows);
  return (
    <section aria-label="Cashdesk variance recognition preview" className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Preview only · not applied. Raw is the stored cashier variance. Recognized excludes held shifts.
        Replacing a matched manual entry removes its signed contribution once; cash counts are unchanged.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b text-left">
              <th className="px-2 py-1">Business day</th>
              <th className="px-2 py-1">Module</th>
              <th className="px-2 py-1 text-right">Raw variance</th>
              <th className="px-2 py-1 text-right">Recognized</th>
              <th className="px-2 py-1 text-right">Counter-entry</th>
              <th className="px-2 py-1 text-right">Expected Δ</th>
              <th className="px-2 py-1">Decision / exception</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.shift.id} className="border-b">
                <td className="px-2 py-1 whitespace-nowrap">{r.shift.day}</td>
                <td className="px-2 py-1">{r.shift.module}</td>
                <td className="px-2 py-1 text-right font-mono">{r.shift.balance == null ? "—" : signed(r.shift.balance)}</td>
                <td className="px-2 py-1 text-right font-mono">{r.decision === "hold" || r.decision === "unreviewed" ? "—" : signed(r.recognized)}</td>
                <td className="px-2 py-1 text-right font-mono">{r.counterIds.length ? signed(r.replacement) : "—"}</td>
                <td className="px-2 py-1 text-right font-mono">{signed(r.expectedDelta)}</td>
                <td className="px-2 py-1" title={r.reason}>{r.decision === "hold" || r.decision === "unreviewed" ? `Hold · ${r.reason}` : r.decision === "replace" ? "Replace reviewed counter-entry" : "Recognize"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td colSpan={2} className="px-2 py-1">Month total</td>
              <td className="px-2 py-1 text-right font-mono">{signed(total.raw)}{total.unknown ? "*" : ""}</td>
              <td className="px-2 py-1 text-right font-mono">{signed(total.recognized)}</td>
              <td className="px-2 py-1 text-right font-mono">{signed(total.replacement)}</td>
              <td className="px-2 py-1 text-right font-mono">{signed(total.expectedDelta)}</td>
              <td className="px-2 py-1">{total.held} held · {total.unknown} missing</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {total.unknown > 0 && <p className="text-xs text-muted-foreground">* Raw total includes recorded balances only; missing values are not zero.</p>}
    </section>
  );
}
