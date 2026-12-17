import { useState, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMyEffectivePerms } from "@/hooks/use-module-permissions";
import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { topic, archiveEnd, rules } from "./incident-routing";
import { Search, RefreshCw } from "lucide-react";
import "./incident-register.css";
import { ArchiveStaff } from "./ArchiveStaff";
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
  staff: "Staff",
  fact: "Report",
};
type Column = keyof typeof columns;
async function readSources(site: string, history: boolean, end: string) {
  const result = new Map<string, Source>();
  for (let start = 0; ; start += 250) {
    let q = supabase
      .from("incidents")
      .select(
        "id,incident_date,incident_time,department,incident,comments,outcome,dealer_name,inspector_name,employees,table_name,violation_type",
      )
      .eq("casino_id", site);
    if (history) q = q.lte("created_at", end);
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
type Props = { tools?: ReactNode; site: string; linked?: Set<string>; review?: (r: Source) => void; disabled?: boolean };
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
export function IncidentRegister({ site, tools, linked, review, disabled }: Props) {
  const { user } = useAuth();
  const history = !!review;
  const { activeCasino } = useCasino();
  const simple=activeCasino?.code==="ARU" && activeCasino.id===site;
  const [expanded,expand]=useState(false);
  const end = archiveEnd(activeCasino?.id===site && activeCasino.code==="ARU");
  const [query, find] = useState(""),
    [area, choose] = useState(""),
    [tag, pick] = useState(""),
    [status, filter] = useState(history ? "Pending" : ""),
    [page, go] = useState(0),
    [id, open] = useState(""),
    [col, sort] = useState<Column>("at"),
    [desc, reverse] = useState(true);
  const { data, isError, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["incident-review", site, user?.id, history, end],
    queryFn: () => readSources(site, history, end),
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
          staff: [r.dealer_name,r.inspector_name,r.employees].filter(Boolean).join(" · ") || "—",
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
  const count=Number(!!area)+Number(!!tag)+Number(status!==(history?"Pending":""));
  const headers=(Object.keys(columns) as Column[]).filter(k=>k!==(simple?"tag":"staff"));
  const pending = rows.filter((x) => x.state === "Pending").length;
  return (
    <section className="ir-list" data-simple={simple || undefined} aria-label={history ? "Historical CCTV inbox" : "All CCTV reports"}>
      <div className="ir-controls" data-simple={simple || undefined}>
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
        {simple && <button aria-expanded={expanded} onClick={()=>expand(!expanded)}>Filters{count ? " · "+count:""}</button>}
        {(!simple || expanded) && <>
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
        </>}
        {(area || tag || query || status !== (history ? "Pending" : "")) && (
          <button
            onClick={() => {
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
        {tools}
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
            {!simple && <span>
              {history ? "Historical reports · Staff history and cases are separate" : "All dates"} · Topic
              suggestions require review
            </span>}
          </div>
          {simple && !!visible.length && <div className="ir-mobile-order">
            <select aria-label="Sort reports" value={col} onChange={e=>order(e.target.value as Column)}>
              {headers.map(k=><option key={k} value={k}>{columns[k]}</option>)}
            </select>
            <button onClick={()=>order(col)} aria-label={desc?"Sort ascending":"Sort descending"}>{desc?"↓":"↑"}</button>
          </div>}
          {!!visible.length && <div className="ir-column">
            {headers.map((k) => (
              <button key={k} aria-pressed={col===k} title={"Sort by "+columns[k]} onClick={() => order(k)}>
                {columns[k]} {col === k ? (desc ? "↓" : "↑") : "↕"}
              </button>
            ))}
          </div>}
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
                  <span className={simple && x.type==="—"?"ir-empty-type":undefined}>{x.type}</span>
                  {simple ? <span className="font-medium">{x.staff}</span> : <span className={x.tag === "Check date" ? "text-amber-400" : "text-primary"}>{x.tag}</span>}
                  <span>
                    {history && <span className="text-muted-foreground">{x.state === "Linked" ? "Linked" : r.outcome?.trim() ? "Outcome recorded" : "Unlinked"} · </span>}
                    {x.fact}
                  </span>
                </button>
                {id === r.id && (
                  <div className="ir-detail">
                    <b>
                      #{r.id.slice(0, 8)} · {r.department} · {r.table_name || "—"}
                    </b>
                    <p>{r.incident}</p>
                    {simple && x.tag!=="Check date" && <p className="text-muted-foreground">Suggested topic · {x.tag}</p>}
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
                    {review && user && activeCasino?.code==="ARU" && activeCasino.id===site && x.tag!=="Check date" &&
                      <ArchiveStaff key={r.id} actor={user.id} site={site} report={r} disabled={disabled}/>}
                    {review && x.state === "Pending" && x.tag !== "Check date" && (
                      <button disabled={disabled} onClick={() => review(r)}>
                        Review for a new case
                      </button>
                    )}
                    {x.tag === "Check date" && <p>Verify the original report date before linking.</p>}
                  </div>
                )}
              </div>
            );
          })}
          {!visible.length && <p>No reports match this view.</p>}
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
          {(!simple || expanded) && <details>
            <summary>Review guide · {rules.length} topics</summary>
            {rules.map(([key, title]) => (
              <div key={key}>
                {key} · {title}
              </div>
            ))}
          </details>}
        </>
      )}
    </section>
  );
}
