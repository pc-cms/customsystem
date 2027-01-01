import {incidentLane} from "./incident-lanes";
import {useListValue} from "@/components/hr/list-memory";
import { ReportQueue, type Observation } from "./ReportQueue";
import { Fragment, useState,useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Plus, RefreshCw, Search } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useModuleWrite } from "@/hooks/use-module-permissions";
import { useUpdateIncidentFollowup } from "@/hooks/use-incidents";
import { useAuth } from "@/lib/auth-context";
import HrWarnings from "@/pages/hr/Warnings";
import { CctvEntry } from "./CctvEntry";
import { CctvNotes } from "./CctvNotes";
import { IncidentPhotoButton } from "./IncidentRegister";
import { IncidentTaskActions, ReportPhoto } from "./ReportInbox";
import { business, addDays, localNow, ref, staffLabel, type List } from "./cctv-model";
import { peopleRpc, eat } from "./people-api";
import { HUMAN_STATES } from "./people-types";
import { usePeopleCommand } from "./use-people-command";
import { useReportOptions } from "./report-options";
import "./cctv.css";
import "./unified-incidents.css";

type Lane = "cctv" | "manager" | "hr";
type Task = {
  id: string; employee: string; name: string; stage: string; proposal: string | null;
  pending: boolean; actionable: boolean; sentToManager: string; sentToHr: string | null;
  hrReviewed: string | null; decidedAt: string | null; closedAt: string | null;
  matter: string | null; number: string | null; state: string | null; outcome: string | null;
};
type Incident = {
  id: string; at: string; facts: string | null; staff: string | null; manager: string | null;
  area: string; table: string | null; type: string | null; comment: string | null;
  photo: string | null; privatePhoto: boolean; structured: boolean; editable: boolean;
  tasks: Task[]; outcome: string | null;
};
type Register = { rows: Incident[]; canAct: boolean; pending: number };

const laneLabel = {cctv:"CCTV",manager:"Manager",hr:"HR"};
const outcomes: Record<string,string> = {
  no_action:"No action", counselling:"Counselling", written_warning:"Written warning",
  final_warning:"Final warning", other_recorded_action:"Action recorded",
};
const stageLabels: Record<string,string> = {
  Manager:"With Manager", HR:"With HR", Suspension:"With HR", Case:"Case opened", "Next Action":"Manager follow-up",
};

function taskStatus(task: Task) {
  if (task.state === "cancelled" && task.outcome === "no_action") return "Closed";
  return task.state && ["closed","cancelled"].includes(task.state)
    ? HUMAN_STATES[task.state] : stageLabels[task.stage] ?? task.stage;
}

export function UnifiedIncidents({site}: {site: string}) {
  const [params] = useSearchParams();
  const {roles} = useAuth();
  const view = params.get("cctv");
  const lane = incidentLane(params,roles);
  return <IncidentLane key={site+":"+lane+":"+params.toString()} site={site} lane={lane} view={view}/>;
}

