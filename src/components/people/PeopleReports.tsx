import {ReviewMonth,nowMonth} from "./ReviewTools";
import {HUMAN_STATES} from "./people-types";
import {PersonLabel} from "../hr/PeopleList";
type WarningRow={id:string;employee_id:string;full_name:string;department:string;incidents:string[]|null;state:string;due_at?:string;hold:boolean;active:number;pending:number;needs_review:boolean;expiry?:string};
import {useEffect,useState} from "react";
import {RefreshCw} from "lucide-react";
import {Button} from "@/components/ui/button";
import {peopleRpc,eat} from "./people-api";
import {BUTTON,CONTROL,type Choice} from "./people-types";
import {usePeopleCommand} from "./use-people-command";
type Report={register?:WarningRow[];month:string;as_of:string;registered_distinct_source_episodes:number;unlinked_source_episodes:number;rows:{employee_id:string;full_name:string;department:string;counts:Record<string,number>}[];definitions:Record<string,string>};
const metrics:Record<string,string>={registered_episodes:"Registered episodes (allegations)",confirmed_findings:"Confirmed human findings",warnings_active:"Active warnings (as of)",warnings_expired:"Expired warnings (as of)",warnings_issued_unserved:"Warnings pending service",open_overdue:"Open overdue actions",open_without_deadline:"Open without deadline",hearings_scheduled:"Hearings scheduled in month",hearings_held:"Hearings held in month",decisions_accepted:"Accepted human decisions",decisions_superseded:"Superseded decisions",judicial_holds:"CMA / Court holds",retention_review_due:"Manual retention reviews due"};
export function MonthlyDashboard({casinoId,employees=[],register=false,summaryOnly=false}:{casinoId:string;register?:boolean;summaryOnly?:boolean;employees?:Choice[]}){
 const [month,setMonth]=useState(nowMonth()),[asOf,setAsOf]=useState(""),[employee,setEmployee]=useState(""),[department,setDepartment]=useState(""),[report,setReport]=useState<Report|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{let live=true;setBusy(true);setError("");setReport(null);
  const args={p_casino:casinoId,p_month:month+"-01",p_as_of:asOf?asOf+":00+03:00":null,p_employee:employee||null,p_department:department||null};
  const dashboard=()=>peopleRpc<Report>("cms_people_month_dashboard",args);
  const fetchReport=register?peopleRpc<Report>("cms_people_warning_register",args).catch(e=>{
    if(/could not find the function.*cms_people_warning_register/i.test(e.message))return dashboard();
    throw e;
  }):dashboard();
  fetchReport.then(r=>{if(live)setReport(r);}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setBusy(false);});
  return()=>{live=false;};
 },[casinoId,month,asOf,employee,department,revision,register]);
 const departments=[...new Set([department,...employees.map(e=>e.label.split(" · ")[1]||""),...(report?.rows.map(r=>r.department)||[])].filter(Boolean))].sort();
 const [scope,filter]=useState("");
 const total=(key:string)=>report?.rows.reduce((sum,r)=>sum+(r.counts[key]||0),0)||0;
 const rows=report?.register||[];
 const attention=(r:WarningRow)=>!r.hold&&(r.needs_review||r.pending>0);
 const visible=rows.filter(r=>!scope||(scope==="active"?r.active:attention(r)));
 const stats=[
  ["active","Active warnings",total("warnings_active")],
  ["action","Needs action",rows.filter(attention).length],
  ["","Incidents this month",report?.registered_distinct_source_episodes??0],
 ] as const;
 return <section className="review-panel" aria-label="Monthly disciplinary dashboard">
  <div className="review-tools">
   <ReviewMonth value={month} max={nowMonth()} change={v=>{setMonth(v);setAsOf("")}}/>
   <select aria-label="Employee" value={employee} onChange={e=>setEmployee(e.target.value)}>
    <option value="">All employees</option>{employees.map(e=><option key={e.id} value={e.id}>{e.label}</option>)}
   </select>
   <select aria-label="Department" value={department} onChange={e=>setDepartment(e.target.value)}>
    <option value="">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}
   </select>
   <button aria-label="Refresh monthly report" disabled={busy} onClick={()=>setRevision(v=>v+1)}><RefreshCw size={15}/></button>
   {report?.register&&<div className="review-counts">
    {stats.map(([key,label,n])=>key&&!summaryOnly?<button key={key} data-kind={key} aria-pressed={scope===key}
      onClick={()=>filter(scope===key?"":key)}>{label} <b>{n}</b></button>:
      <span key={label} data-kind={key}>{label} <b>{n}</b></span>)}
    {scope&&<button onClick={()=>filter("")}>Show all</button>}
   </div>}
  </div>
  {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Loading…</p>}
  {report&&<>
   {!summaryOnly&&register&&!report.register&&<p role="status">Case register unavailable. Showing monthly totals.</p>}
   {!summaryOnly&&(report.register?<>{visible.length?<table className="review-table">
    <thead><tr>{["Incident #","Employee","Department","Status","Warnings","Expires","Action"].map(k=><th key={k}>{k}</th>)}</tr></thead>
    <tbody>{visible.map(r=><tr key={r.id}>
     <td data-label="Incident #">{r.incidents?.map(i=><span className="review-number" key={i} title={i}>#{i.slice(0,8)}</span>)||"—"}</td>
     <td data-label="Employee"><PersonLabel id={r.employee_id} name={r.full_name}/></td>
     <td data-label="Department">{r.department||"—"}</td>
     <td data-label="Status">{r.hold?"CMA / Court hold":HUMAN_STATES[r.state]||r.state}</td>
     <td data-label="Warnings">{r.active?<span className="review-chip" data-kind="active">{r.active} active</span>:"—"}</td>
     <td data-label="Expires">{r.expiry||"—"}</td>
     <td data-label="Action">
      {attention(r)&&<span className="text-amber-500">{r.pending?"Service pending":r.due_at&&Date.parse(r.due_at)<Date.parse(report.as_of)?"Overdue":"Review"} · </span>}
      <a className="text-primary underline" href={"/people/cases?employee="+r.employee_id+"&matter="+r.id}>Open case</a>
     </td>
    </tr>)}</tbody>
   </table>:<p role="status">{scope?"No matching cases.":"No active warnings, pending actions or cases for this month."}</p>}</>:
   report.rows.length?<table className="review-table"><thead><tr><th>Employee</th><th>Department</th><th>Active warnings</th><th>Pending service</th><th>Overdue</th><th>Incidents</th></tr></thead>
    <tbody>{report.rows.map(r=><tr key={r.employee_id+r.department}><td data-label="Employee">{r.full_name}</td>
     <td data-label="Department">{r.department}</td>{["warnings_active","warnings_issued_unserved","open_overdue","registered_episodes"].map(k=>
     <td key={k} data-label={metrics[k]}>{r.counts[k]||0}</td>)}</tr>)}</tbody></table>:<p>No visible matters in this reporting scope.</p>)}
   <small className="text-muted-foreground">As of {eat(report.as_of)} · {report.unlinked_source_episodes} reports without a case</small>
  </>}
  <details><summary>Monthly statistics and reporting time</summary>
   <label className="grid gap-1 text-sm max-w-sm mt-2">As-of EAT (optional)<input className={CONTROL} type="datetime-local" value={asOf} onChange={e=>setAsOf(e.target.value)}/></label>
   {report&&<><dl className="grid sm:grid-cols-2 gap-2 py-3">{Object.entries(metrics).map(([k,label])=>
    <div key={k} className="flex justify-between gap-2"><dt>{label}</dt><dd>{k==="registered_episodes"?report.registered_distinct_source_episodes:total(k)}</dd></div>)}</dl>
    {Object.entries(report.definitions).map(([key,v])=><p key={key}>{v}</p>)}</>}
  </details>
 </section>;
}

type Policy={version:number;written_months:number;final_months:number;preparation_hours:number;retention_days:number;source_reference:string;review_note:string};
export function PolicyPanel({casinoId,canReview,aru=false}:{casinoId:string;canReview:boolean;aru?:boolean}){
 const [loaded,markLoaded]=useState(false);
 const [policy,setPolicy]=useState<Policy|null>(null),[written,setWritten]=useState("6"),[final,setFinal]=useState("6"),[hours,setHours]=useState("48"),[days,setDays]=useState(aru?"365":""),[source,setSource]=useState(""),[note,setNote]=useState("");
 const cmd=usePeopleCommand(),refresh=async()=>setPolicy(await peopleRpc("cms_people_policy_get",{p_casino:casinoId}));
 const setError=cmd.setError;
 useEffect(()=>{let live=true;markLoaded(false);setPolicy(null);setDays(aru?"365":"");setWritten("6");setFinal("6");setHours("48");setSource("");setNote("");peopleRpc<Policy|null>("cms_people_policy_get",{p_casino:casinoId}).then(p=>{if(live){markLoaded(true);setPolicy(p);if(p){setWritten(String(p.written_months));setFinal(String(p.final_months));setHours(String(p.preparation_hours));setDays(String(p.retention_days));setSource(p.source_reference);setNote(p.review_note);}}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[casinoId,setError,aru]);
 if(!loaded)return <p role="status">{cmd.error||"Loading HR policy..."}</p>;
 return <details open={aru&&!policy}><summary>Warning duration, preparation and record retention</summary>
 {policy?<p>Version {policy.version}: written {policy.written_months} calendar months; final {policy.final_months} calendar months; normal preparation {policy.preparation_hours} hours; manual retention review after {policy.retention_days} days. Source: {policy.source_reference}. Review: {policy.review_note}</p>:<><p>No reviewed policy. HR review is required before issuing warnings.</p><p>A retention review never deletes records automatically.</p></>}
 <p>Guideline 9(2) is cited as six months individually from issue. This configurable policy must be checked by HR/legal. Changing it does not recalculate issued warnings. Expired warnings are inactive; history stays restricted. Retention requires human review and respects judicial holds.</p>
 {cmd.error&&<p role="alert">{cmd.error}</p>}{cmd.notice&&<p role="status">{cmd.notice}</p>}
 {canReview&&<form className="grid gap-2" onSubmit={async e=>{e.preventDefault();await cmd.command("cms_people_policy_review",{p_casino:casinoId,p_written_months:Number(written),p_final_months:Number(final),p_preparation_hours:Number(hours),p_retention_days:Number(days),p_source:source,p_note:note},refresh);}}>
 {([["Written warning: calendar months",written,setWritten,1],["Final warning: calendar months",final,setFinal,1],["Normal preparation hours",hours,setHours,48],["Days until manual retention review",days,setDays,180]] as const).map(([label,v,s,min])=><label key={label}>{label}<input className={CONTROL} type="number" min={min} required value={v} onChange={e=>s(e.target.value)}/></label>)}
 {aru&&!policy&&<button type="button" className="text-left text-primary underline" onClick={()=>{setWritten("6");setFinal("6");setHours("48");setDays("365");setSource("GN 42, Schedule Guideline 9(2) · ELRA s.37(6) · CMS HR policy 6/6/48/365");setNote("Individual calendar months from issue. Manual review after 365 days. Preserve legal holds and restricted history. No automatic deletion.")}}>Fill policy terms · verify before saving</button>}
 <label>Reviewed source and version<input className={CONTROL} required value={source} onChange={e=>setSource(e.target.value)}/></label><label>HR/legal review, rationale and retention safeguards<textarea className={CONTROL} required value={note} onChange={e=>setNote(e.target.value)}/></label><button className={BUTTON} disabled={cmd.busy}>Save approved policy</button></form>}
 </details>;
}
