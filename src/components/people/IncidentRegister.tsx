import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMyEffectivePerms } from "@/hooks/use-module-permissions";
import { useCasino } from "@/lib/casino-context";
import { useAuth } from "@/lib/auth-context";
import { peopleRpc } from "./people-api";
import { LegacyPhoto } from "./LegacyPhoto";
import { topic, cutoff, rules } from "./incident-routing";
import { Search, RefreshCw } from "lucide-react";
import "./incident-register.css";
export type Source = {
  id: string;
  manualOnly?: boolean;
  photo_url?: string | null;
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
async function readSources(site: string, history: boolean, arusha: boolean, december: boolean) {
  const result = new Map<string, Source>();
  const original = "id,incident_date,incident_time,department,incident,comments,outcome,dealer_name,inspector_name,employees,table_name,violation_type";
  const fields = `${original},photo_url` as const;
  if (december && (!arusha || !history)) throw Error('Wrong review scope');
  for (let start = 0; !december; start += 250) {
    const source = supabase.from("incidents");
    let q = (arusha ? source.select(fields) : source.select(original)).eq("casino_id", site);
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
  if (december) {
    // Only fetch unlinked legacy sources. Use the same row policies as the Journal.
    const ids = await peopleRpc<string[]>("cms_report_archive_extras", { p_casino: site });
    for (let offset = 0; offset < ids.length; offset += 25) {
      const {data, error} = await supabase.from("incidents").select(fields)
        .eq("casino_id", site).gte("business_date", "2026-12-01").lt("business_date", "2027-01-01")
        .in("id", ids.slice(offset, offset + 25));
      if (error || !data) throw Error("Past reports unavailable");
      for (const row of data) if (!result.has(row.id)) result.set(row.id, {...row, manualOnly: true});
    }
  }
  return { sources: [...result.values()] };
}
type Props = { site: string; december?: boolean; linked?: Set<string>; review?: (r: Source) => void; disabled?: boolean };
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
export function IncidentRegister({ site, linked, review, disabled, december = false }: Props) {
  const { user } = useAuth();
  const { activeCasino } = useCasino();
  const arusha = activeCasino?.code === "ARU" && activeCasino.id === site;
  const history = !!review;
  const [query, find] = useState(""),
    [area, choose] = useState(""),
    [tag, pick] = useState(""),
    [status, filter] = useState(history ? "Pending" : ""),
    [page, go] = useState(0),
    [id, open] = useState(""),
    [col, sort] = useState<Column>("at"),
    [desc, reverse] = useState(true);
  const { data, isError, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["incident-review", site, user?.id, history, arusha, december],
    queryFn: () => readSources(site, history, arusha, december),
    enabled: !!site && !!user,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    meta: { persist: false },
  });
  const rows = useMemo(
    () =>
      (data?.sources || []).map((r) => {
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
        (!tag || x.tag === tag) &&
        (!status || x.state === status) &&
        (!term || [...Object.entries(x.r).filter(([key])=>key!=="photo_url").map(([,v])=>v), x.tag, x.area].join(" ").toLowerCase().includes(term)),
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
        {history && !december && (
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
              {december ? "December 2026 · Business date · Read only" : history ? "Legacy review · April 2026 onward · Check invalid dates" : "All dates"} · Topic
              suggestions require review
            </span>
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
                    {r.manualOnly && "Manual review · "}{x.fact}
                  </span>
                </button>
                {id === r.id && (
                  <div className="ir-detail">
                    <b>
                      #{r.id.slice(0, 8)} · {r.department} · {r.table_name || "—"}
                    </b>
                    {arusha && r.photo_url && <LegacyPhoto site={site} source={r.photo_url} />}
                    {r.manualOnly && <p>Review the original outcome and notes. No new case or warning is created.</p>}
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
                    {review && !r.manualOnly && x.state === "Pending" && x.tag !== "Check date" && (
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
