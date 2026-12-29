import {shiftWindow} from "@/lib/shift-window";
import { useGameTypes } from "@/hooks/use-game-types";
import { GAME_GROUP_LABEL, gameGroupOf } from "@/lib/table-game-group";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { PageSection } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import { formatNumberSpaces } from "@/lib/currency";
import {
  GraphicsChart,
  GRAPHICS_COLORS as colors,
  type GraphicsSeries,
} from "./GraphicsChart";
import {
  eatYearMonth,
  graphicsPoints,
  graphicsTablePoints,
  type GraphicsData,
} from "./graphics-model";

const overview: GraphicsSeries[] = [
  { key: "dropTable", name: "Casino Drop", color: colors[0] },
  { key: "resultTable", name: "Result Table", color: colors[1] },
  { key: "dropSlots", name: "Drop Slots", color: colors[2] },
  { key: "resultSlots", name: "Result Slots", color: colors[3] },
  {
    key: "headCount",
    name: "Visits",
    color: colors[4],
    axis: "right",
    kind: "bar",
  },
];
export default function YearlyGraphicsReport() {
  const { casinoId,roles } = useAuth();
  const limit=shiftWindow(roles);
  const [params, setParams] = useSearchParams();
  const current = eatYearMonth();
  const firstYear=limit?Number(limit.min.slice(0,4)):2000;
  const requested = Number(params.get("year"));
  const year =
    Number.isInteger(requested) &&
    requested >= firstYear &&
    requested <= current.year
      ? requested
      : current.year;
  const setYear = (next: number) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.set("year", String(next));
      return p;
    });
  const [grouping, setGrouping] = useState<"game" | "table">("game");
  const [metric, setMetric] = useState<"drop" | "result">("result");
  const query = useQuery({
    queryKey: ["yearly-graphics-v3", casinoId, year,limit?.min],
    enabled: !!casinoId,
    staleTime: 60_000,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === casinoId && previousQuery?.queryKey[3]===limit?.min ? previous : undefined,
    queryFn: async (): Promise<GraphicsData> => {
      const { data, error } = await supabase.rpc("graphics_yearly", {
        _casino_id: casinoId!,
        _year: year,
      });
      if (error) throw error;
      const payload = data as unknown as Omit<GraphicsData, "year">;
      return { ...payload, year };
    },
  });
  const displayYear = query.data?.year ?? year;
  const points = graphicsPoints(query.data?.monthly ?? [], displayYear);
  const [tab, setTab] = useState("Overview");
  const [game, setGame] = useState("");
  useGameTypes();
  const classified = (query.data?.tables ?? []).map((t) => ({
    ...t,
    game:
      GAME_GROUP_LABEL[gameGroupOf(t.name ?? "", t.game)] ||
      t.game ||
      "Unknown",
  }));
  const games = Array.from(new Set(classified.map((t) => t.game))).sort(
    (a, b) => a.localeCompare(b, "en", { numeric: true }),
  );
  const selected = games.includes(game) ? game : "";
  const details = graphicsTablePoints(
    classified.filter((t) => !selected || t.game === selected),
    displayYear,
    grouping,
    metric,
  );
  return (
    <div className="analytics-page space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="analytics-tabs">
          {["Overview", "Tables", "Slots", "Games", "Players"].map((v) => (
            <button key={v} aria-pressed={v === tab} onClick={() => setTab(v)}>
              {v}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {limit&&<small>30 days · {limit.min} – {limit.max}</small>}
          <Button
            aria-label="Previous year"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={year <= firstYear}
            onClick={() => setYear(year - 1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-14 text-center font-mono text-sm">{year}</span>
          <Button
            aria-label="Next year"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={year >= current.year}
            onClick={() => setYear(year + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {displayYear} · Completed months only · Select a legend item to toggle
        it
      </p>
      {query.isPending && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading…
        </p>
      )}
      {query.isFetching && !query.isPending && (
        <p role="status" className="text-xs text-muted-foreground">
          Updating…
        </p>
      )}
      {query.isError && (
        <div role="alert" className="text-sm text-destructive">
          Unable to load Graphics.{" "}
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {query.data && (
        <>
          {tab === "Overview" && (
            <>
              <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5">
                {overview.map((s) => {
                  const values = points
                    .map((p) => p[s.key as keyof typeof p])
                    .filter((v): v is number => typeof v === "number");
                  return (
                    <div key={s.key} className="cms-panel p-2.5">
                      <p className="text-xs text-muted-foreground">{s.name}</p>
                      <p className="mt-1 font-mono text-base">
                        {values.length
                          ? formatNumberSpaces(
                              Math.round(values.reduce((a, b) => a + b, 0)),
                            )
                          : "Unknown"}
                      </p>
                    </div>
                  );
                })}
              </div>

              <PageSection title="Monthly performance">
                <GraphicsChart
                  title="Yearly overview"
                  points={points}
                  series={overview.filter((s) => s.key !== "headCount")}
                />
              </PageSection>
            </>
          )}
          <div
            className={
              tab === "Overview"
                ? "grid min-w-0 gap-3 lg:grid-cols-2 graphics-pair"
                : ""
            }
          >
            {(tab === "Overview" || tab === "Tables") && (
              <PageSection title="Tables">
                <GraphicsChart
                  title="Tables"
                  points={points}
                  rightUnit="%"
                  series={[
                    {
                      key: "dropTable",
                      name: "Casino Drop",
                      color: colors[0],
                      kind: "bar",
                    },
                    { key: "resultTable", name: "Result", color: colors[1] },
                    {
                      key: "holdTable",
                      name: "Casino Hold %",
                      color: colors[4],
                      axis: "right",
                    },
                  ]}
                />
              </PageSection>
            )}
            {(tab === "Overview" || tab === "Slots") && (
              <PageSection title="Slots">
                <GraphicsChart
                  title="Slots"
                  points={points}
                  rightUnit="%"
                  series={[
                    {
                      key: "dropSlots",
                      name: "Drop",
                      color: colors[2],
                      kind: "bar",
                    },
                    { key: "resultSlots", name: "Result", color: colors[3] },
                    {
                      key: "holdSlots",
                      name: "Slots Hold %",
                      color: colors[4],
                      axis: "right",
                    },
                  ]}
                />
              </PageSection>
            )}
          </div>
          {tab === "Games" && (
            <PageSection
              title="Games"
              titleRight={
                <div className="flex flex-wrap gap-1">
                  <select
                    aria-label="Game"
                    className="rounded border bg-background px-2 text-sm"
                    value={selected}
                    onChange={(e) => setGame(e.target.value)}
                  >
                    <option value="">All games</option>
                    {games.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant={grouping === "game" ? "secondary" : "outline"}
                    aria-pressed={grouping === "game"}
                    onClick={() => setGrouping("game")}
                  >
                    By game
                  </Button>
                  <Button
                    size="sm"
                    variant={grouping === "table" ? "secondary" : "outline"}
                    aria-pressed={grouping === "table"}
                    onClick={() => setGrouping("table")}
                  >
                    By table
                  </Button>
                  <Button
                    size="sm"
                    variant={metric === "drop" ? "secondary" : "outline"}
                    aria-pressed={metric === "drop"}
                    onClick={() => setMetric("drop")}
                  >
                    Drop
                  </Button>
                  <Button
                    size="sm"
                    variant={metric === "result" ? "secondary" : "outline"}
                    aria-pressed={metric === "result"}
                    onClick={() => setMetric("result")}
                  >
                    Result
                  </Button>
                </div>
              }
            >
              {details.series.length ? (
                <GraphicsChart
                  key={`${grouping}-${selected}-${metric}`}
                  title="Table details"
                  points={details.points}
                  series={details.series.map((s, i) => ({
                    ...s,
                    color: colors[i % colors.length],
                  }))}
                />
              ) : (
                <p className="text-xs text-muted-foreground">
                  No table data available for this year.
                </p>
              )}
            </PageSection>
          )}
          {tab === "Players" && (
            <PageSection title="Players">
              <GraphicsChart
                title="Players"
                count
                points={points}
                series={[
                  {
                    key: "headCount",
                    name: "Visits",
                    color: colors[0],
                    kind: "bar",
                  },
                  {
                    key: "uniquePlayers",
                    name: "Unique Players",
                    color: colors[1],
                  },
                  {
                    key: "newPlayers",
                    name: "New Players",
                    color: colors[3],
                    kind: "bar",
                  },
                ]}
              />
            </PageSection>
          )}
        </>
      )}
    </div>
  );
}
