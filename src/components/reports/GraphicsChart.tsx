import { useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatNumberSpaces, formatNumberSpacesDecimals } from "@/lib/currency";
import { cn } from "@/lib/utils";

export const GRAPHICS_COLORS = [
  "blue",
  "green",
  "violet",
  "pink",
  "gold",
  "grey",
].map((c) => `hsl(var(--chart-${c}))`);
export type GraphicsSeries = {
  key: string;
  name: string;
  color: string;
  axis?: "right";
  kind?: "bar";
};
const compact = (v: number) =>
  Math.abs(v) >= 1e9
    ? `${(v / 1e9).toFixed(1)}B`
    : Math.abs(v) >= 1e6
      ? `${(v / 1e6).toFixed(1)}M`
      : Math.abs(v) >= 1e3
        ? `${(v / 1e3).toFixed(0)}K`
        : String(Math.round(v));
export function GraphicsChart({
  title,
  points,
  series,
  rightUnit,
  count = false,
}: {
  title: string;
  points: Record<string, unknown>[];
  series: GraphicsSeries[];
  rightUnit?: "%" | "count";
  count?: boolean;
}) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  return (
    <div role="region" aria-label={title} className="min-w-0">
      <div className="mb-3 flex flex-wrap gap-2">
        {series.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={!hidden.has(s.key)}
            onClick={() =>
              setHidden((prev) => {
                const next = new Set(prev);
                if (next.has(s.key)) next.delete(s.key);
                else next.add(s.key);
                return next;
              })
            }
            className={cn(
              "flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs",
              hidden.has(s.key) && "opacity-40",
            )}
          >
            <span
              className="h-2 w-2 rounded-sm"
              style={{ background: s.color }}
            />
            {s.name}
            {series.length > 6 && (
              <span aria-hidden>
                {series.indexOf(s) < 6
                  ? " ━"
                  : series.indexOf(s) < 12
                    ? " ┄"
                    : " ···"}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="chart-surface h-[310px] w-full md:h-[360px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={points}
            margin={{ top: 12, right: 4, bottom: 8, left: 0 }}
            accessibilityLayer
          >
            <CartesianGrid
              strokeDasharray="2 6"
              stroke="hsl(var(--border))"
              vertical={false}
            />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} />
            <YAxis
              yAxisId="left"
              width={58}
              tickFormatter={compact}
              allowDecimals={!count}
              tick={{ fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            {rightUnit && (
              <YAxis
                yAxisId="right"
                orientation="right"
                width={48}
                allowDecimals={rightUnit === "%"}
                tickFormatter={(v) =>
                  rightUnit === "%" ? `${Math.round(v)}%` : compact(v)
                }
                tick={{ fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
            )}
            <Tooltip
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="max-w-[280px] rounded-lg border border-border bg-card p-3 text-xs shadow-lg">
                    <p className="mb-2 font-semibold">{label}</p>
                    {payload.map((p) => (
                      <div
                        key={p.dataKey as string}
                        className="flex justify-between gap-4"
                      >
                        <span style={{ color: p.color }}>{p.name}</span>
                        <span className="font-mono">
                          {p.value == null
                            ? "Unknown"
                            : `${rightUnit === "%" && series.find((s) => s.key === p.dataKey)?.axis === "right" ? formatNumberSpacesDecimals(Number(p.value), 1) : formatNumberSpaces(Number(p.value))}${rightUnit === "%" && series.find((s) => s.key === p.dataKey)?.axis === "right" ? "%" : ""}`}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null
              }
            />
            {series.map((s, i) =>
              s.kind === "bar" ? (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.name}
                  yAxisId={s.axis ?? "left"}
                  fill={s.color}
                  fillOpacity={0.65}
                  radius={[2, 2, 0, 0]}
                  hide={hidden.has(s.key)}
                  isAnimationActive={false}
                />
              ) : (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  name={s.name}
                  yAxisId={s.axis ?? "left"}
                  type="linear"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeDasharray={i < 6 ? undefined : i < 12 ? "8 4" : "2 4"}
                  dot={{ r: 2 }}
                  connectNulls={false}
                  hide={hidden.has(s.key)}
                  isAnimationActive={false}
                />
              ),
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
