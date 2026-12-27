import { type ReactNode } from "react";
import { AttendanceLegend } from "@/components/attendance/AttendanceToolbar";
import { type ShiftCode } from "@/hooks/use-shift-codes";
import { getShiftColor } from "@/lib/shift-colors";
import { groupShiftLegend } from "@/lib/shift-legend";

const periods = ["Morning", "Middle", "Night"] as const;

export function ShiftCodesLegend({ attendance = false, codes, configured, labels, children }: {
  attendance?: boolean;
  codes: readonly string[];
  configured: readonly ShiftCode[];
  labels: Readonly<Record<string, string>>;
  children?: ReactNode;
}) {
  const groups = groupShiftLegend(codes, configured, labels);
  const badges = (items: typeof groups.Morning) => items.map(({ code, label }) => (
    <li key={code} className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] ${getShiftColor(code)}`}>
      <strong>{code}</strong>
      <span>{label}</span>
    </li>
  ));
  return (
    <AttendanceLegend>
      {attendance ? <div className="flex flex-wrap items-center gap-3 text-xs">
        <span>Hours · h or h:mm</span><span>◷ Open</span><span>! Review</span><span>Blank · No record</span>
      </div> : <details>
        <summary className="cursor-pointer text-xs font-medium">Shift codes · {codes.join(" · ")}</summary>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {periods.map(period => (
          <section key={period} aria-label={period} className="rounded border border-border/60 p-2">
            <h3 className="mb-1 text-xs font-semibold">{period}</h3>
            {groups[period].length
              ? <ul className="flex flex-wrap gap-1">{badges(groups[period])}</ul>
              : <span className="text-xs text-muted-foreground">—</span>}
          </section>
        ))}
      </div>
      {groups.Other.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Other</h3>
          <ul className="flex flex-wrap gap-1">{badges(groups.Other)}</ul>
        </div>
      )}
      </details>}
      {children}
    </AttendanceLegend>
  );
}
