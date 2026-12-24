import {Dialog,DialogContent,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {Image as Photo} from "lucide-react";
import {parseStorageRef} from "@/lib/storage-signed";
import {peopleRpc} from "./people-api";
import "./review.css";

type IncidentPhotoSource = Pick<Source,"id"|"photo_url"|"incident_date"|"incident_time">;

export function IncidentPhotoButton({row,site,label="Photo"}:{row:IncidentPhotoSource;site:string;label?:string}) {
 const [open,set]=useState(false);
 const {user}=useAuth();
 if (!row.photo_url || !user) return null;
 return <>
   <button type="button" onClick={()=>set(true)} aria-label={label+" "+row.id.slice(0,8)}>{label}</button>
   {open&&<Dialog open onOpenChange={set}><HistoricalPhoto row={row} site={site} actor={user.id}/></Dialog>}
 </>;
}

function HistoricalPhoto({row,site,actor}:{row:IncidentPhotoSource;site:string;actor:string}){
 const [broken,fail]=useState(false);
 const photo=useQuery({
  queryKey:["report-preview",site,actor,row.id],gcTime:0,meta:{persist:false},retry:false,
  queryFn:async()=>{
    const ref=parseStorageRef(row.photo_url,"incident-photos");
    if(!ref||ref.bucket!=="incident-photos")throw Error("Invalid evidence");
    const {data,error}=await supabase.storage.from("incident-photos").createSignedUrl(ref.path,90);
    if(error||!data?.signedUrl)throw Error("Photo unavailable");
    return data.signedUrl;
  }
 });
 return <DialogContent className="max-w-3xl"><DialogTitle>Report #{row.id.slice(0,8)}</DialogTitle>
  <DialogDescription>{row.incident_date} · {row.incident_time?.slice(0,5)} EAT</DialogDescription>
  {photo.isError||broken?<p role="alert">Photo unavailable or access denied.</p>:photo.data?
    <img src={photo.data} alt="Report evidence" className="max-h-[70dvh] mx-auto object-contain" onError={()=>fail(true)}/>:
    <p role="status">Loading photo…</p>}
 </DialogContent>
}
import { useState, useMemo } from "react";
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
  photo_url?: string|null;
  incident_date: string;
  incident_time: string;
  department: string | null;
  incident: string;
  cctv_observer?: string | null;
  manager?: string | null;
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
  staff:"Staff", area:"Area", fact:"Report", comment:"Comment",
};
type Column = keyof typeof columns;
async function readSources(site: string, history: boolean, end: string) {
  const result = new Map<string, Source>();
  for (let start = 0; ; start += 250) {
    let q = supabase
      .from("incidents")
      .select(
        "id,photo_url,incident_date,incident_time,department,incident,cctv_observer,manager,comments,outcome,dealer_name,inspector_name,employees,table_name,violation_type",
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
  const { activeCasino } = useCasino();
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
  const [preview,show]=useState<Source>();
  const names=useQuery({
    queryKey:["archive-names",site,user?.id],gcTime:0,meta:{persist:false},retry:false,
    enabled:history&&!!user&&activeCasino?.id===site&&activeCasino.code==="ARU",
    queryFn:()=>peopleRpc<Record<string,string[]>>("cms_archive_names",{p_casino:site})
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
          staff: names.data?.[r.id]?.join(", ")||[r.employees,r.dealer_name,r.inspector_name].filter(x=>x?.trim()).join(" · ")||"Staff not specified",
          comment:r.comments?.trim()||"—",
          type: r.violation_type || "—",
          tag: topic(r),
          fact: r.incident || "—",
          state: linked?.has(r.id) ? "Linked" : "Pending",
        };
      }),
    [data, linked,names.data],
  );
  const term = query.trim().toLowerCase();
  const visible = rows
    .filter(
      (x) =>
        (!area || x.area === area) &&
        (!tag || x.tag === tag) &&
        (!status || x.state === status) &&
        (!term || [...Object.values(x.r), x.staff,x.tag, x.area].join(" ").toLowerCase().includes(term)),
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
    <section className="ir-list register" data-history={history} aria-label={history ? "Historical CCTV inbox" : "All CCTV reports"}>
      {preview&&user&&<Dialog open onOpenChange={v=>{if(!v)show(undefined)}}><HistoricalPhoto row={preview} site={site} actor={user.id}/></Dialog>}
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
        <button aria-label="Reload register" disabled={isFetching} onClick={() => {void refetch();if(history&&!!user&&activeCasino?.id===site&&activeCasino.code==="ARU")void names.refetch()}}>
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
              {history ? "Archived reports · Verify staff before sending to HR" : "All dates"}
            </span>
          </div>
          <div className="ir-column register-head">
            {(Object.keys(columns) as Column[]).map((k) => (
              <button key={k} aria-pressed={col===k} title={"Sort by "+columns[k]} onClick={() => order(k)}>
                {columns[k]} {col === k ? (desc ? "↓" : "↑") : "↕"}
              </button>
            ))}
            <span>Photo</span>{history&&<span>Action</span>}
          </div>
          {visible.slice(curr * 30, curr * 30 + 30).map((x) => {
            const r = x.r;
            return (
              <div key={r.id} className="ir-item">
               <div className="register-row">
                <button className="ir-column" aria-expanded={id === r.id} onClick={() => open(id === r.id ? "" : r.id)}>
                  <span>{x.at}</span>
                  <span className="font-semibold" title={x.staff}>{x.staff}</span>
                  <span>{x.area}</span>
                  <span title={x.fact}>{x.fact}</span>
                  <span title={x.comment} className="text-muted-foreground">{x.comment}</span>
                </button>
                {r.photo_url?<button className="ir-photo" onClick={()=>show(r)} aria-label={"View photo #"+r.id.slice(0,8)} title="View photo"><Photo size={17}/></button>:<span className="text-muted-foreground text-center text-xs">No photo</span>}
                {review&&(x.state==="Linked"?<span className="review-chip" data-kind="done">Linked</span>:
                  x.tag==="Check date"?<span className="text-amber-500">Check date</span>:
                  <button className="ir-create" disabled={disabled} onClick={()=>review(r)}>Make incident</button>)}
               </div>
                {id === r.id && (
                  <div className="ir-detail">
                    <b>
                      #{r.id.slice(0, 8)} · {r.department} · {r.table_name || "—"}
                    </b>
                    {r.cctv_observer && <p>CCTV operator · {r.cctv_observer}</p>}
                    {r.manager && <p>Manager on duty · {r.manager}</p>}
                    <p>{r.incident}</p>
                    <p>Comment · {x.comment}</p>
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
                    <p>Original type · {x.type} / Suggested topic · {x.tag}</p>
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
