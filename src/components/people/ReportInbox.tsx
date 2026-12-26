import {CctvNotes} from "./CctvNotes";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Image, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import { eat, peopleRpc } from "./people-api";
import { usePeopleCommand } from "./use-people-command";
import { localNow, ref } from "./cctv-model";
import { useReportBuild, useReportOptions } from "./report-options";
import "./report-inbox.css";

const guides = {
  "No Action": "HR confirms the outcome and closes the incident without opening a case.",
  "Verbal Warning": "Check the dated conversation in History. Record the review in the case.",
  "Request Written Explanation": "Print the request. Record delivery, then attach the signed response or record refusal separately.",
  "Written Warning (Notification)": "Review the facts and decision first. Print the approved warning, then record delivery with the signed copy or refusal record.",
  "Schedule Hearing": "Set a date and chair in the case. Print and serve notice, then attach the signed record and record the outcome.",
  "Suspend": "Review the proposal. Attach any required authority under Incident evidence in the case. Record the approved period here for manager follow-up."
};
type Option = { id: string; name: string };
type Box = "manager" | "hr" | "photos";
type Job = Option & {
  incident: string; employee: string; facts: string; at: string; label: string; photo: boolean;
  shared?: boolean; reportedManager?: string; stage: string; due: string | null; late: boolean; waiting: boolean; release: string; boundary: string;
  finished: boolean; hold: boolean; owner?: string; unassigned: boolean; mine: boolean; controller: boolean;
  manager: string; version: number; action?: keyof typeof guides; state?: string; matter?: string;
  catalog?: string; code?: string; explanation?: string; files?: Option[];
  history: { at: string; by: string; event: string; data: Record<string,string> }[];
};

export function ReportPhoto({site,incident}:{site:string;incident:string}) {
  const [open,set] = useState(false);
  return <Dialog open={open} onOpenChange={set}>
    <DialogTrigger asChild><button type="button" aria-label={"Open photo "+ref(incident)} title="View report photo"><Image size={16}/></button></DialogTrigger>
    <DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>Report {ref(incident)}</DialogTitle>
      <DialogDescription>Private evidence</DialogDescription></DialogHeader>
      {open && <PrivateImage site={site} incident={incident}/> }
    </DialogContent>
  </Dialog>;
}

// Unmount on close so the image is evicted and every reopen requests a new authorization.
function PrivateImage({site,incident}:{site:string;incident:string}) {
  const {user,roles} = useAuth();
  const photo = useQuery({
    meta: { persist: false },
    queryKey:["report-photo",site,user?.id,roles,incident],
    queryFn:()=>peopleRpc<string>("cms_report_photo",{p_casino:site,p_incident:incident}),
    enabled:!!user && !!site && !!incident, gcTime:0, staleTime:0, refetchOnMount:"always", retry:false, refetchOnWindowFocus:false,
  });

  if (!user || photo.isError) return <p role="alert">Photo unavailable. Check your access.</p>;
  if (photo.isFetching || !photo.data) return <p role="status">Loading photo…</p>;
  return <img className="max-h-[70vh] mx-auto object-contain" alt="Report evidence" src={"data:image/jpeg;base64,"+photo.data}/>;
}

