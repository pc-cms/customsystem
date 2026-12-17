import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMyEffectivePerms } from "@/hooks/use-module-permissions";
import { useAuth } from "@/lib/auth-context";
import { topic, cutoff, rules } from "./incident-routing";
import { Search, RefreshCw } from "lucide-react";
import "./incident-register.css";
export type Source = {
  id: string;
  incident_date: string;
  incident_time: string;
  department: string | null;
  incident: string;
  comments: string | null;
  outcome: string | null;
  dealer_name: string | null;
  inspector_name: string | null;
  employees: string | null;
  table_name: string | null;
  violation_type: string | null;
};
const columns = {
  at: "Date · EAT",
  area: "Area",
  type: "Original type",
  tag: "Suggested topic",
  fact: "Report",
};
type Column = keyof typeof columns;
async function readSources(site: string, history: boolean) {
  const result = new Map<string, Source>();
  for (let start = 0; ; start += 250) {
    let q = supabase
      .from("incidents")
      .select(
        "id,incident_date,incident_time,department,incident,comments,outcome,dealer_name,inspector_name,employees,table_name,violation_type",
      )
      .eq("casino_id", site);
    if (history) q = q.lte("created_at", cutoff);
    const { data, error } = await q
      .order("incident_date", { ascending: false })
      .order("incident_time", { ascending: false })
      .order("id")
      .range(start, start + 249);
    if (error || !data) throw Error("Reports unavailable");
    const before = result.size;
    for (const row of data) result.set(row.id, row);
    if (data.length < 250) break;
    if (result.size === before) throw Error("Page did not advance");
  }
  return [...result.values()];
}
type Props = { site: string; linked?: Set<string>; review?: (r: Source) => void; disabled?: boolean };
export function HistoricalInbox(props: Props) {
  const { roles } = useAuth();
  const { data, isLoading } = useMyEffectivePerms();
  if (!roles.includes("super_admin")) {
    if (isLoading) return <p>Checking access…</p>;
    const allowed = (key: string) =>
      data?.some((x) => x.module_key === key && x.can_view && x.day_horizon === "all");
    if (!roles.includes("hr") || !allowed("incidents") || !allowed("disciplinary_cases"))
      return <p>Historical CCTV access required.</p>;
    return (
      <IncidentRegister
        {...props}
        disabled={props.disabled || !data?.some((x) => x.module_key === "disciplinary_cases" && x.can_write)}
      />
    );
  }
  return <IncidentRegister {...props} />;
}
export function IncidentRegister({ site, linked, review, disabled }: Props) {
  const { user } = useAuth();
  const history = !!review;
  const [query, find] = useState(""),
    [area, choose] = useState(""),
    [department, setDepartment] = useState(""),
    [tag, pick] = useState(""),
    [status, filter] = useState(history ? "Pending" : ""),
    [page, go] = useState(0),
    [id, open] = useState(""),
    [col, sort] = useState<Column>("at"),
    [desc, reverse] = useState(true);
  const { data, isError, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["incident-review", site, user?.id, history],
    queryFn: () => readSources(site, history),
    enabled: !!site && !!user,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    meta: { persist: false },
  });
  const rows = useMemo(
    () =>
      (data || []).map((r) => {
        const d = r.department?.trim().toLowerCase();
        return {
          r,
          at: r.incident_date + " " + r.incident_time?.slice(0, 5),
          area: ["game", "pit", "table games", "live game"].includes(d || "")
            ? "Live Game"
            : ["floor", "reception", "bar", "security", "slots"].includes(d || "")
              ? "Floor"
              : "Other",
          type: r.violation_type || "—",
          tag: topic(r),
          fact: r.incident || "—",
          state: linked?.has(r.id) ? "Linked" : "Pending",
        };
      }),
    [data, linked],
  );
  const term = query.trim().toLowerCase();
  const visible = rows
    .filter(
      (x) =>
        (!area || x.area === area) &&
        (!department || x.r.department === department) &&
        (!tag || x.tag === tag) &&
        (!status || x.state === status) &&
        (!term || [...Object.values(x.r), x.tag, x.area].join(" ").toLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        a[col].localeCompare(b[col], "en", { numeric: true }) * (desc ? -1 : 1) ||
        a.r.id.localeCompare(b.r.id),
    );
  const last = Math.max(0, Math.ceil(visible.length / 30) - 1),
    curr = Math.min(last, page);
  const reset = () => {
    go(0);
    open("");
  };
  const order = (k: Column) => {
    reverse(k === col ? !desc : false);
    sort(k);
    reset();
  };
  const pending = rows.filter((x) => x.state === "Pending").length;
  return (
    <section className="ir-list" aria-label={history ? "Historical CCTV inbox" : "All CCTV reports"}>
      <div className="ir-controls">
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label="Search reports"
            value={query}
            onChange={(e) => {
              find(e.target.value);
              reset();
            }}
            placeholder="Search report, staff or table"
          />
        </label>
        {["", "Live Game", "Floor", "Other"].map((x) => (
          <button
            key={x}
            aria-pressed={area === x}
            onClick={() => {
              choose(x);
              reset();
            }}
          >
            {x || "All"}
          </button>
        ))}
        <select aria-label="Report department" value={department} onChange={e=>{setDepartment(e.target.value);reset();}}>
          <option value="">All departments</option>
          {[...new Set([department,...rows.map(x=>x.r.department)].filter((v): v is string => !!v))]
            .sort().map(d=><option key={d}>{d}</option>)}
        </select>
        <select
          aria-label="Review topic"
          value={tag}
          onChange={(e) => {
            pick(e.target.value);
            reset();
          }}
        >
          <option value="">All topics</option>
          {Array.from(new Set(rows.map((x) => x.tag)))
            .sort()
            .map((x) => (
              <option key={x}>{x}</option>
            ))}
        </select>
        {history && (
          <select
            aria-label="Review status"
            value={status}
            onChange={(e) => {
              filter(e.target.value);
              reset();
            }}
          >
            <option value="">All reports</option>
            <option value="Pending">No case link</option>
            <option>Linked</option>
          </select>
        )}
        {(department || area || tag || query || status !== (history ? "Pending" : "")) && (
          <button
            onClick={() => {
              setDepartment("");
              choose("");
              pick("");
              find("");
              filter(history ? "Pending" : "");
              reset();
            }}
          >
            Reset
          </button>
        )}
        <button aria-label="Reload register" disabled={isFetching} onClick={() => void refetch()}>
          <RefreshCw size={14} />
        </button>
      </div>
      {isError ? (
        <p role="alert">Reports unavailable. Check location access and reload.</p>
      ) : isLoading ? (
        <p role="status">Loading reports…</p>
      ) : (
        <>
          <div className="ir-foot">
            <b>
              {visible.length} of {rows.length} reports
              {history ? " · " + pending + " without a case link" : ""}
            </b>
            <span>
              {history ? "Legacy review · April 2026 onward · Check invalid dates" : "All dates"} · Topic
              suggestions require review
            </span>
          </div>
          <div className="ir-mobile-order">
            <select aria-label="Sort register" value={col} onChange={e=>order(e.target.value as Column)}>
              {Object.entries(columns).map(([key,label])=><option key={key} value={key}>Sort by {label}</option>)}
            </select>
            <button type="button" onClick={()=>order(col)}>{desc?"Descending ↓":"Ascending ↑"}</button>
          </div>
          <div className="ir-column">
            {(Object.keys(columns) as Column[]).map((k) => (
              <button key={k} aria-pressed={col===k} title={"Sort by "+columns[k]} onClick={() => order(k)}>
                {columns[k]} {col === k ? (desc ? "↓" : "↑") : "↕"}
              </button>
            ))}
          </div>
          {visible.slice(curr * 30, curr * 30 + 30).map((x) => {
            const r = x.r;
            return (
              <div key={r.id} className="ir-item">
                <button
                  className="ir-column"
                  aria-expanded={id === r.id}
                  onClick={() => open(id === r.id ? "" : r.id)}
                >
                  <span>{x.at}</span>
                  <span>{x.area}</span>
                  <span>{x.type}</span>
                  <span className={x.tag === "Check date" ? "text-amber-400" : "text-primary"}>{x.tag}</span>
                  <span>
                    {history && x.state === "Linked" ? "Linked · " : ""}
                    {x.fact}
                  </span>
                </button>
                {id === r.id && (
                  <div className="ir-detail">
                    <b>
                      #{r.id.slice(0, 8)} · {r.department} · {r.table_name || "—"}
                    </b>
                    <p>{r.incident}</p>
                    <p>{r.comments}</p>
                    {r.outcome && <p>Recorded outcome · {r.outcome}</p>}
                    <p>
                      {[
                        r.dealer_name && "Dealer · " + r.dealer_name,
                        r.inspector_name && "Inspector · " + r.inspector_name,
                        r.employees && "Staff · " + r.employees,
                      ]
                        .filter(Boolean)
                        .join(" / ")}
                    </p>
                    {review && x.state === "Pending" && x.tag !== "Check date" && (
                      <button disabled={disabled} onClick={() => review(r)}>
                        Verify staff &amp; link incident
                      </button>
                    )}
                    {x.tag === "Check date" && <p>Verify the original report date before linking.</p>}
                  </div>
                )}
              </div>
            );
          })}
          {!visible.length && <p role="status">{!rows.length ? "No reports available for this location." : "No reports match this view."}</p>}
          {last > 0 && (
            <div className="ir-foot">
              <button disabled={!curr} onClick={() => go(curr - 1)}>
                Previous
              </button>
              <span>
                Page {curr + 1} / {last + 1}
              </span>
              <button disabled={curr >= last} onClick={() => go(curr + 1)}>
                Next
              </button>
            </div>
          )}
          <details>
            <summary>Review guide · {rules.length} topics</summary>
            {rules.map(([key, title]) => (
              <div key={key}>
                {key} · {title}
              </div>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
