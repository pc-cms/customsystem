import { useMemo } from "react";
import { formatCurrency, formatNumberSpaces } from "@/lib/currency";
import type { TableCheckHourlyMetric } from "@/hooks/use-table-check-hourly-metrics";

type Props = {
  slots: string[];
  currentSlot: string;
  isToday: boolean;
  metrics: TableCheckHourlyMetric[];
};

export const TableCheckSummaryRows = ({ slots, currentSlot, isToday, metrics }: Props) => {
  const bySlot = useMemo(
    () => new Map(metrics.map((metric) => [metric.time_slot, metric])),
    [metrics],
  );

  const rows = [
    {
      key: "head-count",
      label: "Head Count",
      value: (metric?: TableCheckHourlyMetric) =>
        metric?.cutoff_at ? formatNumberSpaces(Number(metric.head_count ?? 0)) : "·",
    },
    {
      key: "fill",
      label: "Fill",
      value: (metric?: TableCheckHourlyMetric) =>
        metric?.cutoff_at ? formatCurrency(Number(metric.fill ?? 0)) : "·",
    },
    {
      key: "credit",
      label: "Credit",
      value: (metric?: TableCheckHourlyMetric) =>
        metric?.cutoff_at ? formatCurrency(Number(metric.credit ?? 0)) : "·",
    },
  ];

  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} className="border-t border-border bg-muted/10" data-testid={`table-check-${row.key}-row`}>
          <td className="px-3 py-2 text-xs font-normal text-muted-foreground uppercase sticky left-0 bg-card z-10">
            {row.label}
          </td>
          {slots.map((slot) => {
            const isActive = isToday && slot === currentSlot;
            return (
              <td
                key={slot}
                data-testid={`table-check-${row.key}-${slot}`}
                className={`px-2 py-2 text-center whitespace-nowrap ${isActive ? "bg-primary/10" : ""}`}
              >
                <span className="font-mono tabular-nums text-sm font-normal text-card-foreground">
                  {row.value(bySlot.get(slot))}
                </span>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
};
