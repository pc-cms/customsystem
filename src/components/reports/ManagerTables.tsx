import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchPaged } from "@/lib/fetch-paged";
import type { ShiftFact } from "./manager-days";
import { useState, useMemo } from "react";
import { useDayShiftManagers } from "@/hooks/use-manager-ranking";
import { downloadXlsx } from "@/lib/excel-export";
import { fmtDate } from "@/lib/format-date";
import { StatStrip } from "./StatStrip";
import {
  managerReport,
  hold,
  type Day,
  type Group,
  type Figure,
} from "./manager-days";
import { useFormatMoney } from "@/components/ui/data-table-toolbar";

export function ManagerTables({
  casinoId,
  from,
  to,
  days,
  peaks,
  groups,
  details,
  openDetails,
  enabled,
}: {
  casinoId: string | null;
  from: string;
  to: string;
  days: Day[];
  peaks: Map<string, number>;
  groups: Group[];
  details: boolean;
  openDetails: (v: boolean) => void;
  enabled: boolean;
}) {
  const q = useDayShiftManagers(enabled ? casinoId : null, from, to);
  const [view, setView] = useState("By Game");
  const [game, setGame] = useState(""),
    [table, setTable] = useState(""),
    [who, setWho] = useState("");
  const [sort, setSort] = useState<keyof Figure>("date"),
    [desc, setDesc] = useState(true);
  const fmt = useFormatMoney();
  const filtered = groups.filter((g) => !game || g.label === game);
  const tables = filtered.flatMap((g) => g.tables);
  const people = useMemo(
    () =>
      new Map([...(q.data?.values() ?? [])].flat().map((m) => [m.id, m.name])),
    [q.data],
  );
  const ranked = view === "By Manager";
  const actual = enabled && !details && (ranked || !!who);
  const facts = useQuery({
    queryKey: ["office-shift-facts", casinoId, from, to],
    enabled: !!casinoId && actual,
    queryFn: () =>
      fetchPaged<ShiftFact>((a, b) =>
        (supabase as any)
          .rpc("office_shift_facts", {
            p_site: casinoId,
            p_from: from,
            p_to: to,
          })
          .order("id")
          .range(a, b),
      ),
  });
  const report = managerReport(
    days,
    filtered.map((g) => ({
      ...g,
      tables: g.tables.filter((t) => !table || t === table),
    })),
    q.data ?? new Map(),
    who,
    view === "By Table",
    facts.data,
    ranked,
    !!(game || table),
    peaks,
  );

  const playerDrop = actual && !game && !table;
  const holdLabel = playerDrop ? "Casino Hold %" : "Table Hold %";
  const rows = (ranked ? report.ranking : report.rows).slice().sort((a, b) => {
    const x = a[sort],
      y = b[sort];
    return (
      (desc ? -1 : 1) *
        (typeof x === "number"
          ? x - Number(y)
          : String(x).localeCompare(String(y), "en", { numeric: true })) ||
      a.label.localeCompare(b.label, "en", { numeric: true })
    );
  });
  const drop = rows.reduce((n, r) => n + r.drop, 0),
    result = rows.reduce((n, r) => n + r.result, 0);
  const tabs = [
    "By Game",
    "By Table",
    ...(enabled ? ["By Manager"] : []),
    "Details",
  ];
  const change = (v: string) => {
    openDetails(v === "Details");
    if (v !== "Details") setView(v);
    setSort(v === "By Manager" ? "result" : "date");
    setDesc(true);
  };
  const cols: [keyof Figure, string][] = ranked
    ? [
        ["label", "Manager"],
        ["shifts", "Shifts"],
      ]
    : [
        ["date", "Business day"],
        ...(enabled
          ? [["manager", "Manager on shift"] as [keyof Figure, string]]
          : []),
        ["label", view === "By Game" ? "Game" : "Table"],
      ];
  cols.push(["drop", playerDrop ? "Casino Drop" : "Table Drop"], ["result", "Result"]);
  const select = (
    title: string,
    v: string,
    set: (s: string) => void,
    opts: [string, string][],
  ) => (
    <select
      aria-label={title}
      value={v}
      onChange={(e) => set(e.target.value)}
      className="h-9 rounded-md border bg-background px-2 text-sm max-w-52"
    >
      <option value="">All {title}</option>
      {opts.map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
  const failed =
    enabled && (q.isError || !casinoId || (actual && facts.isError));
  const waiting = q.isFetching || (actual && facts.isFetching);
  const total = [
    "Total",
    ...(ranked ? [report.shifts] : enabled ? ["", ""] : [""]),
    drop,
    result,
    hold(drop, result),
  ];
  const exportRows = () =>
    downloadXlsx("tables-" + from + "-" + to + ".xlsx", [
      {
        name: "Tables",
        rows: [
          [
            from,
            to,
            view,
            game || "All games",
            table || "All tables",
            people.get(who) || who || "All managers",
          ],
          [
            playerDrop ? "Cashier · player peak" : "Table IN + buy",
            actual ? "Excluded days: " + report.skipped : "",
            ranked || who ? `Closed shifts · Rota only ${report.rotaOnly}` : "Daily results",
          ],
          [...cols.map((c) => c[1]), holdLabel],
          total,
          ...rows.map((r) => [
            ...cols.map(([k]) => k === "label" && ranked && r.rotaOnly ? r.label + " · Rota " + r.rotaOnly : r[k]),
            hold(r.drop, r.result),
          ]),
        ],
      },
    ]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="analytics-tabs">
          {tabs.map((v) => (
            <button
              key={v}
              aria-pressed={(details ? "Details" : view) === v}
              onClick={() => change(v)}
            >
              {v}
            </button>
          ))}
        </div>
        {details ? (
          <span className="text-xs text-muted-foreground">
            Original matrix · independent filters · full business days
          </span>
        ) : (
          <>
            {enabled &&
              select("managers", who, setWho, [
                ...[...people.entries()].sort((a, b) =>
                  a[1].localeCompare(b[1]),
                ),
              ])}
            {select(
              "games",
              game,
              (v) => {
                setGame(v);
                setTable("");
              },
              groups.map((g) => [g.label, g.label]),
            )}
            {select(
              "tables",
              table,
              setTable,
              tables.map((t) => [t, t]),
            )}
            <button
              onClick={() => {
                setGame("");
                setTable("");
                setWho("");
              }}
              className="text-sm px-2"
            >
              Reset
            </button>
            <button
              className="ml-auto rounded-md border px-3 h-9 text-sm"
              disabled={failed || !rows.length || waiting}
              onClick={exportRows}
            >
              Excel
            </button>
          </>
        )}
      </div>
      {!details &&
        (failed ? (
          <p role="alert">
            Shift assignments unavailable. Retry or open Details.
          </p>
        ) : waiting ? (
          <p role="status">Loading managers…</p>
        ) : (
          <>
            <StatStrip
              items={[
                { label: playerDrop ? "Casino Drop · Cashier" : "Table Drop · IN + Buy", value: fmt(drop) },
                { label: "Result", value: fmt(result) },
                { label: holdLabel, value: hold(drop, result) },
                ...(enabled
                  ? [
                      {
                        label: actual
                          ? "Closed shifts"
                          : "Roster assignments",
                        value: String(report.shifts),
                      },
                    ]
                  : []),
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {playerDrop ? "Cashier Drop includes each player’s daily peak, including play without a table. " : "Table Drop includes only purchases assigned to the selected tables. "}
              {enabled && "M/N from Management Rota, excluding A/L/S."}{" "}
              {(ranked || who) &&
                ` Closed shifts · Rota only ${report.rotaOnly}. Select a game or table for table purchases.`}
            </p>
            {actual && report.skipped > 0 && (
              <div
                role="status"
                className="text-xs text-amber-700 dark:text-amber-300"
              >
                Excluded business days: {report.skipped}. Missing or ambiguous
                signatures, incomplete totals or unavailable per-table split.
                Totals cover reconciled shifts only.
              </div>
            )}
            <div className="analytics-scroll">
              <table className="w-full">
                <thead>
                  <tr>
                    {cols.map(([k, label]) => (
                      <th
                        key={k}
                        aria-sort={
                          sort === k
                            ? desc
                              ? "descending"
                              : "ascending"
                            : "none"
                        }
                      >
                        <button
                          onClick={() => {
                            setSort(k);
                            setDesc(sort === k ? !desc : k !== "label");
                          }}
                        >
                          {label} {sort === k ? (desc ? "↓" : "↑") : ""}
                        </button>
                      </th>
                    ))}
                    <th>{holdLabel}</th>
                  </tr>
                  <tr>
                    {total.map((v, i) => (
                      <th key={i}>{typeof v === "number" ? fmt(v) : v}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      {cols.map(([k]) => (
                        <td
                          key={k}
                          className={
                            k === "result"
                              ? r.result < 0
                                ? "cms-amount-negative"
                                : r.result > 0
                                  ? "cms-amount-positive"
                                  : ""
                              : ""
                          }
                        >
                          {k === "date" ? (
                            fmtDate(r.date)
                          ) : k === "drop" || k === "result" ? (
                            fmt(r[k])
                          ) : k === "label" && !ranked && r.label.startsWith("All tables · ") ? (
                            r.label
                          ) : k === "label" ? (
                            <button
                              className="hover:underline text-primary"
                              onClick={() => {
                                if (ranked) setWho(r.id);
                                else if (view === "By Game") setGame(r.label);
                                else setTable(r.label);
                                change("By Table");
                              }}
                            >
                              {r.label}{ranked && !!r.rotaOnly && <small> · Rota {r.rotaOnly}</small>}
                            </button>
                          ) : (
                            r[k]
                          )}
                        </td>
                      ))}
                      <td>{hold(r.drop, r.result)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && (
                <p className="p-4">No results for this selection.</p>
              )}
            </div>
          </>
        ))}
    </>
  );
}