function IncidentLane({site,lane,view}: {site:string;lane:Lane;view:string|null}) {
  const {roles,user} = useAuth();
  const canWrite = useModuleWrite("incidents");
  const routing = useReportOptions(site);
  const [params]=useSearchParams();
  const target=params.get("incident")||params.get("report");
  const direct=!!target||params.has("pending")||params.has("create");
  const [creating, create] = useState<"report"|"incident"|null>(()=>params.get("create")==="report"?"report":params.get("create")==="incident"?"incident":null);
  const [at, setAt] = useState(localNow);
  const [throughDate, through] = useListValue(direct?null:lane+".end", "");
  const end = throughDate || business(localNow());
  const [days, range] = useListValue(direct?null:lane+".days", [7,30,90].includes(Number(params.get("days")))?Number(params.get("days")):30);
  const [search, find] = useListValue(direct?null:lane+".search", "");
  const [scope, setScope] = useListValue(direct?null:lane+".scope", target?"all":"pending");
  const pendingOnly = lane !== "cctv" && scope === "pending";
  const [reportId,showReport]=useState(params.get("report")||"");
  const [opened, open] = useState(params.get("incident")||"");
  const [taskOpen, openTask] = useState("");
  const [notice, setNotice] = useState("");

  const author = canWrite && roles.some(role=>["surveillance","super_admin"].includes(role));
  const manager = canWrite && roles.some(role=>["manager","super_admin"].includes(role));
  const draft = creating==="report" ? author && lane==="cctv" : creating==="incident" && manager && lane==="manager";
  const showReports = lane !== "hr" || !pendingOnly;
  const from=addDays(end,1-days), until=addDays(end,1);
  const pendingReports = lane === "manager" && pendingOnly;
  const reports=useQuery({
    queryKey:["observations",site,user?.id,roles,from,until,pendingReports],
    enabled:showReports && !!user && view!=="Attendance", gcTime:0,meta:{persist:false},retry:false,refetchInterval:30000,
    queryFn:()=>peopleRpc<Observation[]>("cms_observations",{p_casino:site,p_from:from,p_until:until,p_pending:pendingReports}),
  });
  const options = useQuery({
    queryKey:["incident-entry",site,user?.id,roles,at,"report-options"],
    enabled:draft && !!at, meta:{persist:false}, gcTime:0, retry:false,
    queryFn:()=>peopleRpc<List>("cms_cctv_report_options",{p_casino:site,p_at:at}),
  });
  const draftScope=JSON.stringify([site,user?.id,roles,creating]);
  const [previous,setPrevious]=useState<{scope:string;list:List}>();
  useEffect(()=>{
    if (!draft) setPrevious(undefined);
    else if(options.data) setPrevious({scope:draftScope,list:options.data});
  },[draft,draftScope,options.data]);
  const roster=options.data ?? (previous?.scope===draftScope ? previous.list : undefined);
  const list = useQuery({
    queryKey:["incident-lane",site,user?.id,roles,lane,days,end,pendingOnly],
    enabled:view !== "Attendance" && !!user, meta:{persist:false}, gcTime:0,
    refetchInterval:30000, retry:false,
    queryFn:()=>peopleRpc<Register>("cms_incident_lane",{
      p_casino:site,p_lane:lane,p_from:from,p_until:until,p_pending_only:pendingOnly,
    }),
  });
  const rows = list.data?.rows ?? [];
  useEffect(()=>{
    if(!target||list.isLoading||reports.isLoading)return;
    const item=document.getElementById((params.has("report")?"report-":"incident-")+target);
    if(item)item.scrollIntoView?.({block:"center"});
    else setNotice("Record unavailable in this period or for this role.");
  },[target,list.isLoading,reports.isLoading,params]);
  const pending = list.data?.pending ?? 0;
  const observations = showReports && Array.isArray(reports.data) ? reports.data : [];
  const awaiting = observations.filter(r=>!r.decision && !r.incident).length;
  const hasAction = lane === "manager" && list.data?.canAct;
  const sources = new Map(observations.filter(r=>r.incident).map(r=>[r.incident,r.id]));
  const jump = (kind:"report"|"incident",id:string) => {
    find(""); openTask("");
    if (kind==="report") showReport(id); else open(id);
    requestAnimationFrame(()=>{
      const target=document.getElementById(kind+"-"+id);
      target?.scrollIntoView?.({block:"center"});
      target?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus({preventScroll:true});
    });
  };
  const term = search.trim().toLocaleLowerCase();
  const visible = rows.filter(row=>
    !term || [ref(row.id), row.staff,row.type,row.facts,row.manager,row.area,row.table,
      ...row.tasks.flatMap(task=>[task.name,task.number,taskStatus(task),task.outcome && outcomes[task.outcome]])]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(term)
  );
  const refresh = async () => { await list.refetch({throwOnError:true}); };
  const closeDraft = () => { create(null); setAt(localNow()); };
  const visibleReports = observations.filter(report=>
    [ref(report.id),report.staff,report.type,report.facts,report.table,report.author,report.incident]
      .filter(Boolean).join(" ").toLocaleLowerCase().includes(term)
  );
  if (view === "Attendance" && roles.includes("surveillance")) return <HrWarnings cctvView/>;

  return <section className="ct-work ui-incidents" aria-label={laneLabel[lane]+" incidents"}>
    <header className="ui-incidents-header">
      <div className="ct-bar ui-incidents-tools">
        <h1>{lane === "cctv" ? "CCTV register" : laneLabel[lane]+" Inbox"}</h1>
        <label className="ct-search"><Search size={16}/><input type="search" aria-label="Search incidents"
          value={search} onChange={event=>find(event.target.value)} placeholder="Search employee, table, incident or case"/></label>
        <div className="ui-incidents-controls">
          {lane !== "cctv" && <select aria-label="Incident status" value={scope} onChange={event=>setScope(event.target.value)}>
            <option value="pending">Needs action</option><option value="all">All statuses</option>
          </select>}
          {pendingOnly ? <span className="ui-incidents-all-dates">All dates</span> : <>
            <select aria-label="Period" value={days} onChange={event=>range(Number(event.target.value))}>
              {[7,30,90].map(n=><option key={n} value={n}>{n} days</option>)}
            </select>
            <label className="ui-incidents-through">Through
              <input type="date" aria-label="Through date" max={business(localNow())} value={end}
                onChange={event=>{if(event.target.value)through(event.target.value);}}/>
            </label>
          </>}
          <div className="ui-incidents-tools-actions">
            <button type="button" aria-label="Refresh incidents" disabled={list.isFetching || (showReports && reports.isFetching)}
              onClick={()=>{void list.refetch();if(showReports)void reports.refetch();}}><RefreshCw size={16}/></button>
            {lane === "cctv" && author && <button type="button" className="ct-main" disabled={draft} onClick={()=>{setNotice("");setAt(localNow());create("report");}}><Plus size={16}/> New report</button>}
            {lane === "manager" && manager && <button type="button" className="ct-main" disabled={draft} onClick={()=>{setNotice("");setAt(localNow());create("incident");}}><Plus size={16}/> New incident</button>}
          </div>
        </div>
      </div>
      {list.data && <div className="ui-incidents-meta">
        <p role="status" className="ui-incidents-pending">
          {lane === "cctv" ? <>
            {rows.length} incidents · {rows.filter(row=>row.tasks.some(task=>task.stage==="Manager")).length} with Manager ·{" "}
            {rows.filter(row=>row.tasks.some(task=>["HR","Suspension"].includes(task.stage))).length} with HR
          </> : lane === "manager"
            ? (reports.isError ? "Reports unavailable" : reports.isPending ? "Loading reports…" : awaiting+(awaiting===1?" report":" reports")+" awaiting Manager")+" · "+pending+(pending===1?" incident":" incidents")+" awaiting Manager"
            : pending+" waiting for HR"}
        </p>
        {lane==="manager" && <p className="ui-incidents-guide">
          {hasAction ? "Review incoming CCTV reports. Keep the report or create a linked incident, then choose an action for HR." : "Read-only for your role"}
        </p>}
        {lane==="hr" && <p className="ui-incidents-guide">
          {list.data.canAct ? "Review Manager proposals. Open the incident, review the facts and record your decision." : "Read-only for your role"}
        </p>}
      </div>}
    </header>
    {draft && (routing.isLoading || (!roster && options.isLoading) ? <p role="status">Opening incident editor…</p> :
      !routing.data || !roster ? <p role="alert">Incident entry is unavailable. <button type="button" onClick={()=>{void routing.refetch();void options.refetch();}}>Retry</button><button type="button" onClick={closeDraft}>Cancel</button></p> :
      <>{options.isError && <p role="alert">Staff list unavailable. Draft retained. <button type="button" onClick={()=>void options.refetch()}>Retry</button></p>}
      <CctvEntry key={draftScope} site={site} inline unified observation={creating==="report"} inbox={routing.data} list={roster} initial="game" at={at} setAt={setAt}
        loading={!at || !options.data || options.isFetching || options.isError} close={closeDraft} done={id=>{
          setNotice(creating==="report"?"Report sent to Manager.":"Incident "+ref(id)+" created.");
          if(creating==="report") void reports.refetch(); else open(id);
          closeDraft(); find("");
          const eventDay = business(at);
          if (eventDay < from || eventDay > end) through(eventDay);
          void list.refetch();
        }}/></>)}
    {notice && <p role="status">{notice}</p>}
    {showReports && <div className="ui-incidents-reports" data-summary={reports.isPending || reports.isError || visibleReports.length===0}>
      <h2>{pendingReports ? "CCTV reports awaiting Manager" : "CCTV reports"}</h2>
      {reports.isError ? <p role="alert">Could not load CCTV reports. <button type="button" onClick={()=>void reports.refetch()}>Retry</button></p>
        : reports.isPending ? <p role="status">Loading CCTV reports…</p>
        : visibleReports.length===0 ? <p role="status">{term ? "No CCTV reports match this search." : pendingReports
          ? "No CCTV reports awaiting Manager." : "No CCTV reports in this period."}</p>
        : <ReportQueue key={site+user?.id+roles.join()} rows={visibleReports} canReview={lane==="manager" && manager}
          incidentIds={new Set(rows.map(row=>row.id))} expanded={reportId} show={showReport} openIncident={id=>jump("incident",id)}
          site={site} from={from} until={until} changed={async incident=>{
            setNotice(incident ? "Incident "+ref(incident)+" linked. Choose an action for HR below." : "Saved as report only.");
            const updated=await Promise.all([reports.refetch(),list.refetch()]);
            if(incident && !updated[1].isError) jump("incident",incident);
          }}/>}
    </div>}
    {list.isError && <p role="alert">Could not load incidents. Refresh to try again.</p>}
    {list.isPending ? <p role="status">Loading incidents…</p> : !list.isError && visible.length === 0 ?
      <p role="status">No incidents match these filters. {pendingOnly&&<button onClick={()=>setScope("all")}>Show all statuses</button>}</p> : visible.length>0 && <div className="ui-incidents-table">
      <table>
        <thead><tr><th>Time · EAT</th><th>Staff</th><th>Incident</th><th>Status</th><th>Case / outcome</th><th>Action</th></tr></thead>
        <tbody>{visible.map(row=>{
          const details = opened === row.id;
          const actionable = lane !== "cctv" && list.data?.canAct ? row.tasks.filter(task=>task.actionable) : [];
          const statuses = [...new Set(row.tasks.map(taskStatus))];
          const results = [...new Set(row.tasks.flatMap(task=>[task.number,task.outcome && (outcomes[task.outcome] ?? task.outcome)].filter(Boolean)))];
          return <Fragment key={row.id}>
            <tr id={"incident-"+row.id} className="ct-report-row">
              <td data-label="Time · EAT"><time dateTime={row.at+"+03:00"}>{row.at.slice(0,16).replace("T"," ")}</time></td>
              <td data-label="Staff">{row.staff || [...new Set(row.tasks.map(task=>task.name))].join(", ") || "—"}</td>
              <td data-label="Incident"><strong>{row.type || "Incident"}</strong><span className="ui-incidents-subject">{row.facts || row.area}</span></td>
              <td data-label="Status"><span className={lane !== "cctv" && row.tasks.some(task=>task.pending) ? "ct-pending" : "ct-status"}>
                {statuses.join(" · ") || "Recorded"}
              </span></td>
              <td data-label="Case / outcome">{results.join(" · ") || row.outcome || "—"}</td>
              <td data-label="Action"><div className="ui-incidents-row-actions">
                {row.photo && <IncidentPhotoButton site={site} row={{
                  id:row.id,photo_url:row.photo,incident_date:row.at.slice(0,10),incident_time:row.at.slice(11),
                }}/>}
                {row.privatePhoto && <ReportPhoto site={site} incident={row.id}/>}
                <button type="button" aria-expanded={details} onClick={()=>{
                  open(details?"":row.id);
                  openTask(!details && actionable.length===1 ? actionable[0].id : "");
                }}>
                  <ChevronDown size={14} aria-hidden="true"/>{details ? "Close" : actionable.length
                    ? lane==="manager" ? "Choose action for HR" : "Review incident" : "Open"}
                </button>
              </div></td>
            </tr>
            {details && <tr className="ct-report-details-row"><td colSpan={6}><div className="ui-incidents-detail">
              {sources.has(row.id)&&<button type="button" onClick={()=>jump("report",sources.get(row.id)!)}>Open source report</button>}
              <p>{ref(row.id)} · {row.area}{row.table && " · "+row.table}{row.manager && " · Manager on duty: "+row.manager}</p>
              <p className="whitespace-pre-wrap">{row.facts}</p>
              {row.comment && <p className="whitespace-pre-wrap">Comment · {row.comment}</p>}
              {row.structured && user && <CctvNotes site={site} incident={row.id} actor={user.id} canWrite={lane==="cctv" && author && row.editable}/>}
              {!row.structured && row.editable && lane==="cctv" && author && <IncidentComment site={site} row={row} refresh={refresh}/>}
              {!row.structured && lane==="cctv" && author && routing.data?.shared && <ForwardIncident
                site={site} row={row} saved={async()=>{setNotice(ref(row.id)+" sent to Manager."); await refresh();}}/>}
              <ol className="ui-incidents-timeline" aria-label="Incident timeline">
                <li><strong>{sources.has(row.id) ? "CCTV report" : "Incident recorded"}</strong> · {row.at.slice(0,16).replace("T"," ")} EAT</li>
                {row.tasks.map(task=><li key={task.id}>
                  <strong>{task.name}</strong>
                  <p>Manager · {eat(task.sentToManager)}{task.proposal && " · "+task.proposal}</p>
                  {task.sentToHr && <p>Sent to HR · {eat(task.sentToHr)}</p>}
                  {task.hrReviewed && <p>HR review · {eat(task.hrReviewed)}</p>}
                  {task.decidedAt && <p>Decision recorded · {eat(task.decidedAt)}</p>}
                  {task.closedAt && <p>Closed · {eat(task.closedAt)}</p>}
                  {task.state && <p>{task.number || "Case"} · {HUMAN_STATES[task.state] || task.state}{task.outcome && " · "+(outcomes[task.outcome] ?? task.outcome)}</p>}
                  {task.matter && <Link to={"/people/cases?employee="+task.employee+"&matter="+task.matter+"&section=history"}>Case history and evidence</Link>}
                  {lane !== "cctv" && list.data?.canAct && task.actionable && (taskOpen === task.id ?
                    <IncidentTaskActions site={site} box={lane} task={task.id} changed={refresh}/> :
                    <button type="button" onClick={()=>openTask(task.id)}>{lane==="manager"?"Choose action for HR":task.proposal==="No Action"?"Review no-action proposal":"Review incident"}</button>)}
                </li>)}
              </ol>
            </div></td></tr>}
          </Fragment>;
        })}</tbody>
      </table>
    </div>}

  </section>;
}