function ReviewSteps({site, job:j, box, managers, refresh}:{
  site:string; job:Job; box:Box; managers:Option[]; refresh:()=>Promise<void>;
}) {
  const cmd=usePeopleCommand();
  const [action,choose]=useState("");
  const review=box==="hr" && !j.mine;
  const managerTurn=["Manager","Next Action"].includes(j.stage);
  function form(step:string, fields:ReactNode, title=step) {
    return <form className="ri-form" onSubmit={async e=>{
      e.preventDefault();
      const data=Object.fromEntries(new FormData(e.currentTarget));
      await cmd.command("cms_report_step",{p_casino:site,p_task:j.id,p_version:j.version,p_step:step,p_data:data},refresh);
    }}>
      {fields}
      <label>Reason<input name="reason" required maxLength={2000} pattern={".*\\S.*"} /></label>
      <button type="submit" disabled={cmd.busy} className="ri-primary">{title}</button>
    </form>
  }
  return <>
    {j.action && <p><strong>{j.action}</strong> · {guides[j.action]}</p>}
    {j.matter && <a className="text-primary underline" href={"/people/cases?employee="+j.employee+"&matter="+j.matter}>Open case · {j.state?.replace(/_/g," ")}</a>}
    {j.hold?<p role="status">CMA / Court hold</p>:j.finished?null:j.waiting?<p>Next Action opens {eat(j.release)}</p>:<>
      {review && !j.shared && !j.matter && (managerTurn || j.stage==="HR") && <details open={j.unassigned}>
        <summary>{j.unassigned?"Assign manager":"Change manager"}</summary>
        {form("Assign",<label>Manager<select name="manager" required defaultValue=""><option value="">Choose manager</option>
          {managers.filter(m=>m.id!==j.manager).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>)}
      </details>}
      {box==="manager" && (j.mine || j.shared) && managerTurn && <>
        <p>Select one route for HR review. This does not issue a sanction.</p>
        {form("Make Action",<>
          <label>Action<select name="action" required value={action} onChange={e=>choose(e.target.value)}>
            <option value="">Choose action</option>
            {Object.keys(guides).filter(value=>value!=="No Action" || (j.shared && j.stage==="Manager" && !j.matter))
              .map(value=><option key={value} value={value}>{value==="No Action"?"No action":value}</option>)}
          </select></label>
          {action==="Verbal Warning" && <label>Conversation · EAT<input name="spoken" type="datetime-local" max={localNow()} required/></label>}
        </>,j.shared?"Send to HR":"Make Action")}
      </>}
      {review && j.stage==="HR" && !j.unassigned && form("Review", !j.matter && j.action!=="No Action" &&
        <details><summary>Existing unrelated matter</summary><label>HR / legal review grounds<input name="unrelated" maxLength={2000}/></label></details>,j.action==="No Action"?"Confirm no action":j.matter?"Record HR review":"Review & open case")}
      {review && j.controller && j.stage==="Suspension" && form("Record suspension",<>
        <label>Start · EAT<input type="datetime-local" name="start" required/></label>
        <label>End · EAT<input type="datetime-local" name="end" required/></label>
        <label>Authority<select name="file"><option value="">No document selected</option>
          {j.files?.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      </>,"Record suspension")}
    </>}
    {cmd.error && <p role="alert">{cmd.error}</p>}
  </>
}

// Keep the existing versioned workflow and private evidence checks for editing.
export function IncidentTaskActions({site, box, task, changed}: {
  site: string; box: "manager" | "hr"; task: string; changed: () => Promise<void>;
}) {
  const {user,roles} = useAuth();
  const query = useQuery({
    queryKey: ["incident-task",site,user?.id,roles,box,task],
    meta: {persist:false}, gcTime: 0, retry: false,
    queryFn: async () => {
      for (let page = 0; ; page++) {
        const data = await peopleRpc<{rows:Job[];managers:Option[]}>("cms_report_board", {
          p_casino:site, p_box:box, p_page:page,
        });
        const job = data.rows.find(item=>item.id===task);
        if (job || data.rows.length < 50) return {job, managers:data.managers ?? []};
      }
    },
  });
  const job = query.data?.job;
  if (query.isPending) return <p role="status">Opening actions…</p>;
  if (!job) return <p role={query.isError?"alert":"status"}>Actions unavailable. Refresh the incident list.</p>;
  return <div className="ri-detail">
    {job.photo && <ReportPhoto site={site} incident={job.incident}/>}
    <ReviewSteps key={job.version} site={site} job={job} box={box} managers={query.data.managers}
      refresh={async()=>{await changed(); await query.refetch({throwOnError:true});}}/>
  </div>;
}

export function ReportInbox({site,box}:{site:string;box:Box}) {
  const {user,roles}=useAuth();
  const [page,move]=useState(0);
  const [expanded,toggle]=useState("");
  const board=useQuery({
    meta: { persist: false },
    queryKey:["report-inbox",site,user?.id,roles,box,page],
    queryFn:()=>peopleRpc<{rows:Job[];managers:Option[]}|null>("cms_report_board",{p_casino:site,p_box:box,p_page:page}),
    refetchInterval:30000,retry:false,
  });
  const refresh=async()=>{await board.refetch({throwOnError:true})};
  const raw=board.data?.rows??[];
  const shared=raw.some(job=>job.shared);
  const rows=raw.filter(job=>!job.shared || box==="photos" || (!job.finished &&
    (box==="manager" ? ["Manager","Next Action"].includes(job.stage) : ["HR","Suspension"].includes(job.stage))));
  return <section className="ri-list" aria-label={box+" reports"}>
    {shared && box==="manager" && <div className="ri-tools"><strong>Casino inbox</strong><span>All duty managers · Business day ends at 07:00 EAT</span></div>}
    {(box==="hr" || page>0 || raw.length===50) && <div className="ri-tools">
      {box==="hr" && <strong>Report actions</strong>}
      {box==="hr" && <button aria-label="Refresh inbox" disabled={board.isFetching} onClick={()=>void board.refetch()}><RefreshCw size={15}/></button>}
      {page>0&&<button onClick={()=>move(page-1)}>Previous</button>}
      {raw.length===50&&<button onClick={()=>move(page+1)}>Next</button>}
    </div>}
    {board.isLoading?<p role="status">Loading reports…</p>:board.isError||!board.data?<p role="alert">Inbox unavailable. Check access and refresh.</p>:
    !rows.length?<p role="status">{raw.length===50?"No pending reports on this page.":page?"End of inbox":"No reports here yet."}</p>:rows.map(j=>{
      const open=expanded===j.id;
      const status=j.hold?"On hold":j.finished?"Completed":j.waiting?"Scheduled":j.unassigned?"Unassigned":j.stage==="Case"?j.state?.replace(/_/g," "):j.stage;
      return <article key={j.id}>
        <div className="ri-line">
          {box==="photos"?<span>{ref(j.incident)} · {j.label} · {j.at.replace("T"," ").slice(0,16)} EAT</span>:
          <button className="ri-toggle" aria-expanded={open} onClick={()=>toggle(open?"":j.id)}>
            <ChevronRight aria-hidden size={15} className={open?"rotate-90":""}/>
            <strong>{j.name}</strong><span>{j.action||j.label} · {j.facts}</span>
            <span>{j.shared ? j.reportedManager : j.unassigned?"HR assignment":j.owner}</span>
            <b className={j.unassigned||j.late?"text-amber-400":"text-primary"}>{status}</b>
            <span>{j.finished||j.stage==="Case"?ref(j.incident):!j.due?"No deadline":j.shared&&j.late?"Carried over · "+eat(j.due):(j.late?"Overdue · ":"Due · ")+eat(j.due)}</span>
          </button>}
          {j.photo && <ReportPhoto site={site} incident={j.incident}/>}
        </div>
        {open&&<div className="ri-detail">
          <strong>{j.name} · Report {ref(j.incident)} · {j.label} · {j.at.replace("T"," ").slice(0,16)} EAT</strong>
          {j.shared && <p>On duty · {j.reportedManager}{j.owner && <> · Action recorded by {j.owner}</>}</p>}
          <p className="whitespace-pre-wrap">{j.facts}</p>
          {user&&j.shared&&<CctvNotes site={site} incident={j.incident} actor={user.id} canWrite={false}/>}
          {j.code&&<details><summary title={j.explanation}>{j.code} · {j.catalog}</summary>{j.explanation}</details>}
          <ReviewSteps key={j.version} site={site} job={j} box={box} managers={board.data?.managers??[]} refresh={refresh}/>
          {!!j.history.length && <details><summary>History · {j.boundary}</summary>{j.history.map((h,i)=><p key={i}>
            {eat(h.at)} · {h.by} · {h.event} {h.data.action} {h.data.reason}
            {h.data.spoken&&" · Conversation "+eat(h.data.spoken)}
            {h.data.start&&" · "+eat(h.data.start)+" – "+eat(h.data.end)}
          </p>)}</details>}
        </div>}
      </article>
    })}
  </section>
}

export function HrReports({site}:{site:string}) {
  const access=useReportOptions(site);
  if(access.isLoading)return <p role="status">Opening inbox…</p>;
  if(access.isError)return <p role="alert">HR Inbox unavailable. <button onClick={()=>void access.refetch()}>Retry</button></p>;
  return access.data?.hr?<ReportInbox site={site} box="hr"/>:<p className="text-sm text-muted-foreground" role="status">No routed reports in HR Inbox.</p>;
}

export function EvidenceAccess({site}:{site:string}){
  const access=useReportOptions(site);
  const [open,set]=useState(false);
  return access.data?<details className="ri-detail" onToggle={e=>set(e.currentTarget.open)}>
    <summary>Report photos</summary>{open&&<ReportInbox site={site} box="photos"/>}
  </details>:null;
}

export function CaseReport({site,matter}:{site:string;matter:string}) {
  const {user,roles}=useAuth();
  const available=useReportBuild(site);
  const context=useQuery({
    meta: { persist: false },
    queryKey:["case-report",site,matter,user?.id,roles],
    enabled:available && !!user,
    queryFn:()=>peopleRpc<{id:string;code?:string;catalog?:string;explanation?:string;action:string;by:string;at:string;reason:string;photo:boolean}|null>(
      "cms_report_context",{p_casino:site,p_matter:matter}),
    retry:false, gcTime:0
  });
  if(!available || !user)return null;
  const record=context.data;
  if(context.isError)return <p role="alert">Report details unavailable. Refresh before review.</p>;
  if(!record)return null;
  return <aside className="ri-detail text-sm" aria-label="Report referral">
    <div className="ri-tools"><strong>Report {ref(record.id)}</strong>
      {record.photo&&<ReportPhoto site={site} incident={record.id}/>}
      {record.code&&<details><summary title={record.explanation}>{record.code} · {record.catalog}</summary>{record.explanation}</details>}
    </div>
    <p>Manager request · {record.action} · {record.by} · {eat(record.at)}</p>
    <p>Grounds · {record.reason}</p>
  </aside>;
}