function IncidentComment({site,row,refresh}: {site: string; row: Incident; refresh: () => Promise<void>}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const update = useUpdateIncidentFollowup();
  return draft === undefined ? <button type="button" onClick={()=>setDraft(row.comment ?? "")}>{row.comment ? "Edit comment" : "Add comment"}</button> :
    <form className="ui-incidents-comment" onSubmit={async event=>{
      event.preventDefault();
      if(update.isPending) return;
      setError("");
      try {
        await update.mutateAsync({id:row.id,patch:{comments:draft.trim()||null},commentVersion:{casinoId:site,previous:row.comment}});
        setDraft(undefined);
        await refresh();
      } catch { setError("Could not save the comment. Refresh and check the current record."); }
    }}>
      <label>Comment<textarea value={draft} maxLength={2000} onChange={e=>setDraft(e.target.value)} rows={2}/></label>
      <button type="submit" disabled={update.isPending}>Save</button>
      <button type="button" disabled={update.isPending} onClick={()=>{setDraft(undefined);setError("");}}>Cancel</button>
      {error && <p role="alert">{error}</p>}
    </form>;
}


function ForwardIncident({site,row,saved}: {site:string;row:Incident;saved:()=>Promise<void>}) {
  const {user,roles} = useAuth();
  const [open, show] = useState(false);
  const [employee, choose] = useState("");
  const cmd = usePeopleCommand();
  const options = useQuery({
    queryKey:["incident-existing-options",site,user?.id,roles,row.id],
    enabled:open, meta:{persist:false}, gcTime:0, retry:false,
    queryFn:()=>peopleRpc<List>("cms_cctv_options",{p_casino:site,p_at:row.at.slice(0,16)}),
  });
  if (!open) return <button type="button" onClick={()=>show(true)}>Send to Manager</button>;
  return <form className="ui-incidents-comment" onSubmit={async event=>{
    event.preventDefault();
    if (!employee || cmd.busy) return;
    const result = await cmd.command("cms_incident_send_existing",{p_casino:site,p_incident:row.id,p_employee:employee});
    if (result) await saved();
  }}>
    <label>Verify employee<select required value={employee} onChange={e=>choose(e.target.value)}>
      <option value="">{options.isPending?"Loading staff…":"Select employee"}</option>
      {options.data?.staff.map(person=><option key={person.id} value={person.id}>{staffLabel(person)}</option>)}
    </select></label>
    <button type="submit" disabled={!employee || cmd.busy || options.isError}>Confirm and send</button>
    <button type="button" disabled={cmd.busy} onClick={()=>show(false)}>Cancel</button>
    {(options.isError || cmd.error) && <p role="alert">{cmd.error || "Staff list unavailable."}</p>}
  </form>;
}
